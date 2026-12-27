import * as Schema from "effect/Schema";

import { ThreadId, IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

const Id = TrimmedNonEmptyString;
const Line = Schema.String.check(Schema.isMaxLength(400));
const Copy = Schema.String.check(Schema.isMaxLength(6000));
const Color = Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/u));

const Sku = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9._+ -]{0,99}$/u));
const Country = Schema.String.check(Schema.isPattern(/^[A-Z]{2}$/u));
const Reference = Schema.String.check(Schema.isMaxLength(1000));
export const SupplierItem = Schema.Struct({
  title: Line,
  variants: Schema.Array(
    Schema.Struct({
      id: Id,
      sku: Sku,
      name: Line,
      image: Schema.NullOr(Schema.String),
      costUSD: Schema.NullOr(Schema.Number),
    }),
  ),
});
export type SupplierItem = typeof SupplierItem.Type;
const Shipping = Schema.Struct({ name: Line, days: Line, priceUSD: Schema.Number });
export type SupplierShipping = typeof Shipping.Type;
const Sourcing = Schema.Struct({ sku: Sku, title: Line });

/** A store the company connected. Its credentials stay in the secret store and never travel here. */
export const StudioShop = Schema.Struct({
  id: Id,
  clientId: Id,
  /** Always the permanent `.myshopify.com` address. */
  domain: Schema.String,
  name: Schema.String,
  /** Where customers visit it. */
  url: Schema.String,
  currency: Schema.String,
  /** What Shopify says the store granted. */
  scopes: Schema.Array(Schema.String),
  credential: Schema.Literals(["app", "token", "oauth"]),
  status: Schema.Literals(["connected", "needs_attention"]),
  statusDetail: Schema.NullOr(Schema.String),
  checkedAt: IsoDateTime,
  threadId: Schema.optionalKey(ThreadId),
  cjConnected: Schema.optionalKey(Schema.Boolean),
  /** A Theme Access password is saved, so themes are written with Shopify's own tool. */
  themeAccess: Schema.optionalKey(Schema.Boolean),
  sourcing: Schema.optionalKey(Schema.NullOr(Sourcing)),
});
export type StudioShop = typeof StudioShop.Type;

export const StudioShopImage = Schema.Struct({
  url: Schema.String.check(
    Schema.isMaxLength(2000),
    Schema.isPattern(/^(?:https:\/\/|http:\/\/127\.0\.0\.1:)[^\s"'<>]+$/iu),
  ),
  alt: Line,
});
export type StudioShopImage = typeof StudioShopImage.Type;

const Variant = Schema.Struct({
  sku: Schema.optionalKey(Schema.NullOr(Schema.String)),
  id: Schema.String,
  title: Schema.String,
  /** A decimal amount, as the store states it. */
  price: Schema.String,
  compareAtPrice: Schema.NullOr(Schema.String),
  available: Schema.Boolean,
});
/** What a page may say about a product, as it was when it was read. */
export const StudioShopItem = Schema.Struct({
  /** What its variants differ in, such as Size, in the order their titles use. */
  optionNames: Schema.optionalKey(Schema.Array(Schema.String)),
  id: Schema.String,
  title: Schema.String,
  handle: Schema.String,
  /** Null while the product is not on the online store. */
  url: Schema.NullOr(Schema.String),
  currency: Schema.String,
  images: Schema.Array(StudioShopImage),
  variants: Schema.Array(Variant),
  /** The store's own words about it, for a theme that shows them as they are. */
  description: Schema.optionalKey(Schema.String),
  points: Schema.optionalKey(Schema.Array(Schema.String)),
  readAt: IsoDateTime,
});
export type StudioShopItem = typeof StudioShopItem.Type;

export const StudioShopProduct = Schema.Struct({
  ...StudioShopItem.fields,
  status: Schema.String,
  vendor: Schema.String,
  description: Schema.String,
  /** The bullet points of its description. */
  points: Schema.Array(Schema.String),
  /** What the store recorded paying per variant. Never part of a page or an agent's answer. */
  unitCosts: Schema.Array(Schema.Struct({ variantId: Schema.String, amount: Schema.String })),
});
export type StudioShopProduct = typeof StudioShopProduct.Type;

export const StudioShopProductRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  handle: Schema.String,
  status: Schema.String,
  price: Schema.String,
  currency: Schema.String,
  image: Schema.NullOr(StudioShopImage),
});
export type StudioShopProductRow = typeof StudioShopProductRow.Type;

