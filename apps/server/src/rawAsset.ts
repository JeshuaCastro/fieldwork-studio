// oxlint-disable-next-line effecttsgo/node-builtin-import -- Node runs the TypeScript sources directly, before the server runtime exists.
import * as NodeFS from "node:fs";

declare const __FIELDWORK_SERVER_ASSETS__: Record<string, string> | undefined;

// The CLI and single executable have no source tree. vp pack embeds the same files.
const assets =
  typeof __FIELDWORK_SERVER_ASSETS__ === "undefined" ? undefined : __FIELDWORK_SERVER_ASSETS__;

export function rawAsset(
  path: `${string}.raw.${"html" | "js" | "mjs" | "cjs" | "py"}` | "studio/theme/guide.md",
) {
  if (!assets) return NodeFS.readFileSync(new URL(path, import.meta.url), "utf8");
  const text = assets[path];
  if (text === undefined) throw new Error(`Missing bundled server asset: ${path}`);
  return text;
}

/** The files of every store theme's foundation, by their path in the theme. */
export function rawFoundation(): Record<string, string> {
  const folder = "studio/theme/foundation/";
  if (assets)
    return Object.fromEntries(
      Object.entries(assets).flatMap(([path, text]) =>
        path.startsWith(folder) ? [[path.slice(folder.length), text]] : [],
      ),
    );
  const root = new URL(folder, import.meta.url);
  return Object.fromEntries(
    NodeFS.globSync("*/*", { cwd: root }).map((path) => [
      path.replaceAll("\\", "/"),
      NodeFS.readFileSync(new URL(path.replaceAll("\\", "/"), root), "utf8"),
    ]),
  );
}
