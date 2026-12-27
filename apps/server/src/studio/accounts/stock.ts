import { StudioFileChoice, type StudioStockFilter } from "@t3tools/contracts";
import { asObject, type ToolObject } from "@t3tools/shared/studio/toolCatalog";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { refused } from "./channelApi.ts";
import { askApi } from "./remoteApi.ts";

export type StockService = "commons" | "pexels" | "pixabay";
export const STOCK_ENDPOINTS = {
  commons: "https://commons.wikimedia.org/w/api.php",
  pexels: "https://api.pexels.com",
  pixabay: "https://pixabay.com/api",
};
export const stockNames = { commons: "Wikimedia Commons", pexels: "Pexels", pixabay: "Pixabay" };
export const RemoteFile = Schema.Struct({
  ...StudioFileChoice.mapFields(Struct.omit(["pick"])).fields,
  ref: Schema.String,
  name: Schema.String,
  revision: Schema.optionalKey(Schema.String),
  digest: Schema.optionalKey(Schema.String),
});
export type RemoteFile = typeof RemoteFile.Type;
export const StockPage = Schema.Struct({
  files: Schema.Array(RemoteFile),
  next: Schema.optionalKey(Schema.String),
});
export type StockPage = typeof StockPage.Type;
const rows = (value: unknown): readonly ToolObject[] =>
  Array.isArray(value) ? value.map(asObject) : [];