export const StudioShopPageRow = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  handle: Schema.String,
  live: Schema.Boolean,
  updatedAt: Schema.String,
});
export type StudioShopPageRow = typeof StudioShopPageRow.Type;

export const StudioSectionKind = Schema.Literals([
  "notice",
  "hero",
  "product",
  "story",
  "benefits",
  "steps",
  "gallery",
  "videos",
  "products",
  "faq",
  "quote",
  "text",
  "html",
]);
export type StudioSectionKind = typeof StudioSectionKind.Type;

/** A clip in the store's own files, with the still shown until someone plays it. */
export const StudioShopVideo = Schema.Struct({
  url: Schema.String,
  poster: Schema.String,
  /** Printed under it, and read out in its place. */
  caption: Line,
  /** The file in Studio it was made from. */
  assetId: Id,
});
export type StudioShopVideo = typeof StudioShopVideo.Type;

const SectionFields = {
  title: Line,
  /** Plain text, except in an `html` section, which holds a page's own markup. */
  text: Schema.String.check(Schema.isMaxLength(400_000)),
  button: Line,
  images: Schema.Array(StudioShopImage).check(Schema.isMaxLength(20)),
  items: Schema.Array(Schema.Struct({ title: Line, text: Copy })).check(Schema.isMaxLength(24)),
  products: Schema.Array(StudioShopItem).check(Schema.isMaxLength(20)),
  /** Puts the picture on the other side. */
  flip: Schema.Boolean,
  /** Where a customer's words can be checked. */
  source: Line,
};
const Videos = Schema.Array(StudioShopVideo).check(Schema.isMaxLength(12));
export const StudioSection = Schema.Struct({
  id: Id,
  kind: StudioSectionKind,
  ...SectionFields,
  videos: Schema.optionalKey(Videos),
});
export type StudioSection = typeof StudioSection.Type;
const SectionPatch = Schema.Struct({
  title: Schema.optionalKey(SectionFields.title),
  text: Schema.optionalKey(SectionFields.text),
  button: Schema.optionalKey(SectionFields.button),
  images: Schema.optionalKey(SectionFields.images),
  videos: Schema.optionalKey(Videos),
  items: Schema.optionalKey(SectionFields.items),
  flip: Schema.optionalKey(SectionFields.flip),
  source: Schema.optionalKey(SectionFields.source),
});
export type StudioSectionPatch = typeof SectionPatch.Type;

export const StudioSitePage = Schema.Struct({
  id: Id,
  kind: Schema.Literals(["home", "product", "page"]),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
  handle: Schema.String,
  description: Line,
  product: Schema.NullOr(StudioShopItem),
  sections: Schema.Array(StudioSection),
  /** Its page in the store. `uncertain`: it was sent, and whether it arrived is not known. */
  remote: Schema.NullOr(
    Schema.Struct({
      shopId: Id,
      pageId: Schema.NullOr(Schema.String),
      state: Schema.Literals(["linked", "uncertain"]),
      live: Schema.Boolean,
      updatedAt: Schema.NullOr(Schema.String),
      writtenAt: Schema.NullOr(IsoDateTime),
    }),
  ),
});
export type StudioSitePage = typeof StudioSitePage.Type;

