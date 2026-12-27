import { StudioError, type StudioFormat } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** Same object-fit and percentage focus as the editing monitor. */
export const placeFrame = (
  { width, height }: Pick<StudioFormat, "width" | "height">,
  crop?: { x: number; y: number },
) =>
  `scale=${width}:${height}:force_original_aspect_ratio=` +
  (crop
    ? `increase:force_divisible_by=2,crop=${width}:${height}:(iw-ow)*${crop.x}:(ih-oh)*${crop.y},`
    : `decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,`) +
  "setsar=1,format=yuv420p";

export const fitFrame = (format: StudioFormat, crop?: { x: number; y: number }) =>
  `fps=${format.fps}:start_time=0,` + placeFrame(format, crop);

const MOVIE = [
  "-c:v",
  "libx264",
  "-threads",
  "3",
  "-preset",
  "veryfast",
  "-crf",
  "20",
  "-c:a",
  "aac",
  "-movflags",
  "+faststart",
];

/** Uncompressed, so an editor can cut and mix it again. */
const SOUND = ["-c:a", "pcm_s16le", "-ar", "48000", "-ac", "2"];

/** The error for a failed video tool: a plain install hint when it is missing, `problem` otherwise. */
export const videoToolError = (problem: string) => (cause: unknown) =>
  new StudioError({
    code: "unavailable",
    message:
      cause instanceof PlatformError.PlatformError && cause.reason._tag === "NotFound"
        ? "Install FFmpeg to use video."
        : problem,
  });

/** The file at the final argument determines the encoder. `feed` is a process whose output it reads. */
export const runFfmpeg = Effect.fn("Studio.ffmpeg")(function* (
  args: ReadonlyArray<string>,
  problem: string,
  feed?: ChildProcess.Command,
  plateRate?: number,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const failed = videoToolError(problem);
  yield* Effect.gen(function* () {
    const source = feed === undefined ? undefined : yield* spawner.spawn(feed);
    const encoder = yield* spawner.spawn(
      ChildProcess.make(
        "ffmpeg",
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-filter_complex_threads",
          "2",
          ...(source === undefined ? ["-nostdin"] : []),
          ...args.slice(0, -1),
          ...(args.at(-1)?.endsWith(".wav")
            ? SOUND
            : args.at(-1)?.endsWith(".png")
              ? ["-c:v", "png", "-threads", "1", "-update", "1"]
              : MOVIE),
          ...(plateRate ? ["-g", String(plateRate), "-crf", "16"] : []),
          ...args.slice(-1),
        ],
        source === undefined ? {} : { stdin: source.stdout },
      ),
    );
    yield* Stream.runDrain(encoder.all);
    if (Number(yield* encoder.exitCode) !== 0) return yield* failed(null);
    // FFmpeg fills in for frames that never came, so a failed template still makes a movie.
    if (source !== undefined && Number(yield* source.exitCode) !== 0) return yield* failed(null);
  }).pipe(Effect.scoped, Effect.timeout("15 minutes"), Effect.mapError(failed));
});
