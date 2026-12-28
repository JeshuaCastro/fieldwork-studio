import { shotsOf } from "@t3tools/shared/studio/directions";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { releaseReminderAt } from "@t3tools/shared/studio/priorities";
import { makeChatMedia, namesakes, type ChatMedia } from "./chatMedia.ts";
import { putOnBoard } from "./campaign.ts";
import { makeFinishing } from "./finishing.ts";
import { makeFootage } from "./footage.ts";
import { META_API } from "./accounts/metaAds.ts";
import { makeGraphics } from "./graphics.ts";
import { findStudioMedia, studioPaths } from "./mediaFiles.ts";
import { StudioActor } from "./actor.ts";
import { isShopCommand, makeShops } from "./shops.ts";
import type { SiteTheme } from "./theme/siteTheme.ts";
import { FACEBOOK_API, FACEBOOK_UPLOADS } from "./accounts/facebook.ts";
import { INSTAGRAM_UPLOADS } from "./accounts/instagram.ts";
import { TIKTOK_API } from "./accounts/tiktok.ts";
import { GOOGLE_TOKEN, YOUTUBE_API } from "./accounts/youtube.ts";
import { isChannelCommand, makeChannels } from "./channels.ts";
import { makeSources } from "./sources.ts";
import {
  StudioError,
  type StudioOverview,
  type StudioCampaignInput,
  type StudioCampaignView,
  type StudioCommand,
  type StudioCommandResult,
  type StudioReportInput,
  type StudioReport,
  type StudioAsset,
  type StudioReviewAnswer,
  type StudioReviewPage,
  type StudioSite,
  type StudioSiteInput,
  REVIEW_PAGE_PATH,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { makeImporter, type ImportedMedia } from "./importMedia.ts";
import { isFileCommand, makeFileLibrary } from "./fileLibrary.ts";
import { makeEditorImport } from "./editorImport.ts";
import * as Config from "effect/Config";
import * as FileSystem from "effect/FileSystem";
import { creativeService } from "./providers/creativeService.ts";
import { elevenLabs } from "./providers/elevenlabs.ts";
import { makeCreativeTools } from "./creativeTools.ts";
import { makeConnections } from "./connections.ts";
import { fuser } from "./providers/fuser.ts";
import { higgsfield } from "./providers/higgsfield.ts";
import { checkRound, makeRuns, roundOf } from "./runs.ts";
import { makeSeries } from "./seriesLoop.ts";
import { makeStore, result } from "./StudioStore.ts";
import { makeReviewLinks } from "./clientReviews.ts";
import { makeRevisionFlow } from "./revisions.ts";
import { CloudManagedEndpointRuntime } from "../cloud/ManagedEndpointRuntime.ts";
import { linkIsOpen, reviewFile, reviewPage } from "@t3tools/shared/studio/clientReview";

export class Studio extends Context.Service<
  Studio,
  {
    readonly referencePath: (assetId: string) => Effect.Effect<string | null>;
    readonly overview: () => Stream.Stream<StudioOverview, StudioError>;
    readonly campaign: (
      input: StudioCampaignInput,
    ) => Stream.Stream<StudioCampaignView | null, StudioError>;
    /** Answers a request to a store theme's preview. */
    readonly storefront: (
      key: string,
      path: string,
      post: string | null,
    ) => ReturnType<SiteTheme["serve"]>;
    readonly site: (input: StudioSiteInput) => Stream.Stream<StudioSite | null, StudioError>;
    readonly report: (input: StudioReportInput) => Effect.Effect<StudioReport, StudioError>;
    /** One answer from a read-only tool of a connected account. */
    readonly lookUp: (
      connectionId: string,
      request: { readonly tool: string; readonly args: Readonly<Record<string, unknown>> },
    ) => Effect.Effect<unknown, StudioError>;
    readonly execute: (cmd: StudioCommand) => Effect.Effect<StudioCommandResult, StudioError>;
    /** For people outside. Each takes what their browser holds, and reaches one review only. */
    readonly review: {
      readonly open: (
        credential: string,
        session: (linkId: string) => string | undefined,
      ) => Effect.Effect<{ readonly linkId: string; readonly session: string }, StudioError>;
      readonly page: (session: string) => Effect.Effect<StudioReviewPage, StudioError>;
      readonly file: (
        session: string,
        itemId: string,
      ) => Effect.Effect<Pick<StudioAsset, "id" | "mimeType">, StudioError>;
      readonly answer: (
        session: string,
        answer: StudioReviewAnswer,
      ) => Effect.Effect<StudioReviewPage, StudioError>;
    };
  }
>()("fieldwork-studio/studio/Studio") {}

const isStudioError = Schema.is(StudioError);
const storeError = (error: unknown) =>
  isStudioError(error)
    ? error
    : new StudioError({
        code: "internal",
        message: "Studio storage is unavailable. Check the local profile and retry.",
      });

/** Local tests point these at an emulator. */
const endpoint = (name: string, published: string) =>
  Config.String(name).pipe(Config.withDefault(published), Effect.orDie);

const make = Effect.gen(function* () {
  const footage = yield* makeFootage;
  const graphics = yield* makeGraphics;
  const finishing = yield* makeFinishing(graphics);
  const importMedia = yield* makeImporter;
  const importEdit = yield* makeEditorImport;
  const chatMedia = yield* makeChatMedia;
  const scope = yield* Effect.scope;
  const fs = yield* FileSystem.FileSystem;
  const adapters = {
    elevenlabs: creativeService(
      "ElevenLabs",
      yield* endpoint("FIELDWORK_ELEVENLABS_MCP_URL", "https://api.elevenlabs.io/v1/mcp"),
    ),
    artlist: creativeService(
      "Artlist",
      yield* endpoint("FIELDWORK_ARTLIST_MCP_URL", "https://mcp.artlist.io/mcp"),
    ),
    fuser: fuser(yield* endpoint("FIELDWORK_FUSER_MCP_URL", "https://mcp.fuser.studio/mcp"), fs),
    higgsfield: higgsfield(
      yield* endpoint("FIELDWORK_HIGGSFIELD_MCP_URL", "https://mcp.higgsfield.ai/mcp"),
      fs,
    ),
  };
  const keyed = {
    elevenlabs: elevenLabs(
      yield* endpoint("FIELDWORK_ELEVENLABS_API_URL", "https://api.elevenlabs.io"),
      fs,
    ),
  };
  const shopOverride = yield* Config.String("FIELDWORK_SHOPIFY_URL").pipe(
    Config.withDefault(""),
    Effect.orDie,
  );
  const cjBase = yield* endpoint(
    "FIELDWORK_CJ_URL",
    "https://developers.cjdropshipping.com/api2.0/v1",
  );
  const sourceEndpoints = {
    meta: yield* endpoint("FIELDWORK_META_API_URL", META_API),
    shop: (domain: string) => shopOverride || "https://" + domain,
  };
  const channelEndpoints = {
    meta: sourceEndpoints.meta,
    instagramUploads: yield* endpoint("FIELDWORK_INSTAGRAM_UPLOAD_URL", INSTAGRAM_UPLOADS),
    facebook: yield* endpoint("FIELDWORK_FACEBOOK_API_URL", FACEBOOK_API),
    facebookUploads: yield* endpoint("FIELDWORK_FACEBOOK_UPLOAD_URL", FACEBOOK_UPLOADS),
    tiktok: yield* endpoint("FIELDWORK_TIKTOK_API_URL", TIKTOK_API),
    youtube: yield* endpoint("FIELDWORK_YOUTUBE_API_URL", YOUTUBE_API),
    google: yield* endpoint("FIELDWORK_GOOGLE_TOKEN_URL", GOOGLE_TOKEN),
  };
  const changes = yield* PubSub.sliding<void>(1);
  const publish = PubSub.publish(changes, undefined);
  // An ordinary coding session never opens a Studio database. Scope it to the server, not the first socket.
  const openStore = Effect.gen(function* () {
    const db = yield* makeStore(graphics.list());
    const connections = yield* makeConnections(db, adapters, keyed, publish);
    const runs = yield* makeRuns(db, connections, importMedia, publish);
    const shops = yield* makeShops(db, sourceEndpoints.shop, publish, cjBase);
    const channels = yield* makeChannels(db, channelEndpoints, publish);
    const fileLibrary = yield* makeFileLibrary(db, publish, channels.googleApp, (cmd) =>
      execute(cmd),
    );
    const sources = yield* makeSources(db, sourceEndpoints, publish, shops, channels.metaToken);
    yield* runs.recover;
    yield* sources.recover;
    yield* Effect.forkScoped(sources.followUps.pipe(Effect.delay("1 minute")));
    yield* Effect.forkScoped(channels.schedule);
    const creative = yield* makeCreativeTools(db, connections, runs, importMedia, publish);
    yield* creative.recover;
    const series = yield* makeSeries(db, (cmd) => execute(cmd), changes);
    yield* Effect.forkScoped(series.schedule);
    return { ...db, connections, runs, shops, sources, channels, creative, series, fileLibrary };
  });
  const context = yield* Effect.context<Effect.Services<typeof openStore>>();
  const store = yield* Effect.cached(
    openStore.pipe(Scope.provide(scope), Effect.provide(context), Effect.mapError(storeError)),
  );
  // Unfinished runs and daily results should not wait for someone to open a campaign.
  const { database } = yield* studioPaths();
  if (yield* fs.exists(database).pipe(Effect.orElseSucceed(() => false)))
    yield* Effect.forkScoped(store.pipe(Effect.delay("20 seconds"), Effect.ignore));
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const renderer = yield* Effect.cachedWithTTL(
    Effect.forEach(["ffmpeg", "ffprobe"], (command) =>
      spawner.exitCode(ChildProcess.make(command, ["-version"])).pipe(
        Effect.timeout("3 seconds"),
        Effect.map((code) => Number(code) === 0),
        Effect.orElseSucceed(() => false),
      ),
    ).pipe(
      Effect.map((results) =>
        results.every(Boolean)
          ? { available: true, detail: "FFmpeg and ffprobe available." }
          : {
              available: false,
              detail: "Install FFmpeg and ffprobe on the connected server to render movies.",
            },
      ),
    ),
    "10 seconds",
  );
  // A reminder can become due without any writes. Sleep until that boundary or the next edit.
  const nextReminder = (data: StudioOverview, now: number) => {
    let next = Infinity;
    for (const item of data.schedule) {
      if (item.done || item.kind === "episode") continue;
      const at = Date.parse(item.at);
      if (at >= now) next = Math.min(next, at + 1);
      if (item.kind === "release" && (item.status === "draft" || item.status === "approved")) {
        const reminder = releaseReminderAt(at, item.status);
        if (reminder > now) next = Math.min(next, reminder);
      }
      if (item.kind === "task") {
        const reminder = at - 48 * 3_600_000;
        if (reminder > now) next = Math.min(next, reminder);
      }
    }
    return next;
  };
  const watch = <A>(
    read: Effect.Effect<A, StudioError>,
    deadline?: (data: A, now: number) => number,
  ) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const sub = yield* PubSub.subscribe(changes);
        return Stream.unfold(null as number | null, (wake) =>
          Effect.gen(function* () {
            if (wake !== null) {
              const change = PubSub.take(sub);
              if (Number.isFinite(wake)) {
                const delay = wake - DateTime.toEpochMillis(yield* DateTime.now);
                if (delay > 0)
                  yield* Effect.race(change, Effect.sleep(Math.min(delay, 86_400_000)));
              } else yield* change;
            }
            const now = deadline ? DateTime.toEpochMillis(yield* DateTime.now) : 0;
            const data = yield* read;
            return [data, deadline?.(data, now) ?? Infinity] as const;
          }),
        );
      }),
    );
  const overview = Effect.fn("Studio.overview")(function* () {
    const db = yield* store;
    const capabilities = yield* renderer;
    return yield* db.sql
      .withTransaction(
        Effect.all([db.list(capabilities), db.shops.overview(), db.channels.overview()]).pipe(
          Effect.map(([list, stores, channels]) => ({
            ...list,
            ...stores,
            channels,
          })),
        ),
      )
      .pipe(Effect.mapError(storeError));
  });
  const campaign = Effect.fn("Studio.campaign")(function* (input: StudioCampaignInput) {
    const db = yield* store;
    return yield* db.campaign(input).pipe(Effect.mapError(storeError));
  });
  const links = yield* makeReviewLinks;
  const random = yield* SecureRandom.SecureRandom;
  const connect = yield* Effect.serviceOption(CloudManagedEndpointRuntime);
  /** Without T3 Connect the address is up to the client, which knows how it reached this server. */
  const reviewUrl = Effect.fn("Studio.reviewUrl")(function* (linkId: string) {
    const facts = Option.isSome(connect) ? yield* connect.value.inspectConnector : null;
    const path = `${REVIEW_PAGE_PATH}#${yield* links.invite(linkId)}`;
    return facts?.hostname ? `https://${facts.hostname}${path}` : path;
  });
  // A token is checked before the store opens, so a stranger's request never touches it.
  const guest = Effect.fnUntraced(function* (session: string) {
    const claims = yield* links.readSession(session);
    const db = yield* store;
    const found = yield* db.linkedReview(claims.linkId).pipe(Effect.mapError(storeError));
    return { ...claims, ...found, db };
  });
  const review: Studio["Service"]["review"] = {
    open: Effect.fn("Studio.openReview")(function* (credential, session) {
      const linkId = yield* links.readInvite(credential);
      const db = yield* store;
      const first = yield* db.sql
        .withTransaction(db.recordOpened(linkId))
        .pipe(Effect.mapError(storeError));
      if (first) yield* publish;
      const known = yield* links.readSession(session(linkId) ?? "").pipe(Effect.option);
      const browserId = Option.isSome(known)
        ? known.value.browserId
        : yield* random.uuidV4().pipe(Effect.orDie);
      return { linkId, session: yield* links.session(linkId, browserId) };
    }),
    page: Effect.fn("Studio.reviewPage")(function* (session) {
      const { c, review: found, browserId } = yield* guest(session);
      return reviewPage(c, found, browserId);
    }),
    file: Effect.fn("Studio.reviewFile")(function* (session, itemId) {
      const { c, review: found } = yield* guest(session);
      const assetId = reviewFile(found, itemId);
      const asset = c.assets.find((item) => item.id === assetId);
      return asset ?? (yield* new StudioError({ code: "not_found", message: "Not shown here." }));
    }),
    answer: Effect.fn("Studio.answerReview")(function* (session, answer) {
      const { db, linkId, browserId } = yield* guest(session);
      yield* db.sql
        .withTransaction(db.recordAnswer(linkId, browserId, answer))
        .pipe(Effect.mapError(storeError), Effect.uninterruptible);
      yield* publish;
      const { c, review: found } = yield* guest(session);
      return reviewPage(c, found, browserId);
    }),
  };
  const lookUp: Studio["Service"]["lookUp"] = Effect.fn("Studio.lookUp")(
    function* (connectionId, request) {
      const db = yield* store;
      return yield* db.connections.lookUp(connectionId, request);
    },
  );
  /** Copies what is new first, then saves the files, takes and shots as one change. */
  const put = Effect.fn("Studio.put")(function* (
    cmd: Extract<StudioCommand, { type: "board.put" | "chat.sync" }>,
    c: StudioCampaignView,
    chat: ChatMedia,
    placed: ReadonlyArray<{
      readonly media: { readonly assetId: string } | { readonly chatPath: string };
      readonly shotId: string;
    }>,
    into: { directionId: string; name?: string | undefined; index?: number | undefined } | null,
  ) {
    const db = yield* store;
    const known = c.chatFiles ?? {};
    const files = new Map<string, string>();
    for (const { media } of placed) {
      if (!("chatPath" in media)) continue;
      const key = chat.keyOf.get(media.chatPath);
      if (key === undefined)
        return yield* new StudioError({
          code: "not_found",
          message: "This chat has no such file. Give the full path of a picture or video it made.",
        });
      if (!c.assets.some((asset) => asset.id === known[key])) files.set(key, media.chatPath);
    }
    const drawn = new Set(
      chat.groups.flatMap((group) => (group.drawn ? group.items.map((item) => item.path) : [])),
    );
    const waiting = [...files];
    const takeIds = yield* Effect.forEach(placed, () => random.uuidV4().pipe(Effect.orDie));
    const save = (
      done: ReadonlyArray<ImportedMedia>,
    ): Effect.Effect<StudioCommandResult, StudioError> => {
      const file = waiting[done.length];
      if (file !== undefined)
        return importMedia({ type: "path", path: file[1] }, (asset) => save([...done, asset]));
      return db.sql
        .withTransaction(
          db.change(
            c.id,
            Effect.fnUntraced(function* (latest, now) {
              const fresh = done.map((asset, index): StudioAsset => ({
                ...asset,
                ...(drawn.has(waiting[index]?.[1] ?? "")
                  ? { origin: { type: "generated", detail: "Chat", provider: null } }
                  : {}),
                clientId: latest.client.id,
                createdAt: now,
              }));
              const chatFiles: Record<string, string> = { ...latest.chatFiles };
              for (const [index, asset] of fresh.entries()) {
                const key = waiting[index]?.[0];
                if (key) chatFiles[key] = asset.id;
              }
              const base = { ...latest, assets: [...latest.assets, ...fresh], chatFiles };
              const ready = yield* Effect.forEach(placed, ({ media, shotId }, index) => {
                const id =
                  "assetId" in media
                    ? media.assetId
                    : chatFiles[chat.keyOf.get(media.chatPath) ?? ""];
                const asset = base.assets.find((item) => item.id === id);
                return asset
                  ? Effect.succeed({ asset, shotId, takeId: takeIds[index] ?? shotId })
                  : new StudioError({ code: "not_found", message: "File not found." });
              });
              return yield* putOnBoard(
                base,
                ready,
                into,
                now,
                cmd.type === "chat.sync"
                  ? "Bring in from the chat"
                  : into?.name
                    ? `Add ${into.name}`
                    : `Use ${ready[0]?.asset.name ?? "a file"}`,
              );
            }),
            cmd,
          ),
        )
        .pipe(
          Effect.mapError(storeError),
          Effect.tap(() => publish),
          Effect.uninterruptible,
        );
    };
    return yield* save([]);
  });
  const execute = Effect.fn("Studio.execute")(function* (
    cmd: StudioCommand,
  ): Effect.fn.Return<StudioCommandResult, StudioError> {
    const db = yield* store;
    if (isFileCommand(cmd)) return yield* db.fileLibrary.execute(cmd);
    if (isShopCommand(cmd)) return yield* db.shops.execute(cmd);
    if (isChannelCommand(cmd)) return yield* db.channels.execute(cmd);
    if (cmd.type === "version.import") {
      const target = yield* db
        .campaign({ campaignId: cmd.campaignId })
        .pipe(Effect.mapError(storeError));
      if (!target)
        return yield* new StudioError({
          code: "not_found",
          message: "This project is no longer available.",
        });
      return yield* importEdit(cmd.from, (name, timeline, media) =>
        db.sql
          .withTransaction(
            db.execute(
              {
                type: "version.assemble",
                campaignId: target.id,
                expectedRevision: cmd.expectedRevision ?? target.revision,
                name,
                timeline,
                render: false,
              },
              undefined,
              undefined,
              undefined,
              media,
            ),
          )
          .pipe(
            Effect.mapError(storeError),
            Effect.tap(() => publish),
            Effect.uninterruptible,
          ),
      );
    }
    if (
      cmd.type === "footage.scan" ||
      cmd.type === "footage.check" ||
      cmd.type === "footage.model" ||
      cmd.type === "footage.playback"
    ) {
      const c = yield* db
        .campaign({ campaignId: cmd.campaignId })
        .pipe(Effect.mapError(storeError));
      if (!c)
        return yield* new StudioError({
          code: "not_found",
          message: "This project is no longer available.",
        });
      if (cmd.type === "footage.check") {
        const speech = yield* footage.status(false);
        return {
          ...result("Video tools", c.id, null),
          videoTools: { ...(yield* finishing.check()), speech },
        };
      }
      if (cmd.type === "footage.model")
        return {
          ...result("Speech model", c.id, null),
          speech: yield* footage.status(cmd.install),
        };
      if (cmd.type === "footage.playback")
        return {
          ...result("Playback copy ready", c.id, cmd.assetId),
          playback: yield* footage.playback(c, cmd),
        };
      return {
        ...result("Footage scanned", c.id, cmd.assetId),
        footage: yield* footage.scan(c, cmd),
      };
    }
    if (cmd.type === "shop.measure") {
      const shop = (yield* db.shops.list()).find((item) => item.id === cmd.shopId);
      if (!shop)
        return yield* new StudioError({
          code: "not_found",
          message: "This store was disconnected.",
        });
      // Access added in Shopify since the last look counts from this reading on.
      yield* db.shops.execute({ type: "shop.refresh", shopId: shop.id });
      const problem = yield* db.sources.measureStore(shop.id);
      yield* db.channels.readViews(shop.clientId);
      if (problem) return yield* new StudioError({ code: "unavailable", message: problem });
      return result("Results are up to date", null, shop.id);
    }
    if (cmd.type === "client.cast") {
      const { characters, assets } = yield* db
        .getLibrary(cmd.clientId)
        .pipe(Effect.mapError(storeError));
      const shown = new Set(
        characters.flatMap((item) => item.references.map((reference) => reference.assetId)),
      );
      return {
        ...result("Cast", null, cmd.clientId),
        cast: { characters, assets: assets.filter((asset) => shown.has(asset.id)) },
      };
    }
    if (cmd.type === "chat.sync") {
      const c = yield* campaign(cmd);
      if (!c?.threadId)
        return { ...result("Nothing from the chat", cmd.campaignId, null), chat: [] };
      const found = yield* chatMedia(c.threadId);
      const places = namesakes(c, found);
      const done = places.length
        ? yield* put(
            { type: "chat.sync", campaignId: c.id },
            c,
            found,
            places.map(({ path, shotId }) => ({ media: { chatPath: path }, shotId })),
            null,
          )
        : result("Up to date with the chat", c.id, null);
      return { ...done, chat: found.groups };
    }
    if (cmd.type === "board.put") {
      const c = yield* campaign(cmd);
      if (!c)
        return yield* new StudioError({
          code: "not_found",
          message: "This campaign no longer exists.",
        });
      if (cmd.expectedRevision !== undefined && cmd.expectedRevision !== c.revision)
        return yield* new StudioError({
          code: "stale",
          message: "The campaign changed. Review the latest draft and try again.",
        });
      const found =
        c.threadId && cmd.media.some((item) => "chatPath" in item)
          ? yield* chatMedia(c.threadId)
          : { groups: [], keyOf: new Map() };
      const { to } = cmd;
      const placed = yield* Effect.forEach(cmd.media, (media) =>
        "shotId" in to
          ? Effect.succeed({ media, shotId: to.shotId })
          : random.uuidV4().pipe(
              Effect.orDie,
              Effect.map((shotId) => ({ media, shotId })),
            ),
      );
      return yield* put(cmd, c, found, placed, "shotId" in to ? null : to);
    }
    if (cmd.type === "library.decisions" || cmd.type === "client.proposal")
      return yield* db.execute(cmd).pipe(Effect.mapError(storeError));
    const commit = (asset?: ImportedMedia, views?: ReadonlyArray<ImportedMedia>) =>
      db.sql.withTransaction(db.execute(cmd, asset, undefined, undefined, views)).pipe(
        Effect.mapError(storeError),
        Effect.tap((result) => (result.handled ? publish : Effect.void)),
        Effect.uninterruptible,
      );
    if (
      cmd.type === "tool.catalog" ||
      cmd.type === "tool.describe" ||
      cmd.type === "tool.browse" ||
      cmd.type === "tool.review" ||
      cmd.type === "tool.confirm" ||
      cmd.type === "tool.check" ||
      cmd.type === "tool.settle" ||
      cmd.type === "tool.import"
    )
      return yield* db.creative.execute(cmd);
    if (
      cmd.type === "connection.create" ||
      ("connectionId" in cmd && db.accounts.has(cmd.connectionId))
    )
      return yield* db.connections.execute(cmd);
    if (
      cmd.type === "run.review" ||
      cmd.type === "run.approve" ||
      cmd.type === "run.cancel" ||
      cmd.type === "run.reconcile" ||
      cmd.type === "run.settle"
    ) {
      const c = yield* db
        .campaign({ campaignId: cmd.campaignId })
        .pipe(Effect.mapError(storeError));
      if (c && !c.client.demo) return yield* db.runs.execute(cmd);
    }
    if (cmd.type === "round.quote" || cmd.type === "round.approve") {
      const c = yield* campaign({ campaignId: cmd.campaignId });
      if (!c)
        return yield* new StudioError({
          code: "not_found",
          message: "This campaign no longer exists.",
        });
      if (!c.client.demo) return yield* db.runs.execute(cmd);
      // The example makes its own simulated results, one step at a time.
      const { campaignId, roundId } = cmd;
      if (cmd.type === "round.quote") {
        const { round, toMake } = yield* roundOf(c, roundId);
        yield* Effect.forEach(toMake, ({ node }) =>
          execute({ type: "run.review", campaignId, shotId: round.shotId, nodeId: node.id }),
        );
        return result("Priced", campaignId, roundId);
      }
      yield* checkRound(c, cmd);
      yield* Effect.forEach(cmd.reviewIds, (reviewId) =>
        execute({ type: "run.approve", campaignId, reviewId }),
      );
      return result("Started", campaignId, roundId);
    }
    if (cmd.type === "series.run") return yield* db.series.run(cmd);
    if (
      cmd.type === "source.save" ||
      cmd.type === "source.remove" ||
      cmd.type === "source.sync" ||
      cmd.type === "source.choices"
    )
      return yield* db.sources.execute(cmd);
    if (cmd.type === "release.publish" && cmd.manual !== true) {
      const c = yield* campaign({ campaignId: cmd.campaignId });
      const publisher = c?.releases.find((r) => r.id === cmd.releaseId)?.publisher;
      if (publisher === "meta_ads") return yield* db.sources.publishAd(cmd);
      if (publisher === "channel") return yield* db.channels.post(cmd);
    }
    if (cmd.type === "version.revise")
      return yield* makeRevisionFlow(
        db,
        graphics,
        importMedia,
        publish,
        storeError,
        (campaignId, versionId) => execute({ type: "version.render", campaignId, versionId }),
      )(cmd);
    if (cmd.type === "review.send" || cmd.type === "review.link") {
      // Reading the link again changes nothing. Everything else goes through the campaign.
      const again = cmd.type === "review.link" && !cmd.renew;
      const done = again ? result("Review link", cmd.campaignId, cmd.reviewId) : yield* commit();
      const c = yield* campaign({ campaignId: cmd.campaignId });
      const shared = c?.clientReviews?.find((item) => item.id === done.id);
      if (!shared || !linkIsOpen(shared, DateTime.toEpochMillis(yield* DateTime.now)))
        return yield* new StudioError({
          code: "blocked",
          message: "This link is closed or has expired. Make a new one.",
        });
      return { ...done, url: yield* reviewUrl(shared.link.id) };
    }
    if (cmd.type === "component.render") {
      const c = yield* campaign({ campaignId: cmd.campaignId });
      const shot = c && shotsOf(c.draft).find((s) => s.id === cmd.shotId);
      const node = shot?.nodes.find((n) => n.id === cmd.nodeId);
      if (!c || !shot || !node)
        return yield* new StudioError({
          code: "not_found",
          message: "Choose a step in this shot.",
        });
      if (shot.locked)
        return yield* new StudioError({ code: "locked", message: "Unlock this shot first." });
      // Drawing takes a while. The take records the fields it was drawn from, so later edits are safe.
      const { expectedRevision: _, ...current } = cmd;
      return yield* graphics.render(c, shot, node, (graphic) =>
        importMedia({ type: "path", path: graphic.file }, (asset) =>
          db.sql.withTransaction(db.execute(current, asset, undefined, graphic)).pipe(
            Effect.mapError(storeError),
            Effect.tap(() => publish),
            Effect.uninterruptible,
          ),
        ),
      );
    }
    if (
      (cmd.type === "version.create" ||
        cmd.type === "version.variations" ||
        cmd.type === "version.assemble") &&
      cmd.render
    ) {
      const saved = yield* execute({ ...cmd, render: false });
      const after = yield* campaign({ campaignId: cmd.campaignId });
      // Another session may have saved a version while our transaction committed.
      const created = new Set(saved.createdVersionIds ?? [saved.id]);
      const fresh = after?.versions.filter((v) => created.has(v.id)) ?? [];
      // The cuts are saved either way. A movie that fails can be made again from its cut.
      const problems = yield* Effect.forEach(fresh, (version) =>
        execute({ type: "version.render", campaignId: cmd.campaignId, versionId: version.id }).pipe(
          Effect.as(null),
          Effect.catch((error) => Effect.succeed(version.name + ": " + error.message)),
        ),
      );
      const failures = problems.filter((problem) => problem !== null);
      const latest = yield* campaign({ campaignId: cmd.campaignId });
      return {
        ...saved,
        ...(failures.length ? { renderFailures: failures } : {}),
        message:
          failures.length === 0
            ? saved.message + " and render"
            : saved.message + ". Not rendered: " + failures.join(" "),
        revision: latest?.revision ?? saved.revision,
      };
    }
    if (
      cmd.type === "version.render" ||
      cmd.type === "version.export" ||
      cmd.type === "version.cover"
    ) {
      const c = yield* db
        .campaign({ campaignId: cmd.campaignId })
        .pipe(Effect.mapError(storeError));
      const version = c?.versions.find((v) => v.id === cmd.versionId);
      const draft = yield* db
        .snapshot(cmd.campaignId, cmd.versionId)
        .pipe(Effect.mapError(storeError));
      if (!c || !version || !draft)
        return yield* new StudioError({
          code: "not_found",
          message: "This version has no saved timeline.",
        });
      if (cmd.expectedRevision !== undefined && c.revision !== cmd.expectedRevision)
        return yield* new StudioError({
          code: "stale",
          message: "Look at the current video first.",
        });
      const checked = { ...cmd, expectedRevision: c.revision };
      if (cmd.type === "version.cover")
        return yield* finishing.cover(c, version, cmd.assetId, cmd.frame, (file) =>
          importMedia({ type: "path", path: file }, (asset) =>
            db.sql.withTransaction(db.execute(checked, asset)).pipe(
              Effect.mapError(storeError),
              Effect.tap(() => publish),
              Effect.uninterruptible,
            ),
          ),
        );
      if (cmd.type === "version.export") {
        if (cmd.directory)
          return yield* new StudioError({
            code: "invalid",
            message: "Exports are saved inside the Studio profile.",
          });
        return yield* finishing.bundle(c, version, draft, cmd, (record, motionFile) => {
          const commit = (media?: ImportedMedia, warnings = record.warnings) =>
            db.sql.withTransaction(db.execute(checked, media, { ...record, warnings })).pipe(
              Effect.map((saved) => ({
                ...saved,
                editorFolder: record.path,
                editorFiles: record.files,
                editorWarnings: warnings,
                ...(media ? { motionAssetId: media.id } : {}),
              })),
              Effect.mapError(storeError),
              Effect.tap(() => publish),
              Effect.uninterruptible,
            );
          if (!motionFile) return commit();
          // A full media library must not discard an otherwise complete handoff.
          return importMedia({ type: "path", path: motionFile }, commit).pipe(
            Effect.catchIf(
              (error) => error.code === "unavailable",
              () =>
                commit(undefined, [
                  ...record.warnings,
                  "Motion.mp4 is in the export folder. Could not copy it into Media. Check free space.",
                ]),
            ),
          );
        });
      }
      const captions = yield* graphics.captions(c, version, draft);
      return yield* finishing.render(c, version, draft, captions, (file) =>
        importMedia({ type: "path", path: file }, (asset) =>
          db.sql.withTransaction(db.execute(checked, asset)).pipe(
            Effect.mapError(storeError),
            Effect.tap(() => publish),
            Effect.uninterruptible,
          ),
        ),
      );
    }
    if (cmd.type === "person.create") {
      // Saying that someone agreed to appear is a promise only a person can make.
      if ((yield* StudioActor) === "assistant")
        return yield* new StudioError({
          code: "blocked",
          message: "Only a person can do this in Studio.",
        });
      const { from, views = [] } = cmd;
      // Each file is copied inside the one before it, so a failed one takes all of them back.
      const withViews = (
        main: ImportedMedia | undefined,
        copied: ReadonlyArray<ImportedMedia>,
      ): ReturnType<typeof commit> => {
        const next = views[copied.length];
        return next
          ? importMedia({ type: "attachment", ...next }, (view) =>
              withViews(main, [...copied, view]),
            )
          : commit(main, copied);
      };
      return yield* from.type === "attachment"
        ? importMedia(from, (main) => withViews(main, []))
        : withViews(undefined, []);
    }
    if (cmd.type === "media.import") return yield* importMedia(cmd.from, commit);
    return yield* commit();
  });
  return Studio.of({
    referencePath: Effect.fn("Studio.referencePath")((assetId: string) =>
      findStudioMedia(assetId).pipe(
        Effect.provide(context),
        Effect.map((file) => file?.path ?? null),
      ),
    ),
    overview: () => watch(overview(), nextReminder),
    campaign: (input) => watch(campaign(input)),
    site: ({ siteId }) => watch(store.pipe(Effect.flatMap((db) => db.shops.site(siteId)))),
    storefront: Effect.fn("Studio.storefront")(function* (key, path, post) {
      return yield* (yield* store).shops.storefront(key, path, post);
    }),
    lookUp,
    execute,
    review,
    report: Effect.fn("Studio.report")(function* (input: StudioReportInput) {
      const db = yield* store;
      return yield* db.sql.withTransaction(db.report(input)).pipe(Effect.mapError(storeError));
    }),
  });
});
export const layer = Layer.effect(Studio, make);
