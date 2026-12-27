import type { SiteFiles } from "@t3tools/shared/studio/storefront";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { ProviderError } from "../providers/mcp.ts";
import { askShop, type ShopifyAccess } from "./shopify.ts";

const Theme = Schema.Struct({ id: Schema.String, name: Schema.String, role: Schema.String });
const Progress = Schema.Struct({
  ...Theme.fields,
  processing: Schema.Boolean,
  processingFailed: Schema.Boolean,
});
const Problems = Schema.Array(
  Schema.Struct({
    message: Schema.String,
    filename: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);
const refused = (message: string) => new ProviderError({ reason: "refused", message });
const check = (problems: typeof Problems.Type) =>
  problems[0]
    ? Effect.fail(
        refused(
          `Shopify: ${problems[0].filename ? `${problems[0].filename}: ` : ""}${problems[0].message}`.slice(
            0,
            400,
          ),
        ),
      )
    : Effect.void;
const WRITE = "write_themes";
/** One request may hold 50. Smaller ones keep a store with many pages under the size limit. */
const BATCH = 20;

export const readTheme = (access: ShopifyAccess, id: string) =>
  askShop(
    access,
    `query OneTheme($id: ID!) { theme(id: $id) { id name role processing processingFailed } }`,
    { id },
    Schema.Struct({ theme: Schema.NullOr(Progress) }),
    "read_themes",
  ).pipe(Effect.map(({ theme }) => theme));

/** Copies the theme customers see. The copy is unpublished, and the original is not touched. */
export const copyLiveTheme = Effect.fn("Studio.copyLiveTheme")(function* (
  access: ShopifyAccess,
  name: string,
) {
  const { themes } = yield* askShop(
    access,
    `query LiveTheme { themes(first: 1, roles: [MAIN]) { nodes { id name role } } }`,
    {},
    Schema.Struct({ themes: Schema.Struct({ nodes: Schema.Array(Theme) }) }),
    "read_themes",
  );
  const live = themes.nodes[0];
  if (!live) return yield* refused("This store has no live theme to build on.");
  const { themeDuplicate: copy } = yield* askShop(
    access,
    `mutation CopyTheme($id: ID!, $name: String) { themeDuplicate(id: $id, name: $name) { newTheme { id name role } userErrors { message } } }`,
    { id: live.id, name },
    Schema.Struct({
      themeDuplicate: Schema.Struct({ newTheme: Schema.NullOr(Theme), userErrors: Problems }),
    }),
    WRITE,
  );
  yield* check(copy.userErrors);
  if (!copy.newTheme || copy.newTheme.role === "MAIN" || copy.newTheme.id === live.id)
    return yield* refused("Shopify did not copy the theme.");
  return copy.newTheme;
});

/** Waits until Shopify has finished copying, so files written now are not overwritten by it. */
export const themeReady = Effect.fn("Studio.themeReady")(function* (
  access: ShopifyAccess,
  id: string,
) {
  const theme = yield* readTheme(access, id).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("1500 millis"),
      times: 80,
      until: (found) => found === null || found.processingFailed || !found.processing,
    }),
  );
  if (!theme || theme.processingFailed) return yield* refused("Shopify could not copy the theme.");
  if (theme.processing)
    return yield* refused("Shopify is still copying the theme. Build again in a minute.");
  return theme;
});

export const writeThemeFiles = Effect.fn("Studio.writeThemeFiles")(function* (
  access: ShopifyAccess,
  themeId: string,
  files: SiteFiles,
) {
  // A template may only name sections that already exist, so those go first.
  const all = Object.entries(files).toSorted(
    ([a], [b]) => Number(a.startsWith("templates/")) - Number(b.startsWith("templates/")),
  );
  const first = all.filter(([name]) => !name.startsWith("templates/"));
  const last = all.slice(first.length);
  for (const group of [first, last])
    for (let at = 0; at < group.length; at += BATCH) {
      const { themeFilesUpsert: written } = yield* askShop(
        access,
        `mutation WriteTheme($themeId: ID!, $files: [OnlineStoreThemeFilesUpsertFileInput!]!) { themeFilesUpsert(themeId: $themeId, files: $files) { upsertedThemeFiles { filename } userErrors { filename message } } }`,
        {
          themeId,
          files: group
            .slice(at, at + BATCH)
            .map(([filename, value]) => ({ filename, body: { type: "TEXT", value } })),
        },
        Schema.Struct({ themeFilesUpsert: Schema.Struct({ userErrors: Problems }) }),
        WRITE,
      );
      yield* check(written.userErrors);
    }
});

export const publishTheme = Effect.fn("Studio.publishTheme")(function* (
  access: ShopifyAccess,
  id: string,
) {
  const { themePublish: done } = yield* askShop(
    access,
    `mutation OpenTheme($id: ID!) { themePublish(id: $id) { theme { id name role } userErrors { message } } }`,
    { id },
    Schema.Struct({
      themePublish: Schema.Struct({ theme: Schema.NullOr(Theme), userErrors: Problems }),
    }),
    WRITE,
  );
  yield* check(done.userErrors);
  if (done.theme?.role !== "MAIN") return yield* refused("Shopify did not publish the theme.");
});

