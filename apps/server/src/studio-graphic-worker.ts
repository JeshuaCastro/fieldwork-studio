// oxlint-disable effecttsgo/node-builtin-import -- A plain child process with no Effect runtime: it runs a template somebody else wrote.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

import { initWasm, Resvg } from "@resvg/resvg-wasm";

interface Job {
  readonly template: string | null;
  readonly wasm: string;
  readonly fonts: ReadonlyArray<string>;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Frames before the shot's in point hold the first frame. */
  readonly leadIn: number;
  readonly durationFrames: number;
  readonly fields: Readonly<Record<string, unknown>>;
  /** Draws one picture for each entry instead of every frame. `null` is an empty one. */
  readonly stills?: ReadonlyArray<Readonly<Record<string, unknown>> | null>;
}

interface Plates {
  readonly wasm: string;
  readonly fonts: ReadonlyArray<string>;
  readonly directory: string;
  readonly titles: ReadonlyArray<{ index: number; svg: string }>;
}

const { stdin, stdout } = process;
// Captions and other copy may exceed the OS argument limit. Keep them out of process listings too.
const chunks: Buffer[] = [];
for await (const chunk of stdin) chunks.push(Buffer.from(chunk));
const job: Job | Plates = JSON.parse(Buffer.concat(chunks).toString("utf8"));
await initWasm(NodeFS.readFileSync(job.wasm));
const fontBuffers = job.fonts.map((file) => new Uint8Array(NodeFS.readFileSync(file)));
const font = { fontBuffers, defaultFontFamily: "DM Sans", sansSerifFamily: "DM Sans" };
// The built-in path uses only SVG assembled by Studio. Never load template code with write access.
if ("titles" in job) {
  for (const title of job.titles) {
    const tree = new Resvg(title.svg, { font });
    const image = tree.render();
    const file = NodePath.join(job.directory, String(title.index + 1).padStart(3, "0") + ".png");
    NodeFS.writeFileSync(file, image.asPng(), { flag: "wx" });
    image.free();
    tree.free();
  }
  process.exit(0);
}
// Electron's Node cannot deny the network through its permission flags, so the ways to reach it go.
NodeModule.registerHooks({
  resolve: (specifier, context, next) => {
    if (NodeModule.isBuiltin(specifier))
      throw new Error("A template cannot use " + specifier + ".");
    return next(specifier, context);
  },
});
for (const name of ["fetch", "WebSocket", "EventSource", "process"])
  Reflect.deleteProperty(globalThis, name);
// The console leads back to its sockets, and standard output carries the frames.
const quiet = () => {};
Reflect.set(globalThis, "console", { log: quiet, info: quiet, warn: quiet, error: quiet });
const template = job.template ? await import(NodeURL.pathToFileURL(job.template).href) : null;
if (template && typeof template.render !== "function")
  throw new Error("The template exports no render().");

/** Resvg multiplies each color by its opacity. FFmpeg versions disagree on such input, so undo it. */
function straightAlpha(rgba: Uint8Array): Uint8Array {
  for (let i = 3; i < rgba.length; i += 4) {
    const alpha = rgba[i]!;
    if (alpha === 0 || alpha === 255) continue;
    for (let c = i - 3; c < i; c += 1)
      rgba[c] = Math.min(255, Math.round((rgba[c]! * 255) / alpha));
  }
  return rgba;
}

let previous: string | undefined;
let pixels: Uint8Array = new Uint8Array();
const { stills } = job;
for (let index = 0; index < (stills?.length ?? job.leadIn + job.durationFrames); index += 1) {
  const still = stills?.[index];
  const frame = stills ? 0 : Math.max(0, index - job.leadIn);
  const svg =
    still === null
      ? `<svg xmlns="http://www.w3.org/2000/svg" width="${job.width}" height="${job.height}"/>`
      : typeof still?.svg === "string"
        ? still.svg
        : String(
            template.render({
              frame,
              seconds: frame / job.fps,
              progress: job.durationFrames < 2 ? 1 : frame / (job.durationFrames - 1),
              durationFrames: job.durationFrames,
              fps: job.fps,
              width: job.width,
              height: job.height,
              fields: { ...job.fields, ...still },
            }),
          );
  if (svg !== previous) {
    const tree = new Resvg(svg, {
      fitTo: { mode: "width", value: job.width },
      font,
    });
    const image = tree.render();
    if (image.width !== job.width || image.height !== job.height)
      throw new Error("The template's picture is not the size of the frame.");
    pixels = straightAlpha(image.pixels);
    image.free();
    tree.free();
    previous = svg;
  }
  if (!stdout.write(pixels))
    await new Promise<void>((resolve) => stdout.once("drain", () => resolve()));
}
