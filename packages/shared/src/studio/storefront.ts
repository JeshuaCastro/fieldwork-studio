import type {
  StudioSection,
  StudioSectionKind,
  StudioShopItem,
  StudioShopProduct,
  StudioShopVideo,
  StudioSite,
  StudioSiteEdit,
  StudioSitePage,
  StudioSiteStyle,
} from "@t3tools/contracts";

export const BUILD_SCOPES = [
  "read_themes",
  "write_themes",
  "read_publications",
  "write_publications",
  "read_online_store_navigation",
  "write_online_store_navigation",
] as const;

/** The dashboard and the browser approval request must describe the same access. */
export function shopPermissions(
  options: {
    productDrafts?: boolean;
    sales?: boolean;
    files?: boolean;
    /** Everything it takes to build a draft of the whole store and open it. */
    build?: boolean;
  } = {},
) {
  return [
    "read_products",
    "read_online_store_pages",
    "write_online_store_pages",
    ...(options.productDrafts ? ["write_products"] : []),
    ...(options.sales ? ["read_orders", "read_reports"] : []),
    ...(options.files ? ["write_files"] : []),
    ...(options.build ? BUILD_SCOPES : []),
  ].join(",");
}

/** Accepts what people paste: the domain, a store link or its admin address. */
export function shopDomainOf(input: string): string | null {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//u, "");
  const admin = /^admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]*)(?:[/?#]|$)/u.exec(text);
  const host = admin ? `${admin[1]}.myshopify.com` : (text.split(/[/?#]/u)[0] ?? "");
  return /^[a-z0-9][a-z0-9-]{0,62}\.myshopify\.com$/u.test(host) ? host : null;
}

/** Asks a store's image host for a smaller copy, so a list of pictures stays light. */
export function sizedImage(url: string, width: number) {
  const image = URL.parse(url);
  if (image?.hostname !== "cdn.shopify.com") return url;
  image.searchParams.set("width", String(width));
  return image.toString();
}

export const numericId = (gid: string) => gid.split("/").at(-1)?.split("?")[0] ?? "";

const entities: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
const plain = (html: string) =>
  html
    .replace(/<[^>]*>/gu, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/giu, (whole, name: string) => {
      if (!name.startsWith("#")) return entities[name.toLowerCase()] ?? whole;
      const code = /^#x/iu.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/\s+/gu, " ")
    .trim();

/** A store's description as sentences and bullet points. The result is text, never markup. */
export function readDescription(html: string): { text: string; points: string[] } {
  const clean = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/giu, "");
  const points = [...clean.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/giu)]
    .map((match) => plain(match[1] ?? ""))
    .filter(Boolean);
  const text = clean
    .replace(/<li\b[^>]*>[\s\S]*?<\/li>/giu, "")
    .split(/<br\s*\/?>|<\/(?:p|div|h[1-6]|ul|ol|table|tr)>/iu)
    .map(plain)
    .filter(Boolean)
    .join("\n\n");
  return { text, points };
}

export const slugOf = (title: string) =>
  title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 80)
    .replace(/-+$/u, "") || "page";

const freeHandle = (pages: ReadonlyArray<StudioSitePage>, title: string) => {
  const taken = new Set(pages.map((page) => page.handle));
  const base = slugOf(title);
  let handle = base;
  for (let n = 2; taken.has(handle); n += 1) handle = `${base}-${n}`;
  return handle;
};

export const blankSection = (id: string, kind: StudioSectionKind): StudioSection => ({
  id,
  kind,
  title: "",
  text: "",
  button: kind === "hero" ? "Shop now" : kind === "product" ? "Add to cart" : "",
  images: [],
  items: [],
  products: [],
  flip: false,
  source: "",
});

export const defaultStyle = (accent?: string): StudioSiteStyle => ({
  accent: accent ?? "#1F3D36",
  paper: "#FFFFFF",
  type: "sans",
  corners: "round",
});

const itemOf = ({
  status: _status,
  vendor: _vendor,
  unitCosts: _unitCosts,
  ...item
}: StudioShopProduct): StudioShopItem => item;

const firstSentences = (text: string) => {
  const [start = ""] = text.split("\n\n");
  if (start.length <= 220) return start;
  const cut = start.slice(0, 220);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > 60 ? cut.slice(0, end + 1) : cut.slice(0, cut.lastIndexOf(" ")) + "…";
};

// These are questions for the merchant and shot suggestions, never product claims.
const shoppingQuestions = [
  [
    /\b(leggings?|sculpt set|dress(es)?|jeans|shorts|shirts?|bras?|jacket|tops?|hoodie|pants|activewear|apparel|shoes?|sneakers?)\b/iu,
    "apparel",
    "How does the fit change when I move?",
    "Show the same size standing, sitting and bending in daylight. Include the fit reference.",
  ],
  [
    /\b(dogs?|cats?|puppy|pets?|leash|harness|collar)\b/iu,
    "pets",
    "How do I choose the right size for my pet?",
    "Show where to measure and compare that measurement with the size guide.",
  ],
  [
    /\b(vitamins?|supplements?|capsules?|gummies|protein|creatine|probiotic)\b/iu,
    "supplements",
    "What’s in one serving?",
    "Show the actual serving beside the readable ingredient and serving information.",
  ],
  [
    /\b(serum|balm|cleanser|moisturi[sz]er|skincare|sunscreen|lip|mascara|face oil|foundation)\b/iu,
    "beauty",
    "How does it feel and finish on skin?",
    "Apply the usual amount in window light and show the finish without a filter.",
  ],
  [
    /\b(bags?|backpack|weekender|duffel|duffle|luggage|suitcase|tote|carry-on)\b/iu,
    "travel",
    "What actually fits inside?",
    "Pack named everyday items in one take and show the bag closing.",
  ],
  [
    /\b(phone|charger|adapter|keyboard|headphones?|earbuds?|camera|speaker|cable)\b/iu,
    "electronics",
    "Will it work with my device?",
    "Show the included parts and connect them to a named compatible device.",
  ],
  [
    /\b(bottles?|tumbler|flask|mugs?)\b/iu,
    "drinkware",
    "How easy is it to fill and clean?",
    "Remove the lid and show the opening, the inside and how the pieces go back together.",
  ],
  [
    /\b(lamp|chair|desk|table|rug|shelf|sofa|mattress|pillow|vase)\b/iu,
    "home",
    "How much space does it take up?",
    "Show the dimensions against a tape measure in the room where it goes.",
  ],
] as const;

export function productPagePlan(product: StudioShopItem) {
  const [, category, question, demonstration] = shoppingQuestions.find(([pattern]) =>
    pattern.test(product.title),
  ) ?? [
    null,
    "general",
    "What should I know before using it for the first time?",
    "Show the first use from setup to result with the actual product.",
  ];
  const copy = (value: string, limit: number) =>
    value.length <= limit && !/[<>{}]/u.test(value) ? value : "";
  const outcome = copy((product.description ?? "").trim().split(/\n|(?<=[.!?])\s+/u)[0] ?? "", 155);
  const seen = new Set([outcome.toLowerCase(), product.title.trim().toLowerCase()]);
  const benefits = (product.points ?? [])
    .flatMap((point) => {
      const text = copy(point.trim(), 110);
      if (!text || seen.has(text.toLowerCase())) return [];
      seen.add(text.toLowerCase());
      return [text];
    })
    .slice(0, 3);
  return { category, question, demonstration, outcome, benefits };
}

/** Unanswered questions stay in the editor. */
export function productPage(
  product: StudioShopProduct,
  pages: ReadonlyArray<StudioSitePage>,
  pageId: string,
): StudioSitePage {
  const section = (kind: StudioSectionKind, patch: Partial<StudioSection>): StudioSection => ({
    ...blankSection(`${pageId}-${kind}`, kind),
    ...patch,
  });
  const lead = firstSentences(product.description);
  const rest = product.description.startsWith(lead)
    ? product.description.slice(lead.length).trim()
    : product.description;
  const [, second] = product.images;
  return {
    id: pageId,
    kind: "product",
    title: product.title,
    handle: freeHandle(pages, product.title),
    description: lead.slice(0, 160),
    product: itemOf(product),
    sections: [
      section("product", { title: product.title, text: lead }),
      ...(product.points.length
        ? [
            section("benefits", {
              title: "What to know",
              items: product.points.slice(0, 6).map((text) => ({ title: "", text })),
            }),
          ]
        : []),
      ...(rest
        ? [
            section("story", {
              title: "The details",
              text: rest.slice(0, 4000),
              images: second ? [second] : [],
            }),
          ]
        : []),
      ...(product.images.length > 3
        ? [section("gallery", { title: "Up close", images: product.images.slice(2, 8) })]
        : []),
      section("faq", {
        title: "Before you order",
        items: [
          { title: productPagePlan(product).question, text: "" },
          { title: "When will it arrive?", text: "" },
          { title: "Can I return it?", text: "" },
        ],
      }),
    ],
    remote: null,
  };
}

/** Every place that shows this product, as the store states it now. */
export function refreshProduct(site: StudioSite, product: StudioShopProduct): StudioSite {
  const item = itemOf(product);
  return {
    ...site,
    pages: site.pages.map((page) => ({
      ...page,
      product: page.product?.id === item.id ? item : page.product,
      sections: page.sections.map((section) => ({
        ...section,
        products: section.products.map((old) => (old.id === item.id ? item : old)),
      })),
    })),
  };
}

export function homePage(
  name: string,
  products: ReadonlyArray<StudioShopProduct>,
  pageId: string,
): StudioSitePage {
  const [lead] = products;
  const image = lead?.images[0];
  return {
    id: pageId,
    kind: "home",
    title: name,
    handle: "home",
    description: "",
    product: null,
    sections: [
      {
        ...blankSection(`${pageId}-hero`, "hero"),
        title: lead?.title ?? name,
        text: lead ? firstSentences(lead.description) : "",
        images: image ? [image] : [],
        products: lead ? [itemOf(lead)] : [],
      },
      ...(products.length > 1
        ? [
            {
              ...blankSection(`${pageId}-products`, "products"),
              title: "Shop",
              products: products.map(itemOf),
            },
          ]
        : []),
    ],
    remote: null,
  };
}

const UNSAFE = /<\s*(?:script|iframe|object|embed)\b|\son[a-z]+\s*=|javascript:/iu;
export const hasScripts = (html: string) => UNSAFE.test(html);

function applyEdit(site: StudioSite, edit: StudioSiteEdit): StudioSite | string {
  if (edit.type === "site.update") {
    return {
      ...site,
      name: edit.name ?? site.name,
      style: { ...site.style, ...edit.style },
    };
  }
  if (edit.type === "page.add") {
    if (site.pages.some((page) => page.id === edit.pageId)) return "That page id is taken.";
    if (site.pages.length >= 40) return "A site holds up to 40 pages.";
    return {
      ...site,
      pages: [
        ...site.pages,
        {
          id: edit.pageId,
          kind: "page",
          title: edit.title,
          handle: freeHandle(site.pages, edit.title),
          description: "",
          product: null,
          sections: [
            { ...blankSection(`${edit.pageId}-text`, "text"), title: edit.title, text: "" },
          ],
          remote: null,
        },
      ],
    };
  }
  const page = site.pages.find((item) => item.id === edit.pageId);
  if (!page) return "This page was removed.";
  if (edit.type === "page.remove") {
    if (site.pages.length === 1) return "A site needs one page.";
    return { ...site, pages: site.pages.filter((item) => item !== page) };
  }
  let changed: StudioSitePage;
  if (edit.type === "page.update") {
    const handle = edit.handle === undefined ? page.handle : slugOf(edit.handle);
    if (site.pages.some((item) => item !== page && item.handle === handle))
      return "Another page already has this address.";
    changed = {
      ...page,
      handle,
      title: edit.title ?? page.title,
      description: edit.description ?? page.description,
    };
  } else {
    const sections = [...page.sections];
    const at = sections.findIndex((item) => item.id === edit.sectionId);
    if (edit.type === "section.add") {
      if (at >= 0) return "That section id is taken.";
      if (sections.length >= 40) return "A page holds up to 40 sections.";
      if (edit.kind === "product" && !page.product) return "Add a product page to sell a product.";
      const added = {
        ...blankSection(edit.sectionId, edit.kind),
        ...(edit.kind === "products"
          ? { products: productsOf(site) }
          : edit.kind === "hero" && page.product
            ? { products: [page.product] }
            : {}),
        ...edit.patch,
      };
      sections.splice(edit.index ?? sections.length, 0, added);
    } else {
      const found = sections[at];
      if (!found) return "This section was removed.";
      if (edit.type === "section.update") sections[at] = { ...found, ...edit.patch };
      else {
        sections.splice(at, 1);
        if (edit.type === "section.move")
          sections.splice(Math.max(0, Math.min(sections.length, edit.index)), 0, found);
      }
    }
    changed = { ...page, sections };
  }
  return { ...site, pages: site.pages.map((item) => (item === page ? changed : item)) };
}

/** Applies edits in order, or says why the first one cannot be. */
export function editSite(site: StudioSite, edits: ReadonlyArray<StudioSiteEdit>) {
  let current = site;
  for (const edit of edits) {
    const changed = applyEdit(current, edit);
    if (typeof changed === "string") return changed;
    current = changed;
  }
  return current;
}

/** The edit that shows a clip on a page, once, wherever its videos already are. */
export function videoEdit(
  page: StudioSitePage,
  video: StudioShopVideo,
  newId: string,
  sectionId?: string,
): StudioSiteEdit | string {
  const shows = (item: { readonly assetId?: string | null }) => item.assetId === video.assetId;
  const section =
    sectionId === undefined
      ? (page.sections.find((item) => item.videos?.some(shows)) ??
        page.sections.find((item) => item.kind === "videos"))
      : page.sections.find((item) => item.id === sectionId);
  if (section) {
    const videos = section.videos ?? [];
    const there = videos.some(shows);
    if (!there && videos.length >= 12) return "A section holds up to 12 videos.";
    return {
      type: "section.update",
      pageId: page.id,
      sectionId: section.id,
      patch: {
        // One that is there already keeps its place and its words.
        videos: there
          ? videos.map((item) =>
              shows(item) ? { ...item, url: video.url, poster: video.poster } : item,
            )
          : [...videos, video],
      },
    };
  }
  if (sectionId !== undefined) return "This section was removed.";
  const top = page.sections.findLastIndex((item) => ["product", "hero"].includes(item.kind));
  return {
    type: "section.add",
    pageId: page.id,
    sectionId: newId,
    kind: "videos",
    index: top === -1 ? page.sections.length : top + 1,
    patch: { title: "See it in use", videos: [video] },
  };
}

export const productsOf = (site: Pick<StudioSite, "pages">): StudioShopItem[] => [
  ...new Map(
    site.pages.flatMap((page) => (page.product ? [[page.product.id, page.product] as const] : [])),
  ).values(),
];

export type PageGap =
  | "answers"
  | "alt"
  | "unlisted"
  | "sold_out"
  | "free"
  | "source"
  | "empty"
  | "description";

/** What a customer would notice, in the order worth fixing. */
export function pageGaps(page: StudioSitePage): PageGap[] {
  const gaps: PageGap[] = [];
  const { product, sections } = page;
  if (!sections.length) gaps.push("empty");
  if (product && !product.url) gaps.push("unlisted");
  if (product?.variants.length && product.variants.every((item) => !item.available))
    gaps.push("sold_out");
  if (product?.variants.some((item) => !(Number(item.price) > 0))) gaps.push("free");
  if (sections.some((s) => s.kind === "faq" && s.items.some((i) => i.title && !i.text.trim())))
    gaps.push("answers");
  if (sections.some((s) => s.kind === "quote" && s.text.trim() && !s.source.trim()))
    gaps.push("source");
  if ([...sections.flatMap((s) => s.images), ...(product?.images ?? [])].some((i) => !i.alt.trim()))
    gaps.push("alt");
  if (!page.description.trim() && sections.some((s) => s.kind !== "html")) gaps.push("description");
  return gaps;
}

export function moneyOf(amount: string | number, currency: string) {
  const value = Number(amount);
  if (!Number.isFinite(value)) return "";
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

export interface OrderCosts {
  readonly price: number;
  readonly product: number;
  readonly shipping: number;
  /** Payment and platform fees, as a share of the price. */
  readonly feePercent: number;
  readonly feeFixed: number;
}
/** What one order leaves before advertising, refunds and tax. */
export function marginOf({ price, product, shipping, feePercent, feeFixed }: OrderCosts) {
  const left = price - product - shipping - (price * feePercent) / 100 - feeFixed;
  return { left: Math.round(left * 100) / 100, share: price > 0 ? left / price : 0 };
}

/** A page's address with where the visit came from, for links in a bio or a caption. */
export function variantLink(url: string | null, variantId: string) {
  const id = /^gid:\/\/shopify\/ProductVariant\/(\d+)$/u.exec(variantId)?.[1];
  if (!url || !id || !URL.canParse(url)) return url;
  const link = new URL(url);
  link.searchParams.set("variant", id);
  return link.toString();
}

export function campaignLink(url: string, source: string, campaign: string) {
  if (!URL.canParse(url)) return url;
  const link = new URL(url);
  link.searchParams.set("utm_source", source);
  link.searchParams.set("utm_medium", "social");
  link.searchParams.set("utm_campaign", slugOf(campaign));
  return link.toString();
}

// Rendering. Braces are escaped too, so nobody's words can become Liquid inside a theme.
const esc = (text: string) =>
  text
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")
    .replace(/'/gu, "&#39;")
    .replace(/\{/gu, "&#123;")
    .replace(/\}/gu, "&#125;");
const href = (url: string) =>
  /^(?:https:\/\/|http:\/\/127\.0\.0\.1:|\/|#|\.\/)/iu.test(url)
    ? esc(url.replace(/\{/gu, "%7B").replace(/\}/gu, "%7D"))
    : "#";
export const videoFigure = ({ url, poster, caption }: StudioShopVideo, label: string) =>
  `<figure><video src="${href(url)}"${poster ? ` poster="${href(poster)}"` : ""} controls playsinline preload="none" aria-label="${esc(caption.trim() || label)}"></video>${caption.trim() ? `<figcaption>${esc(caption)}</figcaption>` : ""}</figure>`;
const prose = (text: string) =>
  text
    .split(/\n{2,}/u)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${esc(part).replace(/\n/gu, "<br>")}</p>`)
    .join("");
const heading = (title: string) => (title.trim() ? `<h2>${esc(title)}</h2>` : "");

const lightness = (hex: string) => {
  const channel = (at: number) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
};
export const inkOn = (hex: string) => (lightness(hex) > 0.179 ? "#16181D" : "#FFFFFF");

export function siteCss({ accent, paper, type, corners }: StudioSiteStyle) {
  const ink = inkOn(paper);
  const round = corners === "round";
  const font =
    type === "rounded"
      ? "ui-rounded,'Avenir Next','Nunito Sans',system-ui,sans-serif"
      : "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  return `.fw{--a:${accent};--on:${inkOn(accent)};--p:${paper};--i:${ink};--r:${round ? "18px" : "0"};--b:${round ? "999px" : "0"};--l:color-mix(in srgb,var(--i) 14%,transparent);--s:color-mix(in srgb,var(--i) 5%,var(--p));background:var(--p);color:var(--i);font-family:${font};font-size:17px;line-height:1.6;-webkit-font-smoothing:antialiased;overflow-wrap:anywhere}
.fw *,.fw *::before{box-sizing:border-box}
.fw img{display:block;max-width:100%;height:auto;border-radius:var(--r);background:var(--s)}
.fw h1,.fw h2,.fw h3,.fw p{margin:0;color:inherit}
.fw p+p{margin-top:1em}
.fw h1,.fw h2{font-weight:650;letter-spacing:-.025em;line-height:1.08;text-wrap:balance;font-size:clamp(1.7rem,3.4vw,2.6rem);font-family:inherit}
.fw h1{font-size:clamp(2.3rem,5.6vw,4.2rem)}
.fw-in{max-width:1160px;margin:0 auto;padding:clamp(44px,7vw,92px) clamp(20px,4vw,40px)}
.fw-two{display:grid;gap:clamp(28px,5vw,72px);align-items:center}
.fw-copy{display:grid;gap:20px;justify-items:start;max-width:34em}
.fw-copy>div,.fw-mute{color:color-mix(in srgb,var(--i) 74%,var(--p))}
.fw-btn{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:0 30px;border:0;border-radius:var(--b);background:var(--a);color:var(--on)!important;font-family:inherit;font-weight:600;font-size:16px;line-height:1;text-decoration:none!important;cursor:pointer}
.fw-btn:hover{opacity:.9}.fw-btn:focus-visible,.fw select:focus-visible{outline:3px solid var(--a);outline-offset:3px}
.fw-price{font-size:1.35rem;font-weight:600;font-variant-numeric:tabular-nums}.fw-price s{font-weight:400;opacity:.55;margin-inline-start:.5em}
.fw form{display:grid;gap:12px;width:100%;max-width:420px;margin:0}
.fw select,.fw input:not([type=hidden]){width:100%;min-height:50px;padding:0 14px;border:1px solid var(--l);border-radius:${round ? "12px" : "0"};background:var(--p);color:var(--i);font:inherit}
.fw-grid{display:grid;gap:22px;grid-template-columns:repeat(auto-fit,minmax(min(100%,230px),1fr));margin-top:32px}
.fw-shots{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}
.fw-shots img:first-child{grid-column:1/-1}
.fw-shots img:not(:first-child),.fw-cards img,.fw-gal img{aspect-ratio:1;object-fit:cover;width:100%}
.fw-vids{display:grid;grid-auto-flow:column;grid-auto-columns:min(70vw,250px);gap:14px;margin-top:28px;overflow-x:auto;scroll-snap-type:x proximity;padding-bottom:10px}.fw-vids figure{margin:0;scroll-snap-align:start}.fw-vids video{display:block;width:100%;aspect-ratio:9/16;object-fit:cover;border-radius:var(--r);background:var(--s)}.fw-vids figcaption{margin-top:8px;font-size:13px;line-height:1.4;color:color-mix(in srgb,var(--i) 74%,var(--p))}
.fw-pts>*{border-top:1px solid var(--l);padding-top:16px}.fw h3{font-size:1.06rem;font-weight:600;line-height:1.35;margin-bottom:6px;letter-spacing:-.01em}
.fw-steps{counter-reset:fw}.fw-steps>*::before{counter-increment:fw;content:counter(fw);display:block;font-weight:600;color:var(--a);margin-bottom:10px}
.fw-cards a{color:inherit;text-decoration:none;display:grid;gap:10px;font-weight:500}
.fw details{border-top:1px solid var(--l);padding:18px 0}.fw details:last-child{border-bottom:1px solid var(--l)}.fw summary{cursor:pointer;font-weight:600}.fw details div{padding-top:10px}
.fw-faq{margin-top:28px;max-width:46em}
.fw-notice{background:var(--a);color:var(--on);text-align:center;padding:11px 20px;font-size:14px;font-weight:500}
.fw blockquote{margin:0;max-width:24em;font-size:clamp(1.3rem,2.6vw,1.9rem);line-height:1.35;letter-spacing:-.015em}.fw cite{display:block;margin-top:18px;font-style:normal;font-size:15px;letter-spacing:0;opacity:.7}
.fw-bar{display:flex;align-items:center;gap:28px;max-width:1160px;margin:0 auto;padding:20px clamp(20px,4vw,40px);font-size:15px}.fw-bar a{color:inherit;text-decoration:none}.fw-bar a:first-child{font-weight:700;font-size:1.15rem;letter-spacing:-.02em;margin-inline-end:auto}.fw-foot{border-top:1px solid var(--l)}
@media(min-width:660px){.fw-two{grid-template-columns:repeat(2,minmax(0,1fr))}.fw-flip>:first-child{order:2}}
@media(max-width:799px){.fw-bar{flex-wrap:wrap;gap:10px 18px}.fw-buy .fw-btn{width:100%}}`;
}

/**
 * Where the markup will live. A Shopify page and a theme sit on the store, so they can use its cart;
 * a site hosted elsewhere links to the store instead.
 */
export type RenderTarget =
  | { readonly type: "preview" }
  | { readonly type: "shopify" }
  | { readonly type: "theme" }
  | { readonly type: "site"; readonly shopUrl: string | null };

const picture = (image: { url: string; alt: string } | undefined, eager = false) =>
  image
    ? `<img src="${href(image.url)}" alt="${esc(image.alt)}"${eager ? "" : ' loading="lazy"'}>`
    : "";

const liquidText = (value: string) => value.replace(/['{}%]/gu, "");

function productUrl(site: StudioSite, product: StudioShopItem, target: RenderTarget) {
  if (target.type === "preview") return "#";
  if (target.type !== "site") return `/products/${encodeURI(product.handle)}`;
  const own = site.pages.find((page) => page.product?.id === product.id);
  if (own) return `./${own.handle}.html`;
  return product.url ?? "#";
}

function priceOf(product: StudioShopItem, target: RenderTarget) {
  if (target.type === "theme")
    return `{{ all_products['${liquidText(product.handle)}'].price | money }}`;
  const prices = product.variants.map((item) => Number(item.price)).filter(Number.isFinite);
  if (!prices.length) return "";
  const low = Math.min(...prices);
  const text = moneyOf(low, product.currency);
  return esc(Math.max(...prices) > low ? `From ${text}` : text);
}

function buyBox(section: StudioSection, product: StudioShopItem, target: RenderTarget) {
  const label = esc(section.button || "Add to cart");
  if (target.type === "theme")
    return `<p class="fw-price">{{ product.selected_or_first_available_variant.price | money }}{% if product.selected_or_first_available_variant.compare_at_price > product.selected_or_first_available_variant.price %}<s>{{ product.selected_or_first_available_variant.compare_at_price | money }}</s>{% endif %}</p>{% form 'product', product %}<select name="id" aria-label="Option"{% if product.has_only_default_variant %} hidden{% endif %}>{% for variant in product.variants %}<option value="{{ variant.id }}"{% unless variant.available %} disabled{% endunless %}{% if variant == product.selected_or_first_available_variant %} selected{% endif %}>{{ variant.title | escape }} · {{ variant.price | money }}</option>{% endfor %}</select><button class="fw-btn" type="submit"{% unless product.available %} disabled{% endunless %}>{% if product.available %}${label}{% else %}Sold out{% endif %}</button>{% endform %}`;
  const first = product.variants.find((item) => item.available) ?? product.variants[0];
  if (!first) return "";
  const was =
    first.compareAtPrice !== null && Number(first.compareAtPrice) > Number(first.price)
      ? `<s>${esc(moneyOf(first.compareAtPrice, product.currency))}</s>`
      : "";
  const price = `<p class="fw-price">${esc(moneyOf(first.price, product.currency))}${was}</p>`;
  if (target.type === "site")
    return `${price}<a class="fw-btn" href="${href(product.url ?? "#")}">${label}</a>`;
  const only = product.variants.length === 1;
  const options = product.variants
    .map(
      (item) =>
        `<option value="${esc(numericId(item.id))}"${item.available ? "" : " disabled"}${item === first ? " selected" : ""}>${esc(item.title)} · ${esc(moneyOf(item.price, product.currency))}${item.available ? "" : " · Sold out"}</option>`,
    )
    .join("");
  const choice = only
    ? `<input type="hidden" name="id" value="${esc(numericId(first.id))}">`
    : `<select name="id" aria-label="Option">${options}</select>`;
  const button = first.available
    ? `<button class="fw-btn" type="submit">${label}</button>`
    : `<button class="fw-btn" type="submit" disabled>Sold out</button>`;
  return `${price}<form action="/cart/add" method="post">${choice}${button}</form>`;
}

function renderSection(
  site: StudioSite,
  page: StudioSitePage,
  section: StudioSection,
  target: RenderTarget,
  main: boolean,
): string {
  const { kind, title, text, images, items } = section;
  const wrap = (inner: string, className = "") =>
    inner ? `<section><div class="fw-in ${className}">${inner}</div></section>` : "";
  const top = title.trim() ? (main ? `<h1>${esc(title)}</h1>` : `<h2>${esc(title)}</h2>`) : "";
  const list = (className: string) =>
    items.some((item) => item.title.trim() || item.text.trim())
      ? wrap(
          `${heading(title)}<div class="fw-grid ${className}">${items
            .filter((item) => item.title.trim() || item.text.trim())
            .map(
              (item) =>
                `<div>${item.title.trim() ? `<h3>${esc(item.title)}</h3>` : ""}${prose(item.text)}</div>`,
            )
            .join("")}</div>`,
        )
      : "";
  switch (kind) {
    case "notice":
      return text.trim() ? `<div class="fw-notice">${esc(text)}</div>` : "";
    case "hero": {
      const product = section.products[0];
      const button =
        section.button.trim() && product
          ? `<a class="fw-btn" href="${href(productUrl(site, product, target))}">${esc(section.button)}</a>`
          : "";
      const copy = `<div class="fw-copy">${top}${text.trim() ? `<div>${prose(text)}</div>` : ""}${button}</div>`;
      return images.length
        ? wrap(copy + picture(images[0], true), `fw-two${section.flip ? " fw-flip" : ""}`)
        : wrap(copy);
    }
    case "product": {
      if (!page.product) return "";
      const shots = (images.length ? images : page.product.images).slice(0, 5);
      return wrap(
        `<div class="fw-shots">${shots.map((item, index) => picture(item, index === 0)).join("")}</div><div class="fw-copy">${top}${text.trim() ? `<div>${prose(text)}</div>` : ""}${buyBox(section, page.product, target)}</div>`,
        `fw-two fw-buy${section.flip ? " fw-flip" : ""}`,
      );
    }
    case "story": {
      const copy = `<div class="fw-copy">${heading(title)}<div>${prose(text)}</div></div>`;
      if (!title.trim() && !text.trim() && !images.length) return "";
      return images.length
        ? wrap(picture(images[0]) + copy, `fw-two${section.flip ? " fw-flip" : ""}`)
        : wrap(copy);
    }
    case "benefits":
      return list("fw-pts");
    case "steps":
      return list("fw-steps");
    case "gallery":
      return images.length
        ? wrap(
            `${heading(title)}<div class="fw-grid fw-gal">${images.map((item) => picture(item)).join("")}</div>`,
          )
        : "";
    case "videos": {
      const { videos = [] } = section;
      // Nothing of a clip is fetched before someone plays it, so a page full of them still opens fast.
      return videos.length
        ? wrap(
            `${heading(title)}${prose(text)}<div class="fw-vids">${videos.map((video) => videoFigure(video, title.trim() || page.title)).join("")}</div>`,
          )
        : "";
    }
    case "products":
      return section.products.length
        ? wrap(
            `${heading(title)}<div class="fw-grid fw-cards">${section.products
              .map(
                (item) =>
                  `<a href="${href(productUrl(site, item, target))}">${picture(item.images[0])}<span>${esc(item.title)}</span><span class="fw-mute">${priceOf(item, target)}</span></a>`,
              )
              .join("")}</div>`,
          )
        : "";
    case "faq": {
      // A question nobody answered yet is for the person making the page, not for a customer.
      const answered = items.filter((item) => item.title.trim() && item.text.trim());
      return answered.length
        ? wrap(
            `${heading(title)}<div class="fw-faq">${answered.map((item) => `<details><summary>${esc(item.title)}</summary><div>${prose(item.text)}</div></details>`).join("")}</div>`,
          )
        : "";
    }
    case "quote":
      return text.trim() && section.source.trim()
        ? wrap(
            `<blockquote>${esc(text)}<cite>${[title, section.source]
              .filter((v) => v.trim())
              .map(esc)
              .join(" · ")}</cite></blockquote>`,
          )
        : "";
    case "text":
      return title.trim() || text.trim()
        ? wrap(`<div class="fw-copy">${top}<div>${prose(text)}</div></div>`)
        : "";
    case "html":
      return target.type === "theme"
        ? `{% raw %}${text.replaceAll("{%", "{&#37;")}{% endraw %}`
        : text;
  }
}

/** The page's own part, without the header a store or site puts around it. */
export function pageBody(site: StudioSite, page: StudioSitePage, target: RenderTarget) {
  // The store's theme already prints a page's title as its main heading.
  const lead =
    target.type === "shopify"
      ? undefined
      : page.sections.find((s) => ["hero", "product", "text"].includes(s.kind) && s.title.trim());
  return page.sections
    .map((section, index) => {
      const html = renderSection(site, page, section, target, section === lead);
      return target.type === "preview" && html
        ? `<div data-fw-index="${index}">${html}</div>`
        : html;
    })
    .join("\n");
}

/** What a store page holds. A page copied from the store and left as markup goes back as it came. */
export function shopifyBody(site: StudioSite, page: StudioSitePage) {
  const body = pageBody(site, page, { type: "shopify" });
  if (page.sections.every((section) => section.kind === "html")) return body;
  return `<style>${siteCss(site.style)}</style>\n<div class="fw">${body}</div>`;
}

const navOf = (site: StudioSite, link: (page: StudioSitePage) => string) => {
  const home = site.pages.find((page) => page.kind === "home");
  const rest = site.pages.filter((page) => page !== home).slice(0, 6);
  return `<nav class="fw-bar" aria-label="Main"><a href="${href(home ? link(home) : "#")}">${esc(site.name)}</a>${rest.map((page) => `<a href="${href(link(page))}">${esc(page.product && page.title === site.name ? "Shop" : page.title)}</a>`).join("")}</nav>`;
};

const fileOf = (page: StudioSitePage) => (page.kind === "home" ? "index" : page.handle) + ".html";

export function pageDocument(
  site: StudioSite,
  page: StudioSitePage,
  target: Extract<RenderTarget, { type: "preview" | "site" }>,
) {
  const link = (item: StudioSitePage) => (target.type === "site" ? `./${fileOf(item)}` : "#");
  // A preview runs no scripts and sends nothing, whatever a page copied from a store holds.
  const policy =
    target.type === "preview"
      ? `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https: http://127.0.0.1:* data:; media-src https: http://127.0.0.1:*; font-src https: data:; style-src 'unsafe-inline' https:">`
      : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${policy}
<title>${esc(page.title === site.name ? site.name : `${page.title} · ${site.name}`)}</title>
<meta name="description" content="${esc(page.description)}">
<style>body{margin:0}${siteCss(site.style)}</style></head>
<body><div class="fw">${navOf(site, link)}<main>${pageBody(site, page, target)}</main><footer class="fw-foot"><div class="fw-bar"><span>${esc(site.name)}</span></div></footer></div></body></html>
`;
}

export type SiteFiles = Readonly<Record<string, string>>;

/** The site as plain files for any host. Buying happens on the store. */
export const siteFiles = (site: StudioSite, shopUrl: string | null): SiteFiles =>
  Object.fromEntries(
    site.pages.map((page) => [fileOf(page), pageDocument(site, page, { type: "site", shopUrl })]),
  );

/** A complete Shopify theme. The store adds an uploaded theme unpublished, for its owner to check. */
export function themeFiles(site: StudioSite): SiteFiles {
  const theme = { type: "theme" } as const;
  const home = site.pages.find((page) => page.kind === "home") ?? site.pages[0];
  const products = site.pages.flatMap((page) =>
    page.product ? [{ page, handle: liquidText(page.product.handle) }] : [],
  );
  const nav = navOf(site, (page) =>
    page.kind === "home"
      ? "/"
      : page.product
        ? `/products/${encodeURI(page.product.handle)}`
        : `/pages/${page.handle}`,
  ).replace("</nav>", `<a href="/cart">Cart ({{ cart.item_count }})</a></nav>`);
  const generic = `<section><div class="fw-in fw-two fw-buy"><div class="fw-shots">{% for image in product.images limit: 5 %}{{ image | image_url: width: 1400 | image_tag: loading: 'lazy' }}{% endfor %}</div><div class="fw-copy"><h1>{{ product.title | escape }}</h1>${buyBox(
    blankSection("generic", "product"),
    {
      id: "",
      title: "",
      handle: "",
      url: null,
      currency: "USD",
      images: [],
      variants: [],
      readAt: "",
    },
    theme,
  )}<div>{{ product.description }}</div></div></div></section>`;
  const grid = (loop: string) =>
    `<div class="fw-grid fw-cards">{% for product in ${loop} %}<a href="{{ product.url }}">{% if product.featured_image %}{{ product.featured_image | image_url: width: 800 | image_tag: loading: 'lazy' }}{% endif %}<span>{{ product.title | escape }}</span><span class="fw-mute">{{ product.price | money }}</span></a>{% endfor %}</div>{{ paginate | default_pagination }}`;
  const section = (inner: string) => `<section><div class="fw-in">${inner}</div></section>`;
  return {
    "layout/theme.liquid": `<!doctype html>
<html lang="{{ request.locale.iso_code }}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{{ page_title }}</title>{% if page_description %}<meta name="description" content="{{ page_description | escape }}">{% endif %}<link rel="canonical" href="{{ canonical_url }}">
{{ content_for_header }}
{{ 'fieldwork.css' | asset_url | stylesheet_tag }}</head>
<body><div class="fw">${nav}<main>{{ content_for_layout }}</main><footer class="fw-foot"><div class="fw-bar"><a href="/">{{ shop.name | escape }}</a>{% for policy in shop.policies %}<a href="{{ policy.url }}">{{ policy.title | escape }}</a>{% endfor %}</div></footer></div></body></html>
`,
    "assets/fieldwork.css": `body{margin:0}\n${siteCss(site.style)}\n`,
    "config/settings_schema.json": `${JSON.stringify(
      [
        {
          name: "theme_info",
          theme_name: site.name.slice(0, 25),
          theme_version: "1.0.0",
          theme_author: "Fieldwork",
          theme_documentation_url: "https://shopify.dev/docs/storefronts/themes",
          theme_support_url: "https://help.shopify.com",
        },
      ],
      null,
      2,
    )}\n`,
    "locales/en.default.json": "{}\n",
    "templates/index.liquid": `${home ? pageBody(site, home, theme) : ""}\n`,
    ...Object.fromEntries(
      products.map(({ page }) => [
        `snippets/fw-${page.handle}.liquid`,
        `${pageBody(site, page, theme)}\n`,
      ]),
    ),
    "templates/product.liquid": products.length
      ? `{% case product.handle %}${products
          .filter(
            (item, index) => products.findIndex((other) => other.handle === item.handle) === index,
          )
          .map((item) => `{% when '${item.handle}' %}{% render 'fw-${item.page.handle}' %}`)
          .join("")}{% else %}${generic}{% endcase %}\n`
      : `${generic}\n`,
    "templates/page.liquid": `${section(`<h1>{{ page.title | escape }}</h1>`)}<div class="fw-page">{{ page.content }}</div>\n`,
    "templates/collection.liquid": `{% paginate collection.products by 24 %}${section(`<h1>{{ collection.title | escape }}</h1>${grid("collection.products")}`)}{% endpaginate %}\n`,
    "templates/list-collections.liquid": `${section(`<h1>Collections</h1><div class="fw-grid">{% for collection in collections %}<a href="{{ collection.url }}">{{ collection.title | escape }}</a>{% endfor %}</div>`)}\n`,
    "templates/search.liquid": `${section(`<h1>Search</h1><form action="/search"><input type="search" name="q" aria-label="Search" value="{{ search.terms | escape }}"><button class="fw-btn">Search</button></form><div class="fw-grid">{% for item in search.results %}<a href="{{ item.url }}">{{ item.title | escape }}</a>{% endfor %}</div>`)}\n`,
    "templates/cart.liquid": `${section(`<h1>Cart</h1>{% if cart.item_count > 0 %}<form action="/cart" method="post">{% for item in cart.items %}<label>{{ item.title | escape }} · {{ item.final_line_price | money }} <input type="number" name="updates[]" min="0" value="{{ item.quantity }}"></label>{% endfor %}<p class="fw-price">{{ cart.total_price | money }}</p><button name="update">Update</button><button class="fw-btn" name="checkout">Check out</button></form>{% else %}<p>Your cart is empty.</p>{% endif %}`)}\n`,
    "templates/404.liquid": `${section(`<h1>Page not found</h1><p><a href="/">Back to the store</a></p>`)}\n`,
    "templates/blog.liquid": `${section(`<h1>{{ blog.title | escape }}</h1><div class="fw-grid">{% for article in blog.articles %}<a href="{{ article.url }}">{{ article.title | escape }}</a>{% endfor %}</div>`)}\n`,
    "templates/article.liquid": `${section(`<h1>{{ article.title | escape }}</h1>{{ article.content }}`)}\n`,
  };
}

/** Which template a product uses, once the theme holding it is live. */
export const productTemplate = (page: StudioSitePage) => `fw-${page.handle}`;

/**
 * The site as parts of a store's own theme. The theme keeps its header, cart, search and accounts;
 * its home page and the pages of these products become the ones designed here.
 */
export function storeThemeFiles(site: StudioSite): SiteFiles {
  const theme = { type: "theme" } as const;
  const files: Record<string, string> = {
    "assets/fieldwork-site.css": `${siteCss(site.style)}\n`,
  };
  const home = site.pages.find((page) => page.kind === "home");
  const template = (page: StudioSitePage, name: string) => {
    const lead = page.sections.find(
      (item) => ["hero", "product", "text"].includes(item.kind) && item.title.trim(),
    );
    const order: string[] = [];
    const sections: Record<string, { type: string; settings: object }> = {};
    page.sections.forEach((section, index) => {
      const html = renderSection(site, page, section, theme, section === lead);
      if (!html) return;
      const type = `fw-${page.handle}-${index + 1}`;
      const label = (section.title.trim() || section.kind).replace(/\s+/gu, " ").slice(0, 25);
      files[`sections/${type}.liquid`] =
        `{{ 'fieldwork-site.css' | asset_url | stylesheet_tag }}\n<div class="fw">${html}</div>\n{% schema %}\n${JSON.stringify({ name: label, settings: [] })}\n{% endschema %}\n`;
      order.push(type);
      sections[type] = { type, settings: {} };
    });
    if (order.length)
      files[`templates/${name}.json`] = `${JSON.stringify({ sections, order }, null, 2)}\n`;
  };
  if (home) template(home, "index");
  for (const page of site.pages)
    if (page.product) template(page, `product.${productTemplate(page)}`);
  return files;
}

/** Changes whenever a build would write something else. */
export function designOf(site: StudioSite) {
  let hash = 5381;
  for (const [name, text] of Object.entries(site.code ? site.code.files : storeThemeFiles(site)))
    for (const letter of name + text)
      hash = (hash * 33 + (letter.codePointAt(0) ?? 0)) % 4294967291;
  return hash.toString(36);
}
