import {
  StudioError,
  type StudioCampaignView,
  type StudioCommand,
  type StudioShop,
  type StudioSource,
  type StudioWindow,
} from "@t3tools/contracts";
import { accountKey } from "@t3tools/shared/studio/csv";
import {
  addDays,
  daysIn,
  comparisonWindow,
  findingScope,
  type DailyFact,
} from "@t3tools/shared/studio/metrics";
import { prioritiesOf } from "@t3tools/shared/studio/priorities";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { HttpClient } from "effect/http";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import {
  createPausedAd,
  readMetaAccount,
  readMetaChoices,
  readMetaDays,
} from "./accounts/metaAds.ts";
import { readShopVisits } from "./accounts/shopifyFiles.ts";
import { isShopDomain, readShop, readShopOrders } from "./accounts/shopify.ts";
import { makeCampaignWriter, storage } from "./campaignWriter.ts";
import { localDay, makeFinding } from "./measurement.ts";
import { findStudioMedia } from "./mediaFiles.ts";
import type { ProviderError } from "./providers/mcp.ts";
import { changeRelease } from "./releases.ts";
import { result, type StudioStore } from "./StudioStore.ts";

type SourceCommand = Extract<StudioCommand, { type: `source.${string}` }>;
type PublishCommand = Extract<StudioCommand, { type: "release.publish" }>;

/** Late purchases and refunds keep changing recent days, so every sync reads them again. */
const ROLLING_DAYS = 28;
const SYNC_EVERY_MS = Duration.toMillis("20 hours");
const blocked = (message: string) => new StudioError({ code: "blocked", message });

export interface SourceEndpoints {
  readonly meta: string;
  /** Where a shop's API answers. Tests point it at this machine. */
  readonly shop: (domain: string) => string;
}

