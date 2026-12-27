import {
  StudioError,
  StudioShop,
  type StudioAsset,
  StudioSite,
  type StudioCommand,
  type ThreadId,
  type StudioShopMarketing,
  type StudioPageReview,
  type StudioSitePage,
  type StudioSiteSummary,
} from "@t3tools/contracts";
import {
  blankSection,
  defaultStyle,
  editSite,
  hasScripts,
  homePage,
  productPage,
  productsOf,
  refreshProduct,
  shopDomainOf,
  shopifyBody,
  slugOf,
  storeThemeFiles,
  designOf,
  productTemplate,
  numericId,
  BUILD_SCOPES,
  videoEdit,
} from "@t3tools/shared/studio/storefront";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { HttpClient } from "effect/http";
import { readProductImage, IMAGE_TYPES, MAX_IMAGE_BYTES } from "./accounts/productImage.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { type ShopifyAccess } from "./accounts/shopify.ts";
import {
  productBySku,
  draftProduct,
  canReadPages,
  canWritePages,
  createPage,
  findPage,
  readPage,
  readPages,
  readProduct,
  readProducts,
  readStore,
  requestToken,
  updatePage,
} from "./accounts/shopifyStore.ts";
import {
  copyLiveTheme,
  linkInMenu,
  type MenuLink,
  publishTheme,
  readTheme,
  sellOnline,
  setProductTemplate,
  themeReady,
  writeThemeFiles,
} from "./accounts/shopifyTheme.ts";
import { makeShopifyCli } from "./accounts/shopifyCli.ts";
import { makeSiteTheme } from "./theme/siteTheme.ts";
import { hostImage, preparedVideo, uploadVideo } from "./accounts/shopifyFiles.ts";
import { cjImage, connectCJ, readCJ, shippingCJ } from "./accounts/cj.ts";
import { launchesOf } from "@t3tools/shared/studio/launches";
import { addDays } from "@t3tools/shared/studio/metrics";
import { clearanceProblem, isGenerated } from "@t3tools/shared/studio/rights";
import { isReplaced } from "@t3tools/shared/studio/clientReview";
import { localDay } from "./measurement.ts";
import { findStudioMedia } from "./mediaFiles.ts";
import { makeShopifyOAuth, OAuthCredential } from "./accounts/shopifyOAuth.ts";
import { StudioActor } from "./actor.ts";
import type { ProviderError } from "./providers/mcp.ts";
import { result, type StudioStore } from "./StudioStore.ts";

/** `shop.measure` also reads the channels, so the studio itself runs it. */
export type ShopCommand = Extract<
  Exclude<StudioCommand, { type: "shop.measure" }>,
  { type: `shop.${string}` | `site.${string}` | "page.review" | "page.send" | "page.publish" }
>;
export const isShopCommand = (cmd: StudioCommand): cmd is ShopCommand =>
  cmd.type !== "shop.measure" && /^(?:shop|site|page)\./u.test(cmd.type);

const REVIEW_MS = 15 * 60_000;
const MAX_PAGE_BYTES = 500_000;
const MAX_VIDEO_BYTES = 100 * 1024 * 1024;
const VIDEO_TYPES: Readonly<Record<string, string>> = {
  "video/mp4": "mp4",
  "video/quicktime": "mov",
};
const HISTORY = 60;

const Credential = Schema.fromJsonString(
  Schema.Union([
    OAuthCredential,
    Schema.Struct({ type: Schema.Literal("token"), token: Schema.String }),
    Schema.Struct({
      type: Schema.Literal("app"),
      appId: Schema.String,
      appSecret: Schema.String,
    }),
  ]),
);
const readCredential = Schema.decodeUnknownEffect(Credential);
const writeCredential = Schema.encodeEffect(Credential);
const readShop = Schema.decodeUnknownEffect(Schema.fromJsonString(StudioShop));
const writeShop = Schema.encodeEffect(Schema.fromJsonString(StudioShop));
const readSite = Schema.decodeUnknownEffect(Schema.fromJsonString(StudioSite));
const writeSite = Schema.encodeEffect(Schema.fromJsonString(StudioSite));

/** A video a store was given. The address follows once the store has prepared it. */
const HostedVideo = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    file: Schema.NullOr(Schema.Struct({ url: Schema.String, poster: Schema.String })),
  }),
);
const readHosted = Schema.decodeUnknownEffect(HostedVideo);
const writeHosted = Schema.encodeEffect(HostedVideo);

const isStudioError = Schema.is(StudioError);
const fail = (code: StudioError["code"], message: string) => new StudioError({ code, message });
const storage = Effect.mapError((error: unknown) =>
  isStudioError(error) ? error : fail("internal", "Studio storage is unavailable. Try again."),
);
const asStudioError = (error: ProviderError) =>
  fail(error.reason === "signed_out" ? "blocked" : "unavailable", error.message);
const asked = Effect.mapError(asStudioError);

interface Pending {
  readonly review: StudioPageReview;
  readonly siteId: string;
  readonly pageId: string;
  readonly shopId: string;
  readonly revision: number;
  readonly remoteId: string | null;
  readonly remoteUpdatedAt: string | null;
  readonly expires: number;
}

