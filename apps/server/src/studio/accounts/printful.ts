import type { PrintfulStore, PrintfulSummary, PrintfulVariant } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { decodeAnswer, refused } from "./channelApi.ts";
import { askApi } from "./remoteApi.ts";
import type { RemoteFile } from "./stock.ts";

export const PRINTFUL_API = "https://api.printful.com";
type Access = { readonly base: string; readonly token: string; readonly store: PrintfulStore };
const productId = Schema.Int.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(Number.MAX_SAFE_INTEGER),
);
const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const text = Schema.optional(Schema.NullOr(Schema.String));
const Product = Schema.Struct({
  id: productId,
  name: Schema.String,
  variants: count,
  synced: count,
  thumbnail_url: text,
});
const ProductPage = Schema.Struct({
  paging: Schema.Struct({ total: count, offset: count }),
  result: Schema.Array(Product),
});
const Item = Schema.Struct({
  result: Schema.Struct({
    sync_product: Product,
    sync_variants: Schema.Array(
      Schema.Struct({
        id: productId,
        name: text,
        sku: text,
        synced: Schema.optional(Schema.Boolean),
        retail_price: text,
        currency: text,
        availability_status: text,
        files: Schema.optional(
          Schema.NullOr(
            Schema.Array(
              Schema.Struct({
                type: Schema.String,
                status: text,
                preview_url: text,
                thumbnail_url: text,
              }),
            ),
          ),
        ),
      }),
    ),
  }),
});

const read = Effect.fn("Studio.printfulCatalog")(function* <A>(
  access: Access,
  suffix: string,
  schema: Schema.Codec<A, unknown, never, never>,
  query: Record<string, string> = {},
) {
  const { base, store, token } = access;
  const route = base + "/" + store.platform + "/products" + suffix;
  const { status, body } = yield* askApi(
    "Printful",
    HttpClientRequest.get(route, {
      headers: store.storeId ? { "X-PF-Store-Id": store.storeId } : {},
      urlParams: query,
    }).pipe(HttpClientRequest.bearerToken(token)),
    30,
  );
  if (status === 401 || status === 403)
    return yield* new ProviderError({
      reason: "signed_out",
      message: "Check the Printful token, store ID and sync_products/read permission.",
    });
  if (status === 429) return yield* refused("Printful is busy. Wait a minute before trying again.");
  if (status === 404 && suffix)
    return yield* refused("This Printful product is no longer available. Refresh the catalog.");
  if (status === 400 || status === 404)
    return yield* refused("Check the store type and store ID in your Printful connection.");
  if (status !== 200)
    return yield* refused("Printful could not read this catalog. Try again later.");
  return yield* decodeAnswer("Printful", schema)(body);
});
const line = (s: string | null | undefined) =>
  (s ?? "")
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, 240);
const cdns = new Set([
  "files.cdn.printful.com",
  "cdn.printful.com",
  "files.printful.com",
  "cdn.shopify.com",
]);
/** No print-ready design files, arbitrary merchant domains or signed product links. */
export function mockupURL(input: string | null | undefined) {
  if (!input || input.length > 2000) return null;
  const url = URL.parse(input);
  if (
    !url ||
    url.protocol !== "https:" ||
    !cdns.has(url.hostname) ||
    url.port ||
    url.username ||
    url.password ||
    !/\.(?:png|jpe?g|webp)$/iu.test(url.pathname) ||
    Array.from(url.searchParams.keys()).some((k) => k !== "v" && k !== "width" && k !== "height")
  )
    return null;
  url.hash = "";
  return url;
}
function summary(p: typeof Product.Type): PrintfulSummary {
  return {
    id: String(p.id),
    title: line(p.name) || "Printful " + p.id,
    variants: p.variants,
    synced: p.synced,
    preview: mockupURL(p.thumbnail_url)?.href ?? "",
  };
}
export const listPrintful = Effect.fn("Studio.listPrintful")(function* (
  access: Access,
  query: string,
  offset: number,
) {
  const page = yield* read(access, "", ProductPage, {
    offset: String(offset),
    limit: "24",
    ...(query.trim() ? { search: query.trim() } : {}),
  });
  if (page.paging.offset !== offset || page.result.length > 100)
    return yield* refused("Printful returned a different page. Start the search again.");
  const items = page.result.map(summary);
  const next = page.paging.offset + items.length;
  const total = page.paging.total;
  return { items, total, ...(items.length && next < total ? { next } : {}) };
});

const mockup = (url: URL, title: string, id: string, index: number): RemoteFile => ({
  ref: url.href,
  kind: "image",
  title,
  preview: url.href,
  name: "printful-" + id + "-" + (index + 1) + url.pathname.slice(url.pathname.lastIndexOf(".")),
});
export const readPrintful = Effect.fn("Studio.readPrintful")(function* (
  access: Access,
  id: string,
) {
  if (!/^[1-9][0-9]{0,17}$/u.test(id)) return yield* refused("Choose a Printful product.");
  const { result } = yield* read(access, "/" + id, Item);
  const product = summary(result.sync_product);
  if (product.id !== id || result.sync_variants.length > 1000)
    return yield* refused("Refresh the Printful catalog and choose a product.");
  const cover = mockupURL(product.preview);
  const variants = result.sync_variants.map((item) => {
    const status: PrintfulVariant["status"] =
      item.synced !== true
        ? "unsynced"
        : item.availability_status === "active"
          ? "active"
          : item.availability_status &&
              ["discontinued", "out_of_stock", "temporary_out_of_stock"].includes(
                item.availability_status,
              )
            ? "unavailable"
            : "unknown";
    const title = line(item.name) || product.title;
    const sku = line(item.sku);
    const currency = line(item.currency).toUpperCase();
    const price =
      /^[A-Z]{3}$/u.test(currency) && /^\d{1,9}(?:\.\d{1,4})?$/u.test(item.retail_price ?? "")
        ? (item.retail_price ?? "")
        : "";
    const photos: RemoteFile[] = [];
    for (const file of item.files ?? []) {
      if (file.type !== "preview" || (file.status && file.status !== "ok")) continue;
      const url = mockupURL(file.preview_url) ?? mockupURL(file.thumbnail_url);
      if (!url || photos.some((p) => p.ref === url.href)) continue;
      photos.push(
        mockup(url, [title, sku].filter(Boolean).join(" · "), String(item.id), photos.length),
      );
      if (photos.length === 12) break;
    }
    return { id: String(item.id), title, sku, currency, price, status, photos };
  });
  return {
    summary: product,
    variants,
    cover: cover ? mockup(cover, product.title, product.id, 0) : null,
  };
});
