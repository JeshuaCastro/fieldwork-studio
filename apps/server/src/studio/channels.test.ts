import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type {
  StudioCampaignView,
  StudioError,
  StudioCommand,
  StudioPostSettings,
} from "@t3tools/contracts";
import { addDays } from "@t3tools/shared/studio/metrics";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { FetchHttpClient, HttpClient } from "effect/http";
import { PIXEL } from "../../testkit/studioProviders.ts";
import {
  CHANNEL_APP,
  FACEBOOK_POST,
  INSTAGRAM_POST,
  META_TOKEN,
  PRODUCT_ID,
  SHOP_TOKEN,
  TIKTOK_POST,
  startStudioAccounts,
  type StudioAccounts,
} from "../../testkit/studioAccounts.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import { StudioActor } from "./actor.ts";
import { studioPaths } from "./mediaFiles.ts";
import * as Studio from "./Studio.ts";

const profile = McpClientOAuth.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "fieldwork-channels-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
);
type Service = Studio.Studio["Service"];
const idOf = (result: { readonly id: string | null }) => {
  assert.isNotNull(result.id);
  return result.id;
};
const until = (studio: Service, campaignId: string, ready: (c: StudioCampaignView) => boolean) =>
  studio.campaign({ campaignId }).pipe(
    Stream.filter((c): c is StudioCampaignView => c !== null && ready(c)),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.timeout("20 seconds"),
  );

/** Every call opens the studio afresh, as starting the app does. */
const studioAt = (base: string) =>
  Effect.provide(
    Studio.layer.pipe(
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            FIELDWORK_META_API_URL: base,
            FIELDWORK_SHOPIFY_URL: base,
            FIELDWORK_TIKTOK_API_URL: base,
            FIELDWORK_YOUTUBE_API_URL: base,
            FIELDWORK_GOOGLE_TOKEN_URL: base,
            FIELDWORK_INSTAGRAM_UPLOAD_URL: base + "/ig-upload",
            FIELDWORK_FACEBOOK_API_URL: base,
            FIELDWORK_FACEBOOK_UPLOAD_URL: base + "/fb-upload",
          }),
        ),
      ),
    ),
    { local: true },
  );
const PUBLIC = { privacy: "PUBLIC_TO_EVERYONE", comments: true, duet: true };

