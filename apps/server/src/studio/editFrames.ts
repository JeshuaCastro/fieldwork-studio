import { StudioError, type StudioCampaignView, type StudioTimeline } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { placeFrame } from "./ffmpeg.ts";
import { findStudioMedia } from "./mediaFiles.ts";

/** Opt-in stills only. No original files, names, sound or metadata in the visual payload. */
export const makeEditFrames = Effect.gen(function* () {
  const ctx = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const workers = yield* Semaphore.make(2);
  return Effect.fn("Studio.makeEditFrames")(function* (
    directory: string,
    campaign: StudioCampaignView,
    timeline: StudioTimeline,
  ) {
    if (timeline.clips.length > 12)
      return yield* new StudioError({
        code: "invalid",
        message: "Use up to 12 clips for a visual suggestion.",
      });
    const { width, height, fps } = timeline.format;
    const small = (n: number) => Math.max(2, 2 * Math.round((256 * n) / Math.max(width, height)));
    const format = { width: small(width), height: small(height) };
    return yield* Effect.forEach(
      timeline.clips,
      (clip, index) =>
        Effect.gen(function* () {
          const asset = campaign.assets.find((a) => a.id === clip.assetId);
          if (!asset || asset.simulated || (asset.kind !== "video" && asset.kind !== "image"))
            return yield* Effect.fail("missing");
          const file = yield* findStudioMedia(asset.id).pipe(Effect.provide(ctx));
          if (!file) return yield* Effect.fail("missing");
          const output = path.join(directory, "C" + (index + 1) + ".jpg");
          const middle = (clip.sourceInFrame + Math.floor((clip.durationFrames - 1) / 2)) / fps;
          const command = ChildProcess.make("ffmpeg", [
            "-hide_banner",
            "-loglevel",
            "error",
            "-nostdin",
            "-threads",
            "2",
            "-protocol_whitelist",
            "file",
            ...(asset.kind === "video" ? ["-ss", String(middle)] : []),
            "-i",
            file.path,
            "-map",
            "0:v:0",
            "-frames:v",
            "1",
            "-an",
            "-sn",
            "-dn",
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-vf",
            placeFrame(format, clip.crop),
            "-q:v",
            "4",
            "-update",
            "1",
            output,
          ]);
          const proc = yield* spawner.spawn(command);
          yield* Stream.runDrain(proc.all);
          if (Number(yield* proc.exitCode) !== 0) return yield* Effect.fail("ffmpeg");
          const data = yield* fs.readFile(output);
          if (!data.length || data.byteLength > 512000) return yield* Effect.fail("frame");
          return { path: output, base64: Buffer.from(data).toString("base64") };
        }).pipe(
          Effect.scoped,
          Effect.timeout("40 seconds"),
          workers.withPermits(1),
          Effect.tapError((cause) =>
            Effect.logDebug("Studio frame unavailable", {
              at: index,
              stage: typeof cause === "string" ? cause : cause._tag,
            }),
          ),
          Effect.mapError(
            () =>
              new StudioError({
                code: "unavailable",
                message:
                  "Could not sample clip " +
                  (index + 1) +
                  ". Check FFmpeg and source access, or turn off visual suggestions.",
              }),
          ),
        ),
      { concurrency: 2 },
    );
  });
});
