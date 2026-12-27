import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { StudioCampaignView } from "@t3tools/contracts";
import { baseDirection, sceneRows } from "@t3tools/shared/studio/ugc";
import { postCopy } from "@t3tools/shared/studio/clientReview";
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
import { creditUsage } from "@t3tools/shared/studio/credits";
import { PIXEL, startStudioProviders } from "../../testkit/studioProviders.ts";
import { FetchHttpClient, HttpClient } from "effect/http";
import { META_TOKEN, SHOP_TOKEN, startStudioAccounts } from "../../testkit/studioAccounts.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import { studioPaths } from "./mediaFiles.ts";
import * as Studio from "./Studio.ts";

const profile = McpClientOAuth.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "fieldwork-accounts-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
);
type Service = Studio.Studio["Service"];
const accounts = Effect.acquireRelease(
  Effect.promise(() => startStudioAccounts()),
  (server) => Effect.sync(server.close),
);
const studioAt = (base: string, creativeBase = base) =>
  Effect.provide(
    Studio.layer.pipe(
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({
            FIELDWORK_HIGGSFIELD_MCP_URL: creativeBase + "/higgsfield/mcp",
            FIELDWORK_META_API_URL: base,
            FIELDWORK_SHOPIFY_URL: base,
          }),
        ),
      ),
    ),
  );
const until = (studio: Service, campaignId: string, ready: (c: StudioCampaignView) => boolean) =>
  studio.campaign({ campaignId }).pipe(
    Stream.filter((c): c is StudioCampaignView => c !== null && ready(c)),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.timeout("20 seconds"),
  );
const get = (studio: Service, campaignId: string) => until(studio, campaignId, () => true);
const idOf = (result: { readonly id: string | null }) => {
  assert.isNotNull(result.id);
  return result.id;
};

const campaign = Effect.fn("test.campaign")(function* (studio: Service) {
  const clientId = idOf(
    yield* studio.execute({ type: "client.save", name: "Atlas", timezone: "UTC", currency: "USD" }),
  );
  const campaignId = idOf(
    yield* studio.execute({ type: "campaign.create", clientId, name: "Altitude", brief: "" }),
  );
  yield* studio.execute({
    type: "edit",
    campaignId,
    edits: [{ type: "shot.add", shotId: "opening", name: "Opening" }],
  });
  return campaignId;
});

/** A release with an approved local movie, one step before it is published. */
const approved = Effect.fn("test.release")(function* (
  studio: Service,
  campaignId: string,
  name: string,
  publisher: "manual" | "meta_ads",
) {
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const { root } = yield* studioPaths();
  const file = path.join(root, name + ".mp4");
  yield* spawner.string(
    ChildProcess.make("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=red:s=32x32:r=30:d=1",
      "-c:v",
      "mpeg4",
      file,
    ]),
  );
  const assetId = idOf(
    yield* studio.execute({ type: "media.import", campaignId, from: { type: "path", path: file } }),
  );
  yield* studio.execute({
    type: "media.rights",
    campaignId,
    assetId,
    rights: { status: "cleared", expiresAt: null, note: "Test footage" },
  });
  const versionId = idOf(
    yield* studio.execute({ type: "version.create", campaignId, name, render: false }),
  );
  yield* studio.execute({
    type: "version.master",
    campaignId,
    versionId,
    assetId,
    mappingConfirmed: true,
  });
  yield* studio.execute({ type: "version.approve", campaignId, versionId, approved: true });
  return yield* release(studio, campaignId, versionId, name, publisher);
});
const release = Effect.fn("test.bindCut")(function* (
  studio: Service,
  campaignId: string,
  versionId: string,
  name: string,
  publisher: "manual" | "meta_ads",
) {
  const releaseId = idOf(
    yield* studio.execute({
      type: "release.save",
      campaignId,
      versionId,
      name,
      channel: "meta_ads",
      accountId: "act_77",
      caption: name,
      offer: "",
      landingUrl: "https://atlas.example/altitude",
      scheduledAt: null,
      checkpointDays: 7,
      publisher,
      controlReleaseId: null,
      hypothesis: "",
    }),
  );
  yield* studio.execute({ type: "release.approve", campaignId, releaseId });
  return releaseId;
});
const source = {
  type: "source.save",
  kind: "meta_ads",
  name: "Atlas ads",
  accountId: "act_77",
  purchaseAction: "offsite_conversion.fb_pixel_purchase",
  pageId: "p1",
  adSetId: "s1",
} as const;

