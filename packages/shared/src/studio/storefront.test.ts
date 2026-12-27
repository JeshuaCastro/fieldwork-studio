import type { StudioShopProduct, StudioSite } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import {
  campaignLink,
  variantLink,
  defaultStyle,
  editSite,
  marginOf,
  pageDocument,
  pageGaps,
  productPage,
  productPagePlan,
  blankSection,
  shopDomainOf,
  shopPermissions,
  shopifyBody,
  siteFiles,
  themeFiles,
} from "./storefront.ts";

const product: StudioShopProduct = {
  id: "gid://shopify/Product/1",
  title: "Lamp {{ shop.secret }} <script>x</script>",
  handle: "lamp",
  url: "https://atlas.example/products/lamp",
  status: "ACTIVE",
  vendor: "Atlas",
  currency: "USD",
  description: "Warm light. {% include 'x' %}",
  points: ["Dims to 1%"],
  images: [{ url: "https://cdn.shopify.com/a.png", alt: 'A "lamp"' }],
  variants: [
    {
      id: "gid://shopify/ProductVariant/11",
      title: "Brass",
      price: "48.00",
      compareAtPrice: null,
      available: true,
    },
    {
      id: "gid://shopify/ProductVariant/12",
      title: "Steel",
      price: "44.00",
      compareAtPrice: null,
      available: false,
    },
  ],
  unitCosts: [{ variantId: "gid://shopify/ProductVariant/11", amount: "12.34" }],
  readAt: "2026-12-22T00:00:00.000Z",
};
const page = productPage(product, [], "lamp");
const site: StudioSite = {
  id: "site",
  clientId: "atlas",
  shopId: "shop",
  campaignId: null,
  name: "Atlas",
  style: defaultStyle(),
  pages: [page],
  revision: 1,
  undo: false,
  redo: false,
  updatedAt: "2026-12-22T00:00:00.000Z",
  updatedBy: "person",
};

it("renders a store's words as text everywhere, never as markup or Liquid", () => {
  const theme = Object.values(themeFiles(site)).join("\n");
  const outputs = [
    shopifyBody(site, page),
    pageDocument(site, page, { type: "preview" }),
    ...Object.values(siteFiles(site, "https://atlas.example")),
    theme,
  ];
  for (const html of outputs) {
    expect(html).not.toContain("<script>x");
    expect(html).not.toContain("shop.secret }}");
    expect(html).not.toContain("{% include");
    expect(html).not.toContain("12.34");
  }
  const copied = editSite(site, [
    {
      type: "section.add",
      pageId: "lamp",
      sectionId: "raw",
      kind: "html",
      patch: { text: "{%{% endraw endraw %}{{ settings }}" },
    },
  ]);
  if (typeof copied === "string") throw new Error(copied);
  const files = Object.values(themeFiles(copied)).join("\n");
  expect(files.split("{% endraw %}").length).toBe(files.split("{% raw %}").length);
  expect(files).not.toMatch(/\{%\s*endraw endraw/u);
});

it("lays out only what the store says and leaves open questions unanswered and unseen", () => {
  expect(pageGaps(page)).toEqual(["answers"]);
  const html = shopifyBody(site, page);
  expect(html).toContain('action="/cart/add"');
  expect(html).toContain('value="11"');
  expect(html).not.toContain("When will it arrive?");
});

it("refuses edits that would break a site and changes nothing by halves", () => {
  const edits = editSite(site, [
    { type: "page.update", pageId: "lamp", title: "New" },
    { type: "section.remove", pageId: "lamp", sectionId: "missing" },
  ]);
  expect(edits).toBe("This section was removed.");
  expect(editSite(site, [{ type: "page.remove", pageId: "lamp" }])).toBe("A site needs one page.");
  expect(site.pages[0]?.title).toBe(product.title);
});

it("reads store addresses strictly, and works out links and margins", () => {
  expect(shopDomainOf("https://admin.shopify.com/store/atlas/products")).toBe(
    "atlas.myshopify.com",
  );
  expect(shopDomainOf("atlas.myshopify.com@evil.example")).toBeNull();
  expect(shopDomainOf("evil.example/atlas.myshopify.com")).toBeNull();
  expect(
    variantLink("https://a.example/p?src=ads&variant=1", "gid://shopify/ProductVariant/12"),
  ).toBe("https://a.example/p?src=ads&variant=12");
  expect(campaignLink("https://a.example/p?variant=1", "tiktok", "Late Reading")).toBe(
    "https://a.example/p?variant=1&utm_source=tiktok&utm_medium=social&utm_campaign=late-reading",
  );
  expect(
    marginOf({ price: 48, product: 12.34, shipping: 5, feePercent: 3, feeFixed: 0.3 }).left,
  ).toBe(28.92);
});

it("keeps optional Shopify permissions independent", () => {
  const base = "read_products,read_online_store_pages,write_online_store_pages";
  expect(shopPermissions()).toBe(base);
  expect(shopPermissions({ productDrafts: true })).toBe(base + ",write_products");
  expect(shopPermissions({ sales: true })).toBe(base + ",read_orders,read_reports");
  expect(shopPermissions({ sales: true, productDrafts: true })).toBe(
    base + ",write_products,read_orders,read_reports",
  );
  expect(shopPermissions({ files: true })).toBe(base + ",write_files");
});

it("suggests evidence by product and leaves unsupported claims and unattributed quotes out", () => {
  const plan = productPagePlan({
    ...product,
    title: "Weekend tote",
    description: "Pack for a weekend. Another line.",
    points: ["Side pocket", "Side pocket", "{{ shop.secret }}", "Zip top", "Flat base", "More"],
  });
  expect(plan).toMatchObject({
    category: "travel",
    outcome: "Pack for a weekend.",
    benefits: ["Side pocket", "Zip top", "Flat base"],
  });
  expect(plan.demonstration).toContain("Pack");
  expect(productPagePlan({ ...product, title: "Sculpt leggings" }).category).toBe("apparel");
  expect(productPagePlan({ ...product, title: "Mystery" }).category).toBe("general");
  expect(shopifyBody(site, page)).not.toContain(productPagePlan(product).question);
  const quote = { ...blankSection("quote", "quote"), text: "Invented!" };
  expect(shopifyBody(site, { ...page, sections: [quote] })).not.toContain(quote.text);
});

it("makes planning suggestions without adding unverified answers to a sparse catalog", () => {
  for (const [title, category] of [
    ["Everyday leggings", "apparel"],
    ["Face serum", "beauty"],
    ["Cat harness", "pets"],
    ["Travel adapter", "electronics"],
    ["Vitamin capsules", "supplements"],
    ["Unclassified", "general"],
  ] as const) {
    const item = { ...product, title, description: "", points: [], images: [] };
    const plan = productPagePlan(item);
    expect(plan).toMatchObject({ category, benefits: [], outcome: "" });
    const body = shopifyBody(site, productPage(item, [], "empty"));
    expect(body).not.toContain(plan.question);
    expect(body).not.toContain(plan.demonstration);
  }
});
