import type {
  StudioShopImage,
  StudioShopPageRow,
  StudioShopProduct,
  StudioShopProductRow,
} from "@t3tools/contracts";
import { readDescription } from "@t3tools/shared/studio/storefront";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { askApi } from "./remoteApi.ts";
import { askShop, type ShopifyAccess } from "./shopify.ts";

export const canWritePages = (scopes: ReadonlyArray<string>) =>
  scopes.includes("write_content") || scopes.includes("write_online_store_pages");
export const canReadPages = (scopes: ReadonlyArray<string>) =>
  canWritePages(scopes) ||
  scopes.includes("read_content") ||
  scopes.includes("read_online_store_pages");

const Token = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.optional(Schema.Number),
});
const isToken = Schema.is(Token);

/** Apps made in the Dev Dashboard hold no lasting token. They trade their secret for a day's one. */
export const requestToken = Effect.fn("Studio.shopifyToken")(function* (
  origin: string,
  app: { readonly appId: string; readonly appSecret: string },
) {
  const { status, body } = yield* askApi(
    "Shopify",
    HttpClientRequest.post(`${origin}/admin/oauth/access_token`, {
      headers: { accept: "application/json" },
      body: HttpBody.text(
        new URLSearchParams({
          grant_type: "client_credentials",
          client_id: app.appId,
          client_secret: app.appSecret,
        }).toString(),
        "application/x-www-form-urlencoded",
      ),
    }),
  );
  if (status !== 200 || !isToken(body))
    return yield* new ProviderError({
      reason: status >= 500 ? "lost" : "signed_out",
      message:
        "Shopify did not accept this app. Check its client ID and secret, that it is installed on this store, and that the app and store belong to the same organization.",
    });
  return { token: body.access_token, seconds: body.expires_in ?? 3600 };
});

const Shop = Schema.Struct({
  shop: Schema.Struct({
    name: Schema.String,
    myshopifyDomain: Schema.String,
    currencyCode: Schema.String,
    primaryDomain: Schema.Struct({ url: Schema.String }),
  }),
  currentAppInstallation: Schema.Struct({
    accessScopes: Schema.Array(Schema.Struct({ handle: Schema.String })),
  }),
});
export const readStore = (access: ShopifyAccess) =>
  askShop(
    access,
    `query StoreDetails { shop { name myshopifyDomain currencyCode primaryDomain { url } } currentAppInstallation { accessScopes { handle } } }`,
    {},
    Shop,
    "read_products",
  ).pipe(
    Effect.map(({ shop, currentAppInstallation }) => ({
      name: shop.name,
      domain: shop.myshopifyDomain,
      currency: shop.currencyCode,
      url: shop.primaryDomain.url,
      scopes: currentAppInstallation.accessScopes.map(({ handle }) => handle),
    })),
  );

const Picture = Schema.Struct({
  url: Schema.String,
  altText: Schema.NullOr(Schema.String),
});
const Preview = Schema.Struct({
  preview: Schema.optional(
    Schema.NullOr(Schema.Struct({ image: Schema.optional(Schema.NullOr(Picture)) })),
  ),
});
const imageOf = (media: typeof Preview.Type | null, title: string): StudioShopImage | null => {
  const image = media?.preview?.image;
  return image ? { url: image.url, alt: (image.altText ?? title).slice(0, 400) } : null;
};
const Page = Schema.Struct({
  hasNextPage: Schema.Boolean,
  endCursor: Schema.NullOr(Schema.String),
});
const Products = Schema.Struct({
  shop: Schema.Struct({ currencyCode: Schema.String }),
  products: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        id: Schema.String,
        title: Schema.String,
        handle: Schema.String,
        status: Schema.String,
        featuredMedia: Schema.NullOr(Preview),
        priceRangeV2: Schema.Struct({
          minVariantPrice: Schema.Struct({ amount: Schema.String }),
        }),
      }),
    ),
    pageInfo: Page,
  }),
});

/** Search words go in as a quoted value, so they cannot add filters of their own. */
const quoted = (text: string) => `"${text.replace(/["\\]/gu, " ").trim()}"`;

export const readProducts = Effect.fn("Studio.shopProducts")(function* (
  access: ShopifyAccess,
  search: string,
  after: string | null,
) {
  const { shop, products } = yield* askShop(
    access,
    `query StoreProducts($query: String, $after: String) {
  shop { currencyCode }
  products(first: 24, after: $after, query: $query, sortKey: UPDATED_AT, reverse: true) {
    nodes { id title handle status featuredMedia { preview { image { url altText } } } priceRangeV2 { minVariantPrice { amount } } }
    pageInfo { hasNextPage endCursor }
  }
}`,
    { query: search.trim() ? quoted(search) : null, after },
    Products,
    "read_products",
  );
  return {
    items: products.nodes.map((node): StudioShopProductRow => ({
      id: node.id,
      title: node.title,
      handle: node.handle,
      status: node.status,
      price: node.priceRangeV2.minVariantPrice.amount,
      currency: shop.currencyCode,
      image: imageOf(node.featuredMedia, node.title),
    })),
    next: products.pageInfo.hasNextPage ? products.pageInfo.endCursor : null,
  };
});

