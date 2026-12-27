import * as Arr from "effect/Array";
import {
  StudioError,
  type StudioBinding,
  type StudioCampaignView,
  type StudioCommand,
  type StudioDraft,
  type StudioFinding,
  type StudioImportPreview,
  type StudioWindow,
} from "@t3tools/contracts";
import {
  parseResults,
  readAdReport,
  inspectAdReport,
  factAccount,
  adAccount,
  isNetworkAccount,
} from "@t3tools/shared/studio/csv";
import {
  addDays,
  buildReport,
  deriveFinding,
  findingScope,
  currentFinding,
  matchedWindow,
  comparisonWindow,
  describePair,
  daysIn,
  formatMoney,
  type DailyFact,
  type OrderFact,
} from "@t3tools/shared/studio/metrics";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type { StoreOrder } from "./accounts/shopify.ts";
import type { StoreVisits } from "./accounts/shopifyFiles.ts";
import { validDay } from "./releases.ts";
import type { Change } from "./campaign.ts";

const checkWindow = (w: StudioWindow) =>
  validDay(w.from) && validDay(w.to) && w.from <= w.to && daysIn(w).at(-1) === w.to;
export const localDay = (when: string, zone: string) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(Date.parse(when));

export const setupMeasurement = Effect.fn("Studio.measurement")(function* (
  sql: SqlClient.SqlClient,
) {
  yield* sql`CREATE TABLE IF NOT EXISTS daily_facts(
    campaign TEXT NOT NULL REFERENCES campaigns(id), accountId TEXT NOT NULL, externalId TEXT NOT NULL, day TEXT NOT NULL,
    spendCents INTEGER, impressions INTEGER, threeSecondPlays INTEGER,outboundClicks INTEGER, purchases INTEGER, reach INTEGER, views INTEGER,
    PRIMARY KEY(campaign,accountId,externalId,day))`;
  const columns = yield* sql<{ name: string }>`PRAGMA table_info(daily_facts)`;
  if (!columns.some((c) => c.name === "nativeClicks"))
    yield* sql`ALTER TABLE daily_facts ADD COLUMN nativeClicks INTEGER`;
  if (!columns.some((c) => c.name === "twoSecondPlays"))
    yield* sql`ALTER TABLE daily_facts ADD COLUMN twoSecondPlays INTEGER`;
  if (!columns.some((c) => c.name === "purchaseValueCents"))
    yield* sql`ALTER TABLE daily_facts ADD COLUMN purchaseValueCents INTEGER`;
  yield* sql`CREATE TABLE IF NOT EXISTS store_orders(
    campaign TEXT NOT NULL REFERENCES campaigns(id), shop TEXT NOT NULL, orderId TEXT NOT NULL, day TEXT NOT NULL,
    tag TEXT, visitAgeSeconds INTEGER,paid INTEGER NOT NULL,canceled INTEGER NOT NULL,netCents INTEGER NOT NULL,
    PRIMARY KEY(campaign,shop,orderId))`;
  yield* sql`CREATE INDEX IF NOT EXISTS order_days ON store_orders(campaign,day)`;
  yield* sql`CREATE TABLE IF NOT EXISTS store_coverage(campaign TEXT NOT NULL REFERENCES campaigns(id),day TEXT NOT NULL,PRIMARY KEY(campaign,day))`;

  yield* sql`CREATE TABLE IF NOT EXISTS store_visits(campaign TEXT NOT NULL REFERENCES campaigns(id),day TEXT NOT NULL,tag TEXT NOT NULL,visits INTEGER NOT NULL,PRIMARY KEY(campaign,day,tag))`;
  yield* sql`CREATE TABLE IF NOT EXISTS visit_coverage(campaign TEXT NOT NULL REFERENCES campaigns(id),day TEXT NOT NULL,PRIMARY KEY(campaign,day))`;
  /** The last total a platform gave for a post, and the day it was read. */
  yield* sql`CREATE TABLE IF NOT EXISTS view_readings(campaign TEXT NOT NULL REFERENCES campaigns(id),externalId TEXT NOT NULL,views INTEGER NOT NULL,day TEXT NOT NULL,PRIMARY KEY(campaign,externalId))`;

  const report = Effect.fn("Studio.measurement.report")(function* (
    c: StudioCampaignView,
    window: StudioWindow,
    now: string,
  ) {
    if (!checkWindow(window))
      return yield* new StudioError({
        code: "invalid",
        message: "Select a valid period of up to 400 days.",
      });
    if (window.match) {
      const [a, b] = window.match.map((id) => c.releases.find((r) => r.id === id));
      if (
        !a ||
        !b ||
        (window.concurrent ? comparisonWindow : matchedWindow)(a, b, window.to)?.from !==
          window.from ||
        (window.concurrent && !comparisonWindow(a, b, window.to)?.concurrent) ||
        window.to > localDay(now, c.client.timezone)
      )
        return yield* new StudioError({
          code: "invalid",
          message: "Choose a valid comparison period for both posts.",
        });
    }
    const where = sql`campaign=${c.id} AND day BETWEEN ${window.from} AND ${window.to}`;
    const facts =
      yield* sql<DailyFact>`SELECT accountId,externalId,day,spendCents,impressions,threeSecondPlays,outboundClicks,purchases,reach,views,nativeClicks,twoSecondPlays,purchaseValueCents FROM daily_facts WHERE ${where}`;
    const orders = yield* sql<
      Omit<OrderFact, "paid" | "canceled"> & { paid: number; canceled: number }
    >`SELECT day,tag,visitAgeSeconds,paid,canceled,netCents FROM store_orders WHERE ${where}`;
    const days = yield* sql`SELECT day FROM store_coverage WHERE ${where}`;
    const visitDays = yield* sql<{ day: string }>`SELECT day FROM visit_coverage WHERE ${where}`;
    const visits = yield* sql<StoreVisits>`SELECT day,tag,visits FROM store_visits WHERE ${where}`;
    const posters = new Map(
      c.versions.map((v) => {
        const file = c.assets.find(
          (a) => a.id === (v.masterAssetId ?? v.renderAssetId ?? v.clips[0]?.assetId),
        );
        return [v.id, file?.posterAssetId ?? file?.id ?? null];
      }),
    );
    return buildReport({
      campaignId: c.id,
      window,
      today: localDay(now, c.client.timezone),
      currency: c.client.currency,
      timezone: c.client.timezone,
      releases: c.releases,
      posters,
      facts,
      orders: orders.map((o) => ({ ...o, paid: o.paid === 1, canceled: o.canceled === 1 })),
      orderCoverage: days.length === daysIn(window).length ? window : null,
      ...(visitDays.length
        ? { visits: { days: new Set(visitDays.map((row) => row.day)), rows: visits } }
        : {}),
      refreshedAt: c.imports.at(-1)?.at ?? null,
      simulated: c.client.demo,
    });
  });

  const ingest = Effect.fn("Studio.measurement.ingest")(function* (
    c: StudioCampaignView,
    cmd: Extract<StudioCommand, { type: "results.import" }>,
  ) {
    if (cmd.text.length > 16_000_000)
      return yield* new StudioError({
        code: "invalid",
        message: "Split this export into files under 16 MB.",
      });
    if (cmd.ad && cmd.kind !== "ads_csv")
      return yield* new StudioError({ code: "invalid", message: "Choose an ad report." });
    if (!cmd.ad && cmd.kind === "ads_csv" && inspectAdReport(cmd.text)?.network)
      return yield* new StudioError({
        code: "invalid",
        message: "Select the matching ad platform before importing.",
      });
    const ads = cmd.ad ? readAdReport(cmd.text, cmd.accountId, cmd.ad, c.client.currency) : null;
    const parsed = ads ?? parseResults(cmd.kind, cmd.text, cmd.accountId.trim());
    if (!ads && parsed.kind === "facts" && parsed.rows.some((r) => isNetworkAccount(r.accountId)))
      return yield* new StudioError({
        code: "invalid",
        message: "Enter the account ID as it appears on the platform.",
      });
    let blocked = ads?.blocked;
    for (const link of cmd.linkAds ?? []) {
      if (!ads || !ads.rows.some((r) => r.externalId === link.externalId && r.day >= link.firstDay))
        return yield* new StudioError({
          code: "invalid",
          message: "The linked ad must appear in this report on or after its first live day.",
        });
    }
    let replacements = 0;
    let linked = 0;
    const missing = new Map<string, string>();
    const dates = parsed.rows.map((row) => row.day).sort();
    if (!dates.every(validDay))
      return yield* new StudioError({
        code: "invalid",
        message: "Correct invalid dates in the file before importing.",
      });
    const problems = [...parsed.problems];
    const unmatched = new Set<string>();
    let conflicts = 0;
    const totals: Array<StudioImportPreview["totals"][number]> = [];
    if (parsed.kind === "facts") {
      for (const row of parsed.rows) {
        const count = c.releases.filter((r) =>
          r.bindings.some(
            (b) =>
              factAccount(r.channel, b.accountId) === row.accountId &&
              b.externalId === row.externalId &&
              b.effectiveFrom <= row.day &&
              (b.effectiveTo === null || b.effectiveTo >= row.day),
          ),
        ).length;
        if (!count) {
          unmatched.add(row.externalId);
          if (row.day < (missing.get(row.externalId) ?? "9999-99-99"))
            missing.set(row.externalId, row.day);
        } else if (count === 1) linked++;
        if (count > 1) conflicts++;
      }
      const spend = parsed.rows.every((r) => r.spendCents !== null)
        ? parsed.rows.reduce((n, r) => n + (r.spendCents ?? 0), 0)
        : null;
      totals.push({ label: "Spend", value: formatMoney(spend, c.client.currency) });
      if (ads && ads.rows.length) {
        const ids = new Set(ads.rows.map((r) => r.externalId));
        if (ads.rows.every((r) => r.purchases !== null)) {
          const buys = ads.rows.reduce((total, r) => total + (r.purchases ?? 0), 0);
          totals.push({ label: "Purchases", value: String(Number(buys.toFixed(6))) });
        }
        if (ads.rows.every((r) => r.purchaseValueCents != null)) {
          const value = ads.rows.reduce((total, r) => total + (r.purchaseValueCents ?? 0), 0);
          totals.push({ label: "Purchase value", value: formatMoney(value, c.client.currency) });
          if (spend && spend > 0)
            totals.push({ label: "ROAS", value: (value / spend).toFixed(2) + "×" });
        }
        totals.push({ label: "Ads", value: String(ids.size) });
        const from = dates[0];
        const to = dates.at(-1);
        const account = ads.rows[0]?.accountId;
        if (from && to && account && cmd.preview) {
          const saved = yield* sql<{
            externalId: string;
            day: string;
          }>`SELECT externalId,day FROM daily_facts WHERE campaign=${c.id} AND accountId=${account} AND day BETWEEN ${from} AND ${to}`;
          const known = new Set(saved.map((row) => row.externalId + "/" + row.day));
          replacements = ads.rows.filter((row) => known.has(row.externalId + "/" + row.day)).length;
        }
      }
    } else {
      const ids = new Set<string>();
      for (const row of parsed.rows) {
        if (ids.has(row.orderId)) conflicts++;
        ids.add(row.orderId);
        if (row.tag && !c.releases.some((r) => r.tag === row.tag)) unmatched.add(row.tag);
      }
      totals.push({ label: "Distinct orders", value: String(ids.size) });
      if (cmd.completeWindow === undefined)
        problems.push(
          "Order coverage is unconfirmed. Store totals will stay unknown for unverified dates.",
        );
      else if (!checkWindow(cmd.completeWindow))
        return yield* new StudioError({
          code: "invalid",
          message: "Choose the dates this export fully covers.",
        });
    }
    if (!blocked && problems.some((problem) => problem.includes("repeat the same")))
      blocked = "Use one row per ad or post per day.";
    const preview: StudioImportPreview = {
      ...(blocked ? { blocked } : {}),
      ...(ads && cmd.ad
        ? {
            linked,
            replacements,
            unlinkedAds: [...missing].slice(0, 100).map(([id, from]) => ({
              id,
              from,
              name: ads.names.get(id) ?? "",
              accountId: adAccount(cmd.ad!.network, cmd.accountId),
            })),
          }
        : {}),
      rows: dates.length,
      from: dates[0] ?? null,
      to: dates.at(-1) ?? null,
      totals,
      problems,
      unmatched: [...unmatched].slice(0, 100),
      conflicts,
    };
    if (cmd.preview) return preview;
    if (blocked) return yield* new StudioError({ code: "invalid", message: blocked });
    if (conflicts || !dates.length)
      return yield* new StudioError({
        code: "invalid",
        message: "Check the file for duplicate records or missing rows.",
      });
    if (parsed.kind === "facts") {
      for (let i = 0; i < parsed.rows.length; i += 100) {
        const rows = parsed.rows.slice(i, i + 100).map((row) => ({ ...row, campaign: c.id }));
        if (Arr.isArrayNonEmpty(rows))
          yield* sql`INSERT OR REPLACE INTO daily_facts ${sql.insert(rows)}`;
      }
    } else {
      const shop = cmd.accountId.trim();
      if (!shop)
        return yield* new StudioError({
          code: "invalid",
          message: "Choose the store account to match orders.",
        });
      const other =
        yield* sql`SELECT 1 FROM store_orders WHERE campaign=${c.id} AND shop<>${shop} LIMIT 1`;
      if (other.length)
        return yield* new StudioError({
          code: "blocked",
          message: "This campaign is already measuring a different store.",
        });
      for (let i = 0; i < parsed.rows.length; i += 100) {
        const rows = parsed.rows
          .slice(i, i + 100)
          .map(({ createdAt: _, paid, canceled, ...row }) => ({
            ...row,
            campaign: c.id,
            shop,
            paid: Number(paid),
            canceled: Number(canceled),
          }));
        if (Arr.isArrayNonEmpty(rows))
          yield* sql`INSERT OR REPLACE INTO store_orders ${sql.insert(rows)}`;
      }
      if (cmd.completeWindow !== undefined) {
        if (parsed.problems.length > 0)
          return yield* new StudioError({
            code: "invalid",
            message: "Correct the order export before marking days complete.",
          });
        const rows = daysIn(cmd.completeWindow).map((day) => ({ campaign: c.id, day }));
        if (Arr.isArrayNonEmpty(rows))
          yield* sql`INSERT OR IGNORE INTO store_coverage ${sql.insert(rows)}`;
      }
    }
    return preview;
  });
  /** What an account says now replaces everything it said before about the same days. */
  const replaceFacts = Effect.fn("Studio.measurement.replaceFacts")(function* (
    campaign: string,
    accountId: string,
    window: StudioWindow,
    facts: ReadonlyArray<DailyFact>,
  ) {
    yield* sql`DELETE FROM daily_facts WHERE campaign=${campaign} AND accountId=${accountId}
     AND day BETWEEN ${window.from} AND ${window.to}`;
    for (let i = 0; i < facts.length; i += 100) {
      const rows = facts.slice(i, i + 100).map((fact) => ({ ...fact, campaign }));
      if (Arr.isArrayNonEmpty(rows))
        yield* sql`INSERT OR REPLACE INTO daily_facts ${sql.insert(rows)}`;
    }
  });
  const replaceOrders = Effect.fn("Studio.measurement.replaceOrders")(function* (
    campaign: string,
    shop: string,
    window: StudioWindow,
    orders: ReadonlyArray<StoreOrder>,
    completeDays: ReadonlyArray<string>,
  ) {
    const other =
      yield* sql`SELECT 1 FROM store_orders WHERE campaign=${campaign} AND shop<>${shop} LIMIT 1`;
    if (other.length)
      return yield* new StudioError({
        code: "blocked",
        message: "This campaign already has orders from a different store.",
      });
    const days = sql`campaign=${campaign} AND day BETWEEN ${window.from} AND ${window.to}`;
    yield* sql`DELETE FROM store_orders WHERE ${days}`;
    yield* sql`DELETE FROM store_coverage WHERE ${days}`;
    for (let i = 0; i < orders.length; i += 100) {
      const rows = orders.slice(i, i + 100).map(({ paid, canceled, ...order }) => ({
        ...order,
        campaign,
        shop,
        paid: Number(paid),
        canceled: Number(canceled),
      }));
      if (Arr.isArrayNonEmpty(rows))
        yield* sql`INSERT OR REPLACE INTO store_orders ${sql.insert(rows)}`;
    }
    const covered = completeDays.map((day) => ({ campaign, day }));
    if (Arr.isArrayNonEmpty(covered))
      yield* sql`INSERT OR IGNORE INTO store_coverage ${sql.insert(covered)}`;
  });
  const replaceVisits = Effect.fn("Studio.measurement.replaceVisits")(function* (
    campaign: string,
    window: StudioWindow,
    visits: ReadonlyArray<StoreVisits>,
  ) {
    const days = sql`campaign=${campaign} AND day BETWEEN ${window.from} AND ${window.to}`;
    yield* sql`DELETE FROM store_visits WHERE ${days}`;
    for (let i = 0; i < visits.length; i += 100) {
      const rows = visits.slice(i, i + 100).map((visit) => ({ ...visit, campaign }));
      if (Arr.isArrayNonEmpty(rows))
        yield* sql`INSERT INTO store_visits ${sql.insert(rows)}
         ON CONFLICT(campaign,day,tag) DO UPDATE SET visits=store_visits.visits+excluded.visits`;
    }
    const covered = daysIn(window).map((day) => ({ campaign, day }));
    if (Arr.isArrayNonEmpty(covered))
      yield* sql`INSERT OR IGNORE INTO visit_coverage ${sql.insert(covered)}`;
  });
  /** Turns a post's views so far into days. What came in between two readings counts as yesterday. */
  const recordViews = Effect.fn("Studio.measurement.recordViews")(function* (
    campaign: string,
    post: Pick<StudioBinding, "accountId" | "externalId" | "effectiveFrom">,
    views: number,
    today: string,
  ) {
    const { accountId, externalId, effectiveFrom: from } = post;
    const [last] = yield* sql<{
      views: number;
      day: string;
    }>`SELECT views,day FROM view_readings WHERE campaign=${campaign} AND externalId=${externalId}`;
    const yesterday = addDays(today, -1);
    const day = !last ? from : last.day === today || yesterday < from ? today : yesterday;
    const oldest = addDays(today, -399);
    const quiet = daysIn({ from: from > oldest ? from : oldest, to: today }).map((at) => ({
      campaign,
      accountId,
      externalId,
      day: at,
      views: 0,
    }));
    for (let i = 0; i < quiet.length; i += 100) {
      const rows = quiet.slice(i, i + 100);
      if (Arr.isArrayNonEmpty(rows))
        yield* sql`INSERT OR IGNORE INTO daily_facts ${sql.insert(rows)}`;
    }
    // Platforms take back views they no longer count. A day that is over never goes below zero.
    yield* sql`UPDATE daily_facts SET views=COALESCE(views,0)+${Math.max(0, views - (last?.views ?? 0))}
     WHERE campaign=${campaign} AND accountId=${accountId} AND externalId=${externalId} AND day=${day}`;
    yield* sql`INSERT OR REPLACE INTO view_readings ${sql.insert({ campaign, externalId, views, day: today })}`;
  });
  return { report, ingest, replaceFacts, replaceOrders, replaceVisits, recordViews };
});

