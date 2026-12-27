// oxlint-disable-next-line effecttsgo/node-builtin-import -- Sign the fixture callback the same way Shopify signs a return.
import * as NodeCrypto from "node:crypto";
import * as EffectCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { StudioError, StudioSite } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { HttpClient, FetchHttpClient } from "effect/http";
import {
  PRODUCT_ID,
  SHOP_APP,
  SHOP_TOKEN,
  startStudioAccounts,
} from "../../testkit/studioAccounts.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import { StudioActor } from "./actor.ts";
import * as Studio from "./Studio.ts";

const profile = McpClientOAuth.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "fieldwork-shops-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, EffectCrypto.layer, FetchHttpClient.layer)),
);
const DOMAIN = "atlas.myshopify.com";
const PAGES = ["read_products", "write_online_store_pages"];
const idOf = (result: { readonly id: string | null }) => {
  assert.isNotNull(result.id);
  return result.id;
};
const company = (name: string) =>
  ({ type: "client.save", name, timezone: "UTC", currency: "USD" }) as const;

/** A company with the stand-in store connected and one product laid out as a page. */
const withStore = <A, E>(
  test: (at: {
    readonly studio: Studio.Studio["Service"];
    readonly shop: Awaited<ReturnType<typeof startStudioAccounts>>["shop"];
    readonly writes: () => ReadonlyArray<{
      readonly input?: Record<string, unknown>;
      readonly page: Record<string, unknown>;
    }>;
    readonly clientId: string;
    readonly shopId: string;
    readonly siteId: string;
    readonly pageId: string;
    readonly site: Effect.Effect<StudioSite, StudioError>;
  }) => Effect.Effect<
    A,
    E,
    | ServerSecretStore.ServerSecretStore
    | HttpClient.HttpClient
    | ServerConfig.ServerConfig
    | FileSystem.FileSystem
    | ChildProcessSpawner.ChildProcessSpawner
  >,
) =>
  Effect.gen(function* () {
    const accounts = yield* Effect.acquireRelease(
      Effect.promise(() => startStudioAccounts()),
      (server) => Effect.sync(server.close),
    );
    const { shop, base, requests } = accounts;
    shop.scopes = PAGES;
    return yield* Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const clientId = idOf(yield* studio.execute(company("Atlas")));
      const shopId = idOf(
        yield* studio.execute({
          type: "shop.connect",
          clientId,
          domain: `https://${DOMAIN}/admin`,
          credential: { type: "token", token: SHOP_TOKEN },
        }),
      );
      const createdSite = yield* studio.execute({
        type: "site.create",
        clientId,
        shopId,
        name: "Ridge",
        productIds: [PRODUCT_ID],
      });
      const siteId = idOf(createdSite);
      const site = studio.site({ siteId }).pipe(
        Stream.runHead,
        Effect.map(Option.getOrThrow),
        Effect.map((found) => {
          assert.isNotNull(found);
          return found;
        }),
      );
      const pageId = (yield* site).pages.find((page) => page.kind === "product")?.id ?? "";
      assert.equal(createdSite.firstProductPageId, pageId);
      const writes = () =>
        requests.flatMap(({ body }) =>
          String(body.query).startsWith("mutation") ? [body.variables] : [],
        );
      return yield* test({ studio, shop, writes, clientId, shopId, siteId, pageId, site });
    }).pipe(
      Effect.provide(
        Studio.layer.pipe(
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({
                FIELDWORK_CJ_URL: base,
                FIELDWORK_SHOPIFY_URL: base,
                FIELDWORK_SHOPIFY_CLIENT_ID: SHOP_APP.appId,
                FIELDWORK_SHOPIFY_CLIENT_SECRET: SHOP_APP.appSecret,
                FIELDWORK_SHOPIFY_CALLBACK_PORT: "48273",
                FIELDWORK_SHOPIFY_CLI: new URL("../../testkit/shopifyCli.mjs", import.meta.url)
                  .pathname,
              }),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(profile));

it.live("creates a company from Shopify only after a verified first connection", () =>
  Effect.gen(function* () {
    const accounts = yield* Effect.acquireRelease(
      Effect.promise(() => startStudioAccounts()),
      (server) => Effect.sync(server.close),
    );
    accounts.shop.scopes = PAGES;
    yield* Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const connect = (token: string) =>
        studio.execute({
          type: "shop.connect",
          clientId: null,
          domain: DOMAIN,
          timezone: "America/Los_Angeles",
          credential: { type: "token", token },
        });
      const snapshot = () => studio.overview().pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.equal((yield* Effect.flip(connect("typo"))).code, "blocked");
      assert.lengthOf((yield* snapshot()).clients, 0);
      yield* connect(SHOP_TOKEN);
      const overview = yield* snapshot();
      assert.lengthOf(overview.clients, 1);
      assert.equal(overview.clients[0]?.name, "Atlas");
      assert.equal(overview.clients[0]?.timezone, "America/Los_Angeles");
      assert.equal(overview.shops?.[0]?.clientId, overview.clients[0]?.id);
    }).pipe(
      Effect.provide(
        Studio.layer.pipe(
          Layer.provide(
            ConfigProvider.layer(
              ConfigProvider.fromUnknown({ FIELDWORK_SHOPIFY_URL: accounts.base }),
            ),
          ),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(profile)),
);

it.live("keeps a store's credentials out of everything it answers, and with its own company", () =>
  withStore(({ studio, shop, clientId, shopId, site }) =>
    Effect.gen(function* () {
      const connect = (domain: string, token: string) =>
        Effect.flip(
          studio.execute({
            type: "shop.connect",
            clientId,
            domain,
            credential: { type: "token", token },
          }),
        );
      assert.equal((yield* connect("atlas.example", SHOP_TOKEN)).code, "invalid");
      assert.equal(
        (yield* connect("atlas.myshopify.com.evil.example", SHOP_TOKEN)).code,
        "invalid",
      );
      assert.equal((yield* connect("other.myshopify.com", SHOP_TOKEN)).code, "invalid");
      assert.equal((yield* connect(DOMAIN, "mistyped")).code, "blocked");

      // A failed attempt leaves the working connection as it was.
      const listed = yield* studio.execute({ type: "shop.products", shopId, query: "" });
      assert.equal(listed.shopProducts?.items[0]?.title, "Ridge <Lamp>");
      const { shopProduct } = yield* studio.execute({
        type: "shop.product",
        shopId,
        productId: PRODUCT_ID,
      });
      assert.equal(shopProduct?.unitCosts[0]?.amount, "12.34");
      const overview = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
      assert.lengthOf(overview.shops ?? [], 1);
      const drafted = JSON.stringify([overview, yield* site]);
      assert.notInclude(drafted, SHOP_TOKEN);
      assert.notInclude(drafted, "12.34");

      const picture = shopProduct?.images[0]?.url ?? "";
      const read = yield* studio.execute({ type: "shop.image", shopId, url: picture });
      assert.equal(read.shopImage?.mimeType, "image/png");
      assert.equal(
        (yield* Effect.flip(
          studio.execute({ type: "shop.image", shopId, url: "http://169.254.169.254/latest" }),
        )).code,
        "invalid",
      );

      const other = idOf(yield* studio.execute(company("Boreal")));
      assert.equal(
        (yield* Effect.flip(
          studio.execute({ type: "site.create", clientId: other, shopId, name: "Taken" }),
        )).code,
        "not_found",
      );

      // An app's token lasts a day. A newer one replaces it without asking anyone.
      yield* studio.execute({
        type: "shop.connect",
        clientId,
        domain: DOMAIN,
        credential: { type: "app", ...SHOP_APP },
      });
      shop.day += 1;
      yield* studio.execute({ type: "shop.products", shopId, query: "lamp" });

      const secrets = yield* ServerSecretStore.ServerSecretStore;
      assert.isTrue(Option.isSome(yield* secrets.get(`fieldwork-shop-${shopId}`)));
      yield* studio.execute({ type: "shop.remove", shopId });
      assert.isTrue(Option.isNone(yield* secrets.get(`fieldwork-shop-${shopId}`)));
    }),
  ),
);

it.live("sends a page only as reviewed, hidden at first, and asks before changing a live one", () =>
  withStore(({ studio, shop, writes, siteId, pageId, site }) =>
    Effect.gen(function* () {
      const review = studio.execute({ type: "page.review", siteId, pageId }).pipe(
        Effect.map(({ pageReview }) => {
          assert.isDefined(pageReview);
          return pageReview;
        }),
      );
      const send = (reviewId: string, changesLivePage = false) =>
        studio.execute({ type: "page.send", reviewId, changesLivePage });
      const describe = (description: string) =>
        studio.execute({
          type: "site.edit",
          siteId,
          edits: [{ type: "page.update", pageId, description }],
        });

      const old = yield* review;
      assert.deepInclude(old, { action: "create", live: false });
      assert.include(old.html, "Ridge &lt;Lamp&gt;");
      assert.lengthOf(writes(), 0);
      yield* describe("Changed after the review");
      assert.equal((yield* Effect.flip(send(old.id))).code, "stale");

      shop.price = "52.00";
      const priced = yield* review;
      assert.deepEqual(priced.notes, ["price_changed"]);
      assert.include(priced.html, "$52.00");
      yield* send(priced.id);
      assert.lengthOf(writes(), 1);
      assert.isFalse(writes()[0]?.page.isPublished);
      assert.equal(writes()[0]?.page.body, priced.html);
      assert.equal((yield* Effect.flip(send(priced.id))).code, "stale");

      const [page] = shop.pages;
      assert.isDefined(page);
      Object.assign(page, { isPublished: true, updatedAt: "2026-12-23T00:00:00Z" });
      yield* describe("A lamp for late reading");
      const live = yield* review;
      assert.deepInclude(live, { action: "update", live: true });
      assert.deepEqual(live.notes, ["edited_in_shopify"]);
      assert.equal((yield* Effect.flip(send(live.id))).code, "needs_confirmation");
      assert.lengthOf(writes(), 1);
      yield* send((yield* review).id, true);
      assert.lengthOf(writes(), 2);
      assert.notProperty(writes()[1]?.page, "isPublished");

      // Undoing words here does not forget the page they were sent to.
      yield* studio.execute({ type: "site.undo", siteId });
      const undone = (yield* site).pages.find((item) => item.id === pageId);
      assert.equal(undone?.remote?.pageId, page.id);
    }),
  ),
);

it.live("finds a page whose answer was lost instead of making a second one", () =>
  withStore(({ studio, shop, writes, siteId, pageId, site }) =>
    Effect.gen(function* () {
      const review = studio.execute({ type: "page.review", siteId, pageId }).pipe(
        Effect.map(({ pageReview }) => {
          assert.isDefined(pageReview);
          return pageReview;
        }),
      );
      shop.loseNextWrite = true;
      const first = yield* review;
      const lost = yield* Effect.flip(
        studio.execute({ type: "page.send", reviewId: first.id, changesLivePage: false }),
      );
      assert.equal(lost.code, "unavailable");
      assert.lengthOf(writes(), 1);
      const remote = (yield* site).pages.find((item) => item.id === pageId)?.remote;
      assert.equal(remote?.state, "uncertain");

      const again = yield* review;
      assert.equal(again.action, "update");
      yield* studio.execute({ type: "page.send", reviewId: again.id, changesLivePage: false });
      assert.lengthOf(shop.pages, 1);
    }),
  ),
);

it.live("lets an agent draft, but not send, connect or speak for customers", () =>
  withStore(({ studio, shop, writes, clientId, shopId, siteId, pageId, site }) =>
    Effect.gen(function* () {
      yield* studio.execute({
        type: "site.edit",
        siteId,
        edits: [
          { type: "section.add", pageId, sectionId: "why", kind: "text", patch: { title: "Why" } },
        ],
      });
      assert.equal((yield* site).updatedBy, "assistant");
      const refused = [
        {
          type: "shop.connect",
          clientId,
          domain: DOMAIN,
          credential: { type: "token", token: SHOP_TOKEN },
        },
        { type: "shop.remove", shopId },
        { type: "page.review", siteId, pageId },
        { type: "page.send", reviewId: "any", changesLivePage: true },
        { type: "site.remove", siteId },
        {
          type: "site.edit",
          siteId,
          edits: [{ type: "section.add", pageId, sectionId: "praise", kind: "quote" }],
        },
        {
          type: "site.edit",
          siteId,
          edits: [
            {
              type: "section.add",
              pageId,
              sectionId: "code",
              kind: "html",
              patch: { text: "<img src=x onerror=alert(1)>" },
            },
          ],
        },
      ] as const;
      for (const command of refused)
        assert.equal((yield* Effect.flip(studio.execute(command))).code, "blocked");
      assert.lengthOf(writes(), 0);
      assert.lengthOf(shop.pages, 0);
    }).pipe(Effect.provideService(StudioActor, "assistant")),
  ),
);

it.live(
  "stages an exact CJ variant in Store, keeps secrets private and requires a person to create a draft once",
  () =>
    withStore(({ studio, shop, shopId, writes }) =>
      Effect.gen(function* () {
        const connect = { type: "shop.cj", shopId, apiKey: "cj-test" } as const;
        yield* studio.execute(connect);
        shop.scopes = [...PAGES, "write_products"];
        yield* studio.execute({ type: "shop.refresh", shopId });
        const lookup = {
          type: "shop.source",
          shopId,
          reference: "https://www.cjdropshipping.com/product/ridge-p-12345678901.html?ref=1",
        } as const;
        assert.equal((yield* studio.execute(lookup)).supplierItem?.variants[0]?.costUSD, 7.5);
        yield* Effect.flip(
          studio.execute({
            ...lookup,
            reference: "https://cjdropshipping.com.example.com/product/ridge-p-12345678901.html",
          }),
        );
        assert.equal(
          (yield* studio.execute({
            type: "shop.shipping",
            shopId,
            variant: "blue",
            from: "CN",
            to: "US",
          })).shippingOptions?.[0]?.priceUSD,
          4.5,
        );
        const item = { sku: "CJTEST-Blue", title: "Blue Ridge" };
        yield* studio
          .execute({ type: "shop.prepare", shopId, item })
          .pipe(Effect.provideService(StudioActor, "assistant"));
        const overview = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
        assert.deepEqual(overview.shops?.[0]?.sourcing, item);
        assert.notInclude(JSON.stringify(overview), "cj-test");
        assert.notInclude(JSON.stringify(overview), "cj-standin-token");
        const draft = {
          type: "shop.draft",
          shopId,
          ...item,
          price: "29.99",
          currency: "USD",
          image: null,
        } as const;
        yield* Effect.flip(
          studio.execute(draft).pipe(Effect.provideService(StudioActor, "assistant")),
        );
        yield* Effect.flip(studio.execute({ ...draft, image: "https://invalid.example/a.jpg" }));
        assert.equal(writes().length, 0);
        assert.equal((yield* studio.execute(draft)).existing, false);
        assert.equal((yield* studio.execute(draft)).existing, true);
        assert.equal(writes().length, 1);
        assert.deepInclude(writes()[0], {
          input: {
            status: "DRAFT",
            title: item.title,
            productOptions: [{ name: "Title", position: 1, values: [{ name: "Default Title" }] }],
            variants: [
              {
                sku: item.sku,
                price: draft.price,
                optionValues: [{ optionName: "Title", name: "Default Title" }],
              },
            ],
          },
        });
        yield* studio.execute({ ...connect, apiKey: null });
        yield* Effect.flip(studio.execute(lookup));
      }),
    ),
);

it.live(
  "binds approval to the requesting store and browser, consumes it once and renews expiring access",
  () =>
    withStore(({ studio, clientId, shop }) =>
      Effect.gen(function* () {
        const start = yield* studio.execute({ type: "shop.authorize", domain: DOMAIN, clientId });
        assert.isNotNull(start.url);
        const connect = {
          type: "shop.connect",
          domain: DOMAIN,
          clientId,
          credential: { type: "oauth", attempt: idOf(start) },
        } as const;
        assert.isNull((yield* studio.execute(connect)).id);
        const response = yield* HttpClient.get(start.url).pipe(
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
        );
        assert.equal(response.status, 302);
        const auth = new URL(response.headers.location ?? "");
        assert.equal(auth.origin, "https://" + DOMAIN);
        assert.equal(auth.searchParams.get("client_id"), SHOP_APP.appId);
        assert.equal(
          auth.searchParams.get("scope"),
          "read_products,read_online_store_pages,write_online_store_pages",
        );
        const nonce = auth.searchParams.get("state") ?? "";
        const callback = auth.searchParams.get("redirect_uri") ?? "";
        const cookie = response.headers["set-cookie"]?.split(";")[0] ?? "";
        const message =
          "code=approved&host=YWJjZA==&shop=" + DOMAIN + "&state=" + nonce + "&timestamp=12345";
        const signature = NodeCrypto.createHmac("sha256", SHOP_APP.appSecret)
          .update(message)
          .digest("hex");
        const url = callback + "?" + message + "&hmac=" + signature;
        const approve = (address: string) => HttpClient.get(address, { headers: { cookie } });
        assert.equal((yield* HttpClient.get(url)).status, 403);
        assert.equal((yield* approve(url.replace("approved", "edited"))).status, 403);
        assert.equal((yield* approve(url)).status, 200);
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...connect, domain: "other.myshopify.com" }))).code,
          "blocked",
        );
        const linked = yield* studio.execute(connect);
        assert.equal((yield* Effect.flip(studio.execute(connect))).code, "blocked");
        yield* studio.execute({ type: "shop.products", shopId: idOf(linked), query: "" });
        assert.equal(shop.day, 2);
        const snapshot = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
        assert.equal(snapshot.shops?.[0]?.credential, "oauth");
        assert.notInclude(JSON.stringify(snapshot), "rotate-");
      }),
    ),
);

