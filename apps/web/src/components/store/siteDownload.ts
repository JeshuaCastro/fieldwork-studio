import { StudioSite, StudioThemeFile } from "@t3tools/contracts";
import { type SiteFiles, slugOf } from "@t3tools/shared/studio/storefront";
import * as Schema from "effect/Schema";

/** Text as it is, pictures and fonts as bytes. */
export async function downloadTheme(name: string, files: ReadonlyArray<StudioThemeFile>) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const { path, text, base64 } of files)
    if (base64 === undefined) zip.file(path, text ?? "");
    else zip.file(path, base64, { base64: true });
  offer(await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), `${name}.zip`);
}

export async function downloadFiles(
  name: string,
  files: SiteFiles,
  asset?: { name: string; bytes: ArrayBuffer },
) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const [path, text] of Object.entries(files)) zip.file(path, text);
  if (asset) zip.file(asset.name, asset.bytes);
  offer(await zip.generateAsync({ type: "blob", compression: "DEFLATE" }), `${name}.zip`);
}
function offer(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

const MARK = "fieldwork-site";
/** Everything about a site in one file, to keep or to open in another Fieldwork. */
export function saveSite(site: StudioSite, files?: ReadonlyArray<StudioThemeFile>) {
  offer(
    new Blob([JSON.stringify({ [MARK]: 1, site, ...(files ? { files } : {}) }, null, 1)], {
      type: "application/json",
    }),
    `${slugOf(site.name)}.fieldwork.json`,
  );
}

const isSiteFile = Schema.is(
  Schema.Struct({
    [MARK]: Schema.Literal(1),
    site: StudioSite,
    files: Schema.optionalKey(Schema.Array(StudioThemeFile)),
  }),
);
/** Null when this is not a site file. */
export async function readSiteFile(file: File) {
  try {
    const value: unknown = JSON.parse(await file.text());
    if (!isSiteFile(value)) return null;
    const { site, files } = value;
    return { site, ...(files ? { files } : {}) };
  } catch {
    return null;
  }
}
