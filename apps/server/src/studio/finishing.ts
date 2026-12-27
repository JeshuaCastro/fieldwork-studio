// oxlint-disable-next-line effecttsgo/node-builtin-import -- The media digest is computed incrementally while copying the stream.
import * as NodeCrypto from "node:crypto";
import { clearanceProblem } from "@t3tools/shared/studio/rights";
import { fileIdOf } from "@t3tools/shared/studio/clientReview";
import {
  StudioError,
  StudioVersion,
  StudioDraft,
  StudioAsset,
  StudioParams,
  type StudioCampaignView,
  type StudioClip,
} from "@t3tools/contracts";
import {
  timecode,
  parseTimecode,
  toEdl,
  toCsv,
  toSrt,
  toWebVtt,
  safeFileName,
  type InterchangeClip,
} from "@t3tools/shared/studio/interchange";
import { timelineOf } from "@t3tools/shared/studio/versions";
import { UNDER_VOICE } from "@t3tools/shared/studio/timeline";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { fitFrame, runFfmpeg } from "./ffmpeg.ts";
import { editorInstructions, makeEditorHandoff } from "./editorHandoff.ts";
import { makeEditorZip } from "./editorZip.ts";
import { makeEditorCheck } from "./editorCheck.ts";
import { hyperframesProject } from "./hyperframes.ts";
import type { CaptionTrack, makeGraphics } from "./graphics.ts";
import { findStudioMedia, studioPaths } from "./mediaFiles.ts";

const isStudioError = Schema.is(StudioError);

/** The raw caption stream has one frame per change. FFmpeg rejects a flat
 * sum of hundreds of terms. A balanced lookup keeps the expression shallow
 * and visits only the branch for the current frame, including blank gaps. */
function captionFrame(starts: readonly number[], from = 0, to = starts.length): string {
  if (to - from <= 1) return String(starts[from] ?? 0);
  const mid = Math.floor((from + to) / 2);
  return `if(lt(N,${mid}),${captionFrame(starts, from, mid)},${captionFrame(starts, mid, to)})`;
}

const Component = Schema.Struct({
  id: Schema.String,
  version: Schema.String,
  fields: StudioParams,
});
const manifest = Schema.encodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      cut: StudioVersion,
      sequence: StudioDraft,
      exclusiveOut: Schema.Boolean,
      media: Schema.Array(Schema.Struct({ name: Schema.String, asset: StudioAsset })),
      graphics: Schema.Array(
        Schema.Struct({ shotId: Schema.String, assetId: Schema.String, component: Component }),
      ),
      warnings: Schema.Array(Schema.String),
    }),
  ),
);

type Graphic = { shotId: string; assetId: string; component: typeof Component.Type };

/** The template, exact version and settings behind each clip that was drawn rather than filmed. */
const graphicsOf = (c: StudioCampaignView, version: StudioVersion): ReadonlyArray<Graphic> =>
  version.clips.flatMap(({ shotId, assetId, takeId }) => {
    const component = c.takes.find((take) => take.id === takeId)?.component;
    return component && assetId !== null ? [{ shotId, assetId, component }] : [];
  });

const changeReport = (c: StudioCampaignView, version: StudioVersion) => {
  const parent = c.versions.find((v) => v.id === version.parentId);
  const nameOf = (shotId: string | null) =>
    version.clips.find((clip) => clip.shotId === shotId)?.name ?? "Cut";
  return [
    version.name + (parent ? " · changed from " + parent.name : " · first cut"),
    ...(version.test ? ["Testing: " + (version.test.hypothesis || version.test.variable)] : []),
    "",
    ...(version.changes.length === 0
      ? ["No recorded changes."]
      : version.changes.map(
          (change) =>
            `${nameOf(change.shotId)} · ${change.field}: ${change.from || "-"} -> ${change.to || "-"}`,
        )),
    "",
    "Flattened into clips, and not editable here: generated images and video, drawn graphics.",
    "",
  ].join("\n");
};