it.live("links an independent draft to its own store only and scopes marketing by hostname", () =>
  withStore(({ studio, clientId, shopId }) =>
    Effect.gen(function* () {
      const other = idOf(yield* studio.execute(company("Elsewhere")));
      for (const id of [clientId, other]) {
        const siteId = idOf(
          yield* studio.execute({ type: "site.create", clientId: id, name: "Starter" }),
        );
        const attach = { type: "site.attach", siteId, shopId } as const;
        if (id === clientId) yield* studio.execute(attach);
        assert.equal(
          (yield* Effect.flip(studio.execute(attach))).code,
          id === clientId ? "blocked" : "not_found",
        );
        for (const host of ["atlas.example", "atlas.example.invalid"]) {
          const campaignId = idOf(
            yield* studio.execute({ type: "campaign.create", clientId: id, name: host, brief: "" }),
          );
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [
              { type: "campaign.update", patch: { landingUrl: "https://" + host + "/product" } },
            ],
          });
        }
      }
      const rows = (yield* studio.execute({ type: "shop.marketing", shopId })).marketing;
      assert.deepEqual(
        rows?.map((r) => r.name),
        ["atlas.example"],
      );
    }),
  ),
);

it.live("publishes a sent page for a person, hides it again and follows it into its launch", () =>
  withStore(({ studio, shop, shopId, siteId, pageId }) =>
    Effect.gen(function* () {
      const publish = (live: boolean) =>
        studio.execute({ type: "page.publish", siteId, pageId, live });
      const launch = studio
        .execute({ type: "shop.marketing", shopId })
        .pipe(Effect.map((found) => found.launches?.find((item) => item.productId === PRODUCT_ID)));
      const send = Effect.gen(function* () {
        const { pageReview } = yield* studio.execute({ type: "page.review", siteId, pageId });
        yield* studio.execute({
          type: "page.send",
          reviewId: pageReview?.id ?? "",
          changesLivePage: false,
        });
      });
      assert.equal((yield* launch)?.step, "send_page");
      assert.equal((yield* Effect.flip(publish(true))).code, "blocked");
      yield* send;
      assert.equal((yield* launch)?.step, "publish_page");
      const asAgent = publish(true).pipe(Effect.provideService(StudioActor, "assistant"));
      assert.equal((yield* Effect.flip(asAgent)).code, "blocked");

      const body = shop.pages[0]?.body;
      const shown = yield* publish(true);
      assert.isTrue(shop.pages[0]?.isPublished);
      assert.equal(shop.pages[0]?.body, body);
      assert.equal(shown.url, `https://atlas.example/pages/${shop.pages[0]?.handle}`);
      assert.equal((yield* launch)?.step, "make_content");
      yield* publish(false);
      assert.isFalse(shop.pages[0]?.isPublished);

      // Words changed in Shopify were never reviewed here, so they are not made public from here.
      Object.assign(shop.pages[0] ?? {}, { updatedAt: "2026-12-23T00:00:00Z" });
      assert.equal((yield* Effect.flip(publish(true))).code, "stale");
      // Published over there instead.
      Object.assign(shop.pages[0] ?? {}, { isPublished: true });
      assert.equal((yield* launch)?.page?.state, "live");
    }),
  ),
);

