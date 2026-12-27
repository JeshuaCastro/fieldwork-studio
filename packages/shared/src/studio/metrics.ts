import type {
  StudioFinding,
  StudioCampaignView,
  StudioRelease,
  StudioReport,
  StudioReportRow,
  StudioWindow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { isAdNetwork, factAccount, isNetworkAccount } from "./adReports.ts";

/** One day of one ad or post, as the platform reported it. Null is unknown, never zero. */
export interface DailyFact {
  readonly accountId: string;
  readonly externalId: string;
  readonly day: string;
  readonly spendCents: number | null;
  readonly impressions: number | null;
  readonly threeSecondPlays: number | null;
  readonly outboundClicks: number | null;
  readonly purchases: number | null;
  readonly nativeClicks?: number | null;
  readonly twoSecondPlays?: number | null;
  readonly purchaseValueCents?: number | null;
  readonly reach: number | null;
  readonly views: number | null;
}

export interface OrderFact {
  readonly day: string;
  readonly tag: string | null;
  /** Seconds from the last tagged visit to the order; null when there was none. */
  readonly visitAgeSeconds: number | null;
  readonly paid: boolean;
  readonly canceled: boolean;
  readonly netCents: number;
}

const DAY_MS = 86_400_000;
const CLICK_WINDOW_SECONDS = 86_400;
/** One-day click plus a day for late reporting. */
const SETTLING_DAYS = 2;
const PLATFORM_DEFINITION = "Platform purchases, 1-day click, by conversion date";

export const addDays = (day: string, count: number): string =>
  DateTime.formatIsoDateUtc(DateTime.makeUnsafe(Date.parse(`${day}T00:00:00Z`) + count * DAY_MS));

export const daysIn = ({ from, to }: StudioWindow): ReadonlyArray<string> => {
  const days: Array<string> = [];
  for (let day = from; day <= to && days.length < 400; day = addDays(day, 1)) days.push(day);
  return days;
};

/** A launch comparison begins with the first bound day, never the first day that had data. */
export const matchedWindow = (
  a: StudioRelease,
  b: StudioRelease,
  through: string,
): StudioWindow | null => {
  const starts = [a, b].map(
    (r) => r.bindings.map((binding) => binding.effectiveFrom).toSorted()[0],
  );
  const [first, second] = starts;
  if (!first || !second || first > through || second > through || a.id === b.id) return null;
  const from = first < second ? first : second;
  if (addDays(from, 399) < through) return null;
  return { from, to: through, match: [a.id, b.id] };
};

const liveOn = (release: StudioRelease, day: string) =>
  release.bindings.some(
    (b) => b.effectiveFrom <= day && (b.effectiveTo === null || day <= b.effectiveTo),
  );

/** Prefer common dates. Sequential launches are useful only as descriptive context. */
export const comparisonWindow = (
  a: StudioRelease,
  b: StudioRelease,
  through: string,
): StudioWindow | null => {
  if (a.id === b.id) return null;
  const days = daysIn({ from: addDays(through, -399), to: through });
  const first = days.find((day) => liveOn(a, day) && liveOn(b, day));
  return first
    ? { from: first, to: through, match: [a.id, b.id], concurrent: true }
    : matchedWindow(a, b, through);
};

type Measurement = Pick<
  StudioCampaignView,
  "draft" | "imports" | "releases" | "client" | "goalSince"
>;

export const findingScope = (campaign: Measurement, ids: ReadonlyArray<string | null>) =>
  JSON.stringify([
    campaign.client.currency,
    campaign.client.timezone,
    campaign.goalSince,
    campaign.imports.at(-1)?.id,
    campaign.releases
      .filter((r) => ids.includes(r.id))
      .map((r) => [
        r.id,
        r.versionId,
        r.channel,
        r.accountId,
        r.bindings.map((b) => [
          b.accountId,
          b.externalId,
          b.creativeId,
          b.effectiveFrom,
          b.effectiveTo,
        ]),
      ]),
  ]);

export const currentFinding = (campaign: Measurement, finding: StudioFinding) =>
  finding.metric === campaign.draft.primaryMetric &&
  finding.scope === findingScope(campaign, [finding.controlReleaseId, finding.comparedReleaseId]);

const ratio = (top: number | null, bottom: number | null) =>
  top === null || bottom === null || bottom === 0 ? null : top / bottom;

type Measure = Exclude<keyof DailyFact, "accountId" | "externalId" | "day">;

/** One missing day makes the sum unknown. */
const sum = (facts: ReadonlyArray<DailyFact>, measure: Measure, expected: number) => {
  if (expected === 0 || facts.length < expected) return null;
  let total = 0;
  for (const fact of facts) {
    const value = fact[measure];
    if (value == null) return null;
    total += value;
  }
  return measure === "purchases" ? Number(total.toFixed(6)) : total;
};

const withRatios = (
  row: Omit<StudioReportRow, "hold" | "outboundCtr" | "platformCpaCents" | "storeCpaCents">,
): StudioReportRow => ({
  ...row,
  hold: ratio(row.threeSecondPlays, row.impressions),
  outboundCtr: ratio(row.outboundClicks, row.impressions),
  platformCpaCents: ratio(row.spendCents, row.platformPurchases),
  storeCpaCents: ratio(row.spendCents, row.storeOrders),
});

const eligible = (order: OrderFact) => order.paid && !order.canceled;
const matches = (order: OrderFact, tag: string) =>
  order.tag === tag &&
  order.visitAgeSeconds !== null &&
  order.visitAgeSeconds >= 0 &&
  order.visitAgeSeconds <= CLICK_WINDOW_SECONDS;

export const buildReport = (input: {
  readonly campaignId: string;
  readonly window: StudioWindow;
  readonly today: string;
  readonly currency: string;
  readonly timezone: string;
  readonly releases: ReadonlyArray<StudioRelease>;
  readonly posters: ReadonlyMap<string, string | null>;
  readonly facts: ReadonlyArray<DailyFact>;
  readonly orders: ReadonlyArray<OrderFact>;
  /** What the store counted itself, and the days it answered for. */
  readonly visits?: {
    readonly days: ReadonlySet<string>;
    readonly rows: ReadonlyArray<{ day: string; tag: string; visits: number }>;
  };
  /** Days for which store orders are known to be complete, or null when none were read. */
  readonly orderCoverage: StudioWindow | null;
  readonly refreshedAt: string | null;
  readonly simulated: boolean;
}): StudioReport => {
  const days = daysIn(input.window);
  const inWindow = new Set(days);
  const facts = input.facts.filter((fact) => inWindow.has(fact.day));
  const orders = input.orders.filter((order) => inWindow.has(order.day));
  const { visits } = input;
  const caveats: Array<string> = [];

  const claim = (fact: Pick<DailyFact, "accountId" | "externalId" | "day">) =>
    input.releases.filter((release) =>
      release.bindings.some(
        (binding) =>
          binding.externalId === fact.externalId &&
          ((binding.accountId === "" && !isNetworkAccount(fact.accountId)) ||
            factAccount(release.channel, binding.accountId) === fact.accountId) &&
          binding.effectiveFrom <= fact.day &&
          (binding.effectiveTo === null || fact.day <= binding.effectiveTo),
      ),
    );
  const byRelease = new Map<string, Array<DailyFact>>();
  let unboundSpendCents = 0;
  const mixed = new Set<string>();
  for (const fact of facts) {
    const owners = claim(fact);
    const owner = owners[0];
    if (owner === undefined || owners.length > 1) {
      unboundSpendCents += fact.spendCents ?? 0;
      if (owners.length > 1) mixed.add(fact.day);
      continue;
    }
    const list = byRelease.get(owner.id) ?? [];
    list.push(fact);
    byRelease.set(owner.id, list);
  }
  if (mixed.size > 0) {
    caveats.push(
      `Two releases claim the same ad on ${[...mixed].toSorted().join(", ")}. Those days are left out.`,
    );
  }

  const storeKnown =
    input.orderCoverage !== null &&
    input.orderCoverage.from <= input.window.from &&
    input.orderCoverage.to >= input.window.to;
  if (!storeKnown) caveats.push("Store orders are not loaded for the whole window.");

  const pair = input.window.match;
  const common =
    pair && input.window.concurrent
      ? days.filter((day) =>
          pair.every((id) => {
            const release = input.releases.find((r) => r.id === id);
            return release && liveOn(release, day);
          }),
        )
      : null;
  const boundDays = (release: StudioRelease) =>
    common ?? days.filter((day) => liveOn(release, day));
  const reported = input.releases.filter(
    (release) => (!pair || pair.includes(release.id)) && boundDays(release).length > 0,
  );
  const matched = pair
    ? Math.min(days.length, ...reported.map((r) => boundDays(r).length))
    : days.length;
  const activeDays = (release: StudioRelease) => boundDays(release).slice(0, matched);
  const included = new Map(reported.map((r) => [r.id, new Set(activeDays(r))]));
  if (pair) {
    caveats.push(
      common
        ? "Only days both posts were live are compared."
        : "Matched by age. Calendar totals can include additional days or placements.",
    );
    if (reported.length === 2) {
      for (const r of reported) {
        const dates = activeDays(r);
        caveats.push(r.name + " · " + dates[0] + " – " + dates.at(-1));
      }
    }
  }
  const eligibleForRelease = (order: OrderFact, release: StudioRelease) =>
    eligible(order) &&
    matches(order, release.tag) &&
    included.get(release.id)?.has(order.day) === true &&
    release.bindings.some(
      (b) => b.effectiveFrom <= order.day && (b.effectiveTo === null || order.day <= b.effectiveTo),
    );
  const rows = reported.map((release) => {
    const own = (byRelease.get(release.id) ?? []).filter((f) =>
      included.get(release.id)?.has(f.day),
    );
    const expected = activeDays(release).length;
    const complete = new Set(own.map((row) => row.day)).size === expected ? own : [];
    const reportedDays = new Set(own.map((fact) => fact.day)).size;
    if (reportedDays < expected) {
      caveats.push(
        `${release.name} is missing ${expected - reportedDays} of ${expected} days, so its totals are unknown.`,
      );
    }
    const matched = orders.filter((order) => eligibleForRelease(order, release));
    return withRatios({
      releaseId: release.id,
      tag: release.tag,
      name: release.name,
      versionId: release.versionId,
      posterAssetId: input.posters.get(release.versionId) ?? null,
      spendCents: sum(complete, "spendCents", expected),
      impressions: sum(complete, "impressions", expected),
      threeSecondPlays: sum(complete, "threeSecondPlays", expected),
      outboundClicks: sum(complete, "outboundClicks", expected),
      platformPurchases: sum(complete, "purchases", expected),
      ...(isAdNetwork(release.channel)
        ? {
            ad: {
              network: release.channel,
              clicks: sum(complete, "nativeClicks", expected),
              twoSecondPlays: sum(complete, "twoSecondPlays", expected),
              purchaseValueCents: sum(complete, "purchaseValueCents", expected),
            },
          }
        : {}),
      storeOrders: storeKnown ? matched.length : null,
      storeNetCents: storeKnown
        ? matched.reduce((total, order) => total + order.netCents, 0)
        : null,
      reach: null,
      views: sum(complete, "views", expected),
      ...(visits
        ? {
            storeVisits: activeDays(release).every((day) => visits.days.has(day))
              ? visits.rows
                  .filter(
                    (row) =>
                      row.tag === release.tag && included.get(release.id)?.has(row.day) === true,
                  )
                  .reduce((total, row) => total + row.visits, 0)
              : null,
          }
        : {}),
      completeDays: reportedDays,
    });
  });
  if (rows.some((row) => row.completeDays !== rows[0]?.completeDays)) {
    caveats.push("These releases ran for different numbers of days.");
  }

  const totalOf = (measure: keyof StudioReportRow): number | null => {
    let total = 0;
    for (const row of rows) {
      const value = row[measure];
      if (typeof value !== "number") return null;
      total += value;
    }
    return rows.length === 0 ? null : total;
  };
  const native = reported.some((release) => isAdNetwork(release.channel));
  const mixedChannels = native && new Set(reported.map((release) => release.channel)).size > 1;
  if (mixedChannels)
    caveats.push(
      "Purchase attribution and views differ across platforms. Their totals are kept separate.",
    );
  const total = withRatios({
    releaseId: null,
    tag: null,
    name: "All releases",
    versionId: null,
    posterAssetId: null,
    spendCents: totalOf("spendCents"),
    impressions: totalOf("impressions"),
    threeSecondPlays: totalOf("threeSecondPlays"),
    outboundClicks: totalOf("outboundClicks"),
    platformPurchases: mixedChannels ? null : totalOf("platformPurchases"),
    storeOrders: totalOf("storeOrders"),
    storeNetCents: totalOf("storeNetCents"),
    // People reached by two ads cannot be added together.
    reach: null,
    views: mixedChannels ? null : totalOf("views"),
    completeDays: rows.reduce((least, row) => Math.min(least, row.completeDays), days.length),
  });

  const eligibleOrders = orders.filter(
    (order) =>
      eligible(order) && (!pair || reported.some((r) => included.get(r.id)?.has(order.day))),
  );
  const matchedOrders = eligibleOrders.filter((order) =>
    reported.some((release) => eligibleForRelease(order, release)),
  ).length;
  const latest = pair ? reported.flatMap(activeDays).toSorted().at(-1) : input.window.to;
  const settling = latest !== undefined && latest > addDays(input.today, -SETTLING_DAYS);
  if (settling) caveats.push("The latest days can still change as late purchases arrive.");
  if (unboundSpendCents > 0) {
    caveats.push("Some ad spend is not linked to a release. It is left out of comparisons.");
  }

  return {
    campaignId: input.campaignId,
    window: input.window,
    expectedDays: matched,
    currency: input.currency,
    timezone: input.timezone,
    definition: native
      ? "Ad purchases and values follow each export’s attribution settings. Store orders are counted separately."
      : PLATFORM_DEFINITION,
    rows,
    total,
    daily: reported.flatMap((release) =>
      activeDays(release).map((day) => {
        const own = (byRelease.get(release.id) ?? []).filter((fact) => fact.day === day);
        const impressions = sum(own, "impressions", 1);
        return {
          day,
          releaseId: release.id,
          spendCents: sum(own, "spendCents", 1),
          platformPurchases: sum(own, "purchases", 1),
          storeOrders: storeKnown
            ? orders.filter(
                (order) => order.day === day && eligible(order) && matches(order, release.tag),
              ).length
            : null,
          hold: ratio(sum(own, "threeSecondPlays", 1), impressions),
          outboundCtr: ratio(sum(own, "outboundClicks", 1), impressions),
        };
      }),
    ),
    eligibleOrders: eligibleOrders.length,
    matchedOrders,
    unmatchedOrders: eligibleOrders.length - matchedOrders,
    unboundSpendCents,
    refreshedAt: input.refreshedAt,
    settling,
    caveats,
    simulated: input.simulated,
  };
};

export const formatMoney = (cents: number | null, currency: string): string =>
  cents === null
    ? "Unknown"
    : new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);

