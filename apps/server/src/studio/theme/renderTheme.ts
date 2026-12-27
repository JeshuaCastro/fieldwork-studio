import {
  Liquid,
  type Context,
  type Emitter,
  type TagToken,
  type TopLevelToken,
  Tag,
  Hash,
  Tokenizer,
  type Template,
  type Liquid as Engine,
} from "liquidjs";

/** A theme's text files, the names of its pictures and fonts, and where the preview is served. */
export interface ThemeSource {
  readonly files: Readonly<Record<string, string>>;
  readonly media: ReadonlySet<string>;
  /** What a file's address changes with, so a browser may keep the file until then. */
  readonly versionOf?: (file: string) => string;
  readonly base: string;
}
export interface PreviewProduct {
  readonly id: string;
  readonly title: string;
  readonly handle: string;
  readonly description?: string;
  readonly vendor?: string;
  readonly optionNames?: ReadonlyArray<string>;
  readonly images: ReadonlyArray<{ readonly url: string; readonly alt: string }>;
  readonly variants: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly price: string;
    readonly compareAtPrice: string | null;
    readonly available: boolean;
  }>;
}
export interface PreviewStore {
  readonly name: string;
  readonly currency: string;
  readonly products: ReadonlyArray<PreviewProduct>;
  readonly pages?: ReadonlyArray<{
    readonly handle: string;
    readonly title: string;
    readonly html: string;
  }>;
  readonly menu?: ReadonlyArray<{ readonly title: string; readonly url: string }>;
}
export interface PreviewLine {
  readonly variant: string;
  readonly quantity: number;
}
export interface PreviewRequest {
  /** A store path, such as `/products/bag?variant=1`. */
  readonly path: string;
  readonly cart?: ReadonlyArray<PreviewLine>;
}
export interface ThemeProblem {
  readonly file: string;
  readonly message: string;
}