/** The client's own ad account and store: reading results, and leaving a paused ad for review. */
export const makeSources = Effect.fn("Studio.makeSources")(function* (
  db: StudioStore,
  endpoints: SourceEndpoints,
  publish: Effect.Effect<unknown>,
  /** A store connected under Store reads its orders with the same credentials. */
  stores: {
    readonly tokenFor: (
      clientId: string,
      domain: string,
    ) => Effect.Effect<string | null, StudioError>;
    readonly list: () => Effect.Effect<ReadonlyArray<StudioShop>, StudioError>;
  },
  metaToken: (clientId: string, channelId: string) => Effect.Effect<string, StudioError>,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const media = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const publishing = yield* FiberMap.make<string>();

  const secretName = (id: string) => `fieldwork-source-${id}`;
  const asStudioError = (error: ProviderError) =>
    new StudioError({
      code: error.reason === "signed_out" ? "blocked" : "unavailable",
      message: error.message,
    });
  const { commit, campaignOf, patchRelease } = makeCampaignWriter(db, publish);
  const patchSource = (campaignId: string, sourceId: string, patch: Partial<StudioSource>) =>
    commit(campaignId, (c) =>
      Effect.succeed({
        next: {
          ...c,
          sources: c.sources.map((s) => (s.id === sourceId ? { ...s, ...patch } : s)),
        },
        label: "Update account",
        quiet: true,
      }),
    );
  const tokenOf = Effect.fn("Studio.sourceToken")(function* (source: StudioSource) {
    const saved = yield* secrets
      .get(secretName(source.id))
      .pipe(Effect.mapError(() => blocked("The saved token could not be read. Add it again.")));
    if (Option.isNone(saved)) {
      const shared =
        source.kind === "shopify"
          ? yield* stores.tokenFor(source.clientId, source.accountId)
          : null;
      if (shared !== null) return Redacted.make(shared);
      return yield* blocked(`Add an access token for ${source.name}.`);
    }
    return Redacted.make(new TextDecoder().decode(saved.value));
  });

  /** Until results arrive, the client takes the currency and days of the first account it reads. */
  const adoptUnits = Effect.fn("Studio.adoptAccountUnits")(function* (
    c: StudioCampaignView,
    source: StudioSource,
  ) {
    const used =
      c.sources.some((s) => s.lastSyncAt !== null) ||
      (yield* db.allCampaigns().pipe(storage)).some(
        (other) => other.client.id === c.client.id && other.imports.length > 0,
      );
    if (used) return c;
    const token = Redacted.value(yield* tokenOf(source));
    const units =
      source.kind === "meta_ads"
        ? yield* readMetaAccount({
            api: endpoints.meta,
            token,
            accountId: source.accountId,
          }).pipe(
            Effect.map((a) => ({ currency: a.currency, timezone: a.timezone_name })),
            Effect.mapError(asStudioError),
          )
        : yield* readShop({ origin: endpoints.shop(source.accountId), token }).pipe(
            Effect.map((shop) => ({ currency: shop.currency, timezone: c.client.timezone })),
            Effect.mapError(asStudioError),
          );
    if (units.currency === c.client.currency && units.timezone === c.client.timezone) return c;
    yield* db
      .execute({ type: "client.save", clientId: c.client.id, name: c.client.name, ...units })
      .pipe(storage);
    return yield* campaignOf(c.id);
  });

  const readSource = Effect.fn("Studio.readSource")(function* (
    c: StudioCampaignView,
    source: StudioSource,
    window: StudioWindow,
  ) {
    const token = Redacted.value(yield* tokenOf(source));
    const { currency, timezone } = c.client;
    if (source.kind === "meta_ads") {
      const access = { api: endpoints.meta, token, accountId: source.accountId };
      const account = yield* readMetaAccount(access).pipe(Effect.mapError(asStudioError));
      // Meta cuts its days in the account's own time zone, and they cannot be recut afterwards.
      if (account.currency !== currency || account.timezone_name !== timezone)
        return yield* blocked(
          `This ad account reports in ${account.currency} and ${account.timezone_name}. ${c.client.name} is set to ${currency} and ${timezone}. Change the client to match.`,
        );
      const facts = yield* readMetaDays(access, window, source.purchaseAction).pipe(
        Effect.mapError(asStudioError),
      );
      return { type: "facts" as const, facts };
    }
    const access = { origin: endpoints.shop(source.accountId), token };
    const shop = yield* readShop(access).pipe(Effect.mapError(asStudioError));
    if (shop.currency !== currency)
      return yield* blocked(
        `This store sells in ${shop.currency}. ${c.client.name} is set to ${currency}.`,
      );
    const now = DateTime.formatIso(yield* DateTime.now);
    if (!shop.allOrders && window.from < addDays(localDay(now, timezone), -59))
      return yield* blocked(
        "This token only sees the last 60 days of orders. Choose a later start or allow read_all_orders.",
      );
    const { orders, pendingDays } = yield* readShopOrders(access, window, (when) =>
      localDay(when, timezone),
    ).pipe(Effect.mapError(asStudioError));
    // Visits need another permission. Without it the sales still count, and visits stay unknown.
    const visits = yield* readShopVisits(access, window).pipe(Effect.orElseSucceed(() => null));
    return { type: "orders" as const, orders, pendingDays, visits };
  });

  /** An ad with no row for a day it was live delivered nothing that day; Meta leaves the row out. */
  const withQuietDays = (
    c: StudioCampaignView,
    facts: ReadonlyArray<DailyFact>,
    window: StudioWindow,
    today: string,
  ) => {
    const known = new Set(facts.map((fact) => fact.externalId));
    const reported = new Set(facts.map((fact) => fact.externalId + "/" + fact.day));
    const account = facts[0]?.accountId;
    const quiet = c.releases.flatMap((release) =>
      release.bindings.flatMap((b) =>
        account === undefined || accountKey(b.accountId) !== account || !known.has(b.externalId)
          ? []
          : daysIn(window)
              .filter(
                (day) =>
                  day < today &&
                  day >= b.effectiveFrom &&
                  (b.effectiveTo === null || day <= b.effectiveTo) &&
                  !reported.has(b.externalId + "/" + day),
              )
              .map((day): DailyFact => ({
                accountId: account,
                externalId: b.externalId,
                day,
                spendCents: 0,
                impressions: 0,
                threeSecondPlays: 0,
                outboundClicks: 0,
                purchases: 0,
                reach: 0,
                views: null,
              })),
      ),
    );
    return [...facts, ...quiet];
  };

  const sync = Effect.fn("Studio.syncSource")(function* (
    campaignId: string,
    sourceId: string,
    window: StudioWindow,
    cmd?: SourceCommand,
  ) {
    const saved = yield* campaignOf(campaignId);
    const source = saved.sources.find((item) => item.id === sourceId);
    if (!source)
      return yield* new StudioError({ code: "not_found", message: "This account was removed." });
    const refused = <A, R>(attempt: Effect.Effect<A, StudioError, R>) =>
      attempt.pipe(
        Effect.tapError((error) =>
          patchSource(campaignId, sourceId, {
            status: error.code === "blocked" ? "needs_token" : "failed",
            statusDetail: error.message,
          }).pipe(Effect.ignore),
        ),
      );
    const c = yield* adoptUnits(saved, source).pipe(refused);
    const today = localDay(DateTime.formatIso(yield* DateTime.now), c.client.timezone);
    const period = { from: window.from, to: window.to < today ? window.to : today };
    if (!(period.from <= period.to) || daysIn(period).at(-1) !== period.to)
      return yield* new StudioError({
        code: "invalid",
        message: "Choose a period of up to 400 days that has started.",
      });
    yield* patchSource(campaignId, sourceId, { status: "syncing", statusDetail: null });
    const read = yield* readSource(c, source, period).pipe(
      refused,
      Effect.onInterrupt(() =>
        patchSource(campaignId, sourceId, { status: "ready" }).pipe(Effect.ignore),
      ),
    );
    const id = yield* random.uuidV4();
    return yield* commit(
      campaignId,
      Effect.fnUntraced(function* (latest, now) {
        let summary: string;
        let detail: string | null = null;
        let rows: number;
        if (read.type === "facts") {
          const elsewhere = yield* db.boundElsewhere(latest).pipe(storage);
          const facts = withQuietDays(latest, read.facts, period, today).filter(
            (fact) => !elsewhere.has(fact.externalId),
          );
          yield* db.measurement
            .replaceFacts(latest.id, source.accountId, period, facts)
            .pipe(storage);
          rows = facts.length;
          summary = `Read ${rows} ad days from ${source.name}`;
        } else {
          const complete = daysIn(period).filter(
            (day) => day < today && !read.pendingDays.has(day),
          );
          yield* db.measurement
            .replaceOrders(latest.id, source.accountId, period, read.orders, complete)
            .pipe(storage);
          if (read.visits)
            yield* db.measurement.replaceVisits(latest.id, period, read.visits).pipe(storage);
          rows = read.orders.length;
          summary = `Read ${rows} orders from ${source.name}`;
          if (read.pendingDays.size > 0)
            detail =
              "Shopify is still matching visits for " +
              [...read.pendingDays].toSorted().join(", ") +
              ".";
        }
        return {
          next: {
            ...latest,
            sources: latest.sources.map((item) =>
              item.id === sourceId
                ? { ...item, status: "ready" as const, statusDetail: detail, lastSyncAt: now }
                : item,
            ),
            imports: [
              ...latest.imports.slice(-49),
              {
                id,
                clientId: latest.client.id,
                kind: "api" as const,
                name: source.name,
                at: now,
                rows,
                summary,
              },
            ],
          },
          id,
          kind: "import" as const,
          label: summary,
        };
      }),
      cmd,
    );
  });

  const execute = Effect.fn("Studio.sources.execute")(function* (cmd: SourceCommand) {
    if (cmd.type === "source.choices") {
      const token =
        cmd.token?.trim() || (cmd.channelId ? yield* metaToken(cmd.clientId, cmd.channelId) : null);
      if (!token) return yield* blocked("Add an access token first.");
      const account = accountKey((cmd.accountId ?? "").toLowerCase());
      const metaChoices = yield* readMetaChoices(
        { api: endpoints.meta, token },
        /^\d+$/u.test(account) ? account : undefined,
      ).pipe(Effect.provideService(HttpClient.HttpClient, http), Effect.mapError(asStudioError));
      return { ...result("Meta accounts", null, null), metaChoices };
    }
    const c = yield* campaignOf(cmd.campaignId);
    if (c.client.demo)
      return yield* blocked(
        "The example has its own results. Connect accounts in a real campaign.",
      );
    if (cmd.type === "source.sync") return yield* sync(c.id, cmd.sourceId, cmd.window, cmd);
    if (cmd.type === "source.remove") {
      const saved = yield* commit(
        c.id,
        (latest) =>
          Effect.succeed({
            next: { ...latest, sources: latest.sources.filter((s) => s.id !== cmd.sourceId) },
            label: "Disconnect results account",
          }),
        cmd,
      );
      yield* secrets
        .remove(secretName(cmd.sourceId))
        .pipe(
          Effect.mapError(() =>
            blocked("The account is gone, but its token could not be deleted."),
          ),
        );
      return saved;
    }
    const previous = c.sources.find((s) => s.id === cmd.sourceId);
    if (cmd.sourceId !== undefined && !previous)
      return yield* new StudioError({ code: "not_found", message: "This account was removed." });
    const accountId = accountKey(cmd.accountId.toLowerCase());
    if (cmd.kind === "shopify" ? !isShopDomain(accountId) : !/^\d+$/u.test(accountId))
      return yield* new StudioError({
        code: "invalid",
        message:
          cmd.kind === "shopify"
            ? "Enter the store's myshopify.com address."
            : "Enter the ad account's number.",
      });
    if (
      c.sources.some(
        (s) => s.id !== cmd.sourceId && s.kind === cmd.kind && s.accountId === accountId,
      )
    )
      return yield* new StudioError({
        code: "invalid",
        message: "This account is already connected for this client.",
      });
    const id = cmd.sourceId ?? (yield* random.uuidV4());
    const token =
      cmd.token?.trim() ||
      (cmd.kind === "meta_ads" && cmd.channelId
        ? yield* metaToken(c.client.id, cmd.channelId)
        : "");
    // A token belongs to the account it was entered for, not to whichever one is named later.
    const moved = previous !== undefined && previous.accountId !== accountId;
    const failed = Effect.mapError(() =>
      blocked("The token could not be stored. Nothing changed."),
    );
    if (token !== "")
      yield* secrets.set(secretName(id), new TextEncoder().encode(token)).pipe(failed);
    else if (moved) yield* secrets.remove(secretName(id)).pipe(failed);
    const hasToken =
      token !== "" ||
      (!moved && previous?.hasToken === true) ||
      (cmd.kind === "shopify" && (yield* stores.tokenFor(c.client.id, accountId)) !== null);
    const source: StudioSource = {
      id,
      clientId: c.client.id,
      kind: cmd.kind,
      name: cmd.name,
      accountId,
      purchaseAction: cmd.purchaseAction,
      pageId: cmd.pageId?.trim() || null,
      adSetId: cmd.adSetId?.trim() || null,
      hasToken,
      status: hasToken ? "ready" : "needs_token",
      statusDetail: null,
      lastSyncAt: moved ? null : (previous?.lastSyncAt ?? null),
    };
    return yield* commit(
      c.id,
      (latest) =>
        Effect.succeed({
          next: { ...latest, sources: [...latest.sources.filter((s) => s.id !== id), source] },
          id,
          label: "Save " + source.name,
        }),
      cmd,
    );
  });

  /** Writes the attempt down first. The upload runs on, and nothing is ever tried twice by itself. */
  const publishAd = Effect.fn("Studio.publishAd")(function* (cmd: PublishCommand) {
    const c = yield* campaignOf(cmd.campaignId);
    const release = c.releases.find((r) => r.id === cmd.releaseId);
    if (cmd.expectedRevision !== undefined && cmd.expectedRevision !== c.revision)
      return yield* new StudioError({
        code: "stale",
        message: "Review the current release first.",
      });
    if (!release?.frozen) return yield* blocked("Approve this release first.");
    const { frozen } = release;
    const source = c.sources.find(
      (s) => s.kind === "meta_ads" && s.accountId === accountKey(frozen.accountId),
    );
    if (!source || source.pageId === null || source.adSetId === null)
      return yield* blocked(
        "Connect this ad account under Results, with its page and ad set, or post it yourself.",
      );
    if (!/^https:\/\//iu.test(frozen.trackedUrl))
      return yield* blocked("A paused ad needs a landing page that starts with https.");
    const { pageId, adSetId } = source;
    const token = Redacted.value(yield* tokenOf(source));
    const file = yield* findStudioMedia(frozen.assetId).pipe(Effect.provide(media));
    if (!file) return yield* blocked("The approved movie is missing from the studio library.");
    const now = DateTime.formatIso(yield* DateTime.now);
    const started = yield* commit(c.id, (latest) => changeRelease(latest, cmd, "", now), cmd);
    yield* FiberMap.run(
      publishing,
      release.id,
      createPausedAd(
        { api: endpoints.meta, token, accountId: source.accountId },
        {
          name: `${release.name} · ${release.tag}`,
          file: file.path,
          fileName: file.fileName,
          message: frozen.caption,
          link: frozen.trackedUrl,
          pageId,
          adSetId,
        },
        fs,
      ).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
        Effect.matchEffect({
          onSuccess: ({ adId }) =>
            patchRelease(c.id, release.id, {
              status: "awaiting_confirmation",
              preparedId: adId,
              statusDetail:
                "The ad is in Ads Manager, switched off. Check it and turn it on there, then confirm.",
            }),
          onFailure: (error) =>
            patchRelease(c.id, release.id, {
              status: "failed",
              statusDetail:
                error.reason === "lost"
                  ? "Meta stopped answering. Look for a paused ad in Ads Manager before trying again."
                  : error.message,
            }),
        }),
        Effect.ignore,
      ),
    );
    return started;
  });

  const windowFor = (c: StudioCampaignView, today: string): StudioWindow | null => {
    const starts = c.releases.flatMap((r) => r.bindings.map((b) => b.effectiveFrom)).toSorted();
    const first = starts[0];
    if (first === undefined || first > today) return null;
    const rolling = addDays(today, 1 - ROLLING_DAYS);
    return { from: first > rolling ? first : rolling, to: today };
  };

  /** Store reports always cover the last 28 days, so a new launch still needs the quiet ones before it. */
  const ordersWindow = (today: string): StudioWindow => ({
    from: addDays(today, -ROLLING_DAYS),
    to: today,
  });
  /** A project whose posts lead to a connected store counts that store's sales without being told. */
  const linkStores = Effect.fn("Studio.linkStores")(function* (shopId?: string) {
    const shops = (yield* stores.list()).filter(
      (shop) => shop.scopes.includes("read_orders") && (!shopId || shop.id === shopId),
    );
    if (!shops.length) return [];
    const joined: Array<{ campaignId: string; sourceId: string }> = [];
    for (const c of yield* db.allCampaigns().pipe(storage)) {
      const shop = shops.find((item) => {
        const hosts = [item.domain, URL.parse(item.url)?.hostname];
        return (
          item.clientId === c.client.id &&
          c.releases.some(
            (r) => r.bindings.length && hosts.includes(URL.parse(r.landingUrl)?.hostname),
          )
        );
      });
      if (!shop || c.client.demo) continue;
      const known = c.sources.find((s) => s.kind === "shopify");
      // A store someone chose for this company by hand is never replaced.
      if (known && known.accountId !== shop.domain) continue;
      const sourceId =
        known?.id ??
        (yield* execute({
          type: "source.save",
          campaignId: c.id,
          kind: "shopify",
          name: shop.name,
          accountId: shop.domain,
          purchaseAction: "",
          pageId: null,
          adSetId: null,
        })).id;
      if (sourceId) joined.push({ campaignId: c.id, sourceId });
    }
    return joined;
  });
  /** Reads one store again for every project that leads to it. Says what went wrong, if anything did. */
  const measureStore = Effect.fn("Studio.measureStore")(function* (shopId: string) {
    const now = DateTime.formatIso(yield* DateTime.now);
    let problem: string | null = null;
    for (const { campaignId, sourceId } of yield* linkStores(shopId)) {
      const c = yield* campaignOf(campaignId);
      yield* sync(campaignId, sourceId, ordersWindow(localDay(now, c.client.timezone))).pipe(
        Effect.catch((error) => Effect.sync(() => void (problem = error.message))),
      );
    }
    return problem;
  });

  /** Once a day while Fieldwork is open: read results again, then compare tests that are due. */
  const followUp = Effect.fn("Studio.followUp")(function* () {
    const now = yield* DateTime.now;
    const stamp = DateTime.formatIso(now);
    yield* linkStores().pipe(Effect.ignore);
    for (const c of yield* db.allCampaigns().pipe(storage)) {
      if (c.client.demo) continue;
      const today = localDay(stamp, c.client.timezone);
      const window = windowFor(c, today);
      if (window === null) continue;
      for (const source of c.sources) {
        // The account is shared by the client's campaigns, and each reads its own copy.
        const last = c.imports.findLast((i) => i.kind === "api" && i.name === source.name)?.at;
        if (!source.hasToken || source.status === "syncing") continue;
        if (last !== undefined && now.epochMilliseconds - Date.parse(last) < SYNC_EVERY_MS)
          continue;
        const period = source.kind === "shopify" ? ordersWindow(today) : window;
        yield* sync(c.id, source.id, period).pipe(Effect.ignore);
      }
      yield* compareDue(c.id, today, stamp).pipe(Effect.ignore);
    }
  });
  const compareDue = Effect.fn("Studio.compareDue")(function* (
    campaignId: string,
    today: string,
    now: string,
  ) {
    const c = yield* campaignOf(campaignId);
    const due = prioritiesOf(c, now).filter(
      (item) =>
        (item.id.startsWith("measure-") || item.id.startsWith("recheck-")) &&
        item.dueAt !== null &&
        item.dueAt <= now,
    );
    for (const item of due) {
      const prior = c.findings.find((f) => f.id === item.refId);
      const release = c.releases.find((r) => r.id === (prior?.controlReleaseId ?? item.refId));
      const control = c.releases.find(
        (r) => r.id === (prior?.comparedReleaseId ?? release?.controlReleaseId),
      );
      if (!release || !control) continue;
      const window = comparisonWindow(release, control, addDays(today, -2));
      if (!window) continue;
      const evidence = yield* db.measurement.report(c, window, now).pipe(storage);
      const pair = [release.id, control.id];
      if (prior && prior.scope === findingScope(c, pair) && prior.evidence.window.to === window.to)
        continue;
      const id = yield* random.uuidV4();
      yield* commit(c.id, (latest) => {
        if (
          latest.draft.primaryMetric !== c.draft.primaryMetric ||
          findingScope(latest, pair) !== findingScope(c, pair)
        )
          return Effect.fail(blocked("Results changed during comparison."));
        const finding = makeFinding(latest, evidence, id, now, pair);
        return finding === null
          ? Effect.fail(blocked("There is nothing to compare yet."))
          : Effect.succeed(finding);
      }).pipe(Effect.ignore);
    }
  });

  /** An upload that was cut off by a restart may have got as far as an ad. */
  const recover = Effect.gen(function* () {
    for (const c of yield* db.allCampaigns().pipe(storage)) {
      for (const release of c.releases)
        if (release.status === "publishing")
          yield* patchRelease(c.id, release.id, {
            status: "failed",
            statusDetail:
              release.publisher === "channel"
                ? "Fieldwork closed while this was uploading. Look at the profile before trying again, so it is not posted twice."
                : "Fieldwork closed while this was uploading. Look for a paused ad in Ads Manager before trying again.",
          });
      for (const source of c.sources)
        if (source.status === "syncing") yield* patchSource(c.id, source.id, { status: "ready" });
    }
  }).pipe(Effect.ignore);

  return {
    execute: (cmd: SourceCommand) =>
      execute(cmd).pipe(Effect.provideService(HttpClient.HttpClient, http)),
    publishAd,
    measureStore: (shopId: string) =>
      measureStore(shopId).pipe(Effect.provideService(HttpClient.HttpClient, http)),
    recover,
    followUps: followUp().pipe(
      Effect.ignore,
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.repeat(Schedule.spaced("1 hour")),
    ),
  };
});
