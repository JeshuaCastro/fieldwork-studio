import * as NodeZlib from "node:zlib";
import * as NodeStream from "@effect/platform-node/NodeStream";
import {
  PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
  StudioError,
  type StudioCommand,
  type StudioTimeline,
} from "@t3tools/contracts";
import { invalidCaptions, UNDER_VOICE } from "@t3tools/shared/studio/timeline";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { openZipArchive } from "../zipArchive.ts";
import { EditorProject, type EditorItem } from "./editorProjects.ts";
import { videoToolError } from "./ffmpeg.ts";
import { makeBatchImporter, makeMediaSource, type ImportedMedia } from "./importMedia.ts";
import { studioPaths } from "./mediaFiles.ts";

type Source = Extract<StudioCommand, { type: "version.import" }>["from"];
const limit = PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES;
const invalid = () =>
  new StudioError({
    code: "invalid",
    message:
      "Choose an intact Fieldwork Editor.zip up to 2 GB. The timeline, prepared clips and sound must match.",
  });
const isStudioError = Schema.is(StudioError);
const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(EditorProject));
const clipName = (index: number) => String(index + 1).padStart(3, "0");
const plate = (index: number) => "Plates/" + clipName(index) + ".mp4";
const soundtrack = "Audio/music.wav";
const sourceSound = "Audio/clips.wav";
const speech = "Audio/voice.wav";

/** Reject a missing or out-of-order shot before probing or copying any media.
 * A title is a single editable layer on a particular whole shot. */
export function matchesTransfer(project: EditorProject, files: ReadonlySet<string>) {
  const { width, height, fps } = project.format;
  if (
    !project.name.trim() ||
    fps < 1 ||
    fps > 60 ||
    project.duration > fps * 600 ||
    [width, height].some((n) => n < 16 || n > 4096 || n % 2 !== 0) ||
    invalidCaptions(project.captions, project.duration)
  )
    return false;
  const wanted = new Set(["timeline.json"]);
  for (const item of project.audio) {
    if (
      ![soundtrack, sourceSound, speech].includes(item.file) ||
      wanted.has(item.file) ||
      item.at !== 0 ||
      item.in !== 0 ||
      item.frames !== project.duration ||
      item.duration !== project.duration
    )
      return false;
    wanted.add(item.file);
  }
  let frame = 0;
  for (const [index, item] of project.clips.entries()) {
    if (
      !item.name.trim() ||
      item.file !== plate(index) ||
      item.at !== frame ||
      item.in < 0 ||
      item.duration < 1 ||
      item.in > fps ||
      item.frames < item.in + item.duration ||
      item.frames > item.in + item.duration + fps ||
      (item.voice && !wanted.has(speech)) ||
      (item.sound && !wanted.has(sourceSound))
    )
      return false;
    wanted.add(item.file);
    frame += item.duration;
  }
  const titled = new Set<number>();
  for (const title of project.titles) {
    const index = project.clips.findIndex((item) => item.at === title.at);
    if (
      titled.has(index) ||
      title.duration !== project.clips[index]?.duration ||
      title.file !== "Titles/" + clipName(index) + ".png" ||
      title.in !== 0 ||
      title.frames !== title.duration
    )
      return false;
    titled.add(index);
  }
  return (
    frame === project.duration &&
    wanted.size === files.size &&
    Array.from(wanted).every((file) => files.has(file))
  );
}