const withCompany = <A, E>(
  test: (at: {
    readonly studio: Service;
    readonly server: StudioAccounts;
    readonly clientId: string;
    readonly campaignId: string;
    /** Signs in to a channel the way a browser would. */
    readonly signIn: (channel: "tiktok" | "youtube") => Effect.Effect<string, StudioError>;
    /** Saves and approves one post of a finished video. */
    readonly ready: (
      channel: "tiktok" | "youtube" | "instagram" | "facebook",
      accountId: string,
      post: StudioPostSettings,
      scheduledAt?: string,
    ) => Effect.Effect<string, StudioError>;
    readonly posted: (path: string) => number;
  }) => Effect.Effect<A, E, Layer.Success<typeof profile>>,
) =>
  Effect.gen(function* () {
    const server = yield* Effect.acquireRelease(
      Effect.promise(() => startStudioAccounts()),
      (s) => Effect.sync(s.close),
    );
    return yield* Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const http = yield* HttpClient.HttpClient;
      const clientId = idOf(
        yield* studio.execute({
          type: "client.save",
          name: "Atlas",
          timezone: "UTC",
          currency: "USD",
        }),
      );
      const campaignId = idOf(
        yield* studio.execute({ type: "campaign.create", clientId, name: "Lamp", brief: "" }),
      );
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { root } = yield* studioPaths();
      let versions = 0;
      const video = Effect.gen(function* () {
        const file = path.join(root, `cut-${++versions}.mp4`);
        yield* spawner
          .string(
            ChildProcess.make("ffmpeg", [
              ..."-loglevel error -f lavfi -i".split(" "),
              `color=c=red:s=${32 * versions}x32:r=30:d=1`,
              ..."-c:v mpeg4".split(" "),
              file,
            ]),
          )
          .pipe(Effect.orDie);
        const assetId = idOf(
          yield* studio.execute({
            type: "media.import",
            campaignId,
            from: { type: "path", path: file },
          }),
        );
        yield* studio.execute({
          type: "media.rights",
          campaignId,
          assetId,
          rights: { status: "cleared", expiresAt: null, note: "Own footage" },
        });
        const versionId = idOf(
          yield* studio.execute({ type: "version.add", campaignId, assetId, name: "Cut" }),
        );
        yield* studio.execute({ type: "version.approve", campaignId, versionId, approved: true });
        return versionId;
      });
      return yield* test({
        studio,
        server,
        clientId,
        campaignId,
        signIn: Effect.fnUntraced(function* (channel) {
          const start = yield* studio.execute({
            type: "channel.authorize",
            clientId,
            channel,
            app: CHANNEL_APP,
          });
          const attempt = idOf(start);
          assert.isNull((yield* studio.execute({ type: "channel.finish", attempt })).id);
          const ask = new URL(start.url ?? "").searchParams;
          const back = new URL(ask.get("redirect_uri") ?? "");
          back.search = new URLSearchParams({ code: "approved", state: "wrong" }).toString();
          assert.equal((yield* http.get(back).pipe(Effect.orDie)).status, 404);
          back.searchParams.set("state", ask.get("state") ?? "");
          assert.equal((yield* http.get(back).pipe(Effect.orDie)).status, 200);
          return idOf(yield* studio.execute({ type: "channel.finish", attempt }));
        }),
        ready: Effect.fnUntraced(function* (channel, accountId, post, scheduledAt) {
          const versionId = yield* video;
          const releaseId = idOf(
            yield* studio.execute({
              type: "release.save",
              campaignId,
              versionId,
              name: channel,
              channel,
              accountId,
              caption: "Ridge lamp",
              offer: "",
              landingUrl: "https://atlas.example/products/ridge-lamp",
              scheduledAt: scheduledAt ?? null,
              checkpointDays: 7,
              publisher: "channel",
              post,
              controlReleaseId: null,
              hypothesis: "",
            }),
          );
          yield* studio.execute({ type: "release.approve", campaignId, releaseId });
          return releaseId;
        }),
        posted: (suffix) => server.requests.filter((r) => r.path.endsWith(suffix)).length,
      });
    }).pipe(studioAt(server.base));
  }).pipe(Effect.scoped, Effect.provide(profile));