export const StudioSiteStyle = Schema.Struct({
  accent: Color,
  paper: Color,
  type: Schema.Literals(["sans", "rounded"]),
  corners: Schema.Literals(["round", "square"]),
});
export type StudioSiteStyle = typeof StudioSiteStyle.Type;

/** One file of a Shopify theme. Pictures and fonts travel as base64. */
export const StudioThemeFile = Schema.Struct({
  path: Schema.String.check(
    Schema.isMaxLength(160),
    Schema.isPattern(
      /^(?:assets|config|layout|locales|sections|snippets|templates)\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/u,
    ),
  ),
  text: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256_000))),
  base64: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(6_000_000))),
});
export type StudioThemeFile = typeof StudioThemeFile.Type;

export const StudioThemeProblem = Schema.Struct({ file: Schema.String, message: Schema.String });
export type StudioThemeProblem = typeof StudioThemeProblem.Type;

const SettingValue = Schema.Union([Schema.String, Schema.Boolean, Schema.Number]);
/** A section of a theme's page with the words and choices somebody can change by hand. */
export const StudioThemeSection = Schema.Struct({
  id: Schema.String,
  template: Schema.String,
  name: Schema.String,
  hidden: Schema.Boolean,
  fields: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      type: Schema.String,
      value: SettingValue,
      options: Schema.optionalKey(
        Schema.Array(Schema.Struct({ value: Schema.String, label: Schema.String })),
      ),
      /** Set for a repeated part of the section, such as one question. */
      block: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type StudioThemeSection = typeof StudioThemeSection.Type;

/** A storefront being designed here. Nothing in it reaches a store until a person sends a page. */
export const StudioSite = Schema.Struct({
  id: Id,
  clientId: Id,
  shopId: Schema.NullOr(Id),
  /** The project whose chat works on it. */
  campaignId: Schema.NullOr(Id),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  style: StudioSiteStyle,
  pages: Schema.Array(StudioSitePage),
  /** A theme written for this store alone. Its files lie over the foundation every such theme shares. */
  code: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        /** Opens the preview. Whoever has it can look, and change nothing. */
        key: Schema.String,
        /** Each file's path and the hash its content is kept under. */
        files: Schema.Record(Schema.String, Schema.String),
      }),
    ),
  ),
  /** The theme it was last built into. Customers see it only once that theme is live. */
  theme: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        shopId: Id,
        themeId: Schema.String,
        name: Schema.String,
        live: Schema.Boolean,
        /** What the design was when it was built, to tell when the store is behind. Empty: unfinished. */
        design: Schema.String,
        builtAt: IsoDateTime,
      }),
    ),
  ),
  revision: Schema.Int,
  undo: Schema.Boolean,
  redo: Schema.Boolean,
  updatedAt: IsoDateTime,
  updatedBy: Schema.Literals(["person", "assistant"]),
});
export type StudioSite = typeof StudioSite.Type;

export const StudioSiteSummary = Schema.Struct({
  custom: Schema.optionalKey(Schema.Boolean),
  threadId: Schema.optionalKey(ThreadId),
  focusPage: Schema.optionalKey(Id),
  campaignId: Schema.optionalKey(Schema.NullOr(Id)),
  id: Id,
  clientId: Id,
  shopId: Schema.NullOr(Id),
  name: Schema.String,
  pages: Schema.Int,
  image: Schema.NullOr(StudioShopImage),
  accent: Schema.String,
  updatedAt: IsoDateTime,
});
export type StudioSiteSummary = typeof StudioSiteSummary.Type;