export const makeEditorImport = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { work } = yield* studioPaths();
  const resolve = yield* makeMediaSource;
  const batch = yield* makeBatchImporter;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const workers = yield* Semaphore.make(1);

  // Only materialize a short list of data files in a new private folder.
  // Never extract paths, links, scripts, fonts, HTML or projects for other tools.
  const unpack = Effect.fn("Studio.readTransfer")(function* (from: Source, dir: string) {
    const { canonical, original } = yield* resolve(from);
    const info = yield* fs.stat(canonical);
    if (info.type !== "File" || !/\.zip$/iu.test(original) || Number(info.size) > limit)
      return yield* invalid();
    const archive = yield* openZipArchive(canonical, invalid);
    if (archive.entryCount < 2 || archive.entryCount > 256) return yield* invalid();
    const files = new Set<string>();
    let bytes = 0;
    for (let entry = yield* archive.next; entry; entry = yield* archive.next) {
      const {
        fileName: name,
        uncompressedSize: size,
        compressionMethod,
        generalPurposeBitFlag,
        crc32: checksum,
      } = entry;
      const maximum =
        name === "timeline.json"
          ? 8 * 1024 * 1024
          : /^Plates\/\d{3}\.mp4$/u.test(name)
            ? limit
            : [sourceSound, speech, soundtrack].includes(name)
              ? 128 * 1024 * 1024
              : 0;
      if (!maximum) continue;
      bytes += size;
      if (
        !Number.isSafeInteger(size) ||
        size < 1 ||
        size > maximum ||
        bytes > limit ||
        files.has(name) ||
        ![0, 8].includes(compressionMethod) ||
        (generalPurposeBitFlag & 1) !== 0
      )
        return yield* invalid();
      files.add(name);
      const source = entry;
      yield* Effect.gen(function* () {
        const reader = yield* archive.streamEntry(source);
        let crc = 0;
        let length = 0;
        yield* NodeStream.fromReadable<Uint8Array, StudioError>({
          evaluate: () => reader,
          onError: invalid,
        }).pipe(
          Stream.tap((chunk) =>
            Effect.suspend(() => {
              length += chunk.byteLength;
              if (length > size) return Effect.fail(invalid());
              crc = NodeZlib.crc32(chunk, crc);
              return Effect.void;
            }),
          ),
          Stream.run(fs.sink(path.join(dir, path.basename(name)), { flag: "wx", mode: 0o600 })),
        );
        if (crc !== checksum || length !== size) return yield* invalid();
      }).pipe(Effect.scoped);
    }
    if (!files.has("timeline.json")) return yield* invalid();
    const project = yield* decode(yield* fs.readFileString(path.join(dir, "timeline.json"))).pipe(
      Effect.mapError(invalid),
    );
    if (!matchesTransfer(project, files)) return yield* invalid();
    return { project, files };
  }, Effect.scoped);

  // Copy the prepared video stream bit-for-bit. Camera sound travels with
  // each shot again. Handles intentionally contain no neighboring shot audio.
  const reconnect = Effect.fn("Studio.reconnectSound")(
    function* (dir: string, item: EditorItem, fps: number, voiced: boolean) {
      const file = path.basename(item.file);
      const output = path.join(dir, "Camera-" + file);
      const audio = [
        "aresample=48000",
        "asetpts=PTS-STARTPTS",
        // The export stem already has the voice duck applied once.
        ...(voiced ? ["volume=" + 1 / UNDER_VOICE] : []),
        "adelay=" + Math.round((item.in * 48000) / fps) + "S:all=1",
        "apad",
        "atrim=duration=" + item.frames / fps,
      ];
      const proc = yield* spawner.spawn(
        ChildProcess.make("ffmpeg", [
          "-hide_banner",
          "-nostdin",
          "-v",
          "error",
          "-xerror",
          "-protocol_whitelist",
          "file",
          "-f",
          "mov",
          "-i",
          path.join(dir, file),
          "-protocol_whitelist",
          "file",
          "-f",
          "wav",
          "-ss",
          String(item.at / fps),
          "-t",
          String(item.duration / fps),
          "-i",
          path.join(dir, "clips.wav"),
          "-map",
          "0:v:0",
          "-map",
          "1:a:0",
          "-map_metadata",
          "-1",
          "-map_chapters",
          "-1",
          "-c:v",
          "copy",
          "-af",
          audio.join(","),
          "-c:a",
          "aac",
          "-b:a",
          "256k",
          "-ac",
          "2",
          "-t",
          String(item.frames / fps),
          "-movflags",
          "+faststart",
          output,
        ]),
      );
      yield* Stream.runDrain(proc.all);
      if (Number(yield* proc.exitCode) !== 0) return yield* invalid();
      return output;
    },
    Effect.scoped,
    Effect.timeout("2 minutes"),
    Effect.mapError((e) =>
      isStudioError(e)
        ? e
        : videoToolError("Could not reconnect the clip audio. Check space on the Fieldwork host.")(
            e,
          ),
    ),
  );

  return Effect.fn("Studio.importTimeline")(
    function* <A>(
      from: Source,
      commit: (
        name: string,
        timeline: StudioTimeline,
        media: readonly ImportedMedia[],
      ) => Effect.Effect<A, StudioError>,
    ) {
      yield* fs.makeDirectory(work, { recursive: true });
      const dir = yield* fs.makeTempDirectoryScoped({ directory: work, prefix: "transfer-" });
      const { project, files } = yield* unpack(from, dir);
      const { format, clips, captions, titles } = project;
      const { fps, width, height } = format;
      const voiced = (item: EditorItem) => files.has(speech) && item.voice !== false;
      const sounded = (item: EditorItem) => files.has(sourceSound) && item.sound !== false;
      const shots = yield* Effect.forEach(clips, (item) =>
        sounded(item)
          ? reconnect(dir, item, fps, voiced(item))
          : Effect.succeed(path.join(dir, path.basename(item.file))),
      );
      const stems = [speech, soundtrack].filter((file) => files.has(file));
      const inputs = [...shots, ...stems.map((file) => path.join(dir, path.basename(file)))];
      return yield* batch(
        inputs.map((file) => ({ type: "path" as const, path: file })),
        (assets) =>
          Effect.gen(function* () {
            const sound = (file: string) =>
              stems.includes(file) ? assets[clips.length + stems.indexOf(file)] : undefined;
            const voice = sound(speech);
            const music = sound(soundtrack);
            for (const track of assets.slice(clips.length)) {
              if (
                track.kind !== "audio" ||
                track.width !== null ||
                Math.abs((track.durationSeconds ?? 0) * fps - project.duration) > 0.5
              )
                return yield* invalid();
            }
            const restored: StudioTimeline["clips"][number][] = [];
            for (const [index, item] of clips.entries()) {
              const asset = assets[index];
              const [numerator, denominator] = asset?.frameRate?.split("/") ?? [];
              if (
                !asset ||
                asset.kind !== "video" ||
                asset.width !== width ||
                asset.height !== height ||
                Number(numerator) / Number(denominator) !== fps ||
                asset.hasAudio !== sounded(item) ||
                Math.round((asset.durationSeconds ?? 0) * fps) !== item.frames
              )
                return yield* invalid();
              const overlay = titles.find((title) => title.at === item.at)?.overlay;
              restored.push({
                id: asset.id + "-clip",
                assetId: asset.id,
                name: item.name.trim(),
                sourceInFrame: item.in,
                durationFrames: item.duration,
                ...(voice && voiced(item) ? { voiceAssetId: voice.id, voiceInFrame: item.at } : {}),
                ...(overlay ? { overlay } : {}),
              });
            }
            const timeline: StudioTimeline = {
              format,
              clips: restored,
              parentVersionId: null,
              captions,
              audioAssetId: music?.id ?? null,
              ...(music ? { audioGain: 1 } : {}),
            };
            return yield* commit(
              project.name.trim(),
              timeline,
              assets.map((asset, index) => {
                const clip = restored[index];
                const credit = clips[index]?.credit;
                return clip
                  ? { ...asset, name: clip.name + ".mp4", ...(credit ? { credit } : {}) }
                  : asset;
              }),
            );
          }),
      );
    },
    Effect.scoped,
    Effect.mapError((e) =>
      isStudioError(e)
        ? e
        : new StudioError({
            code: "unavailable",
            message: "Unable to read the editor package. Check the ZIP and free space on the host.",
          }),
    ),
    workers.withPermits(1),
  );
});
