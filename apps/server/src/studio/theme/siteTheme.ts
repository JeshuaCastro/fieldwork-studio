import {
  StudioError,
  type StudioShopItem,
  type StudioSite,
  type StudioThemeFile,
} from "@t3tools/contracts";
import { shopifyBody, slugOf } from "@t3tools/shared/studio/storefront";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { rawAsset, rawFoundation } from "../../rawAsset.ts";
import { result, type StudioStore } from "../StudioStore.ts";
import {
  makeThemeRenderer,
  type PreviewLine,
  type PreviewStore,
  readThemeJson,
  type ThemeProblem,
} from "./renderTheme.ts";
import { productFiles, supportsClips } from "./productPage.ts";
import { changeSection, isThemeMedia, isThemeText, sectionsAt, typeOf } from "./themeFiles.ts";

export const STOREFRONT_ROUTE_PREFIX = "/api/studio/storefront";
const MAX_FILES = 300;
const MAX_MEDIA_BYTES = 4 * 1024 * 1024;

/** A theme ready to leave Fieldwork: text as text, pictures and fonts as bytes. */
export type ThemeBundle = Readonly<Record<string, string | Uint8Array>>;

const fail = (code: StudioError["code"], message: string) => new StudioError({ code, message });
const storage = Effect.mapError(() =>
  fail("internal", "Studio storage is unavailable. Try again."),
);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const cartAnswer = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Struct({ sections: Schema.Record(Schema.String, Schema.String) })),
);
const cartCall = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      items: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            id: Schema.Union([Schema.String, Schema.Number]),
            quantity: Schema.optionalKey(Schema.Number),
          }),
        ),
      ),
      line: Schema.optionalKey(Schema.Number),
      quantity: Schema.optionalKey(Schema.Number),
      sections: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ),
);

/** Runs inside the preview, which cannot reach Fieldwork any other way than by telling it things. */
const PREVIEW_SCRIPT = `<script>(()=>{const say=(m)=>parent!==window&&parent.postMessage({fieldwork:1,...m},"*");let on=false,last;
say({at:document.documentElement.dataset.fieldworkPath});
// A change loads the page again. It should come back where somebody was looking.
addEventListener("scroll",()=>say({y:scrollY}),{passive:true});
const part=(e)=>e.target instanceof Element?e.target.closest(".shopify-section"):null;
addEventListener("message",(e)=>{if(e.source!==parent||!e.data||e.data.fieldwork!==1)return;if(e.data.y)scrollTo({top:e.data.y,behavior:"instant"});if("pick" in e.data){on=e.data.pick;if(last)last.style.outline="";last=null}if(e.data.show)document.getElementById("shopify-section-"+e.data.show)?.scrollIntoView({block:"start"})});
addEventListener("pointermove",(e)=>{if(!on)return;const p=part(e);if(p===last)return;if(last)last.style.outline="";last=p;if(p){p.style.outline="3px solid #4474eb";p.style.outlineOffset="-3px"}});
addEventListener("click",(e)=>{const a=e.target instanceof Element&&e.target.closest("a[href]");if(on){e.preventDefault();e.stopImmediatePropagation();const p=part(e);if(p)say({picked:p.id.replace("shopify-section-","")});return}if(a&&/^https?:/.test(a.getAttribute("href")))e.preventDefault()},true)})()</script>`;

const plain = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const wordsOf = ({ description, points = [] }: StudioShopItem, short: string) =>
  [
    ...(description ?? short)
      .split(/\n{2,}/u)
      .filter((text) => text.trim())
      .map((text) => `<p>${plain(text)}</p>`),
    ...(points.length
      ? [`<ul>${points.map((text) => `<li>${plain(text)}</li>`).join("")}</ul>`]
      : []),
  ].join("");

interface Preview {
  readonly status: number;
  readonly type: string;
  readonly body: string | Uint8Array;
  /** Its address changes whenever it does, so it never has to be asked for twice. */
  readonly lasting?: boolean;
}

