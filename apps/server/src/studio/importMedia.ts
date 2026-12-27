// oxlint-disable-next-line effecttsgo/node-builtin-import -- The media digest is computed incrementally while copying the stream.
import * as NodeCrypto from "node:crypto";
import { makeMediaSharing } from "./shareMedia.ts";
import { StudioError, type StudioAsset, type StudioCommand } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import { isNetworkPath } from "@t3tools/shared/path";
import { safeFileName } from "@t3tools/shared/studio/interchange";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import {
  openMediaFile,
  readImageDimensionsFromOpenFile,
  streamMediaFile,
  readFileRevision,
  mediaFileRevision,
  HEADER_IMAGE_EXTENSIONS,
} from "../assets/MediaFile.ts";
import { resolveAttachmentPathById } from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import { videoToolError } from "./ffmpeg.ts";
import { studioPaths } from "./mediaFiles.ts";

type Import = Extract<StudioCommand, { type: "media.import" }>;
export type ImportedMedia = Omit<StudioAsset, "clientId" | "createdAt">;
const probeResult = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      streams: Schema.Array(
        Schema.Struct({
          codec_type: Schema.String,
          width: Schema.optional(Schema.Number),
          height: Schema.optional(Schema.Number),
          avg_frame_rate: Schema.optional(Schema.String),
          r_frame_rate: Schema.optional(Schema.String),
          side_data_list: Schema.optional(
            Schema.Array(
              Schema.Struct({
                rotation: Schema.optional(Schema.Number),
              }),
            ),
          ),
          tags: Schema.optional(Schema.Struct({ timecode: Schema.optional(Schema.String) })),
        }),
      ),
      format: Schema.Struct({ duration: Schema.optional(Schema.String) }),
    }),
  ),
);

const allowed = new Set([
  ...HEADER_IMAGE_EXTENSIONS,
  ".mp4",
  ".mov",
  ".m4v",
  ".webm",
  ".mp3",
  ".wav",
  ".m4a",
  ".aac",
  ".ogg",
  ".flac",
]);
const isStudioError = Schema.is(StudioError);
export const makeMediaSource = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return Effect.fn("Studio.resolveMediaSource")(function* (from: Import["from"]) {
    const source =
      from.type === "path"
        ? from.path
        : resolveAttachmentPathById({
            attachmentsDir: config.attachmentsDir,
            attachmentId: from.attachmentId,
          });
    if (!source || !path.isAbsolute(source) || isNetworkPath(source))
      return yield* new StudioError({
        code: "invalid",
        message: "Choose a local file or uploaded attachment.",
      });
    const original = path.basename(from.type === "path" ? source : from.name);
    const canonical = yield* fs.realPath(source);
    if (
      isNetworkPath(canonical) ||
      (from.type === "attachment" &&
        path.dirname(canonical) !== (yield* fs.realPath(config.attachmentsDir)))
    ) {
      return yield* new StudioError({
        code: "blocked",
        message: "The attachment is outside local storage.",
      });
    }
    return { original, canonical };
  });
});