export const StudioSiteEdit = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("site.update"),
    name: Schema.optionalKey(StudioSite.fields.name),
    style: Schema.optionalKey(
      Schema.Struct({
        accent: Schema.optionalKey(Color),
        paper: Schema.optionalKey(Color),
        type: Schema.optionalKey(StudioSiteStyle.fields.type),
        corners: Schema.optionalKey(StudioSiteStyle.fields.corners),
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("page.add"),
    pageId: Id,
    title: StudioSitePage.fields.title,
  }),
  Schema.Struct({
    type: Schema.Literal("page.update"),
    pageId: Id,
    title: Schema.optionalKey(StudioSitePage.fields.title),
    handle: Schema.optionalKey(Schema.String),
    description: Schema.optionalKey(Line),
  }),
  Schema.Struct({ type: Schema.Literal("page.remove"), pageId: Id }),
  Schema.Struct({
    type: Schema.Literal("section.add"),
    pageId: Id,
    sectionId: Id,
    kind: StudioSectionKind,
    index: Schema.optionalKey(Schema.Int),
    patch: Schema.optionalKey(SectionPatch),
  }),
  Schema.Struct({
    type: Schema.Literal("section.update"),
    pageId: Id,
    sectionId: Id,
    patch: SectionPatch,
  }),
  Schema.Struct({
    type: Schema.Literal("section.move"),
    pageId: Id,
    sectionId: Id,
    index: Schema.Int,
  }),
  Schema.Struct({ type: Schema.Literal("section.remove"), pageId: Id, sectionId: Id }),
]);
export type StudioSiteEdit = typeof StudioSiteEdit.Type;

export const StudioSiteInput = Schema.Struct({ siteId: Id });
export type StudioSiteInput = typeof StudioSiteInput.Type;

/** Exactly what would be sent to the store. Only this copy can be approved, and only once. */
export const StudioPageReview = Schema.Struct({
  id: Id,
  action: Schema.Literals(["create", "update"]),
  shopName: Schema.String,
  title: Schema.String,
  handle: Schema.String,
  /** Customers can already see this page, so sending it changes the store at once. */
  live: Schema.Boolean,
  bytes: Schema.Int,
  html: Schema.String,
  notes: Schema.Array(
    Schema.Literals(["edited_in_shopify", "price_changed", "scripts", "handle_changed"]),
  ),
  expiresAt: IsoDateTime,
});
export type StudioPageReview = typeof StudioPageReview.Type;

/** What a store holds. None of these can change anything. */
const Metric = Schema.NullOr(Schema.Number);
const MarketingPost = Schema.Struct({
  id: Id,
  name: Schema.String,
  channel: Schema.String,
  status: Schema.String,
  destination: Schema.String,
  clicks: Metric,
  orders: Metric,
  netCents: Metric,
  impressions: Metric,
  spendCents: Metric,
});
export const StudioShopMarketing = Schema.Array(
  Schema.Struct({
    campaignId: Id,
    name: Schema.String,
    from: Schema.String,
    to: Schema.String,
    currency: Schema.String,
    connected: Schema.Boolean,
    lastSync: Schema.NullOr(IsoDateTime),
    posts: Schema.Array(MarketingPost),
    /** Where the project leads, as a path in this store. */
    destination: Schema.NullOr(Schema.String),
    /** Finished videos nobody has posted yet. */
    ready: Schema.Int,
  }),
);
export type StudioShopMarketing = typeof StudioShopMarketing.Type;

export const StudioLaunchStep = Schema.Literals([
  "send_page",
  "publish_page",
  "make_content",
  "finish_content",
  "post",
  "confirm_post",
  "connect_results",
  "wait",
  "new_opening",
  "fix_page",
  "cut_spend",
  "scale",
]);
export type StudioLaunchStep = typeof StudioLaunchStep.Type;