export const changeFinding = Effect.fn("Studio.changeFinding")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { type: "finding.try" | "finding.dismiss" }>,
  snapshot: StudioDraft | null,
): Effect.fn.Return<Change, StudioError> {
  const f = c.findings.find((item) => item.id === cmd.findingId);
  if (!f || f.status !== "open")
    return yield* new StudioError({ code: "stale", message: "This finding is no longer open." });
  const update = (status: StudioFinding["status"]) =>
    c.findings.map((item) => (item.id === f.id ? { ...item, status } : item));
  if (cmd.type === "finding.dismiss")
    return {
      next: { ...c, findings: update("dismissed") },
      id: f.id,
      kind: "finding",
      label: "Dismiss finding",
    };
  if (!currentFinding(c, f))
    return yield* new StudioError({
      code: "stale",
      message: "The goal, placements or data changed. Compare again first.",
    });
  if (f.confidence === "inconclusive")
    return yield* new StudioError({
      code: "blocked",
      message: "Compare again after both releases have enough data on the same dates.",
    });
  const control = c.releases.find((r) => r.id === f.controlReleaseId);
  const version = c.versions.find((v) => v.id === control?.versionId);
  if (!control || !version || !snapshot)
    return yield* new StudioError({
      code: "not_found",
      message: "There is no saved video to start from.",
    });
  if (version.shotMapping === "unverified")
    return yield* new StudioError({
      code: "blocked",
      message: "The returned master needs verified shot timings before a shot-level test.",
    });
  const shot = snapshot.shots.find((s) => s.id === (cmd.shotId ?? snapshot.shots[0]?.id));
  if (!shot)
    return yield* new StudioError({
      code: "not_found",
      message: "Choose a shot from the published control.",
    });
  const draft = {
    ...snapshot,
    parentVersionId: version.id,
    shots: snapshot.shots.map((s) => ({
      ...s,
      locked: s.id !== shot.id,
      ...(s.id === shot.id ? { approval: "none" as const } : {}),
    })),
    test: {
      controlVersionId: version.id,
      controlReleaseId: control.id,
      findingId: f.id,
      hypothesis: cmd.hypothesis?.trim() || f.action,
      variable: shot.name,
    },
  };
  return {
    next: {
      ...c,
      findings: update("used"),
      draft,
      view: { ...c.view, shotId: shot.id, nodeId: null, task: "chat" },
    },
    kind: "finding",
    id: f.id,
    label: "Try a variation of " + shot.name,
  };
});