if (process.env.FIELDWORK_TEST_FFMPEG === "1") {
  it.live("puts a clip in the store once and on the draft page, for a person only", () =>
    withStore(({ studio, shop, writes, shopId, clientId, siteId, pageId, site }) =>
      Effect.gen(function* () {
        const campaignId = idOf(
          yield* studio.execute({ type: "campaign.create", clientId, name: "UGC", brief: "" }),
        );
        const directory = (yield* ServerConfig.ServerConfig).stateDir;
        const clip = directory + "/shop-clip.mp4";
        yield* (yield* ChildProcessSpawner.ChildProcessSpawner).string(
          ChildProcess.make("ffmpeg", [
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=red:size=320x180:rate=24:duration=1",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            clip,
          ]),
        );
        const assetId = idOf(
          yield* studio.execute({
            type: "media.import",
            campaignId,
            from: { type: "path", path: clip },
          }),
        );
        const place = {
          type: "site.video",
          siteId,
          pageId,
          sourceCampaignId: campaignId,
          assetId,
        } as const;
        const refusal = Effect.flip(studio.execute(place)).pipe(Effect.map(({ code }) => code));
        assert.equal(yield* refusal, "blocked");
        shop.scopes = [...PAGES, "write_files"];
        yield* studio.execute({ type: "shop.refresh", shopId });
        assert.equal(yield* refusal, "blocked");
        yield* studio.execute({
          type: "media.rights",
          campaignId,
          assetId,
          rights: { status: "cleared", note: "Ours", expiresAt: null },
        });
        assert.equal(
          yield* refusal.pipe(Effect.provideService(StudioActor, "assistant")),
          "blocked",
        );
        assert.lengthOf(writes(), 0);

        yield* studio.execute(place);
        yield* studio.execute(place);
        const page = (yield* site).pages.find(({ id }) => id === pageId);
        assert.deepEqual(
          page?.sections.slice(0, 2).map(({ kind }) => kind),
          ["product", "videos"],
        );
        const [video, ...more] = page?.sections[1]?.videos ?? [];
        assert.lengthOf(more, 0);
        assert.match(video?.url ?? "", /clip-720\.mp4$/u);
        // One upload is two writes: the staged file and the store's record of it.
        assert.lengthOf(writes(), 2);

        yield* studio
          .execute({ type: "page.review", siteId, pageId })
          .pipe(
            Effect.tap(({ pageReview }) =>
              Effect.sync(() => assert.include(pageReview?.html, 'preload="none"')),
            ),
          );

        yield* studio.execute({ type: "site.custom", siteId });
        const { key } = (yield* site).code ?? { key: "" };
        const preview = yield* studio.storefront(key, `/products/${page?.product?.handle}`, null);
        const html = String(preview.body);
        assert.include(html, "clip-720.mp4");
        assert.isAbove(html.indexOf("clip-720.mp4"), html.indexOf("data-add"));
        assert.include(html, 'preload="none"');
        const exported = yield* studio.execute({
          type: "site.files",
          siteId,
          paths: ["snippets/fieldwork-clips.liquid"],
        });
        assert.include(exported.themeFiles?.[0]?.text, "clip-720.mp4");
      }),
    ),
  );
}