if (process.env.FIELDWORK_TEST_FFMPEG === "1") {
  it.live(
    "takes a generated opening and local footage through a paused ad to reconciled results",
    () =>
      Effect.gen(function* () {
        const server = yield* accounts;
        const creative = yield* Effect.acquireRelease(
          Effect.promise(() => startStudioProviders()),
          (s) => Effect.sync(s.close),
        );
        creative.behavior.pollsBeforeDone = 0;
        yield* Effect.gen(function* () {
          const studio = yield* Studio.Studio;
          const campaignId = yield* campaign(studio);
          const connectionId = idOf(
            yield* studio.execute({
              type: "connection.create",
              mode: "live",
              provider: "higgsfield",
            }),
          );
          const { url } = yield* studio.execute({ type: "connection.authorize", connectionId });
          assert.isNotNull(url);
          yield* HttpClient.get(url);
          const connected = yield* until(studio, campaignId, (c) =>
            c.connections.some((a) => a.id === connectionId && a.status === "connected"),
          );
          assert.isDefined(connected.connections[0]);
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const { root } = yield* studioPaths();
          const clip = path.join(root, "camera.mp4");
          const frame = path.join(root, "frame.png");
          const motion = path.join(root, "motion.mp4");
          yield* fs.writeFile(frame, PIXEL);
          for (const [input, file] of [
            ["testsrc2=s=96x64:r=30:d=1", clip],
            ["color=c=blue:s=96x64:r=30:d=1", motion],
          ] as const)
            yield* spawner.string(
              ChildProcess.make("ffmpeg", [
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                input,
                "-c:v",
                "mpeg4",
                file,
              ]),
            );
          creative.media.video = Buffer.from(yield* fs.readFile(motion));
          const step = { shotId: "opening", nodeId: "opening-video" };
          yield* studio.execute({
            type: "media.import",
            campaignId,
            from: { type: "path", path: frame },
            use: { as: "take", shotId: "opening", nodeId: "opening-image" },
          });
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [
              { type: "campaign.update", patch: { format: { width: 96, height: 64, fps: 30 } } },
              {
                type: "node.model",
                ...step,
                connectionId,
                modelId: "video:seedance_2_5",
                acceptReset: true,
              },
              {
                type: "node.update",
                ...step,
                patch: {
                  prompt: "Push in on the mountain",
                  fields: {
                    ...baseDirection(),
                    beat: "Opening",
                    setup: "Product close-up",
                    line: "Watch this.",
                    subtitles: false,
                  },
                },
              },
              { type: "shot.add", shotId: "camera", name: "Camera" },
              ...["opening", "camera"].map((shotId) => ({
                type: "shot.update" as const,
                shotId,
                patch: { durationFrames: 20 },
              })),
            ],
          });
          yield* studio.execute({
            type: "media.import",
            campaignId,
            from: { type: "path", path: clip },
            use: { as: "take", shotId: "camera", nodeId: "camera-video" },
          });
          const reviewId = idOf(yield* studio.execute({ type: "run.review", campaignId, ...step }));
          yield* studio.execute({ type: "run.approve", campaignId, reviewId });
          const made = yield* until(
            studio,
            campaignId,
            (c) => c.runs[0]?.status === "succeeded" || c.runs[0]?.status === "failed",
          );
          assert.equal(made.runs[0]?.status, "succeeded", made.runs[0]?.detail ?? "Missing motion");
          const summary = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
          const payer = summary.connections[0];
          assert.isDefined(payer);
          const balance = creditUsage(
            payer,
            summary.creditDays ?? [],
            DateTime.toEpochMillis(yield* DateTime.now),
          );
          assert.equal(payer.credits, 512);
          assert.equal(balance.charged, 0);
          assert.equal(balance.estimated, 9);
          const versionId = idOf(
            yield* studio.execute({
              type: "version.create",
              campaignId,
              name: "Impact",
              render: false,
            }),
          );
          yield* studio.execute({ type: "version.render", campaignId, versionId });
          const cut = yield* get(studio, campaignId);
          assert.lengthOf(
            cut.assets.find((a) => a.origin.type === "render")?.sourceAssetIds ?? [],
            2,
          );
          for (const asset of cut.assets)
            yield* studio.execute({
              type: "media.rights",
              campaignId,
              assetId: asset.id,
              rights: { status: "cleared", expiresAt: null, note: "Fixture" },
            });
          yield* studio.execute({ type: "version.approve", campaignId, versionId, approved: true });
          const releaseId = yield* release(studio, campaignId, versionId, "Impact", "meta_ads");
          const metaId = idOf(yield* studio.execute({ ...source, campaignId, token: META_TOKEN }));
          yield* studio.execute({ type: "release.publish", campaignId, releaseId });
          const paused = yield* until(
            studio,
            campaignId,
            (c) => c.releases[0]?.status === "awaiting_confirmation",
          );
          const externalId = paused.releases[0]?.preparedId;
          assert.isDefined(externalId);
          assert.equal(server.requests.find((r) => r.path.endsWith("/ads"))?.body.status, "PAUSED");
          const today = DateTime.formatIsoDateUtc(yield* DateTime.now);
          const window = { from: addDays(today, -6), to: addDays(today, -4) };
          yield* studio.execute({
            type: "release.confirm",
            campaignId,
            releaseId,
            accountId: "act_77",
            externalId,
            effectiveFrom: window.from,
          });
          const { releases } = yield* get(studio, campaignId);
          const tag = releases[0]?.tag;
          const frozen = releases[0]?.frozen;
          assert.isOk(frozen);
          const capture = {
            type: "results.retention",
            campaignId,
            releaseId,
            sha256: frozen!.sha256,
            window,
            text: "second,percent\n0,100\n1,60",
          } as const;
          assert.equal(
            (yield* Effect.flip(studio.execute({ ...capture, sha256: "wrong" }))).code,
            "blocked",
          );
          yield* studio.execute(capture);
          yield* studio.execute(capture);
          assert.lengthOf((yield* get(studio, campaignId)).releases[0]?.retention ?? [], 1);
          const adDay = (ad_id: string, day: string, bought: string) => ({
            ad_id,
            date_start: day,
            spend: "100.50",
            impressions: "1000",
            outbound_clicks: [{ action_type: "outbound_click", value: "20" }],
            actions: [
              { action_type: "video_view", value: "400" },
              // Overlapping names for the same purchases, and a longer window than the reports use.
              { action_type: "purchase", value: "90", "1d_click": "80" },
              { action_type: source.purchaseAction, value: "50", "1d_click": bought },
            ],
          });
          server.meta.insights = [
            adDay(externalId, window.from, "4"),
            adDay(externalId, window.to, "6"),
            adDay("9999", window.to, "1"),
          ];
          const order = (id: string, day: string, content: string | null, minutes: number) => ({
            id,
            createdAt: `${day}T12:00:00Z`,
            cancelledAt: null,
            test: false,
            displayFinancialStatus: "PAID",
            currentSubtotalPriceSet: { shopMoney: { amount: "180.00" } },
            customerJourneySummary: {
              ready: true,
              lastVisit: {
                occurredAt: DateTime.formatIso(
                  DateTime.makeUnsafe(Date.parse(`${day}T12:00:00Z`) - minutes * 60_000),
                ),
                utmParameters: { content },
              },
            },
          });
          server.shop.orders = [
            order("1", window.from, tag ?? null, 30),
            order("2", window.to, tag ?? null, 60 * 25),
            order("3", window.to, null, 5),
            { ...order("4", window.to, tag ?? null, 5), cancelledAt: `${window.to}T13:00:00Z` },
            { ...order("5", window.to, tag ?? null, 5), test: true },
          ];

          const refused = yield* Effect.flip(
            studio.execute({ ...source, campaignId, kind: "shopify", accountId: "example.org" }),
          );
          assert.equal(refused.code, "invalid");
          const wrong = idOf(
            yield* studio.execute({ ...source, campaignId, sourceId: metaId, token: "expired" }),
          );
          const sync = { type: "source.sync", campaignId, window } as const;
          assert.equal(
            (yield* Effect.flip(studio.execute({ ...sync, sourceId: wrong }))).code,
            "blocked",
          );
          assert.equal((yield* get(studio, campaignId)).sources[0]?.status, "needs_token");
          yield* studio.execute({ ...source, campaignId, sourceId: wrong, token: META_TOKEN });
          const shopId = idOf(
            yield* studio.execute({
              ...source,
              campaignId,
              kind: "shopify",
              name: "Atlas store",
              accountId: "atlas.myshopify.com",
              token: SHOP_TOKEN,
            }),
          );
          yield* studio.execute({ ...sync, sourceId: wrong });
          yield* studio.execute({ ...sync, sourceId: shopId });

          const first = yield* studio.report({ campaignId, window });
          const [row] = first.rows;
          const scenes = sceneRows(yield* get(studio, campaignId), first);
          assert.equal(scenes[0]?.scene.direction.line, "Watch this.");
          assert.equal(scenes[0]?.release.retention?.[0]?.points[1]?.percent, 60);
          // The quiet middle day counts as zero, not as missing.
          assert.equal(row?.completeDays, 3);
          assert.equal(row?.spendCents, 20_100);
          assert.equal(row?.platformPurchases, 10);
          assert.equal(row?.threeSecondPlays, 800);
          assert.equal(row?.storeOrders, 1);
          assert.equal(first.eligibleOrders, 3);
          assert.equal(first.unmatchedOrders, 2);
          assert.equal(first.unboundSpendCents, 10_050);

          server.shop.scopes = ["read_orders", "read_products"];
          const storeId = idOf(
            yield* studio.execute({
              type: "shop.connect",
              clientId: paused.client.id,
              domain: "atlas.myshopify.com",
              credential: { type: "token", token: SHOP_TOKEN },
            }),
          );
          const partialReport = (yield* studio.execute({ type: "shop.marketing", shopId: storeId }))
            .marketing;
          assert.isNull(partialReport?.[0]?.posts[0]?.clicks);
          for (const sourceId of [wrong, shopId])
            yield* studio.execute({
              ...sync,
              sourceId,
              window: { from: addDays(today, -28), to: addDays(today, -1) },
            });
          const marketing = (yield* studio.execute({ type: "shop.marketing", shopId: storeId }))
            .marketing;
          assert.lengthOf(marketing ?? [], 1);
          const post = marketing?.[0]?.posts[0];
          assert.equal(post?.destination, "/altitude");
          assert.equal(post?.clicks, 40);
          assert.equal(post?.orders, 1);
          assert.equal(post?.netCents, 18000);
          server.meta.insights = [adDay(externalId, window.from, "5")];
          yield* studio.execute({ ...sync, sourceId: wrong });
          const second = yield* studio.report({ campaignId, window });
          assert.equal(second.rows[0]?.platformPurchases, 5);
          assert.equal(second.unboundSpendCents, 0);

          server.meta.timezone = "America/New_York";
          const zone = yield* Effect.flip(studio.execute({ ...sync, sourceId: wrong }));
          assert.include(zone.message, "America/New_York");

          const old = { from: addDays(today, -90), to: addDays(today, -80) };
          const partial = yield* Effect.flip(
            studio.execute({ ...sync, sourceId: shopId, window: old }),
          );
          assert.include(partial.message, "60 days");
          const saved = JSON.stringify(yield* get(studio, campaignId));
          assert.notInclude(saved, META_TOKEN);
          assert.notInclude(saved, SHOP_TOKEN);
          // Results refer to the posted timeline, even after someone changes the draft.
          const hypothesis = "Showing the result first improves retention";
          const open = {
            type: "version.open",
            campaignId,
            versionId,
            followUp: { releaseId, hypothesis },
          } as const;
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [
              { type: "shot.remove", shotId: "camera" },
              {
                type: "campaign.update",
                patch: {
                  captions: [{ startFrame: 1, endFrame: 36, text: "Before the trim" }],
                  offer: "May offer",
                  brief: "Updated",
                  audience: "Cyclists",
                  objective: "More trials",
                  name: "May launch",
                  landingUrl: "https://atlas.example/may",
                },
              },
            ],
          });
          const before = yield* get(studio, campaignId);
          assert.equal(
            (yield* Effect.flip(
              studio.execute({ ...open, followUp: { releaseId: "missing", hypothesis } }),
            )).code,
            "blocked",
          );
          assert.lengthOf((yield* get(studio, campaignId)).versions, before.versions.length);
          yield* studio.execute(open);
          const test = yield* get(studio, campaignId);
          assert.equal(test.draft.test?.controlReleaseId, releaseId);
          assert.equal(test.draft.brief, "Updated");
          assert.equal(test.draft.audience, "Cyclists");
          assert.equal(test.draft.objective, "More trials");
          assert.equal(test.draft.landingUrl, "https://atlas.example/may");
          assert.equal(test.draft.offer, "May offer");
          assert.deepEqual(
            test.draft.shots.map((s) => [s.id, s.locked]),
            [
              ["opening", false],
              ["camera", true],
            ],
          );
          assert.equal(
            (yield* Effect.flip(
              studio.execute({
                type: "edit",
                campaignId,
                edits: [{ type: "shot.lock", shotId: "camera", locked: false }],
              }),
            )).code,
            "locked",
          );
          const checkpoint = test.versions.at(-1);
          assert.isDefined(checkpoint);
          assert.equal(checkpoint.name, "Before opening test");
          assert.equal(checkpoint.captions?.[0]?.endFrame, 20);
          yield* studio.execute({ type: "version.create", campaignId, render: false });
          assert.equal(
            (yield* get(studio, campaignId)).versions.at(-1)?.test?.hypothesis,
            hypothesis,
          );
          const active = yield* get(studio, campaignId);
          const variant = active.versions.at(-1);
          assert.isDefined(variant);
          assert.equal(postCopy(active, variant).landingUrl, "https://atlas.example/altitude");
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [
              { type: "campaign.update", patch: { test: null } },
              { type: "shot.lock", shotId: "camera", locked: false },
            ],
          });
          const ended = (yield* get(studio, campaignId)).draft;
          assert.equal(ended.landingUrl, "https://atlas.example/may");
          assert.equal(ended.offer, "May offer");
          yield* studio.execute({ type: "version.open", campaignId, versionId: checkpoint.id });
          const recovered = (yield* get(studio, campaignId)).draft;
          assert.equal(recovered.landingUrl, ended.landingUrl);
          assert.equal(recovered.offer, ended.offer);
          assert.deepEqual((yield* get(studio, campaignId)).draft.shots, before.draft.shots);
          assert.deepEqual((yield* get(studio, campaignId)).draft.captions, before.draft.captions);
          yield* studio.execute({ type: "version.open", campaignId, versionId });
          const restored = (yield* get(studio, campaignId)).draft;
          assert.equal(restored.name, "May launch");
          assert.equal(restored.audience, "Cyclists");
        }).pipe(studioAt(server.base, creative.base));
      }).pipe(Effect.scoped, Effect.provide(profile)),
  );

  it.live("leaves a paused ad for a person to turn on and never repeats a lost request", () =>
    Effect.gen(function* () {
      const server = yield* accounts;
      yield* Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const campaignId = yield* campaign(studio);
        const releaseId = yield* approved(studio, campaignId, "Impact", "meta_ads");
        const publish = { type: "release.publish", campaignId, releaseId } as const;
        assert.equal((yield* Effect.flip(studio.execute(publish))).code, "blocked");
        yield* studio.execute({ ...source, campaignId, token: META_TOKEN });
        yield* studio.execute(publish);
        const ready = yield* until(
          studio,
          campaignId,
          (c) => c.releases[0]?.status === "awaiting_confirmation",
        );
        assert.equal(ready.releases[0]?.preparedId, "23850001");
        assert.lengthOf(ready.releases[0]?.bindings ?? [], 0);
        const created = server.requests.find((r) => r.path.endsWith("/ads"));
        assert.equal(created?.body.status, "PAUSED");
        assert.equal(created?.body.adset_id, "s1");
        const creative = server.requests.find((r) => r.path.endsWith("/adcreatives"));
        const { link } = creative?.body.object_story_spec.video_data.call_to_action.value ?? {};
        assert.equal(new URL(link).searchParams.get("utm_content"), ready.releases[0]?.tag);

        const second = yield* approved(studio, campaignId, "Portrait", "meta_ads");
        server.meta.loseAnswerTo = "ads";
        const before = server.requests.length;
        yield* studio.execute({ ...publish, releaseId: second });
        const lost = yield* until(studio, campaignId, (c) => c.releases[1]?.status === "failed");
        assert.include(lost.releases[1]?.statusDetail, "Ads Manager");
        const attempts = server.requests.slice(before).filter((r) => r.path.endsWith("/ads"));
        assert.lengthOf(attempts, 1);
        yield* studio.execute({ ...publish, releaseId: second, manual: true });
        assert.equal((yield* get(studio, campaignId)).releases[1]?.status, "awaiting_confirmation");
      }).pipe(studioAt(server.base));
    }).pipe(Effect.scoped, Effect.provide(profile)),
  );

  it.live("takes the currency and days of the first account a client connects", () =>
    Effect.gen(function* () {
      const server = yield* accounts;
      yield* Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const campaignId = yield* campaign(studio);
        Object.assign(server.meta, { currency: "EUR", timezone: "Europe/Berlin" });
        const sourceId = idOf(yield* studio.execute({ ...source, campaignId, token: META_TOKEN }));
        const day = addDays(DateTime.formatIsoDateUtc(yield* DateTime.now), -4);
        const sync = {
          type: "source.sync",
          campaignId,
          sourceId,
          window: { from: day, to: day },
        } as const;
        yield* studio.execute(sync);
        const { client } = yield* get(studio, campaignId);
        assert.deepEqual([client.currency, client.timezone], ["EUR", "Europe/Berlin"]);

        server.meta.currency = "USD";
        assert.include((yield* Effect.flip(studio.execute(sync))).message, "USD");
        assert.equal((yield* get(studio, campaignId)).client.currency, "EUR");
      }).pipe(studioAt(server.base));
    }).pipe(Effect.scoped, Effect.provide(profile)),
  );

  it.live("draws true colors and keeps a template away from the network", () =>
    Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { components, media } = yield* studioPaths();
      const template = Effect.fnUntraced(function* (id: string, code: string) {
        const folder = path.join(components, id);
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(
          path.join(folder, "component.json"),
          `{"name":"${id}","description":"","version":"1","fields":[]}`,
        );
        yield* fs.writeFileString(path.join(folder, "render.mjs"), code);
      });
      const picture = `export const render = ({ width, height }) =>
        \`<svg xmlns="http://www.w3.org/2000/svg" width="\${width}" height="\${height}">
          <rect width="100%" height="100%" fill="#ffffff" fill-opacity=".5"/></svg>\`;`;
      yield* template("half", picture);
      yield* template("nosy", `import "node:net"; ${picture}`);
      const campaignId = yield* campaign(studio);
      const step = { shotId: "opening", nodeId: "title" };
      const draw = Effect.fnUntraced(function* (componentId: string) {
        yield* studio.execute({
          type: "edit",
          campaignId,
          edits: [{ type: "node.component", ...step, componentId }],
        });
        return yield* studio.execute({ type: "component.render", campaignId, ...step });
      });
      yield* studio.execute({
        type: "edit",
        campaignId,
        edits: [
          { type: "campaign.update", patch: { format: { width: 32, height: 32, fps: 10 } } },
          { type: "shot.update", shotId: "opening", patch: { durationFrames: 2 } },
          { type: "node.add", ...step, kind: "graphic" },
        ],
      });
      yield* draw("half");
      const file = (yield* fs.readDirectory(media, { recursive: true })).find((name) =>
        name.endsWith("half.mp4"),
      );
      const stats = yield* spawner.string(
        ChildProcess.make("ffmpeg", [
          "-v",
          "error",
          "-i",
          path.join(media, file ?? ""),
          "-frames:v",
          "1",
          "-vf",
          "signalstats,metadata=print:file=-",
          "-f",
          "null",
          "-",
        ]),
      );
      // Half-white over black is luma 126 in a video that keeps black at 16 and white at 235.
      assert.approximately(Number(/YAVG=([\d.]+)/u.exec(stats)?.[1]), 126, 2);

      yield* Effect.flip(draw("nosy"));
      assert.lengthOf((yield* get(studio, campaignId)).takes, 1);
    }).pipe(Effect.provide(Studio.layer), Effect.scoped, Effect.provide(profile)),
  );

  it.live("draws a template over footage, saves it as a take and cuts variations from takes", () =>
    Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { components } = yield* studioPaths();
      const campaignId = yield* campaign(studio);
      const step = { shotId: "opening", nodeId: "title" };
      yield* studio.execute({
        type: "edit",
        campaignId,
        edits: [
          { type: "campaign.update", patch: { format: { width: 96, height: 64, fps: 10 } } },
          { type: "shot.update", shotId: "opening", patch: { durationFrames: 8 } },
          { type: "node.add", ...step, kind: "graphic" },
          { type: "node.component", ...step, componentId: "title-card" },
          { type: "node.update", ...step, patch: { fields: { headline: "Altitude" } } },
          { type: "shot.update", shotId: "opening", patch: { outputNodeId: "title" } },
        ],
      });
      const draw = { type: "component.render", campaignId, ...step } as const;
      yield* studio.execute(draw);
      yield* studio.execute({
        type: "edit",
        campaignId,
        edits: [{ type: "node.update", ...step, patch: { fields: { headline: "Ridge" } } }],
      });
      yield* studio.execute(draw);
      const drawn = yield* get(studio, campaignId);
      assert.deepEqual(
        drawn.takes.map((take) => take.component?.fields.headline),
        ["Altitude", "Ridge"],
      );
      const assetIds = drawn.takes.flatMap((take) => take.assetIds);
      assert.equal(drawn.assets[0]?.durationSeconds, 0.8);
      assert.notEqual(drawn.assets[0]?.sha256, drawn.assets[1]?.sha256);

      const made = yield* studio.execute({
        type: "version.variations",
        campaignId,
        shotId: "opening",
        assetIds,
        render: true,
      });
      const { draft, versions } = yield* get(studio, campaignId);
      assert.deepEqual(draft, drawn.draft);
      assert.deepEqual(
        versions.map((v) => [v.createdBy, v.clips[0]?.assetId, v.renderStatus]),
        assetIds.map((id) => ["automation", id, "ready"]),
      );
      assert.notInclude(made.message, "Not rendered");

      // A template is somebody's code. It gets its own folder and nothing else.
      yield* fs.writeFileString(
        path.join(components, "title-card", "render.mjs"),
        'import fs from "node:fs"; export const render = () => fs.readFileSync("/etc/hosts", "utf8");',
      );
      assert.equal((yield* Effect.flip(studio.execute(draw))).code, "unavailable");
      assert.lengthOf((yield* get(studio, campaignId)).takes, 2);
    }).pipe(Effect.provide(Studio.layer), Effect.scoped, Effect.provide(profile)),
  );
}

