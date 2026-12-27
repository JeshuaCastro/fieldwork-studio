import { StudioError, SupplierItem } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { askApi } from "./remoteApi.ts";

const isSupplierItem = Schema.is(SupplierItem);
const issue = (message: string) => new StudioError({ code: "blocked", message });
const envelope = Schema.is(
  Schema.Struct({
    code: Schema.Number,
    result: Schema.Boolean,
    data: Schema.optional(Schema.Unknown),
  }),
);
const token = Schema.is(Schema.Struct({ accessToken: Schema.String }));
const decimal = Schema.Union([Schema.Number, Schema.String]);
const optionalText = Schema.optional(Schema.NullOr(Schema.String));
const product = Schema.is(
  Schema.Struct({
    productNameEn: Schema.String,
    productImage: optionalText,
    productImageSet: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
    variants: Schema.Array(
      Schema.Struct({
        vid: Schema.String,
        variantSku: Schema.String,
        variantKey: optionalText,
        variantNameEn: optionalText,
        variantImage: optionalText,
        variantSellPrice: Schema.optional(Schema.NullOr(decimal)),
      }),
    ),
  }),
);
const freight = Schema.is(
  Schema.Array(
    Schema.Struct({
      logisticName: Schema.String,
      logisticPrice: decimal,
      logisticAging: optionalText,
    }),
  ),
);
const amount = (value: unknown) =>
  (typeof value === "number" || typeof value === "string") &&
  String(value).trim() &&
  Number.isFinite(Number(value)) &&
  Number(value) >= 0
    ? Number(value)
    : null;
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export function cjImage(value: string | undefined | null) {
  const url = value && URL.canParse(value) ? new URL(value) : null;
  return url &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    ["cf.cjdropshipping.com", "oss-cf.cjdropshipping.com", "img.cjdropshipping.com"].includes(
      url.hostname,
    ) &&
    url.href.length <= 2000
    ? url.href
    : null;
}

/** Only the identifier travels to CJ. Never fetch a pasted URL. */
export function cjQuery(value: string) {
  const text = value.trim();
  if (/^https?:/iu.test(text)) {
    if (!URL.canParse(text)) return null;
    const url = new URL(text);
    if (!/^(?:[a-z0-9-]+\.)*cjdropshipping\.com$/iu.test(url.hostname)) return null;
    const id =
      url.searchParams.get("pid") ??
      url.pathname.match(/(?:.*-p-|\/product\/)([a-z0-9-]+?)(?:\.html)?\/?$/iu)?.[1];
    return id && /^[a-z0-9-]{5,100}$/iu.test(id) ? { pid: id } : null;
  }
  if (/^(?:\d{10,}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12})$/iu.test(text)) return { pid: text };
  if (!/^[a-z0-9][a-z0-9._+ -]{0,99}$/iu.test(text)) return null;
  return text.includes("-") ? { variantSku: text } : { productSku: text };
}

const call = Effect.fn("Studio.cj")(function* (url: string, key: string | null, body?: unknown) {
  const headers = key ? { "CJ-Access-Token": key } : {};
  const request =
    body === undefined
      ? HttpClientRequest.get(url, { headers })
      : HttpClientRequest.post(url, {
          headers,
          body: HttpBody.text(yield* encode(body).pipe(Effect.orDie), "application/json"),
        });
  const { status, body: answer } = yield* askApi("CJ", request, 20).pipe(
    Effect.mapError(() => issue("CJ did not answer. Try again.")),
  );
  if (status === 429 || (envelope(answer) && answer.code === 1600200))
    return yield* issue("CJ is busy. Wait a moment and try again.");
  if (status !== 200 || !envelope(answer) || !answer.result || answer.code !== 200)
    return yield* issue(
      key
        ? "CJ could not complete this request. Check the SKU, shipping route or reconnect CJ."
        : "CJ did not accept this API key.",
    );
  return answer.data;
});
export const connectCJ = Effect.fn("Studio.connectCJ")(function* (base: string, apiKey: string) {
  const data = yield* call(base + "/authentication/getAccessToken", null, { apiKey });
  if (!token(data) || !data.accessToken) return yield* issue("CJ did not return an access token.");
  return data.accessToken;
});
export const readCJ = Effect.fn("Studio.readCJ")(function* (
  base: string,
  key: string,
  reference: string,
) {
  const query = cjQuery(reference);
  if (!query) return yield* issue("Paste a CJ product URL, product ID or SKU.");
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) params.set(k, v);
  const data = yield* call(base + "/product/query?" + params.toString(), key);
  if (!product(data))
    return yield* issue("CJ could not find this product. Check the SKU or product link.");
  const item = {
    title: data.productNameEn.slice(0, 255),
    variants: data.variants
      .filter(
        (v) => !query.variantSku || v.variantSku.toLowerCase() === query.variantSku.toLowerCase(),
      )
      .map((v) => ({
        id: v.vid,
        sku: v.variantSku,
        name: (v.variantKey || v.variantNameEn || v.variantSku).slice(0, 300),
        image:
          cjImage(v.variantImage) ??
          cjImage(data.productImageSet?.[0]) ??
          cjImage(data.productImage),
        costUSD: amount(v.variantSellPrice),
      })),
  };
  if (!item.variants.length || !isSupplierItem(item))
    return yield* issue("No matching CJ variants. Try the product link.");
  return item;
});
export const shippingCJ = Effect.fn("Studio.shippingCJ")(function* (
  base: string,
  key: string,
  vid: string,
  from: string,
  to: string,
) {
  const data = yield* call(base + "/logistic/freightCalculate", key, {
    startCountryCode: from,
    endCountryCode: to,
    products: [{ vid, quantity: 1 }],
  });
  if (!freight(data)) return yield* issue("CJ did not return shipping rates.");
  return data
    .flatMap((q) => {
      const priceUSD = amount(q.logisticPrice);
      return priceUSD === null
        ? []
        : [{ name: q.logisticName, days: q.logisticAging ?? "", priceUSD }];
    })
    .toSorted((a, b) => a.priceUSD - b.priceUSD);
});