export const makeFinding = (
  campaign: StudioCampaignView,
  evidence: StudioFinding["evidence"],
  id: string,
  now: string,
  /** The releases a planned test compares. Without them the two best are compared. */
  pair?: ReadonlyArray<string>,
): Change | null => {
  const rows =
    pair === undefined
      ? evidence.rows
      : evidence.rows.filter((row) => row.releaseId !== null && pair.includes(row.releaseId));
  const report = { ...evidence, rows };
  const finding = deriveFinding(report, campaign.draft.primaryMetric) ?? describePair(report);
  if (!finding) return null;
  const compared = campaign.releases.filter(
    (r) => r.id === finding.controlReleaseId || r.id === finding.comparedReleaseId,
  );
  const [first, second] = compared;
  const mismatch =
    first && second && (first.channel !== second.channel || first.accountId !== second.accountId);
  const ended = compared.every((r) => r.status === "ended") && !evidence.settling;
  const entry: StudioFinding = {
    ...finding,
    ...(mismatch
      ? {
          confidence: "inconclusive" as const,
          descriptive: true,
          detail: finding.detail + " Different channels or accounts.",
          action: "Compare cuts in the same account and channel.",
        }
      : ended && finding.confidence === "inconclusive"
        ? { action: "No conclusion. Run both cuts together with more exposure." }
        : {}),
    metric: campaign.draft.primaryMetric,
    scope: findingScope(campaign, [finding.controlReleaseId, finding.comparedReleaseId]),
    id,
    campaignId: campaign.id,
    createdAt: now,
    evidence,
    status: "open",
  };
  const arms = (item: Pick<StudioFinding, "controlReleaseId" | "comparedReleaseId">) =>
    [item.controlReleaseId, item.comparedReleaseId].toSorted().join("/");
  // A newer comparison of the same two releases is the one to act on. The older evidence stays.
  const earlier = campaign.findings.map((item) =>
    item.status === "open" && arms(item) === arms(entry)
      ? { ...item, status: "dismissed" as const }
      : item,
  );
  return {
    next: { ...campaign, findings: [...earlier, entry] },
    kind: "finding",
    id,
    label: finding.headline,
  };
};