/** A company's stores, and the storefronts made here for them. */
export const makeShops = Effect.fn("Studio.makeShops")(function* (
  {
    sql,
    campaign,
    measurement,
    execute: saveCompany,
  }: Pick<StudioStore, "sql" | "campaign" | "measurement" | "execute">,
  originOf: (domain: string) => string,
  publish: Effect.Effect<unknown>,
  cjBase: string,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const media = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const oauth = yield* makeShopifyOAuth();
  const cli = yield* makeShopifyCli();
  const accessLock = yield* Semaphore.make(1);
  const sending = yield* Semaphore.make(1);
  const placingVideo = yield* Semaphore.make(1);
  yield* sql`CREATE TABLE IF NOT EXISTS shops(id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id), body TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS sites(id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id), updated_at TEXT NOT NULL, body TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS site_history(id INTEGER PRIMARY KEY, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, body TEXT NOT NULL, undone INTEGER NOT NULL)`;
  yield* sql`CREATE INDEX IF NOT EXISTS site_steps ON site_history(site_id,undone,id)`;

  // Keep the conversation independent of undo history and of video campaigns.
  yield* sql`CREATE TABLE IF NOT EXISTS site_chats(site TEXT PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,thread TEXT UNIQUE NOT NULL,page TEXT NOT NULL)`;
  /** Pictures already copied into a store, so using one again does not add it twice. */
  yield* sql`CREATE TABLE IF NOT EXISTS shop_files(domain TEXT NOT NULL,sha256 TEXT NOT NULL,url TEXT NOT NULL,PRIMARY KEY(domain,sha256))`;
  const secretName = (id: string) => `fieldwork-shop-${id}`;
  const cjName = (id: string) => "fieldwork-cj-" + id;
  const themeName = (id: string) => "fieldwork-theme-" + id;
  const cjKey = Effect.fn("Studio.cjKey")(function* (id: string) {
    const shop = yield* shopOf(id);
    const saved = yield* secrets.get(cjName(id)).pipe(storage);
    if (!shop.cjConnected || Option.isNone(saved))
      return yield* fail("blocked", "Connect CJdropshipping in Store first.");
    yield* waitForCJ;
    return new TextDecoder().decode(saved.value);
  });
  const day = new Map<string, { readonly token: string; readonly expires: number }>();
  const reviews = new Map<string, Pending>();
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const nowMs = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
  // CJ permits one request per second. Serialize starts even when chat and Store overlap.
  const slot = yield* Semaphore.make(1);
  let nextCJ = 0;
  const waitForCJ = Effect.gen(function* () {
    const remaining = nextCJ - (yield* nowMs);
    if (remaining > 0) yield* Effect.sleep(remaining);
    nextCJ = (yield* nowMs) + 1050;
  }).pipe(slot.withPermits(1));
  const recent = new Map<string, { id: string | null; until: number }>();

  const shops = Effect.fn("Studio.shops")(function* () {
    const rows = yield* sql<{ body: string }>`SELECT body FROM shops ORDER BY rowid`;
    return yield* Effect.forEach(rows, ({ body }) => readShop(body));
  }, storage);
  const shopOf = Effect.fn("Studio.shop")(function* (id: string) {
    const shop = (yield* shops()).find((item) => item.id === id);
    return shop ?? (yield* fail("not_found", "This store was disconnected."));
  });
  const saveShop = Effect.fn("Studio.saveShop")(function* (shop: StudioShop, notify = true) {
    const body = yield* writeShop(shop);
    yield* sql`INSERT INTO shops(id,client_id,body) VALUES(${shop.id},${shop.clientId},${body})
     ON CONFLICT(id) DO UPDATE SET body=excluded.body`;
    if (notify) yield* publish;
  }, storage);
  const siteOf = Effect.fn("Studio.site")(function* (id: string) {
    const [row] = yield* sql<{ body: string }>`SELECT body FROM sites WHERE id=${id}`;
    return row ? yield* readSite(row.body) : null;
  }, storage);
  const requireSite = (id: string) =>
    siteOf(id).pipe(
      Effect.filterOrFail(
        (site) => site !== null,
        () => fail("not_found", "This site was removed."),
      ),
    );

  const accessTo = Effect.fn("Studio.shopAccess")(function* (
    shop: Pick<StudioShop, "id" | "name" | "domain">,
    fresh = false,
  ) {
    const saved = yield* secrets
      .get(secretName(shop.id))
      .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
    const again = fail("blocked", `Connect ${shop.name} again.`);
    if (Option.isNone(saved)) return yield* again;
    const credential = yield* readCredential(new TextDecoder().decode(saved.value)).pipe(
      Effect.mapError(() => again),
    );
    const origin = originOf(shop.domain);
    if (credential.type === "token") return { origin, token: credential.token };
    const now = yield* nowMs;
    if (credential.type === "oauth") {
      if (!fresh && credential.expires > now + 60000) return { origin, token: credential.token };
      if (credential.appId !== oauth.appId) return yield* again;
      const renewed = yield* oauth.exchange(origin, { refresh_token: credential.refresh });
      yield* secrets
        .set(
          secretName(shop.id),
          new TextEncoder().encode(yield* writeCredential(renewed).pipe(storage)),
        )
        .pipe(storage);
      return { origin, token: renewed.token };
    }
    const kept = day.get(shop.id);
    if (!fresh && kept && kept.expires > now) return { origin, token: kept.token };
    const { token, seconds } = yield* requestToken(origin, credential).pipe(
      Effect.mapError(asStudioError),
    );
    day.set(shop.id, { token, expires: now + Math.max(0, seconds - 300) * 1000 });
    return { origin, token };
  }, accessLock.withPermits(1));
  /** Reads can be asked again with a new day's token. Writes never go through here. */
  const ask = Effect.fn("Studio.askShop")(function* <A>(
    shop: StudioShop,
    request: (access: ShopifyAccess) => Effect.Effect<A, ProviderError, HttpClient.HttpClient>,
  ) {
    const access = yield* accessTo(shop);
    return yield* request(access).pipe(
      Effect.catchIf(
        (error) => error.reason === "signed_out" && shop.credential !== "token",
        () => accessTo(shop, true).pipe(Effect.flatMap(request)),
      ),
      Effect.tapError((error) =>
        !isStudioError(error) && error.reason === "signed_out"
          ? saveShop({ ...shop, status: "needs_attention", statusDetail: error.message }).pipe(
              Effect.ignore,
            )
          : Effect.void,
      ),
      Effect.mapError((error) => (isStudioError(error) ? error : asStudioError(error))),
    );
  });
  const verifiedShop = Effect.fn("Studio.verifiedShop")(
    function* (
      shop: Pick<StudioShop, "id" | "domain" | "credential">,
      found: Effect.Success<ReturnType<typeof readStore>>,
      clientId: string | null,
      timezone = "UTC",
    ) {
      if (found.domain.toLowerCase() !== shop.domain)
        return yield* fail("invalid", `These details belong to ${found.domain}.`);
      const companyId =
        clientId ??
        (yield* saveCompany({
          type: "client.save",
          name: found.name.trim() || shop.domain,
          currency: found.currency,
          timezone,
        }).pipe(storage)).id;
      if (!companyId) return yield* fail("internal", "Could not create the company.");
      const missing = found.scopes.includes("read_products") ? null : "read_products";
      const next: StudioShop = {
        ...shop,
        clientId: companyId,
        name: found.name || shop.domain,
        url: found.url,
        currency: found.currency,
        scopes: found.scopes,
        status: missing ? "needs_attention" : "connected",
        statusDetail: missing ? `Grant ${missing} in Shopify, then check again.` : null,
        checkedAt: yield* nowIso,
      };
      yield* saveShop(next, false);
      return next;
    },
    sql.withTransaction,
    storage,
    Effect.tap(() => publish),
  );
  const check = Effect.fn("Studio.checkShop")(function* (shop: StudioShop) {
    return yield* verifiedShop(shop, yield* ask(shop, readStore), shop.clientId);
  });

  /** Saves a change as one step. Going forward again is lost, as in any editor. */
  const commit = Effect.fn("Studio.saveSite")(
    function* (before: StudioSite, after: StudioSite, step = true) {
      const now = yield* nowIso;
      if (step) {
        yield* sql`DELETE FROM site_history WHERE site_id=${before.id} AND undone=1`;
        yield* sql`INSERT INTO site_history(site_id,body,undone) VALUES(${before.id},${yield* writeSite(before)},0)`;
        yield* sql`DELETE FROM site_history WHERE site_id=${before.id} AND id NOT IN
         (SELECT id FROM site_history WHERE site_id=${before.id} ORDER BY id DESC LIMIT ${HISTORY})`;
      }
      const next: StudioSite = {
        ...after,
        revision: before.revision + 1,
        updatedAt: now,
        ...(step ? { undo: true, redo: false, updatedBy: yield* StudioActor } : {}),
      };
      yield* sql`UPDATE sites SET updated_at=${now}, body=${yield* writeSite(next)} WHERE id=${before.id}`;
      return next;
    },
    (effect) => sql.withTransaction(effect).pipe(storage, Effect.uninterruptible),
    Effect.tap(() => publish),
  );
  const travel = Effect.fn("Studio.undoSite")(
    function* (siteId: string, back: boolean) {
      const now = yield* requireSite(siteId);
      const [row] = yield* back
        ? sql<{
            id: number;
            body: string;
          }>`SELECT id,body FROM site_history WHERE site_id=${siteId} AND undone=0 ORDER BY id DESC LIMIT 1`
        : sql<{
            id: number;
            body: string;
          }>`SELECT id,body FROM site_history WHERE site_id=${siteId} AND undone=1 ORDER BY id ASC LIMIT 1`;
      if (!row) return yield* fail("invalid", back ? "Nothing to undo." : "Nothing to redo.");
      const then = yield* readSite(row.body);
      // The row trades places with the site as it is, so the same row leads back again.
      yield* sql`UPDATE site_history SET undone=${back ? 1 : 0}, body=${yield* writeSite(now)} WHERE id=${row.id}`;
      const [left] = yield* sql<{ undo: number; redo: number }>`SELECT
       EXISTS(SELECT 1 FROM site_history WHERE site_id=${siteId} AND undone=0) AS undo,
       EXISTS(SELECT 1 FROM site_history WHERE site_id=${siteId} AND undone=1) AS redo`;
      const next: StudioSite = {
        ...then,
        // Undoing words here undoes nothing in the store, so what is known about it stays.
        pages: then.pages.map((page) => ({
          ...page,
          remote: now.pages.find((item) => item.id === page.id)?.remote ?? page.remote,
        })),
        shopId: now.shopId,
        campaignId: now.campaignId,
        ...(now.theme ? { theme: now.theme } : {}),
        revision: now.revision + 1,
        undo: left?.undo === 1,
        redo: left?.redo === 1,
        updatedAt: yield* nowIso,
      };
      yield* sql`UPDATE sites SET updated_at=${next.updatedAt}, body=${yield* writeSite(next)} WHERE id=${siteId}`;
      return next;
    },
    (effect) => sql.withTransaction(effect).pipe(storage, Effect.uninterruptible),
    Effect.tap(() => publish),
  );
  const themes = yield* makeSiteTheme({ sql, requireSite, commit });
  const siteShop = Effect.fn("Studio.siteShop")(function* (site: StudioSite) {
    if (!site.shopId) return yield* fail("blocked", "Connect a store to this site first.");
    return yield* shopOf(site.shopId);
  });
  const setRemote = Effect.fn("Studio.setRemote")(function* (
    siteId: string,
    pageId: string,
    remote: StudioSitePage["remote"],
  ) {
    const site = yield* requireSite(siteId);
    yield* commit(
      site,
      {
        ...site,
        pages: site.pages.map((page) => (page.id === pageId ? { ...page, remote } : page)),
      },
      false,
    );
  });

  const fetchImage = Effect.fn("Studio.shopImage")(function* (shop: StudioShop, address: string) {
    const url = URL.parse(address);
    const own = originOf(shop.domain);
    // The address comes from a client, so it may only lead to where a store keeps its pictures.
    if (
      !url ||
      url.username ||
      url.password ||
      !(
        (url.protocol === "https:" && url.hostname === "cdn.shopify.com") ||
        url.origin === own ||
        (shop.cjConnected && cjImage(address) === address)
      )
    )
      return yield* fail("invalid", "Choose one of the store’s own pictures.");
    if (url.hostname === "cdn.shopify.com") url.searchParams.set("width", "2048");
    return yield* readProductImage(url);
  });

  /** The site, store and Studio file someone wants on a page, once it may be used there. */
  const placing = Effect.fn("Studio.placeFile")(function* (cmd: {
    readonly siteId: string;
    readonly sourceCampaignId: string;
    readonly assetId: string;
  }) {
    const site = yield* requireSite(cmd.siteId);
    const shop = yield* siteShop(site);
    if (!shop.scopes.includes("write_files"))
      return yield* fail("blocked", "Allow adding files under Manage access, then try again.");
    const c = yield* campaign({ campaignId: cmd.sourceCampaignId }).pipe(storage);
    const asset = c?.assets.find((a) => a.id === cmd.assetId);
    if (!c || !asset || c.client.id !== site.clientId || asset.simulated)
      return yield* fail("not_found", "Choose a file this company made in Studio.");
    const issue = clearanceProblem(asset, c.assets, yield* nowMs);
    if (issue) return yield* fail("blocked", issue);
    return { site, shop, asset, library: c.assets };
  });
  const keptFile = Effect.fn("Studio.keptShopFile")(function* (
    shop: StudioShop,
    asset: StudioAsset,
  ) {
    const [kept] = yield* sql<{
      url: string;
    }>`SELECT url FROM shop_files WHERE domain=${shop.domain} AND sha256=${asset.sha256}`;
    return kept?.url;
  }, storage);
  const keepFile = (shop: StudioShop, asset: StudioAsset, url: string) =>
    sql`INSERT OR REPLACE INTO shop_files(domain,sha256,url) VALUES(${shop.domain},${asset.sha256},${url})`.pipe(
      storage,
    );
  const uploadOf = Effect.fn("Studio.shopUpload")(function* (
    asset: StudioAsset,
    extension: string,
    alt: string,
  ) {
    const file = yield* findStudioMedia(asset.id).pipe(Effect.provide(media));
    if (!file) return yield* fail("not_found", "This file is missing from the library.");
    return {
      name: `${slugOf(asset.name.replace(/\.[a-z0-9]+$/iu, "")) || "studio"}.${extension}`,
      mimeType: asset.mimeType,
      bytes: yield* fs.readFile(file.path).pipe(storage),
      alt,
    };
  });
  /** A picture for a theme's own files: from the store, or made in Studio by this company. */
  const themePicture = Effect.fn("Studio.themePicture")(function* (
    site: StudioSite,
    from: { readonly url?: string; readonly sourceCampaignId?: string; readonly assetId?: string },
  ) {
    if (from.url !== undefined) {
      const { mimeType, base64 } = yield* fetchImage(yield* siteShop(site), from.url);
      return { extension: IMAGE_TYPES[mimeType] ?? "jpg", base64 };
    }
    const c = from.sourceCampaignId
      ? yield* campaign({ campaignId: from.sourceCampaignId }).pipe(storage)
      : null;
    const asset = c?.assets.find((item) => item.id === from.assetId);
    if (!c || !asset || c.client.id !== site.clientId || asset.simulated)
      return yield* fail("not_found", "Choose a picture from the store or one made in Studio.");
    const issue = clearanceProblem(asset, c.assets, yield* nowMs);
    if (issue) return yield* fail("blocked", issue);
    const extension = IMAGE_TYPES[asset.mimeType];
    if (!extension) return yield* fail("invalid", "Choose a JPG, PNG, WebP or GIF.");
    const { bytes } = yield* uploadOf(asset, extension, "");
    return { extension, base64: Buffer.from(bytes).toString("base64") };
  });
  /** Two taps on the same clip must not put it in the store twice. */
  const hostedVideo = Effect.fn("Studio.hostShopVideo")(function* (
    shop: StudioShop,
    asset: StudioAsset,
    extension: string,
  ) {
    const kept = yield* keptFile(shop, asset);
    const known = kept ? yield* readHosted(kept).pipe(storage) : null;
    if (known?.file) return known.file;
    const upload = Effect.gen(function* () {
      const file = yield* uploadOf(asset, extension, asset.name);
      const id = yield* uploadVideo(yield* accessTo(shop), file).pipe(
        Effect.mapError(asStudioError),
      );
      // Kept before the wait, so trying again later picks this upload up.
      yield* keepFile(shop, asset, yield* writeHosted({ id, file: null }).pipe(storage));
      return id;
    });
    const ready = (id: string) => ask(shop, (access) => preparedVideo(access, id));
    let id = known?.id ?? (yield* upload);
    let found = yield* ready(id);
    if (found.missing && known) {
      id = yield* upload;
      found = yield* ready(id);
    }
    if (found.missing) {
      yield* sql`DELETE FROM shop_files WHERE domain=${shop.domain} AND sha256=${asset.sha256}`.pipe(
        storage,
      );
      return yield* fail("unavailable", "Shopify could not use this video.");
    }
    if (!found.file)
      return yield* fail(
        "unavailable",
        "Shopify is still preparing this video. Try again in a few minutes. It is not uploaded twice.",
      );
    yield* keepFile(shop, asset, yield* writeHosted({ id, file: found.file }).pipe(storage));
    return found.file;
  }, placingVideo.withPermits(1));

  const review = Effect.fn("Studio.reviewPage")(function* (siteId: string, pageId: string) {
    let site = yield* requireSite(siteId);
    const shop = yield* siteShop(site).pipe(Effect.flatMap(check));
    if (!canWritePages(shop.scopes))
      return yield* fail(
        "blocked",
        "This store has not granted write_online_store_pages. Add it to the app in Shopify, or export the page instead.",
      );
    const at = () => site.pages.find((item) => item.id === pageId);
    const first = at();
    if (!first) return yield* fail("not_found", "This page was removed.");
    const priceOf = (item: StudioSitePage["product"]) =>
      JSON.stringify(item?.variants.map((v) => [v.id, v.price, v.compareAtPrice, v.available]));
    if (first.product) {
      const { id } = first.product;
      const now = yield* nowIso;
      const product = yield* ask(shop, (access) => readProduct(access, id, now));
      // Prices on a page are fixed text, so an old one must never be what gets sent.
      if (priceOf(product) !== priceOf(first.product) || product.url !== first.product.url)
        site = yield* commit(site, refreshProduct(site, product));
    }
    const page = at() ?? first;
    const known = page.remote?.shopId === shop.id ? page.remote : null;
    const knownId = known?.pageId ?? null;
    const byId = knownId === null ? null : yield* ask(shop, (access) => readPage(access, knownId));
    const byHandle = byId ? null : yield* ask(shop, (access) => findPage(access, page.handle));
    if (byHandle && known?.state !== "uncertain")
      return yield* fail(
        "blocked",
        `${shop.name} already has a page at /pages/${page.handle}. Copy that page here, or change this page’s address.`,
      );
    const remote = byId ?? byHandle;
    const html = shopifyBody(site, page);
    const bytes = new TextEncoder().encode(html).byteLength;
    if (!html.trim()) return yield* fail("blocked", "This page has nothing on it yet.");
    if (bytes > MAX_PAGE_BYTES)
      return yield* fail("blocked", "This page is too large for Shopify. Remove some of it.");
    const id = yield* random.uuidV4().pipe(storage);
    const expires = (yield* nowMs) + REVIEW_MS;
    const details: StudioPageReview = {
      id,
      action: remote ? "update" : "create",
      shopName: shop.name,
      title: page.title,
      handle: page.handle,
      live: remote?.live ?? false,
      bytes,
      html,
      notes: [
        ...(byId && known?.updatedAt && byId.updatedAt !== known.updatedAt
          ? (["edited_in_shopify"] as const)
          : []),
        ...(first.product && priceOf(first.product) !== priceOf(page.product)
          ? (["price_changed"] as const)
          : []),
        ...(hasScripts(html) ? (["scripts"] as const) : []),
        ...(remote && remote.handle !== page.handle ? (["handle_changed"] as const) : []),
      ],
      expiresAt: DateTime.formatIso(DateTime.makeUnsafe(expires)),
    };
    for (const [key, old] of reviews)
      if (old.expires < expires - REVIEW_MS || old.pageId === pageId) reviews.delete(key);
    reviews.set(id, {
      review: details,
      siteId,
      pageId,
      shopId: shop.id,
      revision: site.revision,
      remoteId: remote?.id ?? null,
      remoteUpdatedAt: remote?.updatedAt ?? null,
      expires,
    });
    return details;
  });

  const send = Effect.fn("Studio.sendPage")(function* (
    cmd: Extract<ShopCommand, { type: "page.send" }>,
  ) {
    const pending = reviews.get(cmd.reviewId);
    // Taken before anything else, so pressing twice cannot send twice.
    reviews.delete(cmd.reviewId);
    if (!pending || pending.expires < (yield* nowMs))
      return yield* fail("stale", "Review this page again before sending it.");
    const { review: approved, siteId, pageId, remoteId } = pending;
    if (approved.live && !cmd.changesLivePage)
      return yield* fail("needs_confirmation", "Customers can see this page. Confirm the change.");
    const site = yield* requireSite(siteId);
    if (site.revision !== pending.revision || site.shopId !== pending.shopId)
      return yield* fail("stale", "The page changed after you reviewed it. Review it again.");
    const shop = yield* shopOf(pending.shopId);
    let handleMoved = false;
    if (remoteId !== null) {
      const current = yield* ask(shop, (access) => readPage(access, remoteId));
      if (current?.updatedAt !== pending.remoteUpdatedAt || current?.live !== approved.live)
        return yield* fail("stale", "The page changed in Shopify. Review it again.");
      handleMoved = current.handle !== approved.handle;
    }
    const before = site.pages.find((page) => page.id === pageId)?.remote ?? null;
    const access = yield* accessTo(shop);
    // Written down first: if the answer never comes, the next review looks for the page.
    yield* setRemote(siteId, pageId, {
      shopId: shop.id,
      pageId: remoteId,
      state: "uncertain",
      live: approved.live,
      updatedAt: pending.remoteUpdatedAt,
      writtenAt: before?.writtenAt ?? null,
    });
    const { title, handle, html: body } = approved;
    const saved = yield* (
      remoteId === null
        ? createPage(access, { title, handle, body })
        : updatePage(access, remoteId, {
            title,
            body,
            ...(handleMoved ? { handle, redirectNewHandle: true } : {}),
          })
    ).pipe(
      Effect.tapError((error) =>
        // Only a plain refusal proves that nothing was saved.
        error.reason === "lost" || error.cause !== undefined
          ? Effect.void
          : setRemote(siteId, pageId, before).pipe(Effect.ignore),
      ),
      Effect.mapError((error) =>
        error.reason === "lost" || error.cause !== undefined
          ? fail(
              "unavailable",
              "Shopify stopped answering, so the page may or may not have arrived. Review it again to check. Nothing is sent twice.",
            )
          : asStudioError(error),
      ),
    );
    yield* setRemote(siteId, pageId, {
      shopId: shop.id,
      pageId: saved.id,
      state: "linked",
      live: saved.live,
      updatedAt: saved.updatedAt,
      writtenAt: yield* nowIso,
    });
    const plain = body.startsWith("<style>") && !saved.body.includes("<style");
    return {
      ...result(
        plain
          ? "Saved, but Shopify removed the page’s styling. Use the theme export for the full design."
          : saved.live
            ? "Updated the live page"
            : "Saved as a hidden page",
        null,
        saved.id,
      ),
      url: `https://admin.shopify.com/store/${shop.domain.replace(".myshopify.com", "")}/pages/${saved.id.split("/").at(-1)}`,
    };
  }, sending.withPermits(1));

  const publishPage = Effect.fn("Studio.publishPage")(function* (
    cmd: Extract<ShopCommand, { type: "page.publish" }>,
  ) {
    const site = yield* requireSite(cmd.siteId);
    const page = site.pages.find((item) => item.id === cmd.pageId);
    const remote = page?.remote;
    if (!remote?.pageId || remote.state !== "linked" || remote.shopId !== site.shopId)
      return yield* fail("blocked", "Send this page to Shopify first.");
    const { pageId } = remote;
    const shop = yield* shopOf(remote.shopId);
    const current = yield* ask(shop, (access) => readPage(access, pageId));
    if (!current) return yield* fail("not_found", "This page was deleted in Shopify.");
    // What becomes visible must be what was reviewed here.
    if (cmd.live && current.updatedAt !== remote.updatedAt)
      return yield* fail("stale", "The page changed in Shopify. Review and send it again first.");
    const access = yield* accessTo(shop);
    const saved = yield* updatePage(access, pageId, { isPublished: cmd.live }).pipe(
      Effect.mapError(asStudioError),
    );
    yield* setRemote(cmd.siteId, cmd.pageId, {
      ...remote,
      live: saved.live,
      updatedAt: saved.updatedAt,
    });
    return {
      ...result(saved.live ? "Customers can see this page" : "Hidden from customers", null, pageId),
      url: saved.live ? new URL(`/pages/${saved.handle}`, shop.url).toString() : null,
    };
  }, sending.withPermits(1));

  const allowBuilding = Effect.fn("Studio.allowBuilding")(function* (site: StudioSite) {
    const shop = yield* siteShop(site).pipe(Effect.flatMap(check));
    const missing = ["write_products", ...BUILD_SCOPES].filter(
      // Shopify leaves out a read permission that its write permission already covers.
      (scope) =>
        !shop.scopes.includes(scope) && !shop.scopes.includes(scope.replace(/^read_/u, "write_")),
    );
    if (missing.length)
      return yield* fail("blocked", `Allow building the store first: ${missing.join(", ")}.`);
    return shop;
  });
  const productsIn = (site: StudioSite) =>
    site.pages.flatMap((page) => (page.product ? [{ page, product: page.product }] : []));
  const editorOf = (shop: StudioShop, themeId: string) =>
    `https://${shop.domain}/admin/themes/${numericId(themeId)}/editor`;
  const themeTool = Effect.fn("Studio.themeTool")(function* (shop: StudioShop) {
    if (!shop.themeAccess) return null;
    const saved = yield* secrets.get(themeName(shop.id)).pipe(storage);
    return Option.isSome(saved)
      ? { domain: shop.domain, password: new TextDecoder().decode(saved.value) }
      : null;
  });
  /** The theme written to is always a copy. The one customers see is only ever read. */
  const build = Effect.fn("Studio.buildStore")(function* (siteId: string) {
    const site = yield* requireSite(siteId);
    const shop = yield* allowBuilding(site);
    const whole = !!site.code;
    const files = whole ? yield* themes.bundle(site) : storeThemeFiles(site);
    if (!Object.keys(files).some((name) => name.startsWith("templates/")))
      return yield* fail("blocked", "Add something to the home page or a product page first.");
    const keep = (theme: NonNullable<StudioSite["theme"]>) =>
      requireSite(siteId).pipe(Effect.flatMap((now) => commit(now, { ...now, theme }, false)));
    const tool = yield* themeTool(shop);
    if (whole) {
      // A theme of its own is written whole, which Shopify lets its own tool do and no other app.
      if (!tool)
        return yield* fail("blocked", "The store has to allow write_themes with a theme password.");
      const wrong = (yield* cli.inspect(files).pipe(asked)).find(({ error }) => error);
      if (wrong)
        return yield* fail("invalid", `Fix this first, in ${wrong.file}. ${wrong.message}`);
    }
    const access = yield* accessTo(shop, true);
    const known = site.theme?.shopId === shop.id ? site.theme : null;
    const found = known ? yield* readTheme(access, known.themeId).pipe(asked) : null;
    // One that went live, here or in Shopify, gets a fresh copy to work on.
    const reuse = found && found.role !== "MAIN" && !found.processingFailed ? found : null;
    const name = `${site.name.slice(0, 38)} · Fieldwork`;
    const started = (theme: { readonly id: string; readonly name: string }) =>
      Effect.map(nowIso, (builtAt) => ({
        shopId: shop.id,
        themeId: theme.id,
        name: theme.name,
        live: false,
        builtAt,
      }));
    const theme = tool
      ? yield* (
          reuse
            ? cli.update(tool, numericId(reuse.id), files, whole)
            : cli.create(tool, name, files, whole)
        ).pipe(asked)
      : (reuse ?? (yield* copyLiveTheme(access, name).pipe(asked)));
    // Kept before anything else, so a build that stops halfway goes on in the same copy.
    if (!reuse) yield* keep({ ...(yield* started(theme)), design: "" });
    if (!tool) {
      yield* themeReady(access, theme.id).pipe(asked);
      yield* writeThemeFiles(access, theme.id, storeThemeFiles(site)).pipe(asked);
    }
    for (const { page, product } of productsIn(site))
      yield* setProductTemplate(access, {
        id: product.id,
        // A theme of its own designs every product page in its main template.
        templateSuffix: whole ? "" : productTemplate(page),
      }).pipe(asked);
    yield* keep({ ...(yield* started(theme)), design: designOf(site) });
    return {
      ...result("Your store is built as a draft", null, siteId),
      url: editorOf(shop, theme.id),
    };
  }, sending.withPermits(1));
  const launch = Effect.fn("Studio.launchStore")(function* (siteId: string) {
    const site = yield* requireSite(siteId);
    const shop = yield* allowBuilding(site);
    const { theme } = site;
    if (!theme || theme.shopId !== shop.id)
      return yield* fail("blocked", "Build the store first, then check it in Shopify.");
    if (theme.design !== designOf(site))
      return yield* fail("stale", "The site changed since it was built. Build it again first.");
    const access = yield* accessTo(shop, true);
    if (!(yield* readTheme(access, theme.themeId).pipe(asked)))
      return yield* fail("not_found", "This theme was deleted in Shopify. Build it again.");
    const products = productsIn(site);
    for (const { page, product } of products)
      yield* setProductTemplate(access, {
        id: product.id,
        templateSuffix: site.code ? "" : productTemplate(page),
        status: "ACTIVE",
      }).pipe(asked);
    if (products.length)
      yield* sellOnline(
        access,
        products.map(({ product }) => product.id),
      ).pipe(asked);
    const tool = yield* themeTool(shop);
    yield* (
      tool ? cli.publish(tool, numericId(theme.themeId)) : publishTheme(access, theme.themeId)
    ).pipe(asked);
    yield* commit(site, { ...site, theme: { ...theme, live: true } }, false);
    const links = site.pages.flatMap((page): MenuLink[] =>
      page.product
        ? [{ title: page.title, type: "PRODUCT", resourceId: page.product.id }]
        : page.remote?.shopId === shop.id && page.remote.live && page.remote.pageId
          ? [{ title: page.title, type: "PAGE", resourceId: page.remote.pageId }]
          : [],
    );
    // The store is open by now. A menu that could not change must not look like a failed launch.
    const menu = yield* linkInMenu(access, links).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
    return {
      ...result(
        menu ? "Your store is live" : "Your store is live. Add its pages to your menu in Shopify.",
        null,
        siteId,
      ),
      url: shop.url,
    };
  }, sending.withPermits(1));

  const personOnly = Effect.fn("Studio.personOnly")(function* () {
    if ((yield* StudioActor) === "assistant")
      return yield* fail("blocked", "Only a person can do this in Studio.");
  });
  const sameCompany = Effect.fn("Studio.sameCompany")(function* (clientId: string, shopId: string) {
    const shop = yield* shopOf(shopId);
    return shop.clientId === clientId
      ? shop
      : yield* fail("not_found", "This store belongs to another company.");
  });

  // Use the same closed reporting days and attribution rules as Studio Results.
  const marketing = Effect.fn("Studio.shopMarketing")(function* (shop: StudioShop) {
    const records = yield* sql<{
      id: string;
    }>`SELECT id FROM campaigns WHERE client_id=${shop.clientId} AND (json_array_length(body,'$.releases')>0 OR length(json_extract(body,'$.draft.landingUrl'))>0) ORDER BY updated_at DESC`;
    const now = yield* nowIso;
    const hosts = new Set([shop.domain, URL.parse(shop.url)?.hostname]);
    const destination = (value: string) => {
      const url = URL.parse(value);
      return url && ["https:", "http:"].includes(url.protocol) && hosts.has(url.hostname)
        ? url.pathname
        : null;
    };
    const rows: Array<StudioShopMarketing[number]> = [];
    for (const record of records) {
      const c = yield* campaign({ campaignId: record.id });
      if (!c || c.client.demo) continue;
      const releases = c.releases.filter((r) => destination(r.landingUrl) !== null);
      if (!releases.length && !destination(c.draft.landingUrl)) continue;
      const yesterday = addDays(localDay(now, c.client.timezone), -1);
      const window = { from: addDays(yesterday, -27), to: yesterday };
      const report = releases.length ? yield* measurement.report(c, window, now) : null;
      const source = c.sources.find((s) => s.kind === "shopify" && s.accountId === shop.domain);
      const accounts = yield* sql<{
        shop: string;
      }>`SELECT DISTINCT shop FROM store_orders WHERE campaign=${c.id}`;
      const verified =
        (!!source || accounts.length > 0) &&
        accounts.every((a) => a.shop === shop.domain) &&
        c.client.currency === shop.currency;
      const byRelease = new Map(report?.rows.map((row) => [row.releaseId, row]));
      rows.push({
        campaignId: c.id,
        name: c.draft.name,
        ...window,
        currency: c.client.currency,
        connected: !!source,
        lastSync: source?.lastSyncAt ?? null,
        destination: destination(c.draft.landingUrl),
        ready: c.versions.filter(
          (v) =>
            (v.masterAssetId ?? v.renderAssetId) !== null &&
            !isReplaced(v, c.versions) &&
            !c.releases.some((r) => r.versionId === v.id),
        ).length,
        posts: releases.map((r) => {
          const metrics = byRelease.get(r.id);
          return {
            id: r.id,
            name: r.name,
            channel: r.channel,
            status: r.status,
            destination: destination(r.landingUrl) ?? "/",
            // A platform cannot see visits that come through a profile link. The store can.
            clicks: metrics?.storeVisits ?? metrics?.outboundClicks ?? null,
            impressions: metrics?.impressions ?? metrics?.views ?? null,
            spendCents: metrics?.spendCents ?? null,
            orders: verified ? (metrics?.storeOrders ?? null) : null,
            netCents: verified ? (metrics?.storeNetCents ?? null) : null,
          };
        }),
      });
    }
    return rows;
  }, storage);

  const execute = Effect.fn("Studio.shops.execute")(function* (cmd: ShopCommand) {
    switch (cmd.type) {
      case "shop.marketing": {
        const shop = yield* shopOf(cmd.shopId);
        const rows = yield* marketing(shop);
        const drafts = yield* sql<{
          body: string;
        }>`SELECT body FROM sites WHERE client_id=${shop.clientId} AND json_extract(body,'$.shopId')=${shop.id} ORDER BY updated_at DESC`.pipe(
          Effect.flatMap((found) => Effect.forEach(found, ({ body }) => readSite(body))),
          storage,
        );
        // Someone may have published a sent page in Shopify since. Without an answer, trust the last one.
        const sent = drafts.some((site) => site.pages.some((page) => page.remote?.pageId));
        const listed =
          sent && canReadPages(shop.scopes)
            ? yield* ask(shop, readPages).pipe(Effect.orElseSucceed(() => []))
            : [];
        const live = new Map(listed.map((page) => [page.id, page.live]));
        const sites = drafts.map((site) => ({
          ...site,
          pages: site.pages.map((page) =>
            page.remote?.pageId
              ? {
                  ...page,
                  remote: {
                    ...page.remote,
                    live: live.get(page.remote.pageId) ?? page.remote.live,
                  },
                }
              : page,
          ),
        }));
        return {
          ...result("Store marketing", null, shop.id),
          marketing: rows,
          launches: launchesOf(sites, rows, shop.currency),
        };
      }
      case "shop.chat": {
        yield* personOnly();
        const shop = yield* shopOf(cmd.shopId);
        if (shop.threadId && shop.threadId !== cmd.threadId)
          return yield* fail("blocked", "Reopen the existing store chat.");
        const owner = (yield* shops()).find((s) => s.threadId === cmd.threadId);
        const [site] = yield* sql`SELECT site FROM site_chats WHERE thread=${cmd.threadId}`.pipe(
          storage,
        );
        if (
          (owner && owner.id !== shop.id) ||
          site ||
          (yield* campaign({ threadId: cmd.threadId }).pipe(storage))
        )
          return yield* fail("blocked", "This chat already has a project.");
        yield* saveShop({ ...shop, threadId: cmd.threadId });
        return result("Linked store chat", null, shop.id);
      }
      case "site.attach": {
        yield* personOnly();
        const site = yield* requireSite(cmd.siteId);
        if (site.shopId || site.pages.some((p) => p.remote || p.product))
          return yield* fail("blocked", "This draft is already tied to a store.");
        const shop = yield* sameCompany(site.clientId, cmd.shopId);
        const saved = yield* commit(site, { ...site, shopId: shop.id }, false);
        return result("Linked store", null, saved.id, saved.revision);
      }
      case "site.chat": {
        yield* personOnly();
        const site = yield* requireSite(cmd.siteId);
        const focus = cmd.pageId ?? site.pages[0]?.id;
        if (!focus || !site.pages.some((p) => p.id === focus))
          return yield* fail("not_found", "This page no longer exists.");
        const [other] =
          yield* sql`SELECT site FROM site_chats WHERE thread=${cmd.threadId} AND site<>${site.id}`.pipe(
            storage,
          );
        const linked = yield* campaign({ threadId: cmd.threadId }).pipe(storage);
        if (
          other ||
          (linked && linked.id !== site.campaignId) ||
          (yield* shops()).some((s) => s.threadId === cmd.threadId)
        )
          return yield* fail("blocked", "That chat already belongs to another project.");
        yield* sql`INSERT INTO site_chats(site,thread,page) VALUES(${site.id},${cmd.threadId},${focus})
          ON CONFLICT(site) DO UPDATE SET thread=excluded.thread,page=excluded.page`.pipe(storage);
        yield* publish;
        return result("Linked site chat", null, site.id);
      }
      case "shop.cj": {
        yield* personOnly();
        const shop = yield* shopOf(cmd.shopId);
        if (cmd.apiKey === null) {
          yield* secrets.remove(cjName(shop.id)).pipe(storage);
        } else {
          yield* waitForCJ;
          const token = yield* connectCJ(cjBase, cmd.apiKey.trim());
          yield* secrets.set(cjName(shop.id), new TextEncoder().encode(token)).pipe(storage);
        }
        yield* saveShop({ ...shop, cjConnected: cmd.apiKey !== null, sourcing: null });
        return result(cmd.apiKey ? "Connected CJ" : "Disconnected CJ", null, shop.id);
      }
      case "shop.source": {
        const item = yield* readCJ(cjBase, yield* cjKey(cmd.shopId), cmd.reference);
        return { ...result("CJ product", null, cmd.shopId), supplierItem: item };
      }
      case "shop.shipping": {
        yield* personOnly();
        const shippingOptions = yield* shippingCJ(
          cjBase,
          yield* cjKey(cmd.shopId),
          cmd.variant,
          cmd.from,
          cmd.to,
        );
        return { ...result("Shipping rates", null, cmd.shopId), shippingOptions };
      }
      case "shop.prepare":
        return yield* Effect.gen(function* () {
          const shop = yield* shopOf(cmd.shopId);
          if (!cmd.item) yield* personOnly();
          if (cmd.item) {
            if (shop.sourcing)
              return yield* fail("blocked", "Review the waiting product in Store first.");
            const item = yield* readCJ(cjBase, yield* cjKey(shop.id), cmd.item.sku);
            const variant = item.variants.find((v) => v.sku === cmd.item?.sku);
            if (!variant) return yield* fail("invalid", "Choose an exact CJ variant SKU.");
            const existing = yield* ask(shop, (a) => productBySku(a, variant.sku));
            if (existing) return result("Already in Shopify. Use this product ID.", null, existing);
          }
          yield* saveShop({ ...shop, sourcing: cmd.item });
          return result(
            cmd.item ? "Ready for review in Store" : "Removed from review",
            null,
            shop.id,
          );
        }).pipe(sending.withPermits(1));
      case "shop.draft":
        return yield* Effect.gen(function* () {
          yield* personOnly();
          const shop = yield* shopOf(cmd.shopId);
          if (
            cmd.currency !== shop.currency ||
            !cmd.title.trim() ||
            cmd.title.length > 255 ||
            !/^\d{1,9}(?:\.\d{1,2})?$/u.test(cmd.price) ||
            Number(cmd.price) <= 0 ||
            cmd.sku !== cmd.sku.trim() ||
            (cmd.image !== null && cjImage(cmd.image) !== cmd.image)
          )
            return yield* fail(
              "invalid",
              "Check the product, SKU, store currency and selling price.",
            );
          const now = yield* nowMs;
          for (const [k, v] of recent) if (v.until <= now) recent.delete(k);
          const key = shop.domain + ":" + cmd.sku.toLowerCase();
          const previous = recent.get(key);
          const existing = (yield* ask(shop, (a) => productBySku(a, cmd.sku))) ?? previous?.id;
          if (!existing && previous)
            return yield* fail(
              "blocked",
              "Shopify did not confirm this draft yet. Check the SKU in Shopify before retrying in a few minutes.",
            );
          if (!existing && !shop.scopes.includes("write_products"))
            return yield* fail(
              "blocked",
              "Grant write_products in Shopify and check the connection again.",
            );
          let id = existing;
          if (!id) {
            const access = yield* accessTo(shop);
            recent.set(key, { id: null, until: now + 300_000 });
            id = yield* draftProduct(access, cmd).pipe(
              Effect.tapError((e) =>
                Effect.sync(() => {
                  if (e.reason !== "lost") recent.delete(key);
                }),
              ),
              Effect.mapError(asStudioError),
            );
            recent.set(key, { id, until: now + 300_000 });
          }
          if (shop.sourcing?.sku === cmd.sku) yield* saveShop({ ...shop, sourcing: null });
          return {
            ...result(
              existing ? "Already in Shopify" : "Created an unpublished Shopify product",
              null,
              id,
            ),
            existing: !!existing,
          };
        }).pipe(sending.withPermits(1));
      case "shop.themeAccess": {
        yield* personOnly();
        const shop = yield* shopOf(cmd.shopId);
        if (cmd.password === null) {
          yield* secrets.remove(themeName(shop.id)).pipe(storage);
          yield* saveShop({ ...shop, themeAccess: false });
          return result("Removed the theme password", null, shop.id);
        }
        const { password } = cmd;
        yield* cli.check({ domain: shop.domain, password }).pipe(asked);
        yield* secrets.set(themeName(shop.id), new TextEncoder().encode(password)).pipe(storage);
        yield* saveShop({ ...(yield* shopOf(cmd.shopId)), themeAccess: true });
        return result("Theme password saved", null, shop.id);
      }
      case "shop.signInStatus":
        return { ...result("Shopify sign-in", null, null), canSignIn: oauth.enabled };
      case "shop.authorize": {
        yield* personOnly();
        const domain = shopDomainOf(cmd.domain);
        if (!domain) return yield* fail("invalid", "Use your myshopify.com store address.");
        const { id, url } = yield* oauth.start(domain, cmd.clientId, cmd);
        return { ...result("Continue in Shopify", null, id), url };
      }
      case "shop.connect": {
        yield* personOnly();
        const domain = shopDomainOf(cmd.domain);
        if (!domain)
          return yield* fail(
            "invalid",
            "Enter the store’s myshopify.com address. It is under Settings, Domains in Shopify.",
          );
        if (cmd.clientId !== null) {
          const [client] = yield* sql`SELECT id FROM clients WHERE id=${cmd.clientId}`.pipe(
            storage,
          );
          if (!client) return yield* fail("not_found", "This company no longer exists.");
        }
        const credential =
          cmd.credential.type === "oauth"
            ? yield* oauth.finish(cmd.credential.attempt, domain, cmd.clientId, originOf(domain))
            : cmd.credential;
        if (!credential) return result("Waiting for Shopify", null, null);
        const known = (yield* shops()).find(
          (shop) => shop.clientId === cmd.clientId && shop.domain === domain,
        );
        const id = known?.id ?? (yield* random.uuidV4().pipe(storage));
        const previous = yield* secrets.get(secretName(id)).pipe(storage);
        const previousToken = day.get(id);
        day.delete(id);
        yield* secrets
          .set(
            secretName(id),
            new TextEncoder().encode(yield* writeCredential(credential).pipe(storage)),
          )
          .pipe(Effect.mapError(() => fail("blocked", "The credentials could not be stored.")));
        // Check the remote identity before creating either local record.
        const connected = yield* accessTo({ id, domain, name: domain }).pipe(
          Effect.flatMap((access) => readStore(access).pipe(Effect.mapError(asStudioError))),
          Effect.flatMap((found) =>
            verifiedShop(
              { ...known, id, domain, credential: credential.type },
              found,
              cmd.clientId,
              cmd.timezone,
            ),
          ),
          Effect.onError(() =>
            Effect.gen(function* () {
              day.delete(id);
              if (previousToken) day.set(id, previousToken);
              yield* Option.isSome(previous)
                ? secrets.set(secretName(id), previous.value)
                : secrets.remove(secretName(id));
            }).pipe(Effect.ignore),
          ),
        );
        return result(`Connected ${connected.name}`, null, id);
      }
      case "shop.refresh": {
        const shop = yield* shopOf(cmd.shopId);
        // A token keeps the permissions it was made with, so new ones need a new token.
        day.delete(shop.id);
        return result(`Checked ${(yield* check(shop)).name}`, null, shop.id);
      }
      case "shop.remove": {
        yield* personOnly();
        const shop = yield* shopOf(cmd.shopId);
        // The credentials go first, so a store that is gone from view never leaves them behind.
        yield* secrets
          .remove(secretName(shop.id))
          .pipe(Effect.mapError(() => fail("blocked", "The credentials could not be deleted.")));
        if (shop.cjConnected) yield* secrets.remove(cjName(shop.id)).pipe(storage);
        if (shop.themeAccess) yield* secrets.remove(themeName(shop.id)).pipe(storage);
        day.delete(shop.id);
        for (const [key, pending] of reviews) if (pending.shopId === shop.id) reviews.delete(key);
        yield* sql`DELETE FROM shops WHERE id=${shop.id}`.pipe(storage);
        yield* publish;
        return result(`Disconnected ${shop.name}`, null, null);
      }
      case "shop.products": {
        const shop = yield* shopOf(cmd.shopId);
        const shopProducts = yield* ask(shop, (access) =>
          readProducts(access, cmd.query, cmd.after ?? null),
        );
        return { ...result("Products", null, shop.id), shopProducts };
      }
      case "shop.product": {
        const shop = yield* shopOf(cmd.shopId);
        const now = yield* nowIso;
        const shopProduct = yield* ask(shop, (access) => readProduct(access, cmd.productId, now));
        return { ...result(shopProduct.title, null, shopProduct.id), shopProduct };
      }
      case "shop.image": {
        const shop = yield* shopOf(cmd.shopId);
        return {
          ...result("Picture", null, null),
          shopImage: yield* fetchImage(shop, cmd.url),
        };
      }
      case "shop.pages": {
        const shop = yield* shopOf(cmd.shopId);
        if (!canReadPages(shop.scopes))
          return yield* fail("blocked", "This store has not granted read_online_store_pages.");
        return { ...result("Pages", null, shop.id), shopPages: yield* ask(shop, readPages) };
      }
      case "site.create": {
        const [row] = yield* sql<{
          accent: string | null;
        }>`SELECT json_extract(library,'$.client.profile.accent') AS accent FROM clients WHERE id=${cmd.clientId}`.pipe(
          storage,
        );
        if (!row) return yield* fail("not_found", "This company no longer exists.");
        const wanted = [...new Set(cmd.productIds ?? [])];
        const shop = cmd.shopId ? yield* sameCompany(cmd.clientId, cmd.shopId) : null;
        if (wanted.length && !shop)
          return yield* fail("invalid", "Choose the store these products are in.");
        const now = yield* nowIso;
        const products = shop
          ? yield* Effect.forEach(wanted, (id) =>
              ask(shop, (access) => readProduct(access, id, now)),
            )
          : [];
        const id = yield* random.uuidV4().pipe(storage);
        const pages: Array<StudioSitePage> = [
          homePage(cmd.name, products, yield* random.uuidV4().pipe(storage)),
        ];
        for (const product of products)
          pages.push(productPage(product, pages, yield* random.uuidV4().pipe(storage)));
        const site: StudioSite = {
          id,
          clientId: cmd.clientId,
          shopId: shop?.id ?? null,
          campaignId: null,
          name: cmd.name,
          style: defaultStyle(row.accent ?? undefined),
          pages,
          ...(cmd.custom ? { code: yield* themes.start() } : {}),
          revision: 1,
          undo: false,
          redo: false,
          updatedAt: now,
          updatedBy: yield* StudioActor,
        };
        yield* writeSite(site).pipe(
          Effect.flatMap(
            (body) =>
              sql`INSERT INTO sites(id,client_id,updated_at,body) VALUES(${id},${cmd.clientId},${now},${body})`,
          ),
          storage,
        );
        yield* publish;
        const firstProductPage = pages.find((page) => page.kind === "product");
        return {
          ...result(`Created ${site.name}`, null, id, 1),
          ...(firstProductPage ? { firstProductPageId: firstProductPage.id } : {}),
        };
      }
      case "site.open": {
        yield* personOnly();
        const [client] = yield* sql`SELECT id FROM clients WHERE id=${cmd.clientId}`.pipe(storage);
        if (!client) return yield* fail("not_found", "This company no longer exists.");
        const shop = cmd.shopId ? yield* sameCompany(cmd.clientId, cmd.shopId) : null;
        const id = yield* random.uuidV4().pipe(storage);
        const now = yield* nowIso;
        // What the file says about a store was true for whoever saved it, so none of it is kept.
        const { theme: _theme, code, ...saved } = cmd.site;
        if (code && !cmd.files)
          return yield* fail("invalid", "The theme’s own files are missing from this file.");
        const opened: StudioSite = {
          ...saved,
          id,
          clientId: cmd.clientId,
          shopId: shop?.id ?? null,
          campaignId: null,
          pages: saved.pages.map((page) => ({ ...page, remote: null })),
          ...(code ? { code: yield* themes.start(cmd.files) } : {}),
          revision: 1,
          undo: false,
          redo: false,
          updatedAt: now,
          updatedBy: "person",
        };
        yield* writeSite(opened).pipe(
          Effect.flatMap(
            (body) =>
              sql`INSERT INTO sites(id,client_id,updated_at,body) VALUES(${id},${cmd.clientId},${now},${body})`,
          ),
          storage,
        );
        yield* publish;
        return result(`Opened ${opened.name}`, null, id, 1);
      }
      case "site.edit": {
        const site = yield* requireSite(cmd.siteId);
        if (cmd.expectedRevision !== undefined && cmd.expectedRevision !== site.revision)
          return yield* fail("stale", "The site changed. Look at it again first.");
        if ((yield* StudioActor) === "assistant")
          for (const edit of cmd.edits) {
            const patch =
              edit.type === "section.add" || edit.type === "section.update"
                ? edit.patch
                : undefined;
            const kind =
              edit.type === "section.add"
                ? edit.kind
                : edit.type === "section.update"
                  ? site.pages
                      .find((page) => page.id === edit.pageId)
                      ?.sections.find((section) => section.id === edit.sectionId)?.kind
                  : undefined;
            if (kind === "videos" && (edit.type === "section.add" || patch?.videos !== undefined))
              return yield* fail(
                "blocked",
                "The user adds videos: from Studio with Put on store page, or under Edit in Store.",
              );
            if (kind === "quote")
              return yield* fail(
                "blocked",
                "Customer words come from the person who has them. Ask for the quote and where it was said.",
              );
            if (kind === "html" && patch?.text !== undefined && hasScripts(patch.text))
              return yield* fail("blocked", "Leave scripts out of page markup.");
          }
        const next = editSite(site, cmd.edits);
        if (typeof next === "string") return yield* fail("invalid", next);
        const saved = yield* commit(site, next);
        return result(`Changed ${saved.name}`, null, saved.id, saved.revision);
      }
      case "site.product": {
        const site = yield* requireSite(cmd.siteId);
        const shop = yield* siteShop(site);
        const now = yield* nowIso;
        const product = yield* ask(shop, (access) => readProduct(access, cmd.productId, now));
        // The store can take a while, and someone may have typed meanwhile.
        const latest = yield* requireSite(cmd.siteId);
        const known = productsOf(latest).some((item) => item.id === product.id);
        if (!known && latest.pages.length >= 40)
          return yield* fail("invalid", "A site holds up to 40 pages.");
        const pageId = yield* random.uuidV4().pipe(storage);
        const saved = yield* commit(
          latest,
          known
            ? refreshProduct(latest, product)
            : { ...latest, pages: [...latest.pages, productPage(product, latest.pages, pageId)] },
        );
        const page = saved.pages.find((item) => item.product?.id === product.id);
        return result(
          known ? `Read ${product.title} again` : `Added ${product.title}`,
          null,
          page?.id ?? null,
          saved.revision,
        );
      }
      case "site.pull": {
        const site = yield* requireSite(cmd.siteId);
        const shop = yield* siteShop(site);
        const page = yield* ask(shop, (access) => readPage(access, cmd.pageId));
        if (!page) return yield* fail("not_found", "This page is no longer in the store.");
        const latest = yield* requireSite(cmd.siteId);
        const here = latest.pages.find(
          (item) => item.remote?.pageId === page.id && item.remote.shopId === shop.id,
        );
        if (here) return result(`${page.title} is already here`, null, here.id, latest.revision);
        if (latest.pages.some((item) => item.handle === page.handle))
          return yield* fail("blocked", `This site already has a page at ${page.handle}.`);
        const id = yield* random.uuidV4().pipe(storage);
        const saved = yield* commit(latest, {
          ...latest,
          pages: [
            ...latest.pages,
            {
              id,
              kind: "page",
              title: page.title.slice(0, 200) || page.handle,
              handle: page.handle,
              description: "",
              product: null,
              sections: [{ ...blankSection(`${id}-html`, "html"), text: page.body }],
              remote: {
                shopId: shop.id,
                pageId: page.id,
                state: "linked",
                live: page.live,
                updatedAt: page.updatedAt,
                writtenAt: null,
              },
            },
          ],
        });
        return result(`Copied ${page.title}`, null, id, saved.revision);
      }
      case "site.image": {
        yield* personOnly();
        const { site, shop, asset } = yield* placing(cmd);
        const extension = IMAGE_TYPES[asset.mimeType];
        if (!extension || asset.sizeBytes > MAX_IMAGE_BYTES)
          return yield* fail("invalid", "Choose a JPG, PNG, WebP or GIF of up to 12 MB.");
        let url = yield* keptFile(shop, asset);
        if (!url) {
          const file = yield* uploadOf(asset, extension, cmd.alt);
          url = yield* hostImage(yield* accessTo(shop), file).pipe(Effect.mapError(asStudioError));
          yield* keepFile(shop, asset, url);
        }
        // The upload takes a while, and someone may have typed meanwhile.
        const latest = yield* requireSite(site.id);
        const section = latest.pages
          .find((page) => page.id === cmd.pageId)
          ?.sections.find((item) => item.id === cmd.sectionId);
        if (!section) return yield* fail("not_found", "This section was removed.");
        const next = editSite(latest, [
          {
            type: "section.update",
            pageId: cmd.pageId,
            sectionId: cmd.sectionId,
            patch: { images: [{ url, alt: cmd.alt }, ...section.images.slice(1)] },
          },
        ]);
        if (typeof next === "string") return yield* fail("invalid", next);
        const saved = yield* commit(latest, next);
        return result("Added the picture to your draft", null, saved.id, saved.revision);
      }
      case "site.video": {
        yield* personOnly();
        const { site, shop, asset, library } = yield* placing(cmd);
        if (
          site.code &&
          (!site.pages.some((page) => page.id === cmd.pageId && page.product) ||
            !(yield* themes.supportsClips(site)))
        )
          return yield* fail(
            "blocked",
            "Choose a product page with the Fieldwork video row before uploading.",
          );
        const extension = VIDEO_TYPES[asset.mimeType];
        if (!extension || asset.sizeBytes > MAX_VIDEO_BYTES)
          return yield* fail("invalid", "Choose an MP4 or MOV video of up to 100 MB.");
        const video = yield* hostedVideo(shop, asset, extension);
        const latest = yield* requireSite(site.id);
        const page = latest.pages.find((item) => item.id === cmd.pageId);
        if (!page) return yield* fail("not_found", "This page was removed.");
        const edit = videoEdit(
          page,
          {
            ...video,
            assetId: asset.id,
            caption: isGenerated(asset, library) ? "Made with AI" : "",
          },
          yield* random.uuidV4().pipe(storage),
          cmd.sectionId,
        );
        const next = typeof edit === "string" ? edit : editSite(latest, [edit]);
        if (typeof next === "string") return yield* fail("invalid", next);
        const saved = yield* commit(latest, next);
        return result(`Added the video to ${page.title}`, null, saved.id, saved.revision);
      }
      case "site.link": {
        const site = yield* requireSite(cmd.siteId);
        const c = yield* campaign({ campaignId: cmd.campaignId }).pipe(storage);
        if (c?.client.id !== site.clientId)
          return yield* fail("not_found", "This project belongs to another company.");
        yield* commit(site, { ...site, campaignId: c.id }, false);
        return result("Linked", null, site.id);
      }
      case "site.custom": {
        const site = yield* requireSite(cmd.siteId);
        const code = site.code ?? (yield* themes.start());
        return yield* themes.answer(
          site.code ? site : yield* commit(site, { ...site, code }),
          "Started a theme for this site",
        );
      }
      case "site.files":
        return {
          ...result("Theme files", null, cmd.siteId),
          themeFiles: yield* themes.read(yield* requireSite(cmd.siteId), cmd),
        };
      case "site.write": {
        const site = yield* requireSite(cmd.siteId);
        if (cmd.expectedRevision !== undefined && cmd.expectedRevision !== site.revision)
          return yield* fail("stale", "The theme changed. Read what you are changing again first.");
        return yield* themes.save(
          site,
          cmd.files,
          cmd.files.length === 1
            ? `Saved ${cmd.files[0]?.path}`
            : `Saved ${cmd.files.length} files`,
        );
      }
      case "site.replace":
        return yield* themes.replace(yield* requireSite(cmd.siteId), cmd.path, cmd.changes);
      case "site.picture": {
        const site = yield* requireSite(cmd.siteId);
        const picture = yield* themePicture(site, cmd);
        return yield* themes.save(
          yield* requireSite(cmd.siteId),
          [{ path: themes.pictureName(cmd.name, picture.extension), base64: picture.base64 }],
          `Added ${cmd.name}.${picture.extension}`,
        );
      }
      case "site.check": {
        const site = yield* requireSite(cmd.siteId);
        const drawn = yield* themes.answer(site, "Checked every page");
        if (!cmd.thorough) return drawn;
        const found = yield* cli.inspect(yield* themes.bundle(site)).pipe(asked);
        return {
          ...drawn,
          themeProblems: [
            ...drawn.themeProblems,
            ...found.map(({ file, message }) => ({ file, message })),
          ].slice(0, 60),
        };
      }
      case "site.sections":
        return {
          ...result("Sections", null, cmd.siteId),
          themeSections: yield* themes.sections(yield* requireSite(cmd.siteId), cmd.path),
        };
      case "site.section":
        return yield* themes.section(
          yield* requireSite(cmd.siteId),
          cmd.template,
          cmd.sectionId,
          cmd.change,
        );
      case "site.undo":
      case "site.redo": {
        const saved = yield* travel(cmd.siteId, cmd.type === "site.undo");
        return result(
          cmd.type === "site.undo" ? "Undone" : "Redone",
          null,
          saved.id,
          saved.revision,
        );
      }
      case "site.remove": {
        yield* personOnly();
        yield* sql`DELETE FROM sites WHERE id=${cmd.siteId}`.pipe(storage);
        yield* themes.tidy;
        yield* publish;
        return result("Deleted the site", null, null);
      }
      case "site.build":
        yield* personOnly();
        return yield* build(cmd.siteId);
      case "site.launch":
        yield* personOnly();
        return yield* launch(cmd.siteId);
      case "page.review": {
        yield* personOnly();
        return {
          ...result("Ready to review", null, cmd.pageId),
          pageReview: yield* review(cmd.siteId, cmd.pageId),
        };
      }
      case "page.publish":
        yield* personOnly();
        return yield* publishPage(cmd);
      case "page.send":
        yield* personOnly();
        return yield* send(cmd);
    }
  });

  return {
    execute: (cmd: ShopCommand) =>
      execute(cmd).pipe(Effect.provideService(HttpClient.HttpClient, http)),
    site: siteOf,
    list: shops,
    /** The store's own token, for reading the same company's orders. Null when it is not connected. */
    tokenFor: Effect.fn("Studio.shopTokenFor")(
      function* (clientId: string, domain: string) {
        const shop = (yield* shops()).find(
          (item) => item.clientId === clientId && item.domain === domain,
        );
        return shop ? (yield* accessTo(shop)).token : null;
      },
      Effect.provideService(HttpClient.HttpClient, http),
    ),
    storefront: themes.serve,
    overview: Effect.fn("Studio.shopsOverview")(function* () {
      const chats = yield* sql<{
        site: string;
        thread: ThreadId;
        page: string;
      }>`SELECT site,thread,page FROM site_chats`;
      const bySite = new Map(chats.map((c) => [c.site, { threadId: c.thread, focusPage: c.page }]));
      const rows = yield* sql<{ body: string }>`SELECT body FROM sites ORDER BY updated_at DESC`;
      const sites = yield* Effect.forEach(rows, ({ body }) => readSite(body));
      return {
        shops: yield* shops(),
        sites: sites.map((site): StudioSiteSummary => ({
          ...bySite.get(site.id),
          ...(bySite.has(site.id) &&
          !site.pages.some((p) => p.id === bySite.get(site.id)?.focusPage) &&
          site.pages[0]
            ? { focusPage: site.pages[0].id }
            : {}),
          ...(site.code ? { custom: true } : {}),
          campaignId: site.campaignId,
          id: site.id,
          clientId: site.clientId,
          shopId: site.shopId,
          name: site.name,
          pages: site.pages.length,
          image:
            site.pages.flatMap((page) => [
              ...page.sections.flatMap((section) => section.images),
              ...(page.product?.images ?? []),
            ])[0] ?? null,
          accent: site.style.accent,
          updatedAt: site.updatedAt,
        })),
      };
    }, storage),
  };
});