/** Chooses the page design for a product. A theme without that design shows its usual one. */
export const setProductTemplate = Effect.fn("Studio.setProductTemplate")(function* (
  access: ShopifyAccess,
  product: { readonly id: string; readonly templateSuffix: string; readonly status?: "ACTIVE" },
) {
  const { productUpdate } = yield* askShop(
    access,
    `mutation DesignProduct($product: ProductUpdateInput!) { productUpdate(product: $product) { product { id } userErrors { message } } }`,
    { product },
    Schema.Struct({ productUpdate: Schema.Struct({ userErrors: Problems }) }),
    "write_products",
  );
  yield* check(productUpdate.userErrors);
});

/** Puts products on the store's own site, and on no other sales channel. */
export const sellOnline = Effect.fn("Studio.sellOnline")(function* (
  access: ShopifyAccess,
  productIds: ReadonlyArray<string>,
) {
  const { publications } = yield* askShop(
    access,
    `query SalesChannels { publications(first: 50) { nodes { id name } } }`,
    {},
    Schema.Struct({
      publications: Schema.Struct({
        nodes: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
      }),
    }),
    "read_publications",
  );
  const online = publications.nodes.find(({ name }) => name === "Online Store");
  if (!online)
    return yield* refused("Add these products to your Online Store channel in Shopify first.");
  for (const id of productIds) {
    const { publishablePublish } = yield* askShop(
      access,
      `mutation SellProduct($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { message } } }`,
      { id, input: [{ publicationId: online.id }] },
      Schema.Struct({ publishablePublish: Schema.Struct({ userErrors: Problems }) }),
      "write_publications",
    );
    yield* check(publishablePublish.userErrors);
  }
});

const ItemFields = {
  id: Schema.String,
  title: Schema.String,
  type: Schema.String,
  url: Schema.NullOr(Schema.String),
  resourceId: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
};
interface MenuItem extends Schema.Schema.Type<Schema.Struct<typeof ItemFields>> {
  readonly items?: ReadonlyArray<MenuItem>;
}
const MenuItem = Schema.Struct({
  ...ItemFields,
  items: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...ItemFields,
        items: Schema.optionalKey(Schema.Array(Schema.Struct(ItemFields))),
      }),
    ),
  ),
});
const ITEM = "id title type url resourceId tags";
const inputOf = ({ id, title, type, url, resourceId, tags, items = [] }: MenuItem): object => ({
  id,
  title,
  type,
  // Shopify answers with a resource's address too, but takes one or the other.
  ...(resourceId ? { resourceId } : { url }),
  ...(tags.length ? { tags } : {}),
  items: items.map(inputOf),
});

export interface MenuLink {
  readonly title: string;
  readonly type: "PRODUCT" | "PAGE";
  readonly resourceId: string;
}
/** Adds what the store's main menu does not lead to yet. Everything already in it stays. */
export const linkInMenu = Effect.fn("Studio.linkInMenu")(function* (
  access: ShopifyAccess,
  links: ReadonlyArray<MenuLink>,
) {
  const { menus } = yield* askShop(
    access,
    `query MainMenu { menus(first: 100) { nodes { id title handle items { ${ITEM} items { ${ITEM} items { ${ITEM} } } } } } }`,
    {},
    Schema.Struct({
      menus: Schema.Struct({
        nodes: Schema.Array(
          Schema.Struct({
            id: Schema.String,
            title: Schema.String,
            handle: Schema.String,
            items: Schema.Array(MenuItem),
          }),
        ),
      }),
    }),
    "read_online_store_navigation",
  );
  const menu = menus.nodes.find(({ handle }) => handle === "main-menu");
  if (!menu) return 0;
  const linked = new Set<string | null>();
  const note = (items: ReadonlyArray<MenuItem>): void =>
    items.forEach((item) => {
      linked.add(item.resourceId);
      note(item.items ?? []);
    });
  note(menu.items);
  const fresh = links.filter(({ resourceId }) => !linked.has(resourceId));
  if (!fresh.length) return 0;
  const { menuUpdate } = yield* askShop(
    access,
    `mutation LinkInMenu($id: ID!, $title: String!, $items: [MenuItemUpdateInput!]!) { menuUpdate(id: $id, title: $title, items: $items) { userErrors { message } } }`,
    {
      id: menu.id,
      title: menu.title,
      items: [...menu.items.map(inputOf), ...fresh.map((link) => ({ ...link, items: [] }))],
    },
    Schema.Struct({ menuUpdate: Schema.Struct({ userErrors: Problems }) }),
    "write_online_store_navigation",
  );
  yield* check(menuUpdate.userErrors);
  return fresh.length;
});
