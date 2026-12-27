import * as NodeModule from "node:module";
import {
  StudioComponent,
  StudioError,
  type StudioCampaignView,
  type StudioDraft,
  type StudioNode,
  type StudioShot,
  type StudioVersion,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveInput } from "@t3tools/shared/studio/graph";
import { captionArt, titleArt } from "@t3tools/shared/studio/titles";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { rawAsset } from "../rawAsset.ts";
import { fitFrame, runFfmpeg } from "./ffmpeg.ts";
import { findStudioMedia, studioPaths } from "./mediaFiles.ts";

const Manifest = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  version: Schema.String,
  fields: StudioComponent.fields.fields,
});
type Manifest = typeof Manifest.Type;
const ManifestFile = Schema.fromJsonString(Manifest, { space: 2 });
const readManifest = Schema.decodeUnknownEffect(ManifestFile);
const writeManifest = Schema.encodeEffect(ManifestFile);
const encodeJob = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const isStudioError = Schema.is(StudioError);

const text = (id: string, label: string, value: string) => ({
  id,
  label,
  kind: "text" as const,
  choices: [],
  default: value,
});
const color = (id: string, label: string, value: string) => ({
  ...text(id, label, value),
  kind: "color" as const,
});

const STARTERS: Readonly<Record<string, { manifest: Manifest; source: () => string }>> = {
  "title-card": {
    manifest: {
      name: "Title card",
      description: "A headline and a line under it, over a color or footage.",
      version: "1",
      fields: [
        text("headline", "Headline", "Made for the ridge"),
        text("detail", "Second line", ""),
        color("color", "Text", "#ffffff"),
        color("background", "Background", "#101214"),
        { id: "dim", label: "Background strength", kind: "number", choices: [], default: 100 },
      ],
    },
    source: () => rawAsset("studio/templates/title-card.raw.mjs"),
  },
  "lower-third": {
    manifest: {
      name: "Lower third",
      description: "An offer or product name over footage.",
      version: "1",
      fields: [
        text("line", "Line", "Altitude shell"),
        text("detail", "Detail", "$180"),
        color("color", "Text", "#ffffff"),
        {
          id: "position",
          label: "Position",
          kind: "choice",
          choices: ["Lower", "Higher"],
          default: "Lower",
        },
      ],
    },
    source: () => rawAsset("studio/templates/lower-third.raw.mjs"),
  },
  captions: {
    manifest: {
      name: "Captions",
      description: "The campaign's captions, on screen in every video made from the board.",
      version: "1",
      fields: [
        text("text", "Text", "Hear that? Still ice."),
        color("color", "Text color", "#ffffff"),
        color("outline", "Outline", "#000000"),
        {
          id: "position",
          label: "Position",
          kind: "choice",
          choices: ["Lower", "Middle"],
          default: "Lower",
        },
      ],
    },
    source: () => rawAsset("studio/templates/captions.raw.mjs"),
  },
};

/** Pictures piped into FFmpeg, and the frame each one appears on. */
export interface CaptionTrack {
  readonly draw: ChildProcess.Command;
  readonly starts: ReadonlyArray<number>;
}

/** What is on screen from each frame, with nothing between captions. Overlaps go to the earlier one. */
type Still = { text: string; svg?: string };
const stillsOf = (
  captions: StudioDraft["captions"],
  total: number,
  format: StudioVersion["format"],
) => {
  const track: Array<{ at: number; still: Still | null }> = [];
  let free = 0;
  for (const caption of captions.toSorted((a, b) => a.startFrame - b.startFrame)) {
    const at = Math.max(free, caption.startFrame);
    const end = Math.min(total, caption.endFrame);
    if (end <= at || caption.text.trim() === "") continue;
    if (at > free) track.push({ at: free, still: null });
    track.push({
      at,
      still: {
        text: caption.text,
        ...(caption.appearance ? { svg: captionArt(format, caption).svg } : {}),
      },
    });
    free = end;
  }
  if (track.length > 0 && free < total) track.push({ at: free, still: null });
  return track;
};

export interface RenderedGraphic {
  readonly file: string;
  readonly component: { id: string; version: string; fields: StudioNode["fields"] };
  readonly sourceAssetIds: ReadonlyArray<string>;
}

/**
 * Graphics drawn by code. A template is a folder with a `component.json` and a `render.mjs`, so an
 * agent can write one and every campaign can use it. Its code runs in a child process that can read
 * its own folder and reach nothing else.
 */