export const formatPercent = (value: number | null): string =>
  value === null ? "Unknown" : `${(value * 100).toFixed(value < 0.1 ? 1 : 0)}%`;

/** Fewer purchases than this in an arm is too thin to call either way. */
export const THIN_SAMPLE = 25;

/** How far apart two rates must be. The best two of many differ by luck more often, so more posts ask for more. */
export const spreadFor = (posts: number) => {
  const pairs = Math.max(1, (posts * (posts - 1)) / 2);
  const t = Math.sqrt(-2 * Math.log(0.05 / pairs));
  return t - (2.30753 + 0.27061 * t) / (1 + 0.99229 * t + 0.04481 * t * t);
};

type FindingDraft = Pick<
  StudioFinding,
  | "descriptive"
  | "headline"
  | "detail"
  | "action"
  | "confidence"
  | "controlReleaseId"
  | "comparedReleaseId"
>;

/** A paired report can close a checkpoint without fabricating a result for the goal. */
export function describePair(report: StudioReport): FindingDraft | null {
  if (!report.window.match || report.rows.length !== 2) return null;
  const [a, b] = report.rows;
  if (!a?.releaseId || !b?.releaseId) return null;
  const dates = (id: string) => report.daily.filter((d) => d.releaseId === id).map((d) => d.day);
  const left = new Set(dates(a.releaseId));
  const together = dates(b.releaseId).some((day) => left.has(day));
  const views = a.views !== null && b.views !== null;
  if (together && !views) return null;
  return {
    descriptive: true,
    confidence: "inconclusive",
    controlReleaseId: a.releaseId,
    comparedReleaseId: b.releaseId,
    headline: views
      ? `Views · ${a.name} ${a.views} vs ${b.name} ${b.views}.`
      : "These posts did not run together.",
    detail: together
      ? "Views describe delivery only. They do not establish a winner for the campaign goal."
      : "Nonconcurrent launch days. These results are context only.",
    action: together
      ? "Review the clips and their tracked visits before deciding what to change."
      : "Run both cuts together for a controlled comparison.",
  };
}