/** One product being tested: its page, the content that leads to it and what came back. */
export const StudioLaunch = Schema.Struct({
  id: Schema.String,
  productId: Schema.NullOr(Schema.String),
  handle: Schema.NullOr(Schema.String),
  title: Schema.String,
  image: Schema.NullOr(StudioShopImage),
  page: Schema.NullOr(
    Schema.Struct({
      siteId: Id,
      pageId: Id,
      handle: Schema.String,
      state: Schema.Literals(["draft", "hidden", "live"]),
    }),
  ),
  projects: Schema.Array(Schema.Struct({ campaignId: Id, name: Schema.String, ready: Schema.Int })),
  posts: Schema.Array(
    Schema.Struct({
      ...MarketingPost.fields,
      campaignId: Id,
    }),
  ),
  currency: Schema.String,
  /** Only posts whose clicks and orders are both known. */
  measured: Schema.NullOr(
    Schema.Struct({
      clicks: Schema.Number,
      orders: Schema.Number,
      netCents: Metric,
      spendCents: Metric,
    }),
  ),
  step: StudioLaunchStep,
  /** The project or post the step is about. */
  campaignId: Schema.NullOr(Id),
  postId: Schema.NullOr(Id),
});
export type StudioLaunch = typeof StudioLaunch.Type;
export const StudioShopLook = [
  /** Reads theme files. `paths` left out lists them, `everything` is the theme as Shopify gets it. */
  Schema.Struct({
    type: Schema.Literal("site.files"),
    siteId: Id,
    paths: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(40))),
    everything: Schema.optionalKey(Schema.Boolean),
  }),
  /** The sections on the page at this store path, for changing them by hand. */
  Schema.Struct({ type: Schema.Literal("site.sections"), siteId: Id, path: Schema.String }),
  Schema.Struct({ type: Schema.Literal("shop.signInStatus") }),
  Schema.Struct({ type: Schema.Literal("shop.marketing"), shopId: Id }),
  Schema.Struct({
    type: Schema.Literal("shop.products"),
    shopId: Id,
    query: Schema.String.check(Schema.isMaxLength(200)),
    after: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("shop.product"), shopId: Id, productId: Schema.String }),
  Schema.Struct({ type: Schema.Literal("shop.pages"), shopId: Id }),
] as const;