/** Themes written for one site: their files, their history through the site, and their preview. */
export const makeSiteTheme = Effect.fn("Studio.makeSiteTheme")(function* ({
  sql,
  requireSite,
  commit,
}: Pick<StudioStore, "sql"> & {
  readonly requireSite: (id: string) => Effect.Effect<StudioSite, StudioError>;
  readonly commit: (
    before: StudioSite,
    after: StudioSite,
    step?: boolean,
  ) => Effect.Effect<StudioSite, StudioError>;
}) {
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  yield* sql`CREATE TABLE IF NOT EXISTS theme_blobs(sha TEXT PRIMARY KEY, body TEXT NOT NULL)`;
  const foundation = rawFoundation();
  /** Content by its hash. It can never be out of date, only unused. */
  const kept = new Map<string, string>();
  const carts = new Map<string, ReadonlyArray<PreviewLine>>();
  const drawn = new Map<string, { readonly site: StudioSite; readonly theme: Theme }>();
  type Theme = Effect.Success<ReturnType<typeof open>>;

  const blob = Effect.fn("Studio.themeBlob")(function* (sha: string) {
    const known = kept.get(sha);
    if (known !== undefined) return known;
    const [row] = yield* sql<{ body: string }>`SELECT body FROM theme_blobs WHERE sha=${sha}`;
    if (!row) return "";
    if (kept.size > 400) kept.clear();
    kept.set(sha, row.body);
    return row.body;
  }, storage);
  const keep = Effect.fn("Studio.keepThemeBlob")(function* (body: string) {
    const sha = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(body));
    yield* sql`INSERT OR IGNORE INTO theme_blobs(sha,body) VALUES(${sha},${body})`;
    return sha;
  }, storage);
  const codeOf = (site: StudioSite) =>
    site.code
      ? Effect.succeed(site.code)
      : Effect.fail(fail("blocked", "Give this site a theme of its own first."));

  const storeOf = (site: StudioSite): PreviewStore => ({
    name: site.name,
    currency: site.pages.find((page) => page.product)?.product?.currency ?? "USD",
    products: site.pages.flatMap((page) =>
      page.product
        ? [{ ...page.product, description: wordsOf(page.product, page.description) }]
        : [],
    ),
    pages: [
      ...site.pages.flatMap((page) =>
        page.kind === "page"
          ? [{ handle: page.handle, title: page.title, html: shopifyBody(site, page) }]
          : [],
      ),
      { handle: "contact", title: "Contact", html: "" },
    ],
  });
  /** The foundation with the site's own files over it. */
  const open = Effect.fn("Studio.openTheme")(function* (site: StudioSite) {
    const code = yield* codeOf(site);
    const files: Record<string, string> = { ...foundation };
    const media = new Set<string>();
    for (const [path, sha] of Object.entries(code.files))
      if (isThemeText(path)) files[path] = yield* blob(sha);
      else media.add(path);
    Object.assign(files, productFiles(site, files));
    const base = `${STOREFRONT_ROUTE_PREFIX}/${code.key}`;
    const versionOf = (file: string) =>
      media.has(file) ? (code.files[file] ?? "").slice(0, 12) : String(site.revision);
    return {
      files,
      media,
      versionOf,
      renderer: makeThemeRenderer({ files, media, base, versionOf }, storeOf(site)),
    };
  });
  const theme = Effect.fn("Studio.siteTheme")(function* (site: StudioSite) {
    const now = drawn.get(site.id);
    if (now?.site.revision === site.revision) return now.theme;
    const next = yield* open(site);
    if (drawn.size > 12) drawn.clear();
    drawn.set(site.id, { site, theme: next });
    return next;
  });
  const bundle = Effect.fn("Studio.themeBundle")(function* (site: StudioSite) {
    const code = yield* codeOf(site);
    const files: Record<string, string | Uint8Array> = { ...(yield* theme(site)).files };
    for (const [path, sha] of Object.entries(code.files)) {
      if (!isThemeText(path)) files[path] = Buffer.from(yield* blob(sha), "base64");
    }
    return files as ThemeBundle;
  });

  const problemsOf = Effect.fn("Studio.themeProblems")(function* (site: StudioSite) {
    const { files, renderer } = yield* theme(site);
    const product = site.pages.find((page) => page.product)?.product;
    const variant = product?.variants[0]?.id.split("/").at(-1);
    const found = new Map<string, ThemeProblem>();
    for (const [file, text] of Object.entries(files))
      if (file.endsWith(".json") && readThemeJson(text) === null)
        found.set(file, { file, message: "This is not valid JSON." });
    const cart = variant ? [{ variant, quantity: 1 }] : [];
    for (const path of [
      "/",
      ...site.pages.flatMap((page) => (page.product ? [`/products/${page.product.handle}`] : [])),
      "/collections/all",
      "/collections",
      "/cart",
      "/search?q=a",
      "/pages/contact",
      "/gone",
    ]) {
      const page = yield* Effect.promise(() => renderer.render({ path, cart }));
      for (const problem of page.problems) found.set(problem.file + problem.message, problem);
    }
    return [...found.values()].slice(0, 40);
  });
  const answer = Effect.fn("Studio.themeAnswer")(function* (site: StudioSite, message: string) {
    return {
      ...result(message, null, site.id, site.revision),
      themeProblems: yield* problemsOf(site),
      previewPath: `${STOREFRONT_ROUTE_PREFIX}/${(yield* codeOf(site)).key}/`,
    };
  });

  /** Saves files over the ones there are, as one step. Null takes a file away. */
  const save = Effect.fn("Studio.writeTheme")(function* (
    site: StudioSite,
    files: ReadonlyArray<StudioThemeFile>,
    message: string,
  ) {
    const code = yield* codeOf(site);
    const next: Record<string, string> = { ...code.files };
    for (const { path, text, base64 } of files) {
      if (text === undefined && base64 === undefined) {
        delete next[path];
        continue;
      }
      if (base64 !== undefined) {
        if (!isThemeMedia(path))
          return yield* fail("invalid", `${path} cannot hold a picture or a font.`);
        if (base64.length * 0.75 > MAX_MEDIA_BYTES)
          return yield* fail("invalid", `${path} is larger than 4 MB. Make it smaller first.`);
        next[path] = yield* keep(base64);
        continue;
      }
      if (!isThemeText(path))
        return yield* fail("invalid", `${path} is not a kind of file a theme has.`);
      if (path === "assets/base.css" || path === "assets/theme.js")
        return yield* fail(
          "invalid",
          `${path} is shared by every store. Put your own styles in assets/brand.css and scripts in a new file.`,
        );
      if (path.endsWith(".json"))
        yield* decodeJson((text ?? "").replace(/^\s*\/\*[\s\S]*?\*\//u, "")).pipe(
          Effect.mapError(() => fail("invalid", `${path} is not valid JSON.`)),
        );
      next[path] = yield* keep(text ?? "");
    }
    if (Object.keys(next).length > MAX_FILES)
      return yield* fail("invalid", "This theme has too many files.");
    return yield* answer(yield* commit(site, { ...site, code: { ...code, files: next } }), message);
  });

  const start = Effect.fn("Studio.startTheme")(function* (
    files: ReadonlyArray<StudioThemeFile> = [],
  ) {
    const code: Record<string, string> = {};
    for (const { path, text, base64 } of files)
      if (base64 !== undefined ? isThemeMedia(path) : isThemeText(path))
        code[path] = yield* keep(base64 ?? text ?? "");
    return { key: yield* random.uuidV4().pipe(storage), files: code };
  });

  return {
    start,
    save,
    answer,
    bundle,
    problemsOf,
    read: Effect.fn("Studio.readTheme")(function* (
      site: StudioSite,
      { paths, everything }: { paths?: ReadonlyArray<string>; everything?: boolean },
    ) {
      const code = yield* codeOf(site);
      const materialized = (yield* theme(site)).files;
      const names = [...new Set([...Object.keys(foundation), ...Object.keys(code.files)])].sort();
      const wanted = everything ? names : paths;
      if (!wanted)
        return yield* Effect.forEach(names, (path) =>
          Effect.gen(function* () {
            const sha = code.files[path];
            const body = materialized[path] ?? (sha === undefined ? "" : yield* blob(sha));
            return {
              path,
              bytes: isThemeText(path) ? body.length : Math.round(body.length * 0.75),
              ...(sha === undefined ? { shared: true } : {}),
            };
          }),
        );
      return yield* Effect.forEach(wanted, (path) =>
        Effect.gen(function* () {
          const sha = code.files[path];
          if (sha === undefined && foundation[path] === undefined)
            return yield* fail("not_found", `There is no ${path} in this theme.`);
          const body = materialized[path] ?? (sha === undefined ? "" : yield* blob(sha));
          const from = sha === undefined ? { shared: true } : {};
          return isThemeText(path)
            ? { path, text: body, ...from }
            : { path, base64: body, ...from };
        }),
      );
    }),
    replace: Effect.fn("Studio.replaceInTheme")(function* (
      site: StudioSite,
      path: string,
      changes: ReadonlyArray<{ readonly find: string; readonly put: string }>,
    ) {
      let text = (yield* theme(site)).files[path];
      if (text === undefined) return yield* fail("not_found", `There is no ${path} in this theme.`);
      for (const { find, put } of changes) {
        const count = find ? text.split(find).length - 1 : 0;
        if (count !== 1)
          return yield* fail(
            "invalid",
            count === 0
              ? `This text is not in ${path}: ${find.slice(0, 80)}`
              : `This text is in ${path} ${count} times. Include more around it: ${find.slice(0, 80)}`,
          );
        text = text.replace(find, () => put);
      }
      return yield* save(site, [{ path, text }], `Changed ${path}`);
    }),
    supportsClips: Effect.fn("Studio.supportsClips")(function* (site: StudioSite) {
      return supportsClips((yield* theme(site)).files);
    }),
    sections: Effect.fn("Studio.themeSections")(function* (site: StudioSite, path: string) {
      return sectionsAt((yield* theme(site)).files, path);
    }),
    section: Effect.fn("Studio.changeThemeSection")(function* (
      site: StudioSite,
      template: string,
      id: string,
      change: Parameters<typeof changeSection>[2],
    ) {
      const text = changeSection((yield* theme(site)).files[template], id, change);
      if (text === null)
        return yield* fail("not_found", "This section is not on the page any more.");
      return yield* save(site, [{ path: template, text }], "Changed the section");
    }),
    guide: () => rawAsset("studio/theme/guide.md"),
    /** Unused content goes with the last site and step that had it. */
    tidy: sql`DELETE FROM theme_blobs WHERE NOT EXISTS (SELECT 1 FROM sites WHERE instr(sites.body, theme_blobs.sha) > 0) AND NOT EXISTS (SELECT 1 FROM site_history WHERE instr(site_history.body, theme_blobs.sha) > 0)`.pipe(
      storage,
    ),
    /** What the preview's address answers, the way the store would. */
    serve: Effect.fn("Studio.serveTheme")(function* (
      key: string,
      path: string,
      post: string | null,
    ): Effect.fn.Return<Preview, StudioError> {
      const [row] = yield* sql<{
        id: string;
      }>`SELECT id FROM sites WHERE json_extract(body,'$.code.key')=${key}`.pipe(storage);
      if (!row) return yield* fail("not_found", "This preview is gone.");
      const site = yield* requireSite(row.id);
      const { files, media, versionOf, renderer } = yield* theme(site);
      const { pathname, searchParams } = new URL(path, "https://store.invalid");
      const cart = carts.get(key) ?? [];
      if (post !== null && /^\/cart\/(?:add|change)\.js$/u.test(pathname)) {
        const call = yield* cartCall(post).pipe(
          Effect.mapError(() => fail("invalid", "The cart could not read this.")),
        );
        const lines = cart.map((line) => ({ ...line }));
        if (pathname === "/cart/add.js")
          for (const { id, quantity = 1 } of call.items ?? []) {
            const line = lines.find(({ variant }) => variant === String(id));
            if (line) line.quantity += quantity;
            else lines.unshift({ variant: String(id), quantity });
          }
        else {
          const line = lines[(call.line ?? 0) - 1];
          if (line) line.quantity = Math.max(0, call.quantity ?? 0);
        }
        const next = lines.filter(({ quantity }) => quantity > 0);
        if (carts.size > 100) carts.clear();
        carts.set(key, next);
        const page = yield* Effect.promise(() => renderer.render({ path: "/", cart: next }));
        const sections: Record<string, string> = {};
        for (const id of (call.sections ?? []).slice(0, 8))
          sections[id] = yield* Effect.promise(() => page.section(id));
        return {
          status: 200,
          type: "application/json",
          body: yield* cartAnswer({ sections }).pipe(storage),
        };
      }
      if (post !== null)
        return {
          status: 200,
          type: "text/html; charset=utf-8",
          body: "<!doctype html><meta name=viewport content='width=device-width'><body style='font:18px/1.5 system-ui;display:grid;min-height:90vh;place-content:center;text-align:center;padding:24px'><p>This works once the theme is in Shopify.<br><a href='javascript:history.back()'>Go back</a>",
        };
      if (pathname.startsWith("/assets/")) {
        const file = pathname.slice(1);
        const type = typeOf(file);
        const text = files[file];
        const lasting = searchParams.has("v");
        if (text !== undefined)
          return {
            status: 200,
            type,
            lasting,
            body: file.endsWith(".css")
              ? text.replace(/url\((["']?)([\w.-]+)\1\)/gu, (whole, _, name: string) =>
                  media.has(`assets/${name}`)
                    ? `url("${name}?v=${versionOf(`assets/${name}`)}")`
                    : whole,
                )
              : text,
          };
        const sha = media.has(file) ? site.code?.files[file] : undefined;
        if (sha === undefined) return yield* fail("not_found", "This file is not in the theme.");
        return { status: 200, type, lasting, body: Buffer.from(yield* blob(sha), "base64") };
      }
      const page = yield* Effect.promise(() => renderer.render({ path, cart }));
      return {
        status: page.type === "404" ? 404 : 200,
        type: "text/html; charset=utf-8",
        body: page.html
          .replace("<html", `<html data-fieldwork-path="${pathname.replace(/[^\w/.-]/gu, "")}"`)
          .replace(/<\/body>/u, () => `${PREVIEW_SCRIPT}</body>`),
      };
    }),
    pictureName: (name: string, extension: string) => `assets/${slugOf(name)}.${extension}`,
  };
});
export type SiteTheme = Effect.Success<ReturnType<typeof makeSiteTheme>>;