const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
const words = (value: unknown) =>
  typeof value === "string"
    ? value
        .slice(0, 8192)
        .replace(/<[^>]*>/gu, " ")
        .replace(/&(?:nbsp|#160);/gu, " ")
        .replaceAll("&amp;", "&")
        .replaceAll("&quot;", '"')
        .replaceAll("&#39;", "'")
        .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
        .trim()
        .slice(0, 340)
    : "";
const hosts = {
  commons: ["upload.wikimedia.org", "thumb.wikimedia.org"],
  pixabay: ["cdn.pixabay.com", "pixabay.com"],
  pexels: ["images.pexels.com", "videos.pexels.com"],
};
const secure = (source: unknown, origins: readonly string[]) => {
  if (typeof source !== "string" || source.length > 2400) return "";
  const url = URL.parse(source);
  return url &&
    !url.username &&
    !url.password &&
    !url.port &&
    url.protocol === "https:" &&
    origins.includes(url.hostname)
    ? url.href
    : "";
};
export const stockFile = (service: StockService, source: unknown) => secure(source, hosts[service]);
const fileName = (service: StockService, id: number, ext: string) => service + "-" + id + "." + ext;
type Clip = { url: string; width: number; height: number; bytes?: number; thumbnail?: string };
const rendition = (clips: readonly Clip[]) => {
  const list = clips
    .filter((r) => r.url && r.width && r.height)
    .toSorted((a, b) => b.width * b.height - a.width * a.height);
  const best = list.find((r) => Math.max(r.width, r.height) <= 1920) ?? list.at(-1);
  const preview = list.toReversed().find((r) => Math.max(r.width, r.height) >= 480) ?? best;
  return { best, preview };
};

function pexels(hit: ToolObject, kind: StudioStockFilter["kind"]): RemoteFile | undefined {
  const id = number(hit.id);
  const photo = kind === "image";
  const by = words(photo ? hit.photographer : asObject(hit.user).name);
  const page = secure(hit.url, ["www.pexels.com", "pexels.com"]);
  const title = words(hit.alt) || "Pexels " + kind + " " + id;
  if (!id || !by || !page) return;
  const credit = {
    title,
    source: "Pexels",
    by,
    page,
    license: "Pexels License",
    terms: "https://www.pexels.com/license/",
  };
  if (photo) {
    const src = asObject(hit.src);
    const ref = stockFile("pexels", src.original);
    if (!ref) return;
    const ext =
      URL.parse(ref)
        ?.pathname.match(/\.(png|webp|jpe?g)$/iu)?.[1]
        ?.toLowerCase() ?? "jpg";
    return {
      kind,
      title,
      credit,
      ref,
      name: fileName("pexels", id, ext),
      preview: stockFile("pexels", src.medium),
      width: number(hit.width),
      height: number(hit.height),
    };
  }
  const { best, preview } = rendition(
    rows(hit.video_files)
      .filter((v) => v.file_type === "video/mp4")
      .map((v) => ({
        url: stockFile("pexels", v.link),
        width: number(v.width),
        height: number(v.height),
      })),
  );
  if (!best || !preview) return;
  return {
    kind,
    title,
    credit,
    ref: best.url,
    name: fileName("pexels", id, "mp4"),
    width: best.width,
    height: best.height,
    seconds: number(hit.duration),
    sample: preview.url,
    preview: stockFile("pexels", hit.image),
  };
}

function pixabay(hit: ToolObject, kind: StudioStockFilter["kind"]): RemoteFile | undefined {
  const id = number(hit.id);
  const by = words(hit.user);
  const page = secure(hit.pageURL, ["pixabay.com", "www.pixabay.com"]);
  const title = words(hit.tags) || "Pixabay " + kind + " " + id;
  if (!id || !by || !page) return;
  const credit = {
    title,
    source: "Pixabay",
    by,
    page,
    license: "Pixabay Content License",
    terms: "https://pixabay.com/service/license-summary/",
  };
  if (kind === "image") {
    const ref = stockFile("pixabay", hit.largeImageURL);
    if (!ref) return;
    const width = number(hit.imageWidth),
      height = number(hit.imageHeight);
    const factor = 1280 / Math.max(width, height, 1280);
    return {
      kind,
      title,
      credit,
      ref,
      name: fileName("pixabay", id, "jpg"),
      preview: stockFile("pixabay", hit.webformatURL),
      width: Math.round(width * factor),
      height: Math.round(height * factor),
    };
  }
  const { best, preview } = rendition(
    Object.values(asObject(hit.videos))
      .map(asObject)
      .map((v) => ({
        url: stockFile("pixabay", v.url),
        width: number(v.width),
        height: number(v.height),
        bytes: number(v.size),
        thumbnail: stockFile("pixabay", v.thumbnail),
      })),
  );
  if (!best || !preview) return;
  return {
    kind,
    title,
    credit,
    ref: best.url,
    name: fileName("pixabay", id, "mp4"),
    width: best.width,
    height: best.height,
    seconds: number(hit.duration),
    sample: preview.url,
    preview: preview.thumbnail ?? "",
    ...(best.bytes ? { bytes: best.bytes } : {}),
  };
}
function commons(hit: ToolObject, kind: StudioStockFilter["kind"]): RemoteFile | undefined {
  const id = number(hit.pageid);
  const info = rows(kind === "image" ? hit.imageinfo : hit.videoinfo)[0];
  if (!id || !info) return;
  const name = words(hit.title).replace(/^File:/u, "");
  const page = secure(info.descriptionurl, ["commons.wikimedia.org"]);
  const fields = asObject(info.extmetadata);
  const meta = (key: string) => words(asObject(fields[key]).value);
  const license = meta("LicenseShortName");
  const terms =
    secure(meta("LicenseUrl"), [
      "creativecommons.org",
      "www.creativecommons.org",
      "commons.wikimedia.org",
    ]) || page;
  const by = meta("Artist") || meta("Credit");
  if (!name || !page || !license) return;
  const credit = { title: name, source: "Wikimedia Commons", by, page, license, terms };
  const preview = stockFile("commons", info.thumburl);
  const title = name.replace(/\.[\w]+$/u, "");
  if (kind === "image") {
    const ref = stockFile("commons", info.url);
    const ext =
      info.mime === "image/jpeg"
        ? "jpg"
        : info.mime === "image/png"
          ? "png"
          : info.mime === "image/webp"
            ? "webp"
            : null;
    if (!ref || !ext) return;
    return {
      kind,
      title,
      credit,
      ref,
      name: fileName("commons", id, ext),
      preview,
      width: number(info.width),
      height: number(info.height),
      bytes: number(info.size),
    };
  }
  const renditions = rows(info.derivatives)
    .filter((v) => words(v.type).startsWith("video/webm"))
    .map((v) => ({
      url: stockFile("commons", v.src),
      width: number(v.width),
      height: number(v.height),
    }));
  const { best, preview: sample } = rendition(
    info.mime === "video/webm"
      ? [
          {
            url: stockFile("commons", info.url),
            width: number(info.width),
            height: number(info.height),
            bytes: number(info.size),
          },
          ...renditions,
        ]
      : renditions,
  );
  if (!best || !sample) return;
  return {
    kind,
    title,
    credit,
    ref: best.url,
    name: fileName("commons", id, "webm"),
    preview,
    width: best.width,
    height: best.height,
    seconds: number(info.duration),
    sample: sample.url,
    ...(best.bytes ? { bytes: best.bytes } : {}),
  };
}

const PAGE = 12;
function searchRequest(
  service: StockService,
  base: string,
  key: string,
  { term, kind, shape }: StudioStockFilter,
  page: number,
  agent: string,
  compact = false,
) {
  const video = kind === "video";
  if (service === "commons") {
    const prefix = video ? "vi" : "ii";
    return HttpClientRequest.get(base, {
      urlParams: {
        action: "query",
        format: "json",
        formatversion: "2",
        generator: "search",
        gsrnamespace: "6",
        gsrsearch: term + (video ? " filetype:video" : " filetype:bitmap"),
        gsrlimit: String(compact ? PAGE / 2 : PAGE),
        gsroffset: String(page),
        prop: video ? "videoinfo" : "imageinfo",
        [prefix + "prop"]: "url|size|mime|extmetadata" + (video ? "|derivatives" : ""),
        [prefix + "urlwidth"]: "420",
        [prefix + "extmetadatafilter"]: "Artist|Credit|LicenseShortName|LicenseUrl",
      },
      headers: { "user-agent": agent },
    });
  }
  if (service === "pexels") {
    return HttpClientRequest.get(base + (video ? "/videos/search" : "/v1/search"), {
      urlParams: {
        query: term,
        page: String(page),
        per_page: String(PAGE),
        ...(shape === "any" ? {} : { orientation: shape }),
      },
      headers: { authorization: key },
    });
  }
  return HttpClientRequest.get(base + (video ? "/videos/" : "/"), {
    urlParams: {
      key,
      q: term,
      page: String(page),
      per_page: String(PAGE),
      safesearch: "true",
      ...(video
        ? { video_type: "film" }
        : {
            image_type: "photo",
            orientation:
              shape === "portrait" ? "vertical" : shape === "landscape" ? "horizontal" : "all",
          }),
    },
  });
}

export const searchStock = Effect.fn("Studio.searchStock")(function* (
  service: StockService,
  base: string,
  key: string,
  filter: StudioStockFilter,
  offset: string | undefined,
  agent: string,
) {
  const page = Number(offset ?? (service === "commons" ? 0 : 1));
  const label = stockNames[service];
  const search = (compact: boolean) =>
    askApi(label, searchRequest(service, base, key, filter, page, agent, compact), 30);
  let result = yield* search(false);
  // Commons may reject a query before running it. Retry it once with a smaller page.
  // An actual rate limit or other HTTP failure never triggers another request.
  if (
    service === "commons" &&
    result.status === 200 &&
    asObject(asObject(result.body).error).code === "cirrussearch-too-busy-error"
  ) {
    yield* Effect.sleep("1200 millis");
    result = yield* search(true);
  }
  const { status, body } = result;
  const reply = asObject(body);
  if (status === 429 || reply.error)
    return yield* refused(label + " is busy. Wait a moment before searching again.");
  if (service !== "commons" && (status === 401 || status === 403 || status === 400))
    return yield* new ProviderError({
      reason: "signed_out",
      message: "Check your " + label + " key in Connections.",
    });
  if (status !== 200) return yield* refused(label + " could not search right now.");
  const found =
    service === "commons"
      ? (asObject(reply.query).pages ?? [])
      : service === "pixabay"
        ? reply.hits
        : filter.kind === "image"
          ? reply.photos
          : reply.videos;
  if (!Array.isArray(found)) return yield* refused(label + " did not return media.");
  const items = rows(found).slice(0, PAGE);
  const parse = { commons, pexels, pixabay }[service];
  const files = (
    service === "commons" ? items.toSorted((a, b) => number(a.index) - number(b.index)) : items
  ).flatMap((hit) => {
    const item = parse(hit, filter.kind);
    if (!item || !item.width || !item.height) return [];
    const shape =
      item.width === item.height ? "square" : item.width > item.height ? "landscape" : "portrait";
    return filter.shape === "any" || filter.shape === shape ? [item] : [];
  });
  const next =
    service === "commons"
      ? number(asObject(reply.continue).gsroffset)
      : page * PAGE < number(service === "pexels" ? reply.total_results : reply.totalHits) ||
          (service === "pexels" && reply.next_page)
        ? page + 1
        : 0;
  return { files, ...(next > page ? { next: String(next) } : {}) } satisfies StockPage;
});