export const StudioShopCommand = [
  Schema.Struct({
    type: Schema.Literal("shop.authorize"),
    productDrafts: Schema.optionalKey(Schema.Boolean),
    sales: Schema.optionalKey(Schema.Boolean),
    files: Schema.optionalKey(Schema.Boolean),
    build: Schema.optionalKey(Schema.Boolean),
    domain: Id,
    clientId: Schema.NullOr(Id),
  }),
  Schema.Struct({ type: Schema.Literal("shop.chat"), shopId: Id, threadId: ThreadId }),
  Schema.Struct({ type: Schema.Literal("site.attach"), siteId: Id, shopId: Id }),
  Schema.Struct({
    type: Schema.Literal("site.chat"),
    siteId: Id,
    pageId: Schema.optionalKey(Id),
    threadId: ThreadId,
  }),
  /** Written to the secret store and never sent back. Null forgets it. */
  Schema.Struct({
    type: Schema.Literal("shop.themeAccess"),
    shopId: Id,
    password: Schema.NullOr(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  }),
  Schema.Struct({
    type: Schema.Literal("shop.cj"),
    shopId: Id,
    apiKey: Schema.NullOr(Schema.String.check(Schema.isMaxLength(200))),
  }),
  Schema.Struct({ type: Schema.Literal("shop.source"), shopId: Id, reference: Reference }),
  Schema.Struct({
    type: Schema.Literal("shop.shipping"),
    shopId: Id,
    variant: Id,
    from: Country,
    to: Country,
  }),
  Schema.Struct({
    type: Schema.Literal("shop.prepare"),
    shopId: Id,
    item: Schema.NullOr(Sourcing),
  }),
  Schema.Struct({
    type: Schema.Literal("shop.draft"),
    shopId: Id,
    sku: Sku,
    title: Line,
    price: Schema.String,
    currency: Id,
    image: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("shop.connect"),
    /** On first connection the store supplies the company name and currency. */
    clientId: Schema.NullOr(Id),
    timezone: Schema.optionalKey(TrimmedNonEmptyString),
    domain: TrimmedNonEmptyString,
    /** Written to the secret store and never sent back. */
    credential: Schema.Union([
      Schema.Struct({ type: Schema.Literal("oauth"), attempt: Id }),
      Schema.Struct({ type: Schema.Literal("token"), token: TrimmedNonEmptyString }),
      Schema.Struct({
        type: Schema.Literal("app"),
        appId: TrimmedNonEmptyString,
        appSecret: TrimmedNonEmptyString,
      }),
    ]),
  }),
  Schema.Struct({ type: Schema.Literal("shop.refresh"), shopId: Id }),
  /** Reads orders, visits and views again for every project that leads to this store. */
  Schema.Struct({ type: Schema.Literal("shop.measure"), shopId: Id }),
  Schema.Struct({ type: Schema.Literal("shop.remove"), shopId: Id }),
  /** One of the store's own pictures, for the composer. */
  Schema.Struct({ type: Schema.Literal("shop.image"), shopId: Id, url: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("site.create"),
    clientId: Id,
    name: StudioSite.fields.name,
    shopId: Schema.optionalKey(Id),
    productIds: Schema.optionalKey(Schema.Array(Schema.String).check(Schema.isMaxLength(12))),
    /** Starts a theme of its own instead of pages made of blocks. */
    custom: Schema.optionalKey(Schema.Boolean),
  }),
  /** Adds a site saved to a file earlier, as a new draft. */
  Schema.Struct({
    type: Schema.Literal("site.open"),
    clientId: Id,
    shopId: Schema.optionalKey(Id),
    site: StudioSite,
    files: Schema.optionalKey(Schema.Array(StudioThemeFile).check(Schema.isMaxLength(300))),
  }),
  Schema.Struct({
    type: Schema.Literal("site.edit"),
    siteId: Id,
    expectedRevision: Schema.optionalKey(Schema.Int),
    edits: Schema.Array(StudioSiteEdit).check(Schema.isMaxLength(100)),
  }),
  /** Adds a page for a product, or reads the product again for the page it already has. */
  Schema.Struct({ type: Schema.Literal("site.product"), siteId: Id, productId: Schema.String }),
  /** Copies one of the store's pages here so it can be changed and sent back. */
  Schema.Struct({ type: Schema.Literal("site.pull"), siteId: Id, pageId: Schema.String }),
  /** Puts a project's picture in the store's files and on this draft page. */
  Schema.Struct({
    type: Schema.Literal("site.image"),
    siteId: Id,
    pageId: Id,
    sectionId: Id,
    sourceCampaignId: Id,
    assetId: Id,
    alt: Line,
  }),
  /** Puts a finished clip in the store's files and in a videos section of this draft page. */
  Schema.Struct({
    type: Schema.Literal("site.video"),
    siteId: Id,
    pageId: Id,
    /** Left out: the page's first videos section, or a new one under the product. */
    sectionId: Schema.optionalKey(Id),
    sourceCampaignId: Id,
    assetId: Id,
  }),
  Schema.Struct({ type: Schema.Literal("site.link"), siteId: Id, campaignId: Id }),
  /** Gives a site a theme of its own. */
  Schema.Struct({ type: Schema.Literal("site.custom"), siteId: Id }),
  /** Writes theme files as one step. A file without content is removed. */
  Schema.Struct({
    type: Schema.Literal("site.write"),
    siteId: Id,
    expectedRevision: Schema.optionalKey(Schema.Int),
    files: Schema.Array(StudioThemeFile).check(Schema.isMaxLength(80)),
  }),
  /** Changes parts of one theme file. Each `find` must be there exactly once. */
  Schema.Struct({
    type: Schema.Literal("site.replace"),
    siteId: Id,
    path: StudioThemeFile.fields.path,
    changes: Schema.Array(Schema.Struct({ find: Schema.String, put: Schema.String })).check(
      Schema.isMaxLength(40),
    ),
  }),
  /** Puts one of the store's or Studio's pictures in the theme's own files. */
  Schema.Struct({
    type: Schema.Literal("site.picture"),
    siteId: Id,
    name: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,60}$/u)),
    url: Schema.optionalKey(Schema.String),
    sourceCampaignId: Schema.optionalKey(Id),
    assetId: Schema.optionalKey(Id),
  }),
  /** Draws every page and says what does not work. `thorough` also asks Shopify's own checker. */
  Schema.Struct({
    type: Schema.Literal("site.check"),
    siteId: Id,
    thorough: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("site.section"),
    siteId: Id,
    template: Schema.String,
    sectionId: Schema.String,
    change: Schema.Union([
      Schema.Struct({
        type: Schema.Literal("set"),
        block: Schema.optionalKey(Schema.String),
        field: Schema.String,
        value: SettingValue,
      }),
      Schema.Struct({ type: Schema.Literal("move"), by: Schema.Literals([-1, 1]) }),
      Schema.Struct({ type: Schema.Literal("hide"), hidden: Schema.Boolean }),
    ]),
  }),
  Schema.Struct({ type: Schema.Literal("site.undo"), siteId: Id }),
  Schema.Struct({ type: Schema.Literal("site.redo"), siteId: Id }),
  Schema.Struct({ type: Schema.Literal("site.remove"), siteId: Id }),
  /** Copies the store's live theme and puts this site in the copy. Customers see no change. */
  Schema.Struct({ type: Schema.Literal("site.build"), siteId: Id }),
  /** Makes the built theme the live one and puts its products on sale. */
  Schema.Struct({
    type: Schema.Literal("site.launch"),
    siteId: Id,
    replacesLiveTheme: Schema.Literal(true),
  }),
  /** Reads the store and says what sending would do. Changes nothing there. */
  Schema.Struct({ type: Schema.Literal("page.review"), siteId: Id, pageId: Id }),
  Schema.Struct({
    type: Schema.Literal("page.send"),
    reviewId: Id,
    /** Needed when customers can already see the page. */
    changesLivePage: Schema.Boolean,
  }),
  /** Shows a page that was sent to customers, or hides it again. */
  Schema.Struct({
    type: Schema.Literal("page.publish"),
    siteId: Id,
    pageId: Id,
    live: Schema.Boolean,
  }),
] as const;