const failed = (cause: unknown) =>
  isStudioError(cause)
    ? cause
    : new StudioError({
        code: "unavailable",
        message: "The video could not be saved. Check the free space on this computer.",
      });
export interface PackageRecord {
  path: string;
  packageSha256?: string;
  packageAssetIds?: readonly string[];
  warnings: readonly string[];
  files: readonly string[];
}

const STEREO = "aresample=48000,aformat=channel_layouts=stereo,apad";

export const makeFinishing = Effect.fn("Studio.makeFinishing")(function* (
  graphics: Effect.Success<typeof makeGraphics>,
) {
  const editors = yield* makeEditorHandoff;
  const transferZip = yield* makeEditorZip;
  const check = yield* makeEditorCheck(editors, transferZip);
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths();
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const ctx = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const resolve = Effect.fn("Studio.resolveOriginal")(function* (
    c: StudioCampaignView,
    id: string | null,
  ) {
    const asset = c.assets.find((a) => a.id === id);
    if (!asset || asset.simulated)
      return yield* new StudioError({
        code: "blocked",
        message: "Replace every placeholder with a real file before rendering or exporting.",
      });
    const media = yield* findStudioMedia(asset.id).pipe(Effect.provide(ctx));
    if (!media)
      return yield* new StudioError({
        code: "not_found",
        message: "A source file is missing from the studio library.",
      });
    return { asset, source: media.path };
  });
  const hashFile = Effect.fn("Studio.hashFile")(function* (file: string) {
    const hash = NodeCrypto.createHash("sha256");
    yield* fs
      .stream(file)
      .pipe(Stream.runForEach((chunk) => Effect.sync(() => void hash.update(chunk))));
    return hash.digest("hex");
  });
  const cover = Effect.fn("Studio.cover")(
    function* <A>(
      c: StudioCampaignView,
      version: StudioVersion,
      assetId: string,
      frame: number,
      save: (file: string) => Effect.Effect<A, StudioError>,
    ) {
      if (assetId !== fileIdOf(version))
        return yield* new StudioError({
          code: "stale",
          message: "The movie has changed. Open it again before choosing a frame.",
        });
      const { asset, source } = yield* resolve(c, assetId);
      const time = frame / version.format.fps;
      if (
        asset.kind !== "video" ||
        !asset.durationSeconds ||
        !Number.isFinite(time) ||
        time < 0 ||
        time >= asset.durationSeconds ||
        frame < 0 ||
        !Number.isInteger(frame)
      )
        return yield* new StudioError({
          code: "invalid",
          message: "Choose a frame inside the finished movie.",
        });
      if ((yield* hashFile(source)) !== asset.sha256)
        return yield* new StudioError({
          code: "stale",
          message: "The movie has changed since import.",
        });
      yield* fs.makeDirectory(paths.work, { recursive: true });
      const dir = yield* fs.makeTempDirectoryScoped({ directory: paths.work, prefix: "cover-" });
      const output = path.join(dir, "cover-" + version.number + "-" + frame + ".png");
      yield* runFfmpeg(
        [
          "-protocol_whitelist",
          "file",
          "-threads",
          "2",
          "-ss",
          String(time),
          "-i",
          source,
          "-map",
          "0:v:0",
          "-an",
          "-map_metadata",
          "-1",
          "-map_chapters",
          "-1",
          "-frames:v",
          "1",
          "-pix_fmt",
          "rgb24",
          output,
        ],
        "Could not save that frame. Check the movie and try another time.",
      ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
      if (!(yield* fs.exists(output)))
        return yield* new StudioError({
          code: "invalid",
          message: "No picture at this time. Try an earlier frame.",
        });
      return yield* save(output);
    },
    Effect.scoped,
    Effect.mapError(failed),
  );
  const render = Effect.fn("Studio.render")(
    function* <A>(
      c: StudioCampaignView,
      version: StudioVersion,
      draft: StudioDraft,
      captions: CaptionTrack | null,
      save: (file: string) => Effect.Effect<A, StudioError>,
    ) {
      if (version.renderAssetId || version.masterAssetId || version.approval === "approved")
        return yield* new StudioError({
          code: "locked",
          message: "Save a new version to replace an existing movie.",
        });
      const { width, height, fps } = version.format;
      if (
        !version.clips.length ||
        width % 2 ||
        height % 2 ||
        width < 16 ||
        height < 16 ||
        width > 4096 ||
        height > 4096 ||
        fps < 1 ||
        fps > 60 ||
        version.durationFrames > fps * 600 ||
        version.clips.length > 100
      )
        return yield* new StudioError({
          code: "invalid",
          message: "Use up to 100 shots, 10 minutes, 60 fps and even dimensions up to 4096 pixels.",
        });
      yield* fs.makeDirectory(paths.work, { recursive: true });
      const dir = yield* fs.makeTempDirectoryScoped({ directory: paths.work, prefix: "rough-" });
      const titles = yield* graphics.titles(dir, version);
      const output = path.join(dir, "cut-" + version.number + ".mp4");
      const args: string[] = [];
      const filters: string[] = [];
      const pairs: string[] = [];
      const voices: string[] = [];
      let spoken = 0;
      for (const [i, clip] of version.clips.entries()) {
        const { source, asset } = yield* resolve(c, clip.assetId);
        const duration = clip.durationFrames / fps;
        if (clip.durationFrames < 1 || clip.sourceInFrame < 0 || asset.sha256 !== clip.sha256)
          return yield* new StudioError({
            code: "stale",
            message: "This video uses a file that is missing or changed.",
          });
        if (
          asset.durationSeconds !== null &&
          asset.durationSeconds + 0.5 / fps < (clip.sourceInFrame + clip.durationFrames) / fps
        )
          return yield* new StudioError({
            code: "invalid",
            message: clip.name + " is shorter than its selected range.",
          });
        args.push("-protocol_whitelist", "file", "-threads", "2");
        if (asset.kind === "image") args.push("-loop", "1", "-framerate", String(fps));
        else args.push("-ss", String(clip.sourceInFrame / fps));
        args.push("-t", String(duration + 1 / fps), "-i", source);
        filters.push(
          "[" +
            i +
            ":v:0]" +
            fitFrame(version.format, clip.crop) +
            ",tpad=stop_mode=clone:stop_duration=1,trim=end_frame=" +
            clip.durationFrames +
            (titles.has(i) ? ",setpts=PTS-STARTPTS[clean" : ",setpts=PTS-STARTPTS[v") +
            i +
            "]",
        );
        const audio =
          asset.hasAudio && clip.gain !== 0
            ? "[" + i + ":a:0]" + STEREO + ",volume=" + (clip.gain ?? 1)
            : "anullsrc=r=48000:cl=stereo";
        const cut = ",atrim=duration=" + duration + ",asetpts=PTS-STARTPTS";
        if (clip.voiceAssetId) {
          const voice = yield* resolve(c, clip.voiceAssetId);
          const input = version.clips.length + spoken;
          voices.push(
            "-protocol_whitelist",
            "file",
            "-ss",
            String((clip.voiceInFrame ?? 0) / fps),
            "-i",
            voice.source,
          );
          spoken += 1;
          filters.push(
            `${audio}${cut},volume=${UNDER_VOICE}[under${i}]`,
            `[${input}:a:0]${STEREO}${cut}[voice${i}]`,
            `[under${i}][voice${i}]amix=inputs=2:duration=first:normalize=0[a${i}]`,
          );
        } else filters.push(audio + cut + "[a" + i + "]");
        pairs.push("[v" + i + "][a" + i + "]");
      }
      filters.push(pairs.join("") + "concat=n=" + pairs.length + ":v=1:a=1[video][audio]");
      args.push(...voices);
      let audio = "[audio]";
      if (draft.audioAssetId) {
        const { source } = yield* resolve(c, draft.audioAssetId);
        args.push("-protocol_whitelist", "file", "-i", source);
        const music = `[${pairs.length + spoken}:a:0]`;
        filters.push(
          draft.audioGain !== undefined
            ? `${music}volume=${draft.audioGain}[bed];[audio][bed]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mixed]`
            : spoken > 0
              ? // Words come first, so the music sits low and nothing is turned down to make room.
                `${music}volume=${UNDER_VOICE}[bed];[audio][bed]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[mixed]`
              : `[audio]${music}amix=inputs=2:duration=first:dropout_transition=0[mixed]`,
        );
        audio = "[mixed]";
      }
      let input = pairs.length + spoken + (draft.audioAssetId ? 1 : 0);
      for (const [index, file] of titles) {
        args.push(
          "-protocol_whitelist",
          "file",
          "-threads",
          "1",
          "-framerate",
          String(fps),
          "-i",
          path.join(dir, file),
        );
        filters.push(
          `[clean${index}][${input}:v:0]overlay=format=rgb:eof_action=repeat,format=yuv420p[v${index}]`,
        );
        input++;
      }
      let picture = "[video]";
      if (captions) {
        const at = captionFrame(captions.starts);
        args.push("-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`);
        args.push("-r", String(fps), "-i", "pipe:0");
        filters.push(
          `[${input}:v:0]setpts='(${at})/(${fps}*TB)'[words]`,
          "[video][words]overlay=format=rgb:eof_action=repeat,format=yuv420p[titled]",
        );
        picture = "[titled]";
      }
      args.push(
        "-filter_complex",
        filters.join(";"),
        "-map",
        picture,
        "-map",
        audio,
        "-r",
        String(fps),
        "-frames:v",
        String(version.durationFrames),
        output,
      );
      yield* runFfmpeg(args, "The video could not be made.", captions?.draw).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      );
      return yield* save(output);
    },
    Effect.scoped,
    Effect.mapError(failed),
  );

  /** The clips' own sound, the voices and the music as separate files, each as long as the cut. */
  const stems = Effect.fn("Studio.stems")(function* (
    folder: string,
    version: StudioVersion,
    media: ReadonlyMap<string, { asset: StudioAsset; source: string }>,
    music: string | null,
  ) {
    const { fps } = version.format;
    const total = version.durationFrames / fps;
    const sound = (input: ReadonlyArray<string>, name: string) =>
      runFfmpeg([...input, path.join(folder, name)], "The sound could not be saved.").pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
      );
    yield* fs.makeDirectory(folder).pipe(Effect.mapError(failed));
    const track = Effect.fnUntraced(function* (
      name: string,
      partOf: (
        clip: StudioClip,
      ) => { readonly source: string; readonly from: number; readonly gain?: number } | null,
    ) {
      const args: string[] = [];
      const filters: string[] = [];
      let inputs = 0;
      for (const [i, clip] of version.clips.entries()) {
        const part = partOf(clip);
        const duration = clip.durationFrames / fps;
        const end = `,atrim=duration=${duration},asetpts=PTS-STARTPTS[s${i}]`;
        if (part) {
          args.push("-protocol_whitelist", "file", "-ss", String(part.from / fps));
          args.push("-t", String(duration), "-i", part.source);
          filters.push(`[${inputs}:a:0]${STEREO},volume=${part.gain ?? 1}${end}`);
          inputs += 1;
        } else filters.push("anullsrc=r=48000:cl=stereo" + end);
      }
      if (inputs === 0) return;
      const joined = version.clips.map((_, i) => `[s${i}]`).join("");
      filters.push(`${joined}concat=n=${version.clips.length}:v=0:a=1[out]`);
      yield* sound([...args, "-filter_complex", filters.join(";"), "-map", "[out]"], name);
    });
    yield* track("clips.wav", (clip) => {
      const file = clip.assetId === null ? undefined : media.get(clip.assetId);
      return file?.asset.hasAudio && clip.gain !== 0
        ? {
            source: file.source,
            from: clip.sourceInFrame,
            gain: (clip.gain ?? 1) * (clip.voiceAssetId ? UNDER_VOICE : 1),
          }
        : null;
    });
    yield* track("voice.wav", (clip) => {
      const file = clip.voiceAssetId ? media.get(clip.voiceAssetId) : undefined;
      return file ? { source: file.source, from: clip.voiceInFrame ?? 0 } : null;
    });
    if (music !== null)
      yield* sound(
        [
          "-protocol_whitelist",
          "file",
          "-i",
          music,
          "-filter_complex",
          `[0:a:0]aresample=48000,apad,atrim=duration=${total},volume=${version.audioGain ?? (version.clips.some((clip) => clip.voiceAssetId) ? UNDER_VOICE : 1)}[out]`,
          "-map",
          "[out]",
        ],
        "music.wav",
      );
  });

  const bundle = Effect.fn("Studio.export")(function* <A>(
    c: StudioCampaignView,
    version: StudioVersion,
    draft: StudioDraft,
    options: Parameters<typeof editorInstructions>[0],
    save: (record: PackageRecord, motionFile?: string) => Effect.Effect<A, StudioError>,
  ) {
    const { fps, width, height } = version.format;
    if (
      !version.clips.length ||
      version.clips.length > 100 ||
      fps < 1 ||
      fps > 60 ||
      version.durationFrames > 600 * fps ||
      [width, height].some((n) => n < 16 || n > 4096 || n % 2 !== 0) ||
      version.clips.some((clip) => clip.sourceInFrame < 0 || clip.durationFrames < 1) ||
      version.durationFrames !== version.clips.reduce((sum, clip) => sum + clip.durationFrames, 0)
    )
      return yield* new StudioError({
        code: "invalid",
        message: "Use up to 100 clips, 10 minutes, 60 fps and even dimensions up to 4096 pixels.",
      });
    yield* fs.makeDirectory(paths.exports, { recursive: true, mode: 0o700 });
    const dir = yield* fs.makeTempDirectory({
      directory: paths.exports,
      prefix: "cut-" + version.number + "-",
    });
    return yield* Effect.gen(function* () {
      const mediaFolder = path.join(dir, "Media");
      yield* fs.makeDirectory(mediaFolder);
      const used = new Set<string>();
      const media = new Map<string, { asset: StudioAsset; name: string; source: string }>();
      const now = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
      const verified = new Map<string, string>();
      const transfer = Effect.fnUntraced(function* (
        source: string,
        dest: string,
        asset: StudioAsset,
      ) {
        yield* fs.copyFile(source, dest);
        const digest = yield* hashFile(dest);
        if (digest !== asset.sha256)
          return yield* new StudioError({
            code: "stale",
            message:
              asset.name + " has changed since import. Import the file again before exporting.",
          });
        verified.set(dest, digest);
      });
      const copy = Effect.fn("Studio.exportMedia")(function* (id: string | null) {
        const existing = id ? media.get(id) : undefined;
        if (existing) return existing;
        const { source, asset } = yield* resolve(c, id);
        const issue = clearanceProblem(asset, c.assets, now);
        if (issue) return yield* new StudioError({ code: "blocked", message: issue });
        const ext = path.extname(source);
        const name = safeFileName(path.basename(source, ext), ext, used);
        const dest = path.join(mediaFolder, name);
        yield* transfer(source, dest, asset);
        const copied = { name, asset, source: dest };
        media.set(asset.id, copied);
        return copied;
      });
      const holds = new Map<number, string>();
      /** A still as a clip of its length, because an edit list only cuts movies. */
      const hold = Effect.fn("Studio.exportStill")(function* (source: string, clip: StudioClip) {
        const name = safeFileName(clip.name, ".mp4", used);
        const frames = clip.durationFrames;
        yield* runFfmpeg(
          [
            "-protocol_whitelist",
            "file",
            "-loop",
            "1",
            "-framerate",
            String(fps),
            "-i",
            source,
            "-vf",
            fitFrame(version.format, clip.crop),
            "-frames:v",
            String(frames),
            path.join(mediaFolder, name),
          ],
          "A picture could not be made into a clip.",
          undefined,
          fps,
        ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
        return name;
      });
      const warnings: string[] = [];
      /** Things the editor should know that do not stop a conform. */
      const notes: string[] = [];
      const edl: InterchangeClip[] = [];
      const sources: { name: string; still: boolean }[] = [];
      const rows: Array<Array<string | number>> = [];
      for (const [index, clip] of timelineOf(version.clips).entries()) {
        const { asset, source, name: original } = yield* copy(clip.assetId);
        const start = asset.startTimecode === null ? 0 : parseTimecode(asset.startTimecode, fps);
        const [numerator, denominator] = asset.frameRate?.split("/").map(Number) ?? [];
        const reel = "FW" + String(index + 1).padStart(6, "0");
        if (asset.sha256 !== clip.sha256)
          return yield* new StudioError({
            code: "stale",
            message: "A source has changed since this video was saved.",
          });
        const still = asset.kind === "image";
        sources.push({ name: original, still });
        const name = still ? yield* hold(source, clip) : original;
        if (still) holds.set(index, path.join(mediaFolder, name));
        if (still)
          edl.push({
            fileName: name,
            name: clip.name,
            reel,
            sourceStartFrame: 0,
            sourceInFrame: 0,
            durationFrames: clip.durationFrames,
          });
        else if (
          start === null ||
          asset.startTimecode?.includes(";") ||
          asset.variableFrameRate ||
          !numerator ||
          !denominator ||
          numerator / denominator !== fps ||
          asset.kind !== "video" ||
          asset.durationSeconds === null ||
          Math.round(asset.durationSeconds * fps) < clip.sourceInFrame + clip.durationFrames
        ) {
          const warning =
            clip.name + " needs manual conform. Check source timecode, rate and duration.";
          if (!warnings.includes(warning)) warnings.push(warning);
        } else
          edl.push({
            fileName: name,
            name: clip.name,
            reel,
            sourceStartFrame: start,
            sourceInFrame: clip.sourceInFrame,
            durationFrames: clip.durationFrames,
          });
        rows.push([
          reel,
          name,
          clip.shotId,
          clip.sourceInFrame,
          clip.sourceInFrame + clip.durationFrames,
          clip.startFrame,
          clip.startFrame + clip.durationFrames,
          timecode(clip.startFrame, fps),
          asset.sha256,
        ]);
      }
      for (const clip of version.clips) if (clip.voiceAssetId) yield* copy(clip.voiceAssetId);
      const music = draft.audioAssetId === null ? null : yield* copy(draft.audioAssetId);
      const place = Effect.fn("Studio.exportMovie")(function* (id: string | null, name: string) {
        if (id === null) return;
        const { source, asset } = yield* resolve(c, id);
        const issue = clearanceProblem(asset, c.assets, now);
        if (issue) return yield* new StudioError({ code: "blocked", message: issue });
        const file = name + path.extname(source);
        yield* transfer(source, path.join(dir, file), asset);
        return asset.hasAudio ? file : null;
      });
      const mix = yield* place(version.renderAssetId, "Reference");
      yield* place(version.masterAssetId, "Returned master");
      if (version.renderAssetId === null)
        notes.push("No reference movie. Make the video first if the editor needs one.");
      yield* stems(path.join(dir, "Audio"), version, media, music?.source ?? null);
      const write = (name: string, body: string) => fs.writeFileString(path.join(dir, name), body);
      const audioFiles = (yield* fs.readDirectory(path.join(dir, "Audio"))).toSorted();
      const titles = yield* graphics.titles(dir, version);
      if (draft.captions.length) yield* graphics.captionFont(dir);
      const handoff = yield* editors.handoff(
        dir,
        version,
        options,
        media,
        holds,
        audioFiles,
        draft.captions,
        titles,
      );
      notes.push(...handoff.notes);
      if (sources.length)
        yield* write(
          "index.html",
          hyperframesProject(handoff.project, { clips: version.clips, sources, mix: mix ?? null }),
        );
      if (version.shotMapping === "unverified")
        warnings.push(
          "Returned master timing is unverified. The cut sheet describes the studio sequence.",
        );
      if (!warnings.length && edl.length <= 999)
        yield* write("sequence.edl", toEdl(version.name, edl, fps, 0));
      if (draft.captions.length) {
        yield* write("captions.srt", toSrt(draft.captions, fps));
        yield* write("captions.vtt", toWebVtt(draft.captions, fps));
      }
      if (options.transfer && !(yield* transferZip(dir, handoff.project, options))) {
        notes.push(
          "Could not create Editor.zip. The export folder is intact. Check available space and the host zip utility (tar.exe on Windows).",
        );
      }
      yield* write(
        "cuts.csv",
        toCsv(
          [
            "Reel",
            "Source",
            "Shot",
            "Source in",
            "Source out (exclusive)",
            "Timeline in",
            "Timeline out (exclusive)",
            "Timeline TC",
            "SHA-256",
          ],
          rows,
        ),
      );
      yield* write(
        "manifest.json",
        yield* manifest({
          cut: { ...version, exports: [] },
          sequence: draft,
          exclusiveOut: true,
          media: [...media.values()].map(({ name, asset }) => ({ name, asset })),
          graphics: graphicsOf(c, version),
          warnings,
        }),
      );
      yield* write(
        "README.txt",
        [
          "Fieldwork · " + version.name,
          "Frame rate " + fps + " fps. Out points are exclusive. Relink originals from Media.",
          ...editorInstructions(options),
          "",
          "Graphics made on the board are baked into their clips. manifest.json lists each template and its settings.",
          ...(sources.length
            ? [
                "The Studio timeline uses editable caption text with basic styling. Check source codec support, framing and audio against the reference.",
                mix
                  ? "Sound uses the reference mix."
                  : "Sound uses any available stems. Check levels and voice ducking.",
              ]
            : []),
          ...warnings,
          ...notes,
        ].join("\n"),
      );
      yield* write("changes.txt", changeReport(c, version));
      const files = (yield* fs.readDirectory(dir, { recursive: true })).toSorted();
      let packageSha256: string | undefined;
      const sums = yield* Effect.forEach(files, (name) =>
        Effect.gen(function* () {
          const file = path.join(dir, name);
          if ((yield* fs.stat(file)).type !== "File") return null;
          const digest = verified.get(file) ?? (yield* hashFile(file));
          if (name === "Editor.zip") packageSha256 = digest;
          return digest + "  " + name;
        }),
      );
      yield* write("SHA256SUMS", sums.filter((line) => line !== null).join("\n") + "\n");
      return yield* save(
        {
          path: dir,
          ...(packageSha256
            ? {
                packageSha256,
                packageAssetIds: [
                  ...media.keys(),
                  ...(version.renderAssetId ? [version.renderAssetId] : []),
                ],
              }
            : {}),
          warnings: [...warnings, ...notes],
          files: files.filter((name) =>
            /\.(?:blend|otio|fcpxml|xml|srt|vtt|edl)$|^bloodshot.*\.json$|^Motion\.mp4$|^Editor\.zip$|^Credits\.txt$/u.test(
              name,
            ),
          ),
        },
        options.motion && files.includes("Motion.mp4") ? path.join(dir, "Motion.mp4") : undefined,
      );
    }).pipe(
      Effect.onError(() => fs.remove(dir, { recursive: true, force: true }).pipe(Effect.ignore)),
    );
  }, Effect.mapError(failed));
  return { render, bundle, cover, check };
});