const Product = Schema.Struct({
  shop: Schema.Struct({ currencyCode: Schema.String }),
  product: Schema.NullOr(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      handle: Schema.String,
      status: Schema.String,
      vendor: Schema.String,
      descriptionHtml: Schema.String,
      onlineStoreUrl: Schema.NullOr(Schema.String),
      options: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
      media: Schema.Struct({ nodes: Schema.Array(Preview) }),
      variants: Schema.Struct({
        nodes: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            title: Schema.String,
            price: Schema.String,
            sku: Schema.optional(Schema.NullOr(Schema.String)),
            compareAtPrice: Schema.NullOr(Schema.String),
            availableForSale: Schema.Boolean,
            inventoryItem: Schema.optional(
              Schema.NullOr(
                Schema.Struct({
                  unitCost: Schema.optional(
                    Schema.NullOr(Schema.Struct({ amount: Schema.String })),
                  ),
                }),
              ),
            ),
          }),
        ),
      }),
    }),
  ),
});
const productQuery = (
  cost: string,
) => `query StoreProduct($id: ID!) { shop { currencyCode } product(id: $id) {
  id title handle status vendor descriptionHtml onlineStoreUrl
  options { name }
  media(first: 20) { nodes { preview { image { url altText } } } }
  variants(first: 100) { nodes { id title price sku compareAtPrice availableForSale ${cost} } }
} }`;

export const readProduct = Effect.fn("Studio.shopProduct")(function* (
  access: ShopifyAccess,
  productId: string,
  now: string,
) {
  const read = (cost: string) =>
    askShop(access, productQuery(cost), { id: productId }, Product, "read_products");
  // Costs have a permission of their own. A store that hides them still shows its products.
  const { shop, product } = yield* read("inventoryItem { unitCost { amount } }").pipe(
    Effect.catchIf(
      (error) => error.reason === "refused",
      () => read(""),
    ),
  );
  if (!product)
    return yield* new ProviderError({
      reason: "refused",
      message: "This product is no longer in the store.",
    });
  const { text, points } = readDescription(product.descriptionHtml);
  const { nodes } = product.variants;
  return {
    id: product.id,
    title: product.title,
    handle: product.handle,
    url: product.onlineStoreUrl,
    status: product.status,
    vendor: product.vendor,
    currency: shop.currencyCode,
    description: text.slice(0, 5000),
    points: points.slice(0, 20).map((point) => point.slice(0, 1000)),
    images: product.media.nodes.flatMap((media) => imageOf(media, product.title) ?? []),
    optionNames: product.options?.map(({ name }) => name) ?? [],
    variants: nodes.map((item) => ({
      id: item.id,
      title: item.title,
      price: item.price,
      sku: item.sku ?? null,
      compareAtPrice: item.compareAtPrice,
      available: item.availableForSale,
    })),
    unitCosts: nodes.flatMap((item) =>
      item.inventoryItem?.unitCost
        ? [{ variantId: item.id, amount: item.inventoryItem.unitCost.amount }]
        : [],
    ),
    readAt: now,
  } satisfies StudioShopProduct;
});

const PAGE = "id title handle isPublished updatedAt";
const PageRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  handle: Schema.String,
  isPublished: Schema.Boolean,
  updatedAt: Schema.String,
});
const FullPage = Schema.Struct({ ...PageRow.fields, body: Schema.String });
const rowOf = ({ isPublished, ...page }: typeof PageRow.Type): StudioShopPageRow => ({
  ...page,
  live: isPublished,
});
const READ_PAGES = "read_online_store_pages";
const WRITE_PAGES = "write_online_store_pages";

const listPages = (access: ShopifyAccess, filter: string | null) =>
  askShop(
    access,
    `query StorePages($query: String) { pages(first: 100, query: $query, sortKey: UPDATED_AT, reverse: true) { nodes { ${PAGE} } } }`,
    { query: filter },
    Schema.Struct({ pages: Schema.Struct({ nodes: Schema.Array(PageRow) }) }),
    READ_PAGES,
  ).pipe(Effect.map(({ pages }) => pages.nodes.map(rowOf)));
export const readPages = (access: ShopifyAccess) => listPages(access, null);
export const findPage = (access: ShopifyAccess, handle: string) =>
  listPages(access, `handle:${quoted(handle)}`).pipe(
    Effect.map((pages) => pages.find((page) => page.handle === handle) ?? null),
  );