// Importing a movie measures it with ffprobe.
if (process.env.FIELDWORK_TEST_FFMPEG === "1") {
  it.live("posts an approved video once, and never again after an unclear answer", () =>
    withCompany(({ studio, server, campaignId, signIn, ready, posted }) =>
      Effect.gen(function* () {
        // This sign-in is over at once, so posting has to renew it first.
        server.channels.seconds = 1;
        const channelId = yield* signIn("tiktok");
        const overview = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
        assert.deepInclude(overview.channels?.[0], { accountId: "tiktok-1", name: "Atlas Lamps" });
        assert.notInclude(JSON.stringify(overview), "channel-token");
        assert.notInclude(JSON.stringify(overview), CHANNEL_APP.secret);
        server.channels.seconds = 86400;
        const options = yield* studio.execute({ type: "channel.options", channelId });
        assert.isFalse(options.channelOptions?.duet);

        const releaseId = yield* ready("tiktok", "tiktok-1", PUBLIC);
        const send = { type: "release.publish", campaignId, releaseId } as const;
        yield* studio.execute(send);
        assert.equal((yield* Effect.flip(studio.execute(send))).code, "locked");
        const live = yield* until(studio, campaignId, (c) => c.releases[0]?.status === "live");
        // Digits past what a number can hold have to survive.
        assert.equal(live.releases[0]?.bindings[0]?.externalId, TIKTOK_POST);
        assert.equal(posted("/video/init/"), 1);
        assert.deepInclude(
          server.requests.find((r) => r.path.endsWith("/video/init/"))?.body.post_info,
          { disable_comment: false, disable_duet: true, disable_stitch: true, title: "Ridge lamp" },
        );

        server.channels.loseNextPost = true;
        const second = yield* ready("tiktok", "tiktok-1", PUBLIC);
        yield* studio.execute({ type: "release.publish", campaignId, releaseId: second });
        const lost = yield* until(studio, campaignId, (c) => c.releases[1]?.status === "failed");
        assert.include(lost.releases[1]?.statusDetail ?? "", "Look at the profile");
        assert.equal(posted("/video/init/"), 2);

        const command: StudioCommand = { type: "channel.remove", channelId };
        const byAgent = studio
          .execute(command)
          .pipe(Effect.provideService(StudioActor, "assistant"), Effect.flip);
        assert.equal((yield* byAgent).code, "blocked");
        yield* studio.execute(command);
        const third = yield* ready("tiktok", "tiktok-1", PUBLIC);
        assert.equal(
          (yield* Effect.flip(
            studio.execute({ type: "release.publish", campaignId, releaseId: third }),
          )).code,
          "blocked",
        );
        yield* studio.execute({ type: "release.remove", campaignId, releaseId: third });
        const noChoice = yield* Effect.flip(ready("tiktok", "tiktok-1", {}));
        assert.include(noChoice.message, "who can see");
      }),
    ),
  );

  it.live("says when a platform kept a video from the public, and links it by hand", () =>
    withCompany(({ studio, server, clientId, campaignId, signIn, ready }) =>
      Effect.gen(function* () {
        yield* signIn("youtube");
        server.channels.youtubePrivacy = "private";
        const releaseId = yield* ready("youtube", "UC-atlas", {
          title: "Ridge lamp",
          privacy: "public",
          madeForKids: false,
        });
        yield* studio.execute({ type: "release.publish", campaignId, releaseId });
        const held = yield* until(
          studio,
          campaignId,
          (c) => c.releases[0]?.status === "awaiting_confirmation",
        );
        assert.equal(held.releases[0]?.preparedId, "yt-video-1");
        assert.include(held.releases[0]?.statusDetail ?? "", "private");

        const token = { type: "channel.token", clientId, channel: "instagram" } as const;
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...token, token: "typo" }))).code,
          "blocked",
        );
        const { id: channelId } = yield* studio.execute({ ...token, token: META_TOKEN });
        assert.isNotNull(channelId);
        // The same token reads ad results, so nobody types it or an account number twice.
        const { metaChoices } = yield* studio.execute({
          type: "source.choices",
          clientId,
          channelId,
          accountId: "42",
        });
        assert.deepEqual(metaChoices, {
          accounts: [{ id: "42", name: "Atlas Ads" }],
          pages: [
            { id: "page-1", name: "Atlas Lamps" },
            { id: "page-2", name: "Atlas Outlet" },
          ],
          adSets: [{ id: "adset-1", name: "Cold traffic" }],
        });
        yield* studio.execute({
          type: "source.save",
          campaignId,
          kind: "meta_ads",
          name: "Atlas Ads",
          accountId: "42",
          purchaseAction: "purchase",
          pageId: "page-1",
          adSetId: null,
          channelId,
        });
        const overview = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
        assert.deepInclude(overview.sources?.[0], { accountId: "42", hasToken: true });
        assert.notInclude(JSON.stringify(overview), META_TOKEN);
        const reel = yield* ready("instagram", "17841400000000001", {});
        yield* studio.execute({ type: "release.publish", campaignId, releaseId: reel });
        const live = yield* until(studio, campaignId, (c) => c.releases[1]?.status === "live");
        assert.equal(live.releases[1]?.bindings[0]?.externalId, INSTAGRAM_POST);
      }),
    ),
  );

  it.live("posts a reel to a Facebook Page with the token Instagram already has", () =>
    withCompany(({ studio, server, clientId, campaignId, ready, posted }) =>
      Effect.gen(function* () {
        const { channels, requests } = server;
        const connect = { type: "channel.token", clientId, channel: "facebook" } as const;
        assert.equal((yield* Effect.flip(studio.execute(connect))).code, "blocked");
        yield* studio.execute({ ...connect, channel: "instagram", token: META_TOKEN });
        // The other Page only lets this token read, so there is nothing to choose.
        assert.isNotNull((yield* studio.execute(connect)).id);
        const overview = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
        assert.deepInclude(
          overview.channels?.find((c) => c.channel === "facebook"),
          { accountId: "page-1", name: "Atlas Lamps", status: "connected" },
        );
        assert.notInclude(JSON.stringify(overview), "page-token");

        const send = (releaseId: string) =>
          studio.execute({ type: "release.publish", campaignId, releaseId });
        yield* send(yield* ready("facebook", "page-1", { aiMade: true }));
        const live = yield* until(studio, campaignId, (c) => c.releases[0]?.status === "live");
        assert.equal(live.releases[0]?.bindings[0]?.externalId, FACEBOOK_POST);
        assert.deepEqual(requests.findLast((r) => r.path.endsWith("/video_reels"))?.body, {
          upload_phase: "finish",
          video_id: FACEBOOK_POST,
          video_state: "PUBLISHED",
          description: "Ridge lamp",
          is_ai_generated: "true",
        });
        channels.views[FACEBOOK_POST] = 4200;
        yield* studio.execute({ type: "channel.read", clientId });
        const today = DateTime.formatIsoDateUtc(yield* DateTime.now);
        const report = yield* studio.report({
          campaignId,
          window: { from: addDays(today, -1), to: today },
        });
        assert.equal(report.rows[0]?.views, 4200);

        channels.facebookProblem = "Resolution too low.";
        yield* send(yield* ready("facebook", "page-1", {}));
        const failed = yield* until(studio, campaignId, (c) => c.releases[1]?.status === "failed");
        assert.include(failed.releases[1]?.statusDetail ?? "", "Resolution too low. Nothing was");

        channels.loseNextPost = true;
        yield* send(yield* ready("facebook", "page-1", {}));
        const lost = yield* until(studio, campaignId, (c) => c.releases[2]?.status === "failed");
        assert.include(lost.releases[2]?.statusDetail ?? "", "Look at the profile");
        assert.equal(posted("/video_reels"), 6);
      }),
    ),
  );

  it.live("posts what is due when the app opens, but nothing whose hour has passed", () =>
    withCompany(({ studio, server, campaignId, signIn, ready }) =>
      Effect.gen(function* () {
        yield* signIn("tiktok");
        const now = yield* DateTime.now;
        const at = (minutes: number) => DateTime.formatIso(DateTime.add(now, { minutes }));
        yield* ready("tiktok", "tiktok-1", PUBLIC, at(-5));
        yield* ready("tiktok", "tiktok-1", PUBLIC, at(-180));
        const later = yield* ready("tiktok", "tiktok-1", PUBLIC, at(60));
        yield* Effect.gen(function* () {
          const reopened = yield* Studio.Studio;
          const c = yield* until(
            reopened,
            campaignId,
            ({ releases }) => releases[0]?.status === "live" && releases[1]?.status === "failed",
          );
          assert.include(c.releases[1]?.statusDetail ?? "", "closed at the posting time");
          assert.equal(c.releases[2]?.status, "approved");
        }).pipe(studioAt(server.base));
        yield* studio.execute({ type: "release.remove", campaignId, releaseId: later });
      }),
    ),
  );

  it.live("brings views, visits and sales together and puts a picture in the store", () =>
    withCompany(({ studio, server, clientId, campaignId, signIn, ready, posted }) =>
      Effect.gen(function* () {
        const { shop, channels } = server;
        shop.scopes = ["read_products", "write_online_store_pages", "read_orders"];
        const shopId = idOf(
          yield* studio.execute({
            type: "shop.connect",
            clientId,
            domain: "atlas.myshopify.com",
            credential: { type: "token", token: SHOP_TOKEN },
          }),
        );
        yield* signIn("tiktok");
        const releaseId = yield* ready("tiktok", "tiktok-1", PUBLIC);
        yield* studio.execute({ type: "release.publish", campaignId, releaseId, manual: true });
        assert.deepInclude(
          (yield* until(studio, campaignId, () => true)).releases.find((r) => r.id === releaseId),
          { status: "awaiting_confirmation", accountId: "tiktok-1" },
        );
        const today = DateTime.formatIsoDateUtc(yield* DateTime.now);
        yield* studio.execute({
          type: "release.confirm",
          campaignId,
          releaseId,
          accountId: "tiktok-1",
          externalId: `https://www.tiktok.com/@atlaslamps/video/${TIKTOK_POST}`,
          effectiveFrom: addDays(today, -3),
        });
        const tag = (yield* until(studio, campaignId, () => true)).releases[0]?.tag ?? "";
        channels.views[TIKTOK_POST] = 9000;
        shop.visits = [
          { day: addDays(today, -2), utm_content: tag, sessions: "30" },
          { day: addDays(today, -1), utm_content: tag, sessions: "12" },
          { day: addDays(today, -1), utm_content: "fw-other", sessions: "500" },
        ];
        const read = Effect.gen(function* () {
          yield* studio.execute({ type: "shop.measure", shopId });
          const found = yield* studio.execute({ type: "shop.marketing", shopId });
          return found.marketing?.[0]?.posts[0];
        });
        // Without the reports permission the visits stay unknown. The rest still counts.
        assert.deepInclude(yield* read, { impressions: 9000, clicks: null, orders: 0 });
        shop.scopes = [...shop.scopes, "read_reports"];
        channels.views[TIKTOK_POST] = 9400;
        // What came in today belongs to a day that is not over.
        assert.deepInclude(yield* read, { impressions: 9000, clicks: 42, orders: 0 });
        const window = { from: addDays(today, -3), to: today };
        assert.equal((yield* studio.report({ campaignId, window })).rows[0]?.views, 9400);

        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { root } = yield* studioPaths();
        const file = path.join(root, "art.png");
        yield* fs.writeFile(file, PIXEL);
        const assetId = idOf(
          yield* studio.execute({
            type: "media.import",
            campaignId,
            from: { type: "path", path: file },
          }),
        );
        const made = yield* studio.execute({
          type: "site.create",
          clientId,
          shopId,
          name: "Ridge",
          productIds: [PRODUCT_ID],
        });
        const siteId = idOf(made);
        const site = studio.site({ siteId }).pipe(Stream.runHead, Effect.map(Option.getOrThrow));
        const page = (yield* site)?.pages.find((item) => item.id === made.firstProductPageId);
        const section = page?.sections.find((item) => item.kind === "product");
        assert.isDefined(section);
        const place = {
          type: "site.image",
          siteId,
          pageId: page?.id ?? "",
          sectionId: section.id,
          sourceCampaignId: campaignId,
          assetId,
          alt: "Lamp on a desk",
        } as const;
        assert.equal((yield* Effect.flip(studio.execute(place))).code, "blocked");
        shop.scopes = [...shop.scopes, "write_files"];
        yield* studio.execute({ type: "shop.refresh", shopId });
        assert.include((yield* Effect.flip(studio.execute(place))).message, "rights");
        assert.equal(posted("/shop-upload"), 0);
        yield* studio.execute({
          type: "media.rights",
          campaignId,
          assetId,
          rights: { status: "cleared", expiresAt: null, note: "Ours" },
        });
        yield* studio.execute(place);
        yield* studio.execute(place);
        assert.equal(posted("/shop-upload"), 1);
        const placed = (yield* site)?.pages
          .flatMap((item) => item.sections)
          .find((item) => item.id === section.id);
        assert.deepEqual(placed?.images[0], {
          url: server.base + "/lamp.png",
          alt: "Lamp on a desk",
        });
      }),
    ),
  );
}
