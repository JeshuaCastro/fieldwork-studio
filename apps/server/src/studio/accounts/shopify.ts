import type { StudioWindow } from "@t3tools/contracts";
import { addDays, type OrderFact } from "@t3tools/shared/studio/metrics";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { askApi } from "./remoteApi.ts";

const VERSION = "2026-10";
const SHOP = `query { shop { currencyCode } currentAppInstallation { accessScopes { handle } } }`;
const ORDERS = `query ($query: String!, $after: String) {
  orders(first: 100, after: $after, query: $query, sortKey: CREATED_AT) {
    nodes {
      id createdAt cancelledAt test displayFinancialStatus
      currentSubtotalPriceSet { shopMoney { amount } }
      customerJourneySummary { ready lastVisit { occurredAt utmParameters { content } } }
    }
    pageInfo { hasNextPage endCursor }
  }
}`;

const Shop = Schema.Struct({
  shop: Schema.Struct({ currencyCode: Schema.String }),
  currentAppInstallation: Schema.Struct({
    accessScopes: Schema.Array(Schema.Struct({ handle: Schema.String })),
  }),
});
const Orders = Schema.Struct({
  orders: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        createdAt: Schema.String,
        cancelledAt: Schema.NullOr(Schema.String),
        test: Schema.Boolean,
        displayFinancialStatus: Schema.NullOr(Schema.String),
        currentSubtotalPriceSet: Schema.NullOr(
          Schema.Struct({ shopMoney: Schema.Struct({ amount: Schema.String }) }),
        ),
        customerJourneySummary: Schema.NullOr(
          Schema.Struct({
            ready: Schema.Boolean,
            lastVisit: Schema.NullOr(
              Schema.Struct({
                occurredAt: Schema.String,
                utmParameters: Schema.NullOr(
                  Schema.Struct({ content: Schema.NullOr(Schema.String) }),
                ),
              }),
            ),
          }),
        ),
      }),
    ),
    pageInfo: Schema.Struct({
      hasNextPage: Schema.Boolean,
      endCursor: Schema.NullOr(Schema.String),
    }),
  }),
});
const Envelope = Schema.Struct({
  data: Schema.optional(Schema.Unknown),
  errors: Schema.optional(Schema.Unknown),
});
const isEnvelope = Schema.is(Envelope);
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const PAID = new Set(["PAID", "PARTIALLY_REFUNDED", "REFUNDED"]);

export interface StoreOrder extends OrderFact {
  readonly orderId: string;
}
export interface ShopifyAccess {
  /** Replaced by a local address in tests. */
  readonly origin: string;
  readonly token: string;
}

export const isShopDomain = (value: string) => /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/u.test(value);

const isDenied = Schema.is(
  Schema.Array(
    Schema.Struct({ extensions: Schema.Struct({ code: Schema.Literal("ACCESS_DENIED") }) }),
  ),
);

export const askShop = Effect.fn("Studio.shopify")(function* <A>(
  access: ShopifyAccess,
  text: string,
  variables: Readonly<Record<string, unknown>>,
  schema: Schema.Codec<A, unknown>,
  permission = "read_orders",
) {
  const { status, body } = yield* askApi(
    "Shopify",
    HttpClientRequest.post(`${access.origin}/admin/api/${VERSION}/graphql.json`, {
      headers: { "x-shopify-access-token": access.token },
      body: HttpBody.text(
        yield* encodeJson({ query: text, variables }).pipe(Effect.orDie),
        "application/json",
      ),
    }),
  );
  if (status === 401 || status === 403)
    return yield* new ProviderError({
      reason: "signed_out",
      message: "Shopify no longer accepts this token.",
    });
  if (status !== 200 || !isEnvelope(body) || body.data === undefined || body.errors !== undefined)
    return yield* new ProviderError({
      reason: status >= 500 ? "lost" : "refused",
      message:
        isEnvelope(body) && isDenied(body.errors)
          ? `Shopify did not allow this. The store has to grant ${permission}.`
          : `Shopify refused the request. Check that the store grants ${permission}.`,
    });
  return yield* Schema.decodeEffect(schema)(body.data).pipe(
    Effect.mapError(
      (cause) =>
        new ProviderError({ reason: "refused", message: "Shopify changed its answer.", cause }),
    ),
  );
});

export const readShop = (access: ShopifyAccess) =>
  askShop(access, SHOP, {}, Shop).pipe(
    Effect.map((answer) => ({
      currency: answer.shop.currencyCode,
      /** Without it Shopify silently leaves out orders older than 60 days. */
      allOrders: answer.currentAppInstallation.accessScopes.some(
        ({ handle }) => handle === "read_all_orders",
      ),
    })),
  );

/** Orders by the client's own calendar day. Nothing that identifies a customer is asked for. */
export const readShopOrders = Effect.fn("Studio.shopifyOrders")(function* (
  access: ShopifyAccess,
  window: StudioWindow,
  localDay: (when: string) => string,
) {
  const orders: Array<StoreOrder> = [];
  /** Days with an order whose visits Shopify is still working out. */
  const pendingDays = new Set<string>();
  // Shopify filters in UTC, so ask for a day more on each side and sort it out here.
  const filter = `created_at:>=${addDays(window.from, -1)} created_at:<=${addDays(window.to, 2)}`;
  let after: string | null = null;
  for (let page = 0; ; page += 1) {
    if (page === 1000)
      return yield* new ProviderError({
        reason: "refused",
        message: "That period holds too many orders. Sync a shorter one.",
      });
    const answer: typeof Orders.Type = yield* askShop(
      access,
      ORDERS,
      { query: filter, after },
      Orders,
    );
    for (const order of answer.orders.nodes) {
      const day = localDay(order.createdAt);
      if (order.test || day < window.from || day > window.to) continue;
      const journey = order.customerJourneySummary;
      if (journey?.ready === false) pendingDays.add(day);
      const visit = journey?.lastVisit ?? null;
      const amount = Number(order.currentSubtotalPriceSet?.shopMoney.amount ?? 0);
      orders.push({
        orderId: order.id,
        day,
        tag: visit?.utmParameters?.content?.trim() || null,
        visitAgeSeconds:
          visit === null
            ? null
            : Math.round((Date.parse(order.createdAt) - Date.parse(visit.occurredAt)) / 1000),
        paid: PAID.has(order.displayFinancialStatus ?? ""),
        canceled: order.cancelledAt !== null,
        netCents: Math.round(amount * 100),
      });
    }
    after = answer.orders.pageInfo.endCursor;
    if (!answer.orders.pageInfo.hasNextPage || after === null) return { orders, pendingDays };
  }
});