const BUILDER = [
  "write_products",
  "write_online_store_pages",
  "write_themes",
  "write_publications",
  "write_online_store_navigation",
];

it.live("builds the whole store in a copy of its theme, and opens it only when asked", () =>
  withStore(({ studio, shop, clientId, shopId, siteId, pageId, site }) =>
    Effect.gen(function* () {
      const build = studio.execute({ type: "site.build", siteId });
      assert.include((yield* Effect.flip(build)).message, "write_themes");
      shop.scopes = BUILDER;

      const built = yield* build;
      assert.equal(built.url, `https://${DOMAIN}/admin/themes/2/editor`);
      const [live, draft] = shop.themes;
      assert.deepEqual(live?.files, {});
      assert.equal(live?.role, "MAIN");
      assert.equal(draft?.role, "UNPUBLISHED");
      const files = draft?.files ?? {};
      const page = (yield* site).pages.find((item) => item.id === pageId);
      const template = JSON.parse(files[`templates/product.fw-${page?.handle}.json`] ?? "{}");
      for (const type of template.order) {
        const section = files[`sections/${type}.liquid`] ?? "";
        assert.include(section, "{% schema %}");
      }
      assert.include(files["templates/index.json"] ?? "", "fw-home-1");
      assert.include(files["assets/fieldwork-site.css"] ?? "", ".fw{");
      // Prices come from the store when a customer looks, never from the day it was built.
      assert.notInclude(Object.values(files).join(""), "$48.00");

      // The same draft is written to again.
      yield* studio.execute({
        type: "site.edit",
        siteId,
        edits: [{ type: "site.update", style: { accent: "#FFC60A" } }],
      });
      const launch = studio.execute({ type: "site.launch", siteId, replacesLiveTheme: true });
      assert.equal((yield* Effect.flip(launch)).code, "stale");
      yield* build;
      assert.lengthOf(shop.themes, 2);
      assert.include(shop.themes[1]?.files["assets/fieldwork-site.css"] ?? "", "#FFC60A");

      yield* launch;
      assert.equal(shop.themes[1]?.role, "MAIN");
      assert.deepEqual(
        shop.menu.items.map((item) => ("resourceId" in item ? item.resourceId : undefined) ?? null),
        [null, PRODUCT_ID],
      );
      assert.isTrue((yield* site).theme?.live);

      // A copy of the site knows nothing of the store it came from.
      const copied = yield* studio.execute({
        type: "site.open",
        clientId,
        shopId,
        site: yield* site,
      });
      const copy = yield* studio
        .site({ siteId: idOf(copied) })
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.isUndefined(copy?.theme);
      assert.lengthOf(copy?.pages ?? [], (yield* site).pages.length);

      // Building again leaves the live theme alone.
      const open = { ...shop.themes[1]?.files };
      yield* studio.execute({
        type: "site.edit",
        siteId,
        edits: [{ type: "site.update", style: { accent: "#112233" } }],
      });
      yield* build;
      assert.lengthOf(shop.themes, 3);
      assert.deepEqual(shop.themes[1]?.files, open);
      assert.isFalse((yield* site).theme?.live);
    }),
  ),
);