export const makeGraphics = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths();
  const digest = yield* Digest.Digest;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const executable = yield* HostProcess.ExecutablePath;
  const single = yield* HostProcess.IsExecutable;
  const platform = yield* HostProcess.Platform;
  const context = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();

  const seed = Effect.gen(function* () {
    // Deleting a starter template is a choice, so they are only written once.
    if (yield* fs.exists(paths.components)) return;
    for (const [id, starter] of Object.entries(STARTERS)) {
      const folder = path.join(paths.components, id);
      yield* fs.makeDirectory(folder, { recursive: true, mode: 0o700 });
      yield* fs.writeFileString(
        path.join(folder, "component.json"),
        yield* writeManifest(starter.manifest),
      );
      yield* fs.writeFileString(path.join(folder, "render.mjs"), starter.source());
    }
  }).pipe(Effect.ignore);

  const read = Effect.fn("Studio.readTemplate")(function* (id: string) {
    const folder = path.join(paths.components, id);
    const manifest = yield* fs.readFileString(path.join(folder, "component.json"));
    const code = yield* fs.readFile(path.join(folder, "render.mjs"));
    const hash = yield* digest.digestHex(
      Digest.sha256,
      Buffer.concat([new TextEncoder().encode(manifest), code]),
    );
    const data = yield* readManifest(manifest);
    // The hash is part of the version, so a take still says which code drew it after an edit.
    return { ...data, version: data.version + "+" + hash.slice(0, 8), id, path: folder };
  });
  const list = Effect.fn("Studio.templates")(function* () {
    yield* seed;
    const names = yield* fs
      .readDirectory(paths.components)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    return yield* Effect.forEach(
      names.filter((name) => /^[a-z0-9][a-z0-9-]*$/u.test(name)).toSorted(),
      (id) =>
        read(id).pipe(
          Effect.map((data): StudioComponent => ({ ...data, error: null })),
          Effect.orElseSucceed((): StudioComponent => ({
            id,
            name: id,
            description: "",
            version: "",
            path: path.join(paths.components, id),
            fields: [],
            error: "Its component.json or render.mjs is missing or cannot be read.",
          })),
        ),
    );
  });

  // resvg-wasm has no access to the browser's font fallback. Only give the child access
  // to specific local fonts, and avoid loading a large CJK font for every Latin title.
  const fallbackFonts = Effect.fnUntraced(function* (copy: string) {
    if (!/[^\u0000-\u024F\u1E00-\u1EFF\u2000-\u206F€]/u.test(copy)) return [];
    const eastAsian =
      /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}\p{Script=Hangul}\u3000-\u303F\uFF01-\uFF60]/u.test(
        copy,
      );
    const files: string[] = [];
    if (platform === "darwin") {
      const folder = "/System/Library/Fonts/Supplemental/";
      if (eastAsian || /[^\u0000-\u06FF\u1E00-\u1EFF\u2000-\u206F€]/u.test(copy))
        files.push(folder + "Arial Unicode.ttf");
      files.push(folder + "Arial Bold.ttf");
    } else if (platform === "win32") {
      const folder = path.join(
        (yield* HostProcess.Environment).SystemRoot ?? "C:\\Windows",
        "Fonts",
      );
      files.push(path.join(folder, "arialbd.ttf"), path.join(folder, "seguisym.ttf"));
      if (eastAsian) {
        if (/\p{Script=Hangul}/u.test(copy)) files.push(path.join(folder, "malgun.ttf"));
        if (/[\p{Script=Katakana}\p{Script=Hiragana}]/u.test(copy))
          files.push(path.join(folder, "YuGothM.ttc"));
        files.push(path.join(folder, "msyh.ttc"));
      }
    } else {
      files.push("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf");
      if (eastAsian) files.push("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc");
    }
    return yield* Effect.filter(files, (name) =>
      fs.exists(name).pipe(Effect.orElseSucceed(() => false)),
    );
  });

  /** The child process that draws a template and writes raw frames. */
  const launch = Effect.fn("Studio.graphicWorker")(function* (
    job:
      | {
          template: string | null;
          fields: StudioNode["fields"];
          stills?: ReadonlyArray<Still | null>;
        }
      | { directory: string; titles: readonly { index: number; svg: string }[] },
  ) {
    const { resolve } = NodeModule.createRequire(import.meta.url);
    const fromSource = import.meta.url.endsWith(".ts");
    const worker = yield* path.fromFileUrl(
      new URL(
        fromSource ? "../studio-graphic-worker.ts" : "./studio-graphic-worker.mjs",
        import.meta.url,
      ),
    );
    const wasm = resolve("@resvg/resvg-wasm/index_bg.wasm");
    const starterFonts = [
      "400Regular/DMSans_400Regular.ttf",
      "500Medium/DMSans_500Medium.ttf",
      "700Bold/DMSans_700Bold.ttf",
    ].map((name) => resolve("@expo-google-fonts/dm-sans/" + name));
    const brandFolder = path.join(paths.components, "fonts");
    const brandFonts = (yield* fs
      .readDirectory(brandFolder)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => [])))
      .filter((name) => /\.(ttf|otf)$/iu.test(name))
      .map((name) => path.join(brandFolder, name));
    const copy =
      "titles" in job
        ? job.titles.map((item) => item.svg).join("")
        : Object.values(job.fields).join("") +
          (job.stills?.map((item) => item?.text).join("") ?? "");
    const fonts = [...starterFonts, ...brandFonts, ...(yield* fallbackFonts(copy))];
    const input = yield* encodeJob({ ...job, wasm, fonts });
    const readable = [
      ...("template" in job && job.template ? [path.dirname(job.template)] : []),
      worker,
      path.dirname(path.dirname(worker)),
      path.dirname(yield* fs.realPath(wasm)),
      ...fonts,
      // In the desktop app those paths sit in one archive, and Electron opens the archive itself.
    ].flatMap((file) => {
      const archive = /^.*?\.asar(?=[\\/])/u.exec(file)?.[0];
      return archive === undefined ? [file] : [archive, archive + path.sep + "*"];
    });
    return ChildProcess.make(
      executable,
      [
        "--permission",
        ...readable.map((file) => "--allow-fs-read=" + file),
        ...("directory" in job ? ["--allow-fs-write=" + job.directory] : []),
        "--disable-warning=ExperimentalWarning",
        ...(fromSource ? ["--experimental-strip-types"] : []),
        worker,
      ],
      // Nothing of the server's environment belongs in somebody's template.
      {
        stdin: Stream.make(new TextEncoder().encode(input)),
        env: { ELECTRON_RUN_AS_NODE: "1" },
        extendEnv: false,
      },
    );
  });

  const painter = Effect.fn("Studio.painter")(function* (
    component: StudioComponent | null,
    picture: {
      readonly width: number;
      readonly height: number;
      readonly fps: number;
      readonly leadIn: number;
      readonly durationFrames: number;
      readonly fields: StudioNode["fields"];
      readonly stills?: ReadonlyArray<Still | null>;
    },
  ) {
    const folder = component ? yield* fs.realPath(component.path) : null;
    const data = {
      ...picture,
      template: folder ? path.join(folder, "render.mjs") : null,
      fields: {
        ...Object.fromEntries((component?.fields ?? []).map((field) => [field.id, field.default])),
        ...picture.fields,
      },
    };
    return yield* launch(data);
  });

  const titles = Effect.fn("Studio.drawTitles")(
    function* (dir: string, version: StudioVersion) {
      const files = new Map<number, string>();
      const overlays = version.clips.flatMap((item, index) =>
        item.overlay ? [{ index, svg: titleArt(version.format, item.overlay).svg }] : [],
      );
      if (!overlays.length) return files;
      if (single) return yield* Effect.fail("No graphics worker");
      const folder = path.join(dir, "Titles");
      yield* fs.makeDirectory(folder);
      const command = yield* launch({ directory: yield* fs.realPath(folder), titles: overlays });
      const proc = yield* spawner.spawn(command);
      yield* Stream.runDrain(proc.all);
      if (Number(yield* proc.exitCode) !== 0) return yield* Effect.fail("Drawing failed");
      for (const { index } of overlays) {
        const file = "Titles/" + String(index + 1).padStart(3, "0") + ".png";
        if ((yield* fs.stat(path.join(dir, file))).size === 0n)
          return yield* Effect.fail("Empty image");
        files.set(index, file);
      }
      return files;
    },
    Effect.scoped,
    Effect.timeout("2 minutes"),
    Effect.tapError((cause) =>
      Effect.logDebug("Studio title render failed", {
        stage: typeof cause === "string" ? cause : cause._tag,
      }),
    ),
    Effect.mapError(
      (cause) =>
        new StudioError({
          code: "unavailable",
          message:
            typeof cause !== "string" && cause._tag === "TimeoutError"
              ? "The title render took longer than two minutes. Try a smaller frame or fewer titles."
              : "Could not draw the on-screen text. Check the host graphics tools and available space.",
        }),
    ),
  );

  /** Explicit styles don't depend on a user's custom template. Preserve older template-based cuts. */
  const captions = Effect.fn("Studio.captions")(
    function* (c: StudioCampaignView, version: StudioVersion, draft: StudioDraft) {
      const component = c.components.find((item) => item.id === "captions" && item.error === null);
      const cues = component ? draft.captions : draft.captions.filter((cue) => cue.appearance);
      const track = stillsOf(cues, version.durationFrames, version.format);
      if (track.length === 0) return null;
      if (single) {
        if (!cues.some((cue) => cue.appearance)) return null;
        return yield* new StudioError({
          code: "unavailable",
          message: "This build of the server cannot draw styled captions.",
        });
      }
      const { width, height, fps } = version.format;
      const template = track.some((item) => item.still && !item.still.svg) ? component : null;
      const draw = yield* painter(template ?? null, {
        width,
        height,
        fps,
        leadIn: 0,
        durationFrames: version.durationFrames,
        fields: {},
        stills: track.map((item) => item.still),
      });
      return { draw, starts: track.map((item) => item.at) } satisfies CaptionTrack;
    },
    Effect.mapError((error) =>
      isStudioError(error)
        ? error
        : new StudioError({ code: "unavailable", message: "The captions could not be drawn." }),
    ),
  );

  const render = Effect.fn("Studio.renderGraphic")(
    function* <A>(
      c: StudioCampaignView,
      shot: StudioShot,
      node: StudioNode,
      save: (graphic: RenderedGraphic) => Effect.Effect<A, StudioError>,
    ) {
      const fail = (message: string) => new StudioError({ code: "blocked", message });
      if (single) return yield* fail("This build of the server cannot draw templates.");
      const component = c.components.find((item) => item.id === node.componentId);
      if (node.kind !== "graphic" || !component)
        return yield* fail("Choose a template for this step first.");
      if (component.error !== null) return yield* fail(component.error);
      const { width, height, fps } = c.draft.format;
      const total = shot.sourceInFrame + shot.durationFrames;
      if (width % 2 || height % 2 || width > 4096 || height > 4096 || total > fps * 120)
        return yield* fail("Use even frame sizes up to 4096 pixels and shots up to two minutes.");
      let backdrop: ReadonlyArray<string> = [
        "-f",
        "lavfi",
        "-i",
        `color=black:s=${width}x${height}:r=${fps}`,
      ];
      let sourceAssetIds: ReadonlyArray<string> = [];
      if (node.startFrame !== null) {
        const input = resolveInput(shot, node.startFrame, c);
        if (!input.ok) return yield* fail(input.reason);
        const asset = c.assets.find((item) => item.id === input.assetId);
        const media =
          asset === undefined || asset.simulated
            ? null
            : yield* findStudioMedia(asset.id).pipe(Effect.provide(context));
        if (!asset || !media)
          return yield* fail("The footage behind this graphic is not a real file.");
        sourceAssetIds = [asset.id];
        backdrop = [
          "-protocol_whitelist",
          "file",
          ...(asset.kind === "image" ? ["-loop", "1", "-framerate", String(fps)] : []),
          "-i",
          media.path,
        ];
      }
      const draw = yield* painter(component, {
        width,
        height,
        fps,
        leadIn: shot.sourceInFrame,
        durationFrames: shot.durationFrames,
        fields: node.fields,
      });
      yield* fs.makeDirectory(paths.work, { recursive: true });
      const dir = yield* fs.makeTempDirectoryScoped({ directory: paths.work, prefix: "graphic-" });
      const file = path.join(dir, component.id + ".mp4");
      yield* runFfmpeg(
        [
          ...backdrop,
          "-f",
          "rawvideo",
          "-pix_fmt",
          "rgba",
          "-s",
          `${width}x${height}`,
          "-r",
          String(fps),
          "-i",
          "pipe:0",
          "-filter_complex",
          `[0:v:0]${fitFrame(c.draft.format)}[back];[back][1:v]overlay=format=rgb,format=yuv420p[out]`,
          "-map",
          "[out]",
          "-map",
          "0:a?",
          "-r",
          String(fps),
          "-frames:v",
          String(total),
          "-t",
          String(total / fps),
          file,
        ],
        "The template could not be drawn. Check its render.mjs.",
        draw,
      ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
      return yield* save({
        file,
        sourceAssetIds,
        component: { id: component.id, version: component.version, fields: node.fields },
      });
    },
    Effect.scoped,
    Effect.mapError((error) =>
      isStudioError(error)
        ? error
        : new StudioError({ code: "unavailable", message: "The template could not be drawn." }),
    ),
  );
  /** Keep the small licensed typeface beside the editable captions for offline use.
   * The creator's own brand and system fonts never leave the host. */
  const captionFont = Effect.fn("Studio.captionFont")(function* (dir: string) {
    const { resolve } = NodeModule.createRequire(import.meta.url);
    const folder = path.join(dir, "Fonts");
    yield* fs.makeDirectory(folder);
    for (const [input, output] of [
      ["700Bold/DMSans_700Bold.ttf", "DMSans-Bold.ttf"],
      ["LICENSE_FONT", "OFL.txt"],
    ] as const) {
      const font = resolve("@expo-google-fonts/dm-sans/" + input);
      yield* fs.writeFile(path.join(folder, output), yield* fs.readFile(font));
    }
  });
  return { list, render, captions, titles, captionFont };
});