export const makeBatchImporter = Effect.gen(function* () {
  const sourceOf = yield* makeMediaSource;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const { media } = yield* studioPaths();
  const shareMedia = makeMediaSharing(media, yield* HostProcess.Platform);

  const probe = Effect.fn("Studio.probe")(function* (file: string) {
    const cmd = ChildProcess.make("ffprobe", [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-format_whitelist",
      "mov,matroska,webm,mp3,wav,aac,ogg,flac",
      "-show_entries",
      "stream=codec_type,width,height,avg_frame_rate,r_frame_rate:stream_tags=timecode:stream_side_data=rotation:format=duration",
      "-of",
      "json",
      file,
    ]);
    const data = yield* spawner.string(cmd).pipe(
      Effect.timeout("20 seconds"),
      Effect.flatMap(probeResult),
      Effect.tapError((cause) =>
        Effect.logDebug("Studio media inspection failed", { stage: cause._tag }),
      ),
      Effect.mapError(videoToolError("This file could not be read.")),
    );
    const duration = Number(data.format.duration);
    const video = data.streams.find((s) => s.codec_type === "video");
    // A phone often writes landscape pixels with a portrait display matrix.
    // Browser playback and FFmpeg autorotate before the framing is applied.
    const rotation = video?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0;
    const sideways = Math.abs(rotation) % 180 === 90;
    return {
      width: (sideways ? video?.height : video?.width) ?? null,
      height: (sideways ? video?.width : video?.height) ?? null,
      hasAudio: data.streams.some((s) => s.codec_type === "audio"),
      durationSeconds: Number.isFinite(duration) && duration > 0 ? duration : null,
      frameRate: video?.avg_frame_rate ?? null,
      startTimecode: video?.tags?.timecode ?? null,
      variableFrameRate: video !== undefined && video.avg_frame_rate !== video.r_frame_rate,
    };
  });

  const stage = Effect.fn("Studio.stageImport")(function* (
    from: Import["from"],
    folder: string,
    id: string,
  ) {
    const { original, canonical } = yield* sourceOf(from);
    const ext = path.extname(original).toLowerCase();
    const mimeType = hostPreviewMimeTypeFromExtension(ext);
    if (!allowed.has(ext) || !mimeType)
      return yield* new StudioError({
        code: "invalid",
        message: "Choose a supported photo, movie or audio file.",
      });
    const kind = HEADER_IMAGE_EXTENSIONS.has(ext)
      ? "image"
      : mimeType.startsWith("audio/")
        ? "audio"
        : "video";
    const fileName = safeFileName(original.slice(0, -ext.length), ext, new Set());
    const file = yield* openMediaFile(canonical);
    const contents = file === null ? null : streamMediaFile(file, 0n, file.info.size);
    if (!file || !contents)
      return yield* new StudioError({
        code: "invalid",
        message: "The selected file is empty or inaccessible.",
      });
    const dimensions =
      kind === "image" ? yield* readImageDimensionsFromOpenFile(canonical, file) : null;
    if (kind === "image" && !dimensions)
      return yield* new StudioError({
        code: "invalid",
        message: "Unable to read image dimensions.",
      });
    const destination = path.join(folder, fileName);
    const hash = NodeCrypto.createHash("sha256");
    yield* contents.pipe(
      Stream.tap((chunk) => Effect.sync(() => void hash.update(chunk))),
      Stream.run(fs.sink(destination)),
    );
    const current = yield* readFileRevision(canonical);
    if (
      current !== mediaFileRevision(file.info) ||
      (yield* fs.stat(destination)).size !== file.info.size
    )
      return yield* new StudioError({
        code: "stale",
        message: "The source changed while copying. Import it again.",
      });
    const sha256 = hash.digest("hex");
    // Deduplication is optional. Keep the verified import if this volume cannot clone.
    yield* Effect.promise((signal) =>
      shareMedia(destination, sha256, file.info.size, signal).catch(() => false),
    );
    const props = dimensions
      ? {
          ...dimensions,
          durationSeconds: null,
          frameRate: null,
          hasAudio: false,
          startTimecode: null,
          variableFrameRate: false,
        }
      : yield* probe(destination);
    if ((kind === "video" && props.width === null) || (kind === "audio" && !props.hasAudio))
      return yield* new StudioError({
        code: "invalid",
        message: "There is no playable track for this file type.",
      });
    return {
      id,
      name: fileName,
      kind,
      mimeType,
      sizeBytes: Number(file.info.size),
      sha256,
      ...props,
      posterAssetId: null,
      origin: { type: "import", detail: original, provider: null },
      simulated: false,
      rights: { status: "unknown", note: "", expiresAt: null },
    } satisfies ImportedMedia;
  }, Effect.scoped);
  // All input copies are interruptible. Keep them or roll them back as a unit
  // once the write transaction starts, even when the caller disconnects.
  return Effect.fn("Studio.importMediaBatch")(
    function* <A>(
      files: ReadonlyArray<Import["from"]>,
      commit: (assets: readonly ImportedMedia[]) => Effect.Effect<A, StudioError>,
    ) {
      yield* fs.makeDirectory(media, { recursive: true, mode: 0o700 });
      const folders: string[] = [];
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.forEach(files, (from) =>
          Effect.gen(function* () {
            const id = yield* random.uuidV4();
            const folder = path.join(media, id);
            yield* fs.makeDirectory(folder, { mode: 0o700 });
            folders.push(folder);
            return yield* restore(stage(from, folder, id));
          }),
        ).pipe(
          Effect.flatMap(commit),
          Effect.onError(() =>
            Effect.forEach(
              folders,
              (folder) => fs.remove(folder, { recursive: true, force: true }).pipe(Effect.ignore),
              { discard: true },
            ),
          ),
        ),
      );
    },
    Effect.mapError((e) =>
      isStudioError(e)
        ? e
        : new StudioError({
            code: "unavailable",
            message: "Could not copy the selected media into Studio.",
          }),
    ),
  );
});

export const makeImporter = Effect.gen(function* () {
  const batch = yield* makeBatchImporter;
  return <A>(
    from: Import["from"],
    commit: (asset: ImportedMedia) => Effect.Effect<A, StudioError>,
  ) =>
    batch([from], ([asset]) =>
      asset
        ? commit(asset)
        : Effect.fail(
            new StudioError({
              code: "invalid",
              message: "Choose a file to import.",
            }),
          ),
    );
});