it.live("opens the example on a finished week that adds up", () =>
  Effect.gen(function* () {
    const studio = yield* Studio.Studio;
    const campaignId = idOf(yield* studio.execute({ type: "demo.create" }));
    const { releases } = yield* get(studio, campaignId);
    const binding = releases[0]?.bindings[0];
    assert.isDefined(binding);
    const window = { from: binding.effectiveFrom, to: binding.effectiveTo ?? "" };
    const report = yield* studio.report({ campaignId, window });
    assert.isTrue(report.simulated);
    assert.equal(report.total.spendCents, 1_080_000);
    assert.equal(report.total.platformPurchases, 360);
    assert.deepEqual([report.matchedOrders, report.eligibleOrders], [326, 368]);
    assert.deepEqual(
      report.rows.map((row) => [row.hold, row.outboundCtr, Math.round(row.storeCpaCents ?? 0)]),
      [
        [0.38, 0.018, 2769],
        [0.52, 0.014, 3529],
        [0.31, 0.011, 4235],
      ],
    );
    const findingId = idOf(yield* studio.execute({ type: "finding.create", campaignId, window }));
    yield* studio.execute({ type: "finding.try", campaignId, findingId });
    const next = yield* get(studio, campaignId);
    assert.equal(next.findings[0]?.confidence, "consistent");
    assert.deepEqual(
      next.draft.shots.map((shot) => shot.locked),
      [false, true, true],
    );
    assert.equal(next.draft.test?.controlReleaseId, releases[0]?.id);
  }).pipe(Effect.provide(Studio.layer), Effect.scoped, Effect.provide(profile)),
);