/** One observation and one next step. States what was measured, never why it happened. */
export const deriveFinding = (
  report: StudioReport,
  metric: "purchases" | "outbound_ctr" | "hold" | "reach" | "leads",
): FindingDraft | null => {
  // Lead events and deduplicated audience reach cannot be inferred from purchase or view counts.
  if (metric === "leads" || metric === "reach") return null;
  const measure = (row: StudioReportRow): number | null =>
    metric === "hold"
      ? row.hold
      : metric === "outbound_ctr"
        ? row.outboundCtr
        : row.platformCpaCents;
  const lowerIsBetter = metric === "purchases";
  const ranked = report.rows
    .filter((row) => measure(row) !== null)
    .toSorted((a, b) => {
      const difference = (measure(a) ?? 0) - (measure(b) ?? 0);
      return lowerIsBetter ? difference : -difference;
    });
  const best = ranked[0];
  const next = ranked[1];
  if (best === undefined || next === undefined) return null;
  if (measure(best) === measure(next)) return null;
  const money = (cents: number | null) => formatMoney(cents, report.currency);
  const events = (row: StudioReportRow) =>
    (metric === "hold"
      ? row.threeSecondPlays
      : metric === "outbound_ctr"
        ? row.outboundClicks
        : row.platformPurchases) ?? 0;
  const thin = [best, next].some(
    (row) =>
      events(row) < THIN_SAMPLE ||
      (lowerIsBetter
        ? (row.spendCents ?? 0) <= 0
        : (row.impressions ?? 0) < 500 || events(row) > (row.impressions ?? 0)),
  );
  // Screen for noise on a log rate ratio. Spend is exposure for purchase counts;
  // click and hold rates use impressions. This is a directional guard, not a causal test.
  const variance = (row: StudioReportRow) =>
    1 / events(row) - (lowerIsBetter ? 0 : 1 / (row.impressions ?? 0));
  const first = measure(best) ?? 0;
  const second = measure(next) ?? 0;
  const marginal =
    !thin &&
    (Math.abs(first - second) < 0.1 * Math.max(first, second) ||
      Math.abs(Math.log(first / second)) <
        spreadFor(ranked.length) * Math.sqrt(variance(best) + variance(next)));
  const [byStore, runnerUp] = [best, next]
    .filter((row) => row.storeCpaCents !== null)
    .toSorted((a, b) => (a.storeCpaCents ?? 0) - (b.storeCpaCents ?? 0));
  const independent =
    byStore !== undefined &&
    runnerUp !== undefined &&
    byStore.storeCpaCents !== runnerUp.storeCpaCents;
  const agrees = independent && byStore?.releaseId === best.releaseId;
  const liveDays = (id: string | null) =>
    report.daily
      .filter((d) => d.releaseId === id)
      .map((d) => d.day)
      .join(",");
  const sameDays = liveDays(best.releaseId) === liveDays(next.releaseId);
  const confidence =
    thin || marginal || report.settling || !sameDays
      ? "inconclusive"
      : lowerIsBetter &&
          agrees &&
          Math.min(best.storeOrders ?? 0, next.storeOrders ?? 0) >= THIN_SAMPLE
        ? "consistent"
        : "directional";
  const headline = lowerIsBetter
    ? `${best.name} cost ${money(best.platformCpaCents)} per purchase. ${next.name} cost ${money(next.platformCpaCents)}.`
    : `${metric === "hold" ? "Three-second hold" : "Outbound click rate"} · ${best.name} ${formatPercent(first)} vs ${next.name} ${formatPercent(second)}.`;
  const holder = [best, next]
    .filter((row) => row.hold !== null)
    .toSorted((a, b) => (b.hold ?? 0) - (a.hold ?? 0))[0];
  const detail = [
    lowerIsBetter && independent && byStore !== undefined
      ? agrees
        ? `Matched store orders point the same way, at ${money(best.storeCpaCents)} each.`
        : `Matched store orders favor ${byStore.name}, at ${money(byStore.storeCpaCents)} each.`
      : "",
    lowerIsBetter &&
    holder !== undefined &&
    holder.releaseId !== best.releaseId &&
    best.hold !== null &&
    (holder.hold ?? 0) > best.hold
      ? `${holder.name} held more viewers at three seconds, ${formatPercent(holder.hold)} against ${formatPercent(best.hold)}.`
      : "",
    thin ? "Too few observations to guide a change." : "",
    marginal ? "The observed gap is too small relative to the sample." : "",
    !sameDays ? "Nonconcurrent runs. Timing, audience and placement may differ." : "",
    report.settling ? "The attribution window is still open." : "",
  ]
    .filter((part) => part !== "")
    .join(" ");
  return {
    headline,
    detail,
    ...(!sameDays ? { descriptive: true } : {}),
    action: !sameDays
      ? "Use this as context only. Run both cuts together for a controlled comparison."
      : confidence === "inconclusive"
        ? "Let it run longer before changing the control."
        : `Keep ${best.name} as the control and try a new opening.`,
    confidence,
    controlReleaseId: best.releaseId,
    comparedReleaseId: next.releaseId,
  };
};
