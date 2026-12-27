import { expect, it } from "vite-plus/test";
import { bytesToReport } from "./adReports.ts";
import { catalogPrice, matchProductMedia, readCatalog, sampleCatalog } from "./catalog.ts";

function parse(text: string) {
  const result = readCatalog(text);
  if (typeof result === "string") throw new Error(result);
  return result;
}

it("keeps Shopify SKU spelling, inherited fields and variant photos", () => {
  const { source, products, skipped } = parse("\uFEFF" + sampleCatalog);
  expect(source).toBe("Shopify");
  expect(skipped).toBe(0);
  expect(products).toHaveLength(3);
  expect(products[1]).toMatchObject({
    title: "Weekender, cotton",
    sku: "0002",
    option: "Sand",
    images: ["weekender-sand.jpg"],
    published: true,
  });
  expect(products[2]?.option).toBe("");
  expect(catalogPrice(products[1]!, "CAD")).toBe("CAD 48.00");
});

it("handles legacy fields, quoted line breaks and image-only rows without exposing URLs", () => {
  const data = parse(
    [
      "Handle,Title,Variant SKU,Variant Price,Option1 Value,Status,Variant Inventory Tracker,Variant Inventory Qty,Image Src,Variant Image",
      'mug,"Small ""tea""\nmug",005,10.90,Red,active,shopify,1,https://example.org/red%20mug.png?token=private,',
      "mug,,,,,,,,https://example.org/view.jpg,",
      "mug,,006,9.99,Green,,shopify,0,,https://example.org/lime.jpg",
    ].join("\r\n"),
  );
  expect(data.products).toHaveLength(2);
  const mug = data.products[0]!;
  expect(mug.title).toBe('Small "tea" mug');
  expect(mug.images).toEqual(["red mug.png", "view.jpg"]);
  expect(JSON.stringify(data)).not.toContain("example.org");
  expect(data.products[1]).toMatchObject({
    title: mug.title,
    images: ["lime.jpg"],
    inStock: false,
  });
  expect(catalogPrice(data.products[1]!, "USD")).toBe("");
});

it("resolves WooCommerce variations by SKU and ID across order, respects a private parent and skips orphans", () => {
  const data = parse(
    [
      "ID,Type,SKU,Name,Published,In stock?,Parent,Regular price,Sale price,Images,Attribute 1 value(s)",
      "44,variation,B7,,1,1,id:41,46.00,25.00,red.jpg,Scarlet",
      '41,"variable, virtual",BG,Satchel,0,1,,,,"main.jpg, detail.jpg",',
      "45,variation,B8,,1,1,BG,47.00,,,Blue",
      "46,variation,B9,Other,1,1,id:900,30.00,,,",
      "47,simple,C8,Wallet,1,1,,25.00,24.00,,",
    ].join("\n"),
  );
  expect(data.source).toBe("WooCommerce");
  expect(data.products).toHaveLength(3);
  expect(data.skipped).toBe(1);
  expect(data.products[0]).toMatchObject({
    title: "Satchel",
    option: "Scarlet",
    images: ["red.jpg"],
    price: "46.00",
    published: false,
  });
  expect(data.products[1]?.images).toEqual(["main.jpg", "detail.jpg"]);
  expect(catalogPrice(data.products[0]!, "USD")).toBe("");
  expect(catalogPrice(data.products[2]!, "USD")).toBe("USD 25.00");
});

it("matches exact normalized names in catalog order, skipping ambiguous local files", () => {
  const item = { ...parse(sampleCatalog).products[0]!, images: ["one.JPG", "two.jpg", "many.png"] };
  const files = ["many.png", "two.jpg", "One.jpg", "0001.mp4", "MANY.png", "00010.jpg"].map(
    (name) => ({ name }),
  );
  expect(matchProductMedia(item, files).map((f) => f.name)).toEqual([
    "One.jpg",
    "two.jpg",
    "0001.mp4",
  ]);
});

it("accepts tab and semicolon exports but never rounds money or treats market overrides as base prices", () => {
  const text = "Handle;Title;Price;Price / Europe;SKU\nbag;Shopper;45,25;200;12";
  const data = parse(text);
  expect(catalogPrice(data.products[0]!, "EUR")).toBe("EUR 45.25");
  expect(catalogPrice(data.products[0]!, "JPY")).toBe("");
  expect(catalogPrice(data.products[0]!, "ZZZ")).toBe("");
  const utf16 = Uint8Array.from(
    [...("\uFEFF" + text.replaceAll(";", "\t"))].flatMap((c) => [
      c.charCodeAt(0) & 255,
      c.charCodeAt(0) >> 8,
    ]),
  );
  expect(parse(bytesToReport(utf16))).toEqual(data);
  expect(parse(text.replace("45,25", "=D2")).products[0]?.price).toBe("");
  expect(parse(text.replace("45,25", "")).products[0]?.price).toBe("");
});

it("refuses malformed or ambiguous files and limits row and column allocation", () => {
  expect(readCatalog("Email,Phone\nA,B")).toBe("format");
  expect(readCatalog("Handle,Title,Title\na,b,c")).toBe("format");
  expect(readCatalog("Handle,Title,SKU\nx,y")).toBe("rows");
  expect(readCatalog('Title,Handle\n"foo,x')).toBe("rows");
  expect(readCatalog("Handle,Title\nx,y\nx,z")).toBe("rows");
  expect(readCatalog("Handle,Title\n" + ", ".repeat(500))).toBe("rows");
  expect(readCatalog("Handle,Title\n" + "bag,Shopper\n".repeat(10001))).toBe("rows");
  expect(readCatalog("ID,Type,Name\n1,variable,Product")).toBe("empty");
});