export const StudioShopResult = {
  canSignIn: Schema.optionalKey(Schema.Boolean),
  marketing: Schema.optionalKey(StudioShopMarketing),
  launches: Schema.optionalKey(Schema.Array(StudioLaunch)),
  supplierItem: Schema.optionalKey(SupplierItem),
  shippingOptions: Schema.optionalKey(Schema.Array(Shipping)),
  existing: Schema.optionalKey(Schema.Boolean),
  firstProductPageId: Schema.optionalKey(Id),
  shopProducts: Schema.optionalKey(
    Schema.Struct({
      items: Schema.Array(StudioShopProductRow),
      next: Schema.NullOr(Schema.String),
    }),
  ),
  shopProduct: Schema.optionalKey(StudioShopProduct),
  shopPages: Schema.optionalKey(Schema.Array(StudioShopPageRow)),
  shopImage: Schema.optionalKey(
    Schema.Struct({ name: Schema.String, mimeType: Schema.String, base64: Schema.String }),
  ),
  pageReview: Schema.optionalKey(StudioPageReview),
  themeFiles: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...StudioThemeFile.fields,
        /** From the foundation, and not changed by this site. */
        shared: Schema.optionalKey(Schema.Boolean),
        bytes: Schema.optionalKey(Schema.Int),
      }),
    ),
  ),
  themeSections: Schema.optionalKey(Schema.Array(StudioThemeSection)),
  themeProblems: Schema.optionalKey(Schema.Array(StudioThemeProblem)),
  /** Where the preview is served on this server. */
  previewPath: Schema.optionalKey(Schema.String),
};