export const readPage = (access: ShopifyAccess, id: string) =>
  askShop(
    access,
    `query StorePage($id: ID!) { page(id: $id) { ${PAGE} body } }`,
    { id },
    Schema.Struct({ page: Schema.NullOr(FullPage) }),
    READ_PAGES,
  ).pipe(Effect.map(({ page }) => (page ? { ...rowOf(page), body: page.body } : null)));

const Written = Schema.Struct({
  page: Schema.NullOr(FullPage),
  userErrors: Schema.Array(Schema.Struct({ message: Schema.String })),
});
const written = Effect.fnUntraced(function* ({ page, userErrors }: typeof Written.Type) {
  if (page && !userErrors.length) return { ...rowOf(page), body: page.body };
  return yield* new ProviderError({
    reason: "refused",
    message: userErrors[0]?.message ?? "Shopify did not save the page.",
  });
});

/** Always hidden from customers. Shopify publishes a new page unless told not to. */
export const createPage = (
  access: ShopifyAccess,
  page: { readonly title: string; readonly handle: string; readonly body: string },
) =>
  askShop(
    access,
    `mutation CreateStorePage($page: PageCreateInput!) { pageCreate(page: $page) { page { ${PAGE} body } userErrors { message } } }`,
    { page: { ...page, isPublished: false } },
    Schema.Struct({ pageCreate: Written }),
    WRITE_PAGES,
  ).pipe(Effect.flatMap(({ pageCreate }) => written(pageCreate)));

/** Leaves a page as visible or hidden as it was unless told otherwise. */
export const updatePage = (
  access: ShopifyAccess,
  id: string,
  page: {
    readonly isPublished?: boolean;
    readonly title?: string;
    readonly body?: string;
    readonly handle?: string;
    readonly redirectNewHandle?: boolean;
  },
) =>
  askShop(
    access,
    `mutation UpdateStorePage($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { page { ${PAGE} body } userErrors { message } } }`,
    { id, page },
    Schema.Struct({ pageUpdate: Written }),
    WRITE_PAGES,
  ).pipe(Effect.flatMap(({ pageUpdate }) => written(pageUpdate)));

/** Match the exact variant even when Shopify's search tokenizes a SKU. */
export const productBySku = Effect.fn("Studio.productBySku")(function* (
  access: ShopifyAccess,
  sku: string,
) {
  const { productVariants } = yield* askShop(
    access,
    `query MatchVariant($query: String!) {
 productVariants(first: 50, query: $query) { nodes { sku product { id } } pageInfo { hasNextPage } }
 }`,
    { query: "sku:" + quoted(sku) },
    Schema.Struct({
      productVariants: Schema.Struct({
        nodes: Schema.Array(
          Schema.Struct({
            sku: Schema.NullOr(Schema.String),
            product: Schema.Struct({ id: Schema.String }),
          }),
        ),
        pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean }),
      }),
    }),
    "read_products",
  );
  const found = productVariants.nodes.filter((v) => v.sku?.toLowerCase() === sku.toLowerCase());
  if (found.length > 1 || productVariants.pageInfo.hasNextPage)
    return yield* new ProviderError({
      reason: "refused",
      message: "Several variants may use this SKU. Check it in Shopify before adding another.",
    });
  return found[0]?.product.id ?? null;
});

/** Create only. Do not pass an identifier or an ID to productSet. */
export const draftProduct = Effect.fn("Studio.draftProduct")(function* (
  access: ShopifyAccess,
  item: { title: string; sku: string; price: string; image: string | null },
) {
  const { productSet } = yield* askShop(
    access,
    `mutation DraftProduct($input: ProductSetInput!) {
 productSet(synchronous:true,input:$input){ product { id status } userErrors { code message } }
 }`,
    {
      input: {
        status: "DRAFT",
        title: item.title.trim(),
        productOptions: [{ name: "Title", position: 1, values: [{ name: "Default Title" }] }],
        variants: [
          {
            sku: item.sku,
            price: item.price,
            optionValues: [{ optionName: "Title", name: "Default Title" }],
          },
        ],
        ...(item.image
          ? {
              files: [{ originalSource: item.image, contentType: "IMAGE", alt: item.title.trim() }],
            }
          : {}),
      },
    },
    Schema.Struct({
      productSet: Schema.NullOr(
        Schema.Struct({
          product: Schema.NullOr(Schema.Struct({ id: Schema.String, status: Schema.String })),
          userErrors: Schema.Array(Schema.Struct({ message: Schema.String })),
        }),
      ),
    }),
    "write_products",
  );
  if (productSet?.userErrors.length)
    return yield* new ProviderError({
      reason: "refused",
      message: productSet.userErrors[0]?.message.slice(0, 300) ?? "Shopify rejected this draft.",
    });
  if (productSet?.product?.status !== "DRAFT")
    return yield* new ProviderError({
      reason: "lost",
      message: "Check Shopify for this SKU before retrying.",
    });
  return productSet.product.id;
});
