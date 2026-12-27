import { parseCsv } from "./delimited.ts";

export const maxCatalogBytes = 4 * 1024 * 1024;
export const maxCatalogRows = 10_000;
const limits = { rows: maxCatalogRows + 1, columns: 256, cells: 600_000 };
export type CatalogProduct = {
  row: number;
  title: string;
  option: string;
  sku: string;
  handle: string;
  published: boolean | null;
  inStock: boolean | null;
  price: string;
  /** Basenames only. Keep URLs, tracking parameters and credentials out of the project. */
  images: readonly string[];
};
export type ProductCatalog = {
  source: "WooCommerce" | "Shopify";
  products: readonly CatalogProduct[];
  skipped: number;
};

export const sampleCatalog = [
  "URL handle,Title,Status,SKU,Option1 value,Price,Variant image URL",
  'weekender,"Weekender, cotton",active,0001,Marine,48.00,weekender-navy.jpg',
  "weekender,,,0002,Sand,48.00,weekender-sand.jpg",
  "cap,Canvas cap,active,0003,Default Title,24.00,cap.jpg",
].join("\r\n");

const clean = (text: string) =>
  text
    .replace(/[\p{Cc}\u202A-\u202E\u2066-\u2069]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
const normalize = (text: string) => text.trim().normalize("NFC").toLowerCase();
const header = (text: string) => normalize(text).replace(/\s+/gu, " ");
type Read = (...keys: string[]) => string;
const keyOf = (read: Read) => read("url handle", "handle");
const skuOf = (read: Read) => read("sku", "variant sku").replace(/^'(?=\d)/u, "");

function imageName(value: string): string {
  let name = value.trim().split(/[?#]/u, 1)[0]?.split(/[\\/]/u).at(-1) ?? "";
  try {
    name = decodeURIComponent(name);
  } catch {
    return "";
  }
  if (!name || name.length > 255 || /[\\/\p{Cc}]/u.test(name)) return "";
  return name;
}

const priceOf = (value: string, separator: string): string => {
  const number = separator === "," ? value : value.replace(/^(\d+),(\d{1,2})$/u, "$1.$2");
  return /^\d{1,10}(?:\.\d{1,4})?$/u.test(number) && Number(number) > 0 ? number : "";
};
const statusOf = (read: Read) => {
  const flag = normalize(read("published", "published on online store"));
  const status = normalize(read("status"));
  if (flag && flag !== "1" && flag !== "true") return false;
  if (status) return status === "active";
  return flag ? true : null;
};
const stockOf = (read: Read, woo = true) => {
  const stock = normalize(read("in stock?"));
  if (stock === "0" || stock === "false" || stock === "outofstock") return false;
  const quantity = read("stock", "inventory quantity", "variant inventory qty");
  const tracked = read("inventory tracker", "variant inventory tracker");
  if ((woo || tracked) && /^-?\d+$/u.test(quantity)) return Number(quantity) > 0;
  return stock === "1" || stock === "true" || stock === "instock" ? true : null;
};
const combine = (parent: boolean | null, child: boolean | null) =>
  parent === false || child === false ? false : (child ?? parent);

type Group = {
  title: string;
  published: boolean | null;
  inStock: boolean | null;
  images: string[];
};
const imageList = (read: Read) => read("images").split(",", 16).map(imageName).filter(Boolean);
const typeOf = (read: Read) => normalize(read("type").split(",", 1)[0] ?? "");
function addParent(groups: Map<string, Group | null>, key: string, group: Group) {
  if (key) groups.set(key, groups.has(key) ? null : group);
}
function parentKey(value: string) {
  return /^id:\d+$/iu.test(value) ? value.toLowerCase() : value ? "sku:" + value : "";
}

/** Read only the columns used to plan a cut. Never evaluate formulas, render HTML, fetch media
 * or infer a sale from a crossed-out price or a date-dependent WooCommerce discount. */
export function readCatalog(text: string): ProductCatalog | "format" | "rows" | "empty" {
  if (text.length > maxCatalogBytes || text.includes("\0")) return "format";
  const firstLine = text.trimStart().split(/[\r\n]/u, 1)[0] ?? "";
  for (const separator of [",", "\t", ";"]) {
    const names = parseCsv(firstLine, separator, true, limits)[0]?.map(header);
    if (!names?.length) continue;
    const woo =
      names.includes("name") &&
      names.includes("type") &&
      (names.includes("sku") || names.includes("id") || names.includes("regular price"));
    const shop =
      names.includes("title") && (names.includes("handle") || names.includes("url handle"));
    if (!shop && !woo) continue;
    if ((shop && woo) || new Set(names.filter(Boolean)).size !== names.filter(Boolean).length)
      return "format";
    const rows = parseCsv(text, separator, true, limits);
    if (!rows.length || rows.some((row) => row.length !== names.length)) return "rows";
    const positions = new Map(names.map((name, index) => [name, index]));
    const data = rows.slice(1).map((row) => {
      const read: Read = (...keys) => {
        for (const name of keys) {
          const i = positions.get(name);
          if (i !== undefined && row[i]?.trim()) return clean(row[i]);
        }
        return "";
      };
      return read;
    });
    const groups = new Map<string, Group | null>();
    for (const read of data) {
      if (woo) {
        if (typeOf(read) !== "variable") continue;
        const group = {
          title: read("name"),
          published: statusOf(read),
          inStock: stockOf(read),
          images: imageList(read),
        };
        const id = read("id");
        if (id) addParent(groups, "id:" + id, group);
        const sku = skuOf(read);
        if (sku) addParent(groups, "sku:" + sku, group);
      } else {
        const handle = keyOf(read);
        if (!handle) continue;
        const group = groups.get(handle) ?? {
          title: "",
          published: null,
          inStock: null,
          images: [],
        };
        const title = read("title");
        if (title && group.title && group.title !== title) return "rows";
        if (title) {
          group.title = title;
          group.published = combine(group.published, statusOf(read));
        }
        const name = imageName(read("product image url", "image src"));
        if (name && group.images.length < 16 && !group.images.includes(name))
          group.images.push(name);
        groups.set(handle, group);
      }
    }
    const products: CatalogProduct[] = [];
    let skipped = 0;
    for (const [index, read] of data.entries()) {
      const type = typeOf(read);
      const sku = skuOf(read);
      const variation = woo && type === "variation";
      if (woo && type === "variable") continue;
      if (woo && !variation && type !== "simple" && type !== "external") {
        skipped++;
        continue;
      }
      const handle = shop ? keyOf(read) : "";
      const parent = woo
        ? variation
          ? groups.get(parentKey(read("parent")))
          : null
        : groups.get(handle);
      if (variation && !parent) {
        skipped++;
        continue;
      }
      const price = woo ? read("regular price") : read("price", "variant price");
      const options = Array.from({ length: woo ? 8 : 3 }, (_, i) =>
        woo ? read(`attribute ${i + 1} value(s)`) : read(`option${i + 1} value`),
      ).filter((value) => value && normalize(value) !== "default title");
      // Shopify can add photos on continuation rows that are not variants.
      if (shop && !read("title") && !sku && !price && !options.length) continue;
      const title = parent?.title || read("name", "title");
      if (!title || title.length > 256 || sku.length > 128 || handle.length > 255) {
        skipped++;
        continue;
      }
      const own = woo
        ? imageList(read)
        : [imageName(read("variant image url", "variant image"))].filter(Boolean);
      const images = own.length ? own : (parent?.images ?? []);
      const option =
        options.join(" / ") || (variation && read("name") !== title ? read("name") : "");
      products.push({
        row: index + 2,
        title,
        option: option.slice(0, 256),
        sku,
        handle,
        published: combine(parent?.published ?? null, statusOf(read)),
        inStock: combine(parent?.inStock ?? null, stockOf(read, woo)),
        price: priceOf(price, separator),
        images,
      });
    }
    if (!products.length) return "empty";
    return { source: woo ? "WooCommerce" : "Shopify", products, skipped };
  }
  return "format";
}

/** A normalized basename must select exactly one file. Multiple photos named after a SKU
 * are fine. Duplicate filenames in different folders are never picked automatically. */
export function matchProductMedia<T extends { name: string }>(
  item: CatalogProduct,
  files: readonly T[],
) {
  const byName = new Map<string, T | null>();
  for (const file of files) {
    const key = normalize(file.name);
    byName.set(key, byName.has(key) ? null : file);
  }
  const matched = new Set<T>();
  for (const name of item.images) {
    const file = byName.get(normalize(name));
    if (file) matched.add(file);
  }
  for (const [name, file] of byName) {
    const stem = name.replace(/\.[a-z0-9]+$/u, "");
    if (file && item.sku && stem === normalize(item.sku)) matched.add(file);
  }
  return [...matched];
}

/** A currency choice must preserve the value on screen. Avoid silently rounding
 * fractional amounts in zero-decimal currencies, or interpreting a market price as base. */
export function catalogPrice(item: CatalogProduct, currency: string): string {
  if (
    item.published === false ||
    item.inStock === false ||
    !item.price ||
    !/^[A-Z]{3}$/u.test(currency)
  )
    return "";
  if (!Intl.supportedValuesOf("currency").includes(currency)) return "";
  const fmt = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    currencyDisplay: "code",
  });
  const precision = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  if ((item.price.split(".")[1] ?? "").replace(/0+$/u, "").length > precision) return "";
  return fmt.format(Number(item.price)).replaceAll("\u00A0", " ");
}