it.live("says so when Shopify does not let the app write themes, and keeps agents out", () =>
  withStore(({ studio, shop, siteId }) =>
    Effect.gen(function* () {
      shop.scopes = BUILDER;
      shop.themesRefused = true;
      const refused = yield* Effect.flip(studio.execute({ type: "site.build", siteId }));
      assert.include(refused.message, "write_themes");
      shop.themesRefused = false;
      const agent = studio
        .execute({ type: "site.build", siteId })
        .pipe(Effect.provideService(StudioActor, "assistant"));
      assert.equal((yield* Effect.flip(agent)).code, "blocked");
      assert.lengthOf(shop.themes, 1);
    }),
  ),
);

it.live("gives a site a theme of its own that previews, sells and can be undone", () =>
  withStore(({ studio, siteId, site }) =>
    Effect.gen(function* () {
      const write = (files: ReadonlyArray<{ path: string; text?: string; base64?: string }>) =>
        studio.execute({ type: "site.write", siteId, files });
      assert.equal((yield* Effect.flip(write([]))).code, "blocked");
      const started = yield* studio.execute({ type: "site.custom", siteId });
      assert.deepEqual(started.themeProblems, []);
      const { key } = (yield* site).code ?? { key: "" };
      assert.equal(started.previewPath, `/api/studio/storefront/${key}/`);
      const open = (path: string, post: string | null = null) =>
        studio
          .storefront(key, path, post)
          .pipe(Effect.map(({ status, body }) => ({ status, body: String(body) })));

      const product = (yield* site).pages.flatMap((page) => page.product ?? [])[0];
      const path = `/products/${product?.handle}`;
      const { themeSections: fields } = yield* studio.execute({
        type: "site.sections",
        siteId,
        path,
      });
      const questions =
        fields
          ?.find((entry) => entry.id === "main")
          ?.fields.filter((field) => field.id === "question") ?? [];
      assert.lengthOf(questions, 1);
      const question = String(questions[0]?.value);
      const set = (field: string, value: string | number) =>
        studio.execute({
          type: "site.section",
          siteId,
          template: "templates/product.json",
          sectionId: "main",
          change: { type: "set", block: questions[0]?.block ?? "", field, value },
        });
      const initial = (yield* open(path)).body;
      assert.notInclude(initial, question);
      assert.notInclude(initial, "product-clips__rail");
      assert.include(initial, "data-add");
      yield* set("review", "A specific customer quote");
      assert.notInclude((yield* open(path)).body, "A specific customer quote");
      yield* set("source", "Alex & Sam");
      yield* set("evidence_image", 1);
      yield* set("answer", "Check <the label>.");
      const answered = (yield* open(path)).body;
      assert.include(answered, "A specific customer quote");
      assert.include(answered, "Alex &amp; Sam");
      assert.include(answered, question);
      assert.include(answered, "Check &lt;the label&gt;.");
      assert.include(answered, 'class="product-proof wrap"');
      assert.include(answered, "Back to buying options");
      const plain = yield* open("/");
      assert.include(plain.body, product?.title ?? "none");
      // Every address stays inside the preview.
      assert.notMatch(plain.body, / (?:href|action)="\/(?!api\/studio\/storefront)/u);
      assert.equal((yield* open("/nothing")).status, 404);
      assert.equal((yield* Effect.flip(studio.storefront("nobody", "/", null))).code, "not_found");

      const section = `<h1>{{ section.settings.title }}</h1><p>{{ all_products['${product?.handle}'].price | money }}</p>
{% schema %}{"name":"Opening","settings":[{"type":"text","id":"title","label":"Title","default":"Soft landing"}]}{% endschema %}`;
      const saved = yield* write([
        { path: "sections/ri-hero.liquid", text: section },
        {
          path: "templates/index.json",
          text: '{"sections":{"hero":{"type":"ri-hero"},"more":{"type":"ri-hero"}},"order":["hero","more"]}',
        },
        { path: "assets/dot.png", base64: "iVBORw0KGgo=" },
      ]);
      assert.deepEqual(saved.themeProblems, []);
      assert.include((yield* open("/")).body, "Soft landing");
      assert.equal((yield* open("/assets/dot.png")).status, 200);
      const { themeSections = [] } = yield* studio.execute({
        type: "site.sections",
        siteId,
        path: "/",
      });
      const hero = themeSections.find(({ id }) => id === "hero");
      assert.equal(hero?.fields[0]?.value, "Soft landing");
      yield* studio.execute({
        type: "site.section",
        siteId,
        template: "templates/index.json",
        sectionId: "hero",
        change: { type: "set", field: "title", value: "Land softly" },
      });
      assert.include((yield* open("/")).body, "Land softly");
      yield* studio.execute({ type: "site.undo", siteId });
      assert.notInclude((yield* open("/")).body, "Land softly");

      // The cart answers the way a store's does.
      const variant = product?.variants[0]?.id.split("/").at(-1);
      const added = yield* open(
        "/cart/add.js",
        JSON.stringify({ items: [{ id: variant, quantity: 2 }], sections: ["cart-drawer"] }),
      );
      assert.include(JSON.parse(added.body).sections["cart-drawer"], product?.title);
      assert.include((yield* open("/cart")).body, 'data-qty="3"');
      yield* open("/cart/change.js", JSON.stringify({ line: 1, quantity: 0 }));
      assert.notInclude((yield* open("/cart")).body, "data-line");

      const replace = (find: string) =>
        studio.execute({
          type: "site.replace",
          siteId,
          path: "sections/ri-hero.liquid",
          changes: [{ find, put: "h2" }],
        });
      assert.include((yield* Effect.flip(replace("h1"))).message, "2 times");
      assert.include((yield* Effect.flip(replace("h9"))).message, "not in");
      for (const wrong of [
        { path: "templates/index.json", text: "{" },
        { path: "assets/theme.js", text: "" },
        { path: "sections/x.exe", text: "" },
        { path: "layout/theme.liquid", base64: "AA==" },
      ])
        assert.equal((yield* Effect.flip(write([wrong]))).code, "invalid");
      assert.include((yield* open("/")).body, "Soft landing");
    }),
  ),
);

it.live("sends a store's own theme whole, with a theme password, and never the broken one", () =>
  withStore(({ studio, shop, clientId, shopId, siteId, site }) =>
    Effect.gen(function* () {
      shop.scopes = BUILDER;
      yield* studio.execute({ type: "site.custom", siteId });
      yield* studio.execute({
        type: "site.write",
        siteId,
        files: [
          { path: "assets/brand.css", text: ":root{--accent:#f4b400}" },
          { path: "assets/dot.png", base64: "iVBORw0KGgo=" },
        ],
      });
      const build = studio.execute({ type: "site.build", siteId });
      assert.include((yield* Effect.flip(build)).message, "write_themes");
      const unlock = (password: string) =>
        studio.execute({ type: "shop.themeAccess", shopId, password });
      assert.include((yield* Effect.flip(unlock("shptka_wrong"))).message, "Invalid password");
      yield* unlock("shptka_good");
      yield* build;
      assert.isFalse((yield* site).theme?.live);

      const config = yield* ServerConfig.ServerConfig;
      const fs = yield* FileSystem.FileSystem;
      const home = `${config.baseDir}/tools/shopify-cli/5.2.9/home/asked.jsonl`;
      const asked = (yield* fs.readFileString(home))
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const push = asked.at(-1);
      assert.deepEqual(push.args.slice(0, 3), ["push", "--unpublished", "--theme"]);
      for (const file of ["assets/dot.png", "layout/theme.liquid", "sections/cart-drawer.liquid"])
        assert.include(push.files, file);
      // Neither the live theme nor the password shows up in what the tool was called with.
      assert.notInclude(JSON.stringify(asked.map(({ args }) => args)), "shptka");
      assert.isFalse(asked.some(({ args }) => args.includes("--allow-live") || args[0] === "pull"));
      assert.isTrue(asked.filter(({ args }) => args[0] === "check").every(({ secret }) => !secret));
      assert.lengthOf(shop.themes, 1);

      yield* studio.execute({
        type: "site.write",
        siteId,
        files: [{ path: "snippets/icon.liquid", text: "BROKEN" }],
      });
      const broken = yield* Effect.flip(build);
      assert.include(broken.message, "snippets/icon.liquid");

      // A saved file brings the theme with it, under an address of its own.
      const { themeFiles = [] } = yield* studio.execute({
        type: "site.files",
        siteId,
        everything: true,
      });
      const own = themeFiles.filter(({ shared }) => !shared);
      assert.lengthOf(own, 3);
      const opened = yield* studio.execute({
        type: "site.open",
        clientId,
        site: yield* site,
        files: own.map(({ path, text, base64 }) =>
          base64 === undefined ? { path, text: text ?? "" } : { path, base64 },
        ),
      });
      const copy = yield* studio
        .site({ siteId: idOf(opened) })
        .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
      assert.deepEqual(copy?.code?.files, (yield* site).code?.files);
      assert.notEqual(copy?.code?.key, (yield* site).code?.key);
    }),
  ),
);