const numeric = (id: string) => Number(id.replace(/^.*\//u, "").replace(/\D/gu, "")) || 0;
const cents = (amount: string | null) => Math.round(Number(amount ?? 0) * 100);
const attr = (value: unknown) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const slug = (value: unknown) =>
  String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");

/** A value that prints as text and still answers to its fields, as Shopify's objects do. */
const withText = (text: string, fields: object): object =>
  Object.defineProperty({ ...fields }, "toString", { value: () => text });
interface Picture {
  readonly src?: string;
  readonly alt?: string;
  readonly width?: number;
  readonly height?: number;
}
const picture = (url: string, alt: string, id: number) =>
  withText(url, { id, src: url, alt, media_type: "image", aspect_ratio: 0.8, position: 1 });

const pictureOf = (value: unknown): Picture | null => {
  if (typeof value === "string") return value ? { src: value } : null;
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  if (typeof item.src === "string") return item as Picture;
  for (const key of ["featured_media", "featured_image", "preview_image", "image"])
    if (item[key]) return pictureOf(item[key]);
  return null;
};
const sized = (src: string, width: unknown) =>
  typeof width === "number" && /^https:\/\/cdn\.shopify\.com\//u.test(src)
    ? `${src}${src.includes("?") ? "&" : "?"}width=${width}`
    : src;

/** Links in a theme start at the store's root, which in the preview is a folder. */
const inside = (html: string, base: string) =>
  html.replace(/(\s(?:href|action)=["'])\/(?!\/|api\/)/gu, `$1${base}/`);

/** The named arguments of a filter arrive as pairs after the plain ones. */
const split = (args: ReadonlyArray<unknown>) => {
  const named: Record<string, unknown> = {};
  const plain: Array<unknown> = [];
  for (const arg of args)
    if (Array.isArray(arg) && arg.length === 2 && typeof arg[0] === "string")
      named[arg[0]] = arg[1];
    else plain.push(arg);
  return { named, plain };
};

const productDrop = (item: PreviewProduct, chosen?: string) => {
  const url = `/products/${item.handle}`;
  const media = item.images.map((image, index) =>
    picture(image.url, image.alt || item.title, index + 1),
  );
  const variants = item.variants.map((variant, index) => ({
    id: numeric(variant.id) || index + 1,
    title: variant.title,
    options: variant.title.split(" / "),
    option1: variant.title.split(" / ")[0],
    price: cents(variant.price),
    compare_at_price: variant.compareAtPrice === null ? null : cents(variant.compareAtPrice),
    available: variant.available,
    sku: "",
    url: `${url}?variant=${numeric(variant.id) || index + 1}`,
    featured_media: null,
    featured_image: null,
    inventory_quantity: 100,
  }));
  const selected =
    variants.find(({ id }) => String(id) === chosen) ??
    variants.find(({ available }) => available) ??
    variants[0];
  const names = item.optionNames ?? ["Option"];
  const only = variants.length === 1 && variants[0]?.title === "Default Title";
  const options = (variants[0]?.options ?? []).map((_, at) => ({
    name: names[at] ?? `Option ${at + 1}`,
    position: at + 1,
    selected_value: selected?.options[at],
    values: [...new Set(variants.map(({ options: all }) => all[at] ?? ""))].map((value) =>
      withText(value, {
        name: value,
        selected: value === selected?.options[at],
        available: true,
      }),
    ),
  }));
  const prices = variants.map(({ price }) => price);
  return {
    id: numeric(item.id) || 1,
    object_type: "product",
    title: item.title,
    handle: item.handle,
    url,
    vendor: item.vendor ?? "",
    type: "",
    tags: [],
    description: item.description ?? "",
    content: item.description ?? "",
    media,
    images: media,
    featured_media: media[0] ?? null,
    featured_image: media[0] ?? null,
    variants,
    has_only_default_variant: only,
    options: options.map(({ name }) => name),
    options_with_values: options,
    available: variants.some(({ available }) => available),
    price: selected?.price ?? 0,
    price_min: Math.min(...prices),
    price_max: Math.max(...prices),
    price_varies: new Set(prices).size > 1,
    compare_at_price: selected?.compare_at_price ?? null,
    selected_variant: chosen ? selected : null,
    selected_or_first_available_variant: selected,
    first_available_variant: variants.find(({ available }) => available),
    metafields: {},
  };
};

type Json = Record<string, unknown>;
interface SectionData {
  readonly type: string;
  readonly settings?: Json;
  readonly blocks?: Readonly<Record<string, { type: string; settings?: Json; disabled?: boolean }>>;
  readonly block_order?: ReadonlyArray<string>;
  readonly disabled?: boolean;
}
interface Field {
  readonly id?: string;
  readonly type?: string;
  readonly default?: unknown;
}
interface SectionSchema {
  readonly name?: string;
  readonly tag?: string;
  readonly class?: string;
  readonly settings?: ReadonlyArray<Field>;
  readonly blocks?: ReadonlyArray<{
    readonly type: string;
    readonly settings?: ReadonlyArray<Field>;
  }>;
}
interface Group {
  readonly layout?: string | false;
  readonly sections?: Readonly<Record<string, SectionData>>;
  readonly order?: ReadonlyArray<string>;
}

/** Shopify starts its own JSON files with a comment. */
export const readThemeJson = <A>(text: string | undefined): A | null => {
  if (text === undefined) return null;
  try {
    return JSON.parse(text.replace(/^\s*\/\*[\s\S]*?\*\//u, "")) as A;
  } catch {
    return null;
  }
};
const SCHEMA = /\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/u;
export const sectionSchema = (text: string): SectionSchema | null =>
  readThemeJson<SectionSchema>(SCHEMA.exec(text)?.[1] ?? "{}");

/** Where a store path leads: the template and what it is about. */
export const routeOf = (path: string) => {
  const url = new URL(path || "/", "https://store.invalid");
  const [first = "", handle = ""] = url.pathname.split("/").filter(Boolean);
  const kinds: Readonly<Record<string, string>> = {
    "": "index",
    products: "product",
    collections: handle ? "collection" : "list-collections",
    pages: "page",
    cart: "cart",
    search: "search",
    blogs: "blog",
    password: "password",
  };
  return {
    type: kinds[first] ?? "404",
    handle: decodeURIComponent(handle),
    query: url.searchParams,
    pathname: url.pathname,
  };
};

/**
 * Draws a theme's page the way Shopify would, from the same files, without a store.
 * It covers what storefront themes use. Shopify's own checker and a draft theme have the last word.
 */
export const makeThemeRenderer = (source: ThemeSource, store: PreviewStore) => {
  const { files, media, base } = source;
  const problems: Array<ThemeProblem> = [];
  const problem = (file: string, error: unknown) => {
    const message = (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";
    if (!problems.some((item) => item.file === file && item.message === message))
      problems.push({ file, message });
  };
  const engine = new Liquid({
    fs: {
      readFileSync: (file) => files[file] ?? "",
      readFile: async (file) => files[file] ?? "",
      existsSync: (file) => file in files,
      exists: async (file) => file in files,
      contains: async () => true,
      containsSync: () => true,
      resolve: (_dir, file) => `snippets/${file.replace(/\.liquid$/u, "")}.liquid`,
      sep: "/",
      dirname: () => "snippets",
    },
    root: ["snippets"],
    partials: ["snippets"],
    relativeReference: false,
    jsTruthy: false,
    ownPropertyOnly: false,
    cache: true,
    memoryLimit: 60_000_000,
    renderLimit: 6000,
    parseLimit: 20_000_000,
  });

  const locale =
    readThemeJson<Json>(files["locales/en.default.json"]) ??
    Object.entries(files).reduce<Json | null>(
      (found, [name, text]) =>
        found ?? (/^locales\/[^/]+\.default\.json$/u.test(name) ? readThemeJson<Json>(text) : null),
      null,
    ) ??
    {};
  const asset = (name: unknown) => {
    const file = `assets/${String(name)}`;
    if (!media.has(file) && files[file] === undefined)
      problem(file, "This file is not in the theme.");
    return source.versionOf ? `${base}/${file}?v=${source.versionOf(file)}` : `${base}/${file}`;
  };
  const money = (value: unknown, options: Intl.NumberFormatOptions = {}) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: store.currency,
      ...options,
    }).format(Number(value ?? 0) / 100);
  const filters: Record<string, (value: never, ...args: Array<never>) => unknown> = {};
  const filter = (
    name: string,
    run: (value: unknown, named: Json, plain: Array<unknown>) => unknown,
  ) => {
    filters[name] = (value: unknown, ...args: Array<unknown>) => {
      const { named, plain } = split(args);
      return run(value, named, plain);
    };
    engine.registerFilter(name, filters[name] as never);
  };
  filter("t", (key, named) => {
    let found: unknown = String(key)
      .split(".")
      .reduce<unknown>((at, part) => (at as Json | undefined)?.[part], locale);
    if (found && typeof found === "object")
      found = (found as Json)[Number(named.count) === 1 ? "one" : "other"] ?? (found as Json).other;
    if (typeof found !== "string") {
      problem("locales/en.default.json", `The words for “${String(key)}” are missing.`);
      return String(key);
    }
    return found.replace(/\{\{\s*(\w+)\s*\}\}/gu, (_, name: string) => attr(named[name]));
  });
  filter("asset_url", (name) => asset(name));
  filter("asset_img_url", (name) => asset(name));
  filter("inline_asset_content", (name) => files[`assets/${String(name)}`] ?? "");
  filter("stylesheet_tag", (url) => `<link rel="stylesheet" href="${attr(url)}">`);
  filter("script_tag", (url) => `<script src="${attr(url)}"></script>`);
  filter("preload_tag", () => "");
  filter("image_url", (value, named) => {
    const found = pictureOf(value);
    return found?.src ? withText(sized(found.src, named.width), { ...found }) : "";
  });
  filter("img_url", (value) => pictureOf(value)?.src ?? "");
  filter("image_tag", (value, named) => {
    const found = pictureOf(value) ?? {};
    const src = found.src ?? String(value ?? "");
    const { widths, preload: _, ...rest } = named;
    const all: Json = {
      src,
      alt: found.alt ?? "",
      width: found.width,
      height: found.height,
      ...rest,
    };
    if (typeof widths === "string" && sized(src, 1) !== src)
      all.srcset = widths
        .split(",")
        .map((width) => `${sized(src, Number(width))} ${Number(width)}w`)
        .join(", ");
    return `<img ${Object.entries(all)
      .filter(([, item]) => item !== undefined && item !== null)
      .map(([name, item]) => `${name}="${attr(item)}"`)
      .join(" ")}>`;
  });
  filter(
    "placeholder_svg_tag",
    (_, named) =>
      `<svg class="${attr(named.class ?? "placeholder-svg")}" viewBox="0 0 400 500" aria-hidden="true"><path fill="currentColor" opacity=".12" d="M0 0h400v500H0z"/></svg>`,
  );
  filter("video_tag", (value, named) => {
    const src = (value as { sources?: ReadonlyArray<{ url: string }> } | null)?.sources?.[0]?.url;
    return src
      ? `<video src="${attr(src)}" playsinline ${named.controls ? "controls" : ""}></video>`
      : "";
  });
  for (const name of [
    "external_video_tag",
    "model_viewer_tag",
    "payment_terms",
    "payment_button",
    "default_errors",
    "font_face",
  ])
    filter(name, () => "");
  filter("money", (value) => money(value));
  filter("money_with_currency", (value) => `${money(value)} ${store.currency}`);
  filter("money_without_currency", (value) => money(value).replace(/[^\d.,]/gu, ""));
  filter("money_without_trailing_zeros", (value) =>
    money(value, { trailingZeroDisplay: "stripIfInteger" } as never),
  );
  filter("handleize", slug);
  filter("handle", slug);
  filter("structured_data", (value) => {
    const item = value as ReturnType<typeof productDrop> | null;
    return JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Product",
      name: item?.title,
    }).replaceAll("<", "\\u003c");
  });
  filter("json", (value) => JSON.stringify(value ?? null)?.replaceAll("<", "\\u003c") ?? "null");
  filter("link_to", (text, _, [url]) => `<a href="${attr(url)}">${attr(text)}</a>`);
  filter("within", (url) => url);
  filter("pluralize", (count, _, [one, many]) => (Number(count) === 1 ? one : many));
  filter("default_pagination", () => "");
  filter("time_tag", (value) => `<time>${attr(value)}</time>`);
  const plainDate = engine.filters.date as
    | ((this: unknown, ...args: Array<unknown>) => unknown)
    | undefined;
  engine.registerFilter("date", function (this: unknown, value: unknown, ...args: Array<unknown>) {
    const { named, plain } = split(args);
    return plainDate?.call(this, value, named.format ? "%B %-d, %Y" : plain[0]);
  });

  const once = new Set<string>();
  const raw = (end: string, show: (text: string, context: Context) => string) =>
    class extends Tag {
      private text = "";
      constructor(token: TagToken, remaining: Array<TopLevelToken>, liquid: Engine) {
        super(token, remaining, liquid);
        while (remaining.length > 0) {
          const next = remaining.shift()!;
          if ((next as TagToken).name === end) return;
          this.text += next.getText();
        }
        throw new Error(`${token.name} is not closed`);
      }
      override render(context: Context, emitter: Emitter) {
        emitter.write(show(this.text, context));
      }
    };
  for (const name of ["schema", "doc", "comment_doc"])
    engine.registerTag(
      name,
      raw(`end${name}`, () => ""),
    );
  for (const [name, tag] of [
    ["stylesheet", "style"],
    ["javascript", "script"],
  ] as const)
    engine.registerTag(
      name,
      raw(`end${name}`, (text) => {
        if (once.has(text)) return "";
        once.add(text);
        return `<${tag}>${text}</${tag}>`;
      }),
    );
  const block = (
    end: string,
    open: (hash: Json, first: unknown, context: Context) => [string, string, Json],
  ) =>
    class extends Tag {
      private readonly inside: Array<Template> = [];
      private readonly hash: Hash;
      private readonly first: string;
      constructor(token: TagToken, remaining: Array<TopLevelToken>, liquid: Engine) {
        super(token, remaining, liquid);
        const tokenizer = new Tokenizer(token.args);
        this.first = tokenizer.readValue()?.getText() ?? "";
        this.hash = new Hash(token.args.slice(tokenizer.p));
        const parser = liquid.parser;
        while (remaining.length > 0) {
          const next = remaining.shift()!;
          if ((next as TagToken).name === end) return;
          this.inside.push(parser.parseToken(next, remaining));
        }
        throw new Error(`${token.name} is not closed`);
      }
      override *render(context: Context, emitter: Emitter): Generator<unknown, void, unknown> {
        const hash = (yield this.hash.render(context)) as Json;
        const first = this.first ? yield this.liquid.evalValue(this.first, context) : null;
        const [before, after, scope] = open(hash, first, context);
        emitter.write(before);
        context.push(scope);
        yield this.liquid.renderer.renderTemplates(this.inside, context, emitter);
        context.pop();
        emitter.write(after);
      }
    };
  engine.registerTag(
    "style",
    block("endstyle", () => ["<style>", "</style>", {}]),
  );
  engine.registerTag(
    "form",
    block("endform", (hash, type) => {
      const action = type === "product" ? "/cart/add" : type === "cart" ? "/cart" : "/contact";
      const extra = Object.entries(hash)
        .map(([name, value]) => ` ${name}="${attr(value)}"`)
        .join("");
      return [
        `<form method="post" action="${action}" accept-charset="UTF-8"${extra}><input type="hidden" name="form_type" value="${attr(type)}">`,
        "</form>",
        { form: { errors: null, "posted_successfully?": false } },
      ];
    }),
  );
  engine.registerTag(
    "paginate",
    block("endpaginate", () => [
      "",
      "",
      { paginate: { pages: 1, current_page: 1, items: 0, parts: [] } },
    ]),
  );

  const shown = store.products.map((item) => productDrop(item));
  const collection = (handle: string, title: string) => ({
    id: 1,
    object_type: "collection",
    title,
    handle,
    url: `/collections/${handle}`,
    description: "",
    products: shown,
    products_count: shown.length,
    all_products_count: shown.length,
    featured_image: shown[0]?.featured_image ?? null,
    default_sort_by: "manual",
    sort_by: "",
    sort_options: [
      { value: "manual", name: "Featured" },
      { value: "price-ascending", name: "Price, low to high" },
    ],
    filters: [],
  });
  const all = collection("all", "Products");
  const pages = (store.pages ?? []).map((page) => ({
    id: 1,
    title: page.title,
    handle: page.handle,
    url: `/pages/${page.handle}`,
    content: page.html,
  }));
  const links = (
    store.menu ?? [
      ...(shown.length === 1
        ? [{ title: "Shop", url: shown[0]!.url }]
        : [{ title: "Shop", url: "/collections/all" }]),
      ...pages.map(({ title, url }) => ({ title, url })),
    ]
  ).map((link) => ({ ...link, links: [], current: false, active: false }));
  const linklists: Record<string, unknown> = {
    "main-menu": { title: "Main menu", handle: "main-menu", links },
    footer: { title: "Footer", handle: "footer", links },
  };
  const by = <A extends { readonly handle: string }>(items: ReadonlyArray<A>) =>
    Object.fromEntries(items.map((item) => [item.handle, item]));

  /** Turns what the editor stores for a setting into what Liquid is given for it. */
  const setting = (field: Field, value: unknown) => {
    if (value === undefined || value === "") {
      if (field.type === "product") return null;
      return value === "" ? "" : null;
    }
    const text = String(value);
    switch (field.type) {
      case "product":
        return by(shown)[text.replace("shopify://products/", "")] ?? null;
      case "product_list":
        return shown;
      case "collection":
        return text === "" ? null : collection(text, "Products");
      case "page":
        return by(pages)[text] ?? null;
      case "link_list":
        return linklists[text] ?? null;
      case "image_picker":
        return /^https?:|^data:/u.test(text) ? picture(text, "", 1) : null;
      case "url":
        return text.replace(/^shopify:\/\//u, "/");
      default:
        return value;
    }
  };
  const settingsOf = (fields: ReadonlyArray<Field> | undefined, values: Json | undefined) =>
    Object.fromEntries(
      (fields ?? []).flatMap((field) =>
        field.id ? [[field.id, setting(field, values?.[field.id] ?? field.default)]] : [],
      ),
    );
  const saved = readThemeJson<{ current?: Json | string; presets?: Record<string, Json> }>(
    files["config/settings_data.json"],
  );
  const current =
    typeof saved?.current === "string" ? saved.presets?.[saved.current] : saved?.current;
  const settings = settingsOf(
    (
      readThemeJson<ReadonlyArray<{ settings?: ReadonlyArray<Field> }>>(
        files["config/settings_schema.json"],
      ) ?? []
    ).flatMap((group) => group.settings ?? []),
    current,
  );

  const cartOf = (lines: ReadonlyArray<PreviewLine>) => {
    const items = lines.flatMap(({ variant, quantity }, index) => {
      const item = shown.find(({ variants }) => variants.some(({ id }) => String(id) === variant));
      const found = item?.variants.find(({ id }) => String(id) === variant);
      if (!item || !found || quantity < 1) return [];
      return [
        {
          key: variant,
          index,
          id: found.id,
          title: `${item.title} - ${found.title}`,
          quantity,
          product: item,
          variant: found,
          image: found.featured_image ?? item.featured_image,
          url: found.url,
          price: found.price,
          final_price: found.price,
          final_line_price: found.price * quantity,
          original_line_price: found.price * quantity,
          line_level_discount_allocations: [],
          options_with_values: [],
          properties: {},
        },
      ];
    });
    const total = items.reduce((sum, item) => sum + item.final_line_price, 0);
    return {
      items,
      item_count: items.reduce((sum, item) => sum + item.quantity, 0),
      total_price: total,
      items_subtotal_price: total,
      original_total_price: total,
      total_discount: 0,
      cart_level_discount_applications: [],
      currency: { iso_code: store.currency },
      note: "",
    };
  };

  const render = async (request: PreviewRequest) => {
    once.clear();
    problems.length = 0;
    const route = routeOf(request.path);
    const cart = cartOf(request.cart ?? []);
    const item = store.products.find(({ handle }) => handle === route.handle);
    const page = by(pages)[route.handle];
    const missing = (route.type === "product" && !item) || (route.type === "page" && !page);
    const type = missing ? "404" : route.type;
    const product = item ? productDrop(item, route.query.get("variant") ?? undefined) : null;
    const terms = route.query.get("q") ?? "";
    const results = terms
      ? shown.filter(({ title }) => title.toLowerCase().includes(terms.toLowerCase()))
      : [];
    const title =
      type === "product"
        ? product?.title
        : type === "page"
          ? page?.title
          : type === "index"
            ? store.name
            : ((
                { cart: "Cart", search: "Search", collection: "Products" } as Record<string, string>
              )[type] ?? store.name);
    const globals: Json = {
      settings,
      shop: {
        name: store.name,
        currency: store.currency,
        url: "",
        policies: [],
        locale: "en",
        email: "",
        money_format: "${{amount}}",
        enabled_payment_types: [],
      },
      request: {
        page_type: type === "index" ? "index" : type,
        path: route.pathname,
        design_mode: false,
        locale: { iso_code: "en", root_url: "/" },
        origin: "",
      },
      routes: {
        root_url: "/",
        cart_url: "/cart",
        cart_add_url: "/cart/add",
        cart_change_url: "/cart/change",
        search_url: "/search",
        predictive_search_url: "/search/suggest",
        all_products_collection_url: "/collections/all",
        collections_url: "/collections",
        account_url: "/account",
      },
      template: withText(type, { name: type, suffix: "", directory: "" }),
      cart,
      linklists,
      collections: Object.assign([all], { all }),
      all_products: by(shown),
      pages: by(pages),
      page_title: title,
      page_description: "",
      canonical_url: "",
      content_for_header: `<script>window.Shopify={routes:{root:${JSON.stringify(`${base}/`)}},designMode:false};</script>`,
      content_for_additional_checkout_buttons: "",
      additional_checkout_buttons: false,
      product,
      collection: type === "collection" ? collection(route.handle, "Products") : null,
      page: page ?? null,
      search: { performed: terms !== "", terms, results, results_count: results.length },
      blog: { title: "Journal", articles: [] },
      article: null,
      customer: null,
      localization: {
        country: { iso_code: "US", currency: { iso_code: store.currency } },
        available_countries: [],
        available_languages: [],
      },
    };

    const drawSection = async (id: string, data: SectionData, group = "") => {
      const file = `sections/${data.type}.liquid`;
      const text = files[file];
      if (text === undefined) {
        problem(file, "This section is not in the theme.");
        return "";
      }
      const schema = sectionSchema(text);
      if (!schema) problem(file, "Its schema is not valid JSON.");
      const blocks = (data.block_order ?? Object.keys(data.blocks ?? {})).flatMap((key) => {
        const found = data.blocks?.[key];
        if (!found || found.disabled) return [];
        const kind = schema?.blocks?.find((entry) => entry.type === found.type);
        return [
          {
            id: key,
            type: found.type,
            settings: settingsOf(kind?.settings, found.settings),
            shopify_attributes: "",
          },
        ];
      });
      const section = {
        id,
        type: data.type,
        settings: settingsOf(schema?.settings, data.settings),
        blocks,
        index: 1,
        location: group || "template",
      };
      const tag = schema?.tag ?? "div";
      try {
        const html = await engine.parseAndRender(text, {}, { globals: { ...globals, section } });
        return `<${tag} id="shopify-section-${id}" class="${["shopify-section", group && `shopify-section-group-${group}`, schema?.class].filter(Boolean).join(" ")}">${html}</${tag}>`;
      } catch (error) {
        problem(file, error);
        return "";
      }
    };
    const drawGroup = async (data: Group | null, name = "") => {
      let html = "";
      for (const id of data?.order ?? []) {
        const section = data?.sections?.[id];
        if (section && !section.disabled) html += await drawSection(id, section, name);
      }
      return html;
    };
    const placed = new Map<string, () => Promise<string>>();
    class SectionTag extends Tag {
      private readonly wanted: string;
      constructor(token: TagToken, remaining: Array<TopLevelToken>, liquid: Engine) {
        super(token, remaining, liquid);
        this.wanted = token.args.trim().replace(/^['"]|['"]$/gu, "");
      }
      override *render(_: Context, emitter: Emitter): Generator<unknown, void, unknown> {
        const name = this.wanted;
        const draw = () =>
          this.token.kind !== undefined && (this.token as TagToken).name === "sections"
            ? drawGroup(readThemeJson<Group>(files[`sections/${name}.json`]), name)
            : drawSection(name, { type: name });
        placed.set(name, draw);
        emitter.write((yield draw()) as string);
      }
    }
    engine.registerTag("section", SectionTag);
    engine.registerTag("sections", SectionTag);

    const templateFile = `templates/${type}.json`;
    const template = readThemeJson<Group>(files[templateFile]);
    if (files[templateFile] !== undefined && !template)
      problem(templateFile, "This is not valid JSON.");
    let content = "";
    if (template) content = await drawGroup(template);
    else if (files[`templates/${type}.liquid`])
      content = await engine
        .parseAndRender(files[`templates/${type}.liquid`]!, {}, { globals })
        .catch((error: unknown) => (problem(`templates/${type}.liquid`, error), ""));
    const layout = `layout/${template?.layout || "theme"}.liquid`;
    const html =
      template?.layout === false
        ? content
        : await engine
            .parseAndRender(
              files[layout] ?? "{{ content_for_layout }}",
              {},
              { globals: { ...globals, content_for_layout: content } },
            )
            .catch((error: unknown) => (problem(layout, error), content));
    return {
      html: inside(html, base),
      type,
      problems: [...problems],
      /** One section on its own, as the store sends them back when the cart changes. */
      section: async (id: string) =>
        inside(
          template?.sections?.[id]
            ? await drawSection(id, template.sections[id])
            : files[`sections/${id}.liquid`]
              ? await drawSection(id, { type: id })
              : "",
          base,
        ),
      cart,
    };
  };
  return { render };
};
export type ThemeRenderer = ReturnType<typeof makeThemeRenderer>;
