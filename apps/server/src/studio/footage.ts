// oxlint-disable-next-line effecttsgo/node-builtin-import -- Verify the pinned model incrementally as it streams to disk.
import * as NodeCrypto from "node:crypto";
import {
  StudioError,
  type StudioCampaignView,
  type StudioCaption,
  type StudioCommand,
  type StudioFootage,
} from "@t3tools/contracts";
import { assetFrames } from "@t3tools/shared/studio/timeline";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { StudioActor } from "./actor.ts";
import { runFfmpeg } from "./ffmpeg.ts";
import { findStudioMedia, studioPaths } from "./mediaFiles.ts";

const MODEL = {
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
  bytes: 147951465,
  sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
};
const transcript = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      transcription: Schema.Array(
        Schema.Struct({
          text: Schema.String,
          offsets: Schema.Struct({ from: Schema.Number, to: Schema.Number }),
        }),
      ),
    }),
  ),
);
type Scan = Extract<StudioCommand, { type: "footage.scan" }>;
type Playback = Extract<StudioCommand, { type: "footage.playback" }>;
const isStudioError = Schema.is(StudioError);
const failed = (cause: unknown) =>
  isStudioError(cause)
    ? cause
    : new StudioError({
        code: "unavailable",
        message: "Could not inspect this clip. Check FFmpeg, file access and available space.",
      });

/** The input is mono, 16 kHz, signed 16-bit PCM from our own WAV encoder. */
function levels(wav: Uint8Array, fps: number, frames: number) {
  const buffer = Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength);
  const marker = buffer.indexOf("data", 12);
  const samples = marker < 0 ? Buffer.alloc(0) : buffer.subarray(marker + 8);
  const length = Math.floor(samples.length / 2);
  const bins = Math.max(1, Math.min(1800, Math.ceil(length / 800)));
  const waveform = Array.from({ length: bins }, () => 0);
  const pauses: Array<{ startFrame: number; endFrame: number }> = [];
  const frameAt = (sample: number) => Math.min(frames, Math.round((sample / 16000) * fps));
  let quiet = -1;
  const endPause = (end: number) => {
    if (quiet >= 0 && end - quiet >= 8000)
      pauses.push({ startFrame: frameAt(quiet), endFrame: frameAt(end) });
    quiet = -1;
  };
  for (let i = 0; i < length; i += 320) {
    let sum = 0;
    const last = Math.min(length, i + 320);
    for (let j = i; j < last; j++) {
      const sample = samples.readInt16LE(j * 2) / 32768;
      sum += sample * sample;
    }
    const level = Math.sqrt(sum / (last - i));
    const bin = Math.floor((i * bins) / length);
    waveform[bin] = Math.max(waveform[bin] ?? 0, Math.round(Math.sqrt(level) * 100) / 100);
    if (level >= 0.008) endPause(i);
    else if (quiet < 0) quiet = i;
  }
  endPause(length);
  return { waveform, pauses: pauses.slice(0, 1000) };
}

export const makeFootage = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const paths = yield* studioPaths();
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const workers = yield* Semaphore.make(1);
  const ctx = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const override = yield* Config.String("FIELDWORK_WHISPER_MODEL").pipe(
    Config.withDefault(""),
    Effect.orDie,
  );
  const models = path.join(paths.root, "models");
  const model = override || path.join(models, "ggml-base.bin");
  const available = Effect.cachedWithTTL(
    spawner.exitCode(ChildProcess.make("whisper-cli", ["--version"])).pipe(
      Effect.timeout("5 seconds"),
      Effect.map((code) => Number(code) === 0),
      Effect.orElseSucceed(() => false),
    ),
    "1 minute",
  );
  const cli = yield* available;
  const status = Effect.fn("Studio.speechModel")(
    function* (install: boolean) {
      if (!(yield* cli)) return "cli" as const;
      if (override && !path.isAbsolute(override)) return "configuration" as const;
      const info = yield* fs.stat(model).pipe(Effect.orElseSucceed(() => null));
      if (info?.type === "File" && (override || Number(info.size) === MODEL.bytes))
        return "ready" as const;
      if (override) return "configuration" as const;
      if (!install) return "model" as const;
      if ((yield* StudioActor) !== "person")
        return yield* new StudioError({
          code: "blocked",
          message: "Install the speech model in Edit first.",
        });
      yield* fs.makeDirectory(models, { recursive: true, mode: 0o700 });
      const scratch = yield* fs.makeTempDirectoryScoped({ directory: models, prefix: "speech-" });
      const file = path.join(scratch, "model.bin");
      const response = yield* http
        .get(MODEL.url)
        .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
      const hash = NodeCrypto.createHash("sha256");
      let size = 0;
      yield* response.stream.pipe(
        Stream.tap((chunk) =>
          Effect.suspend(() => {
            size += chunk.byteLength;
            if (size > MODEL.bytes)
              return Effect.fail(
                new StudioError({ code: "invalid", message: "Unexpected speech model size." }),
              );
            hash.update(chunk);
            return Effect.void;
          }),
        ),
        Stream.run(fs.sink(file, { flag: "wx", mode: 0o600 })),
      );
      if (size !== MODEL.bytes || hash.digest("hex") !== MODEL.sha256)
        return yield* new StudioError({
          code: "invalid",
          message: "The speech model did not pass verification. Nothing was installed.",
        });
      yield* fs.rename(file, model);
      return "ready" as const;
    },
    Effect.scoped,
    Effect.timeout("10 minutes"),
    Effect.mapError((cause) =>
      isStudioError(cause)
        ? cause
        : new StudioError({
            code: "unavailable",
            message: "Could not download the speech model. Check the network and free space.",
          }),
    ),
  );

  const transcribe = Effect.fn("Studio.transcribe")(function* (
    wav: string,
    fps: number,
    frames: number,
  ) {
    const ready = yield* status(false);
    if (ready !== "ready")
      return yield* new StudioError({
        code: "unavailable",
        message:
          ready === "cli"
            ? "Install whisper.cpp on the Fieldwork host, then reopen Edit."
            : ready === "configuration"
              ? "Check FIELDWORK_WHISPER_MODEL on the host."
              : "Download the speech model under Edit → Captions first.",
      });
    const proc = yield* spawner.spawn(
      ChildProcess.make("whisper-cli", [
        "-np",
        "-m",
        model,
        "-l",
        "auto",
        "-ml",
        "38",
        "-sow",
        "-oj",
        "-of",
        wav,
        "-f",
        wav,
      ]),
    );
    yield* Stream.runDrain(proc.all);
    if (Number(yield* proc.exitCode) !== 0)
      return yield* new StudioError({
        code: "unavailable",
        message: "Whisper could not transcribe this audio. Check the model and retry.",
      });
    const data = yield* transcript(yield* fs.readFileString(wav + ".json"));
    const captions: StudioCaption[] = [];
    for (const cue of data.transcription) {
      const startFrame = Math.max(
        captions.at(-1)?.endFrame ?? 0,
        Math.round((cue.offsets.from * fps) / 1000),
      );
      const endFrame = Math.min(frames, Math.round((cue.offsets.to * fps) / 1000));
      const text = cue.text.trim();
      if (text && text.length <= 1000 && startFrame < endFrame && !/^\[.*\]$/u.test(text))
        captions.push({ startFrame, endFrame, text });
    }
    if (captions.length > 1000)
      return yield* new StudioError({
        code: "invalid",
        message: "Split this clip into shorter sections before transcribing.",
      });
    return captions;
  });
  const original = Effect.fn("Studio.footageSource")(function* (
    c: StudioCampaignView,
    cmd: Scan | Playback,
  ) {
    const asset = c.assets.find((item) => item.id === cmd.assetId);
    const { fps, durationFrames: frames, sourceInFrame: from } = cmd;
    if (
      !asset ||
      asset.simulated ||
      (cmd.type === "footage.playback" && asset.kind !== "video") ||
      (asset.kind !== "audio" && asset.kind !== "video") ||
      frames > 600 * fps ||
      from + frames > assetFrames(asset, fps)
    )
      return yield* new StudioError({
        code: "invalid",
        message: "Choose up to ten minutes inside a source clip in this project.",
      });
    const file = yield* findStudioMedia(asset.id).pipe(Effect.provide(ctx));
    if (!file)
      return yield* new StudioError({
        code: "not_found",
        message: "The original media is missing.",
      });
    yield* fs.makeDirectory(paths.work, { recursive: true });
    return { asset, file, fps, frames, from };
  });
  // The host owns temporary previews. A valid proxy can survive closing one
  // editor, but is removed with the service and never enters a campaign.
  const scope = yield* Effect.scope;
  const previews = yield* Effect.cached(
    fs
      .makeTempDirectoryScoped({ directory: paths.work, prefix: "preview-" })
      .pipe(Scope.provide(scope)),
  );
  const playback = Effect.fn("Studio.playback")(
    function* (c: StudioCampaignView, cmd: Playback) {
      const { asset, file, fps, frames, from } = yield* original(c, cmd);
      const folder = yield* previews;
      const hash = NodeCrypto.createHash("sha256")
        .update([asset.sha256, fps, from, frames].join(":"))
        .digest("hex")
        .slice(0, 32);
      const output = path.join(folder, `${asset.id}-${hash}.mp4`);
      if (!(yield* fs.exists(output))) {
        const stage = yield* fs.makeTempDirectoryScoped({ directory: folder });
        const draft = path.join(stage, "preview.mp4");
        yield* runFfmpeg(
          [
            "-protocol_whitelist",
            "file",
            "-threads",
            "2",
            "-ss",
            String(from / fps),
            "-t",
            String((frames + 1) / fps),
            "-i",
            file.path,
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-map_metadata",
            "-1",
            "-map_chapters",
            "-1",
            "-vf",
            `fps=${fps}:start_time=0,scale='min(960,iw)':'min(960,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=1`,
            "-g",
            String(fps),
            "-ac",
            "2",
            "-ar",
            "48000",
            "-t",
            String(frames / fps),
            draft,
          ],
          "Could not build a playback copy. Check FFmpeg and available space on the host.",
        ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
        yield* fs.rename(draft, output);
      }
      return path.basename(folder).slice("preview-".length) + "-" + hash;
    },
    Effect.scoped,
    Effect.mapError(failed),
    workers.withPermits(1),
  );
  const scan = Effect.fn("Studio.scanFootage")(
    function* (c: StudioCampaignView, cmd: Scan) {
      const { asset, file, fps, frames, from } = yield* original(c, cmd);
      const folder = yield* fs.makeTempDirectoryScoped({ directory: paths.work, prefix: "scan-" });
      const wav = path.join(folder, "speech.wav");
      const args = [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-threads",
        "2",
        "-protocol_whitelist",
        "file",
        "-ss",
        String(from / fps),
        "-t",
        String(frames / fps),
        "-i",
        file.path,
      ];
      if (asset.kind === "video")
        args.push(
          "-map",
          "0:v:0",
          "-vf",
          // Some hard cuts change hue without changing luminance.
          "scale=192:192:force_original_aspect_ratio=decrease:force_divisible_by=2,format=rgb24,fps=" +
            fps +
            ",scdet=threshold=8,metadata=mode=select:key=lavfi.scd.time,metadata=mode=print:key=lavfi.scd.time:file=-",
          "-an",
          "-f",
          "null",
          "-",
        );
      if (asset.hasAudio)
        args.push("-map", "0:a:0", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav);
      const process = yield* spawner.spawn(ChildProcess.make("ffmpeg", args));
      const output = yield* Stream.mkString(Stream.decodeText(process.all));
      if (Number(yield* process.exitCode) !== 0) return yield* failed(null);
      const scenes: number[] = [];
      for (const match of output.matchAll(/lavfi\.scd\.time=([\d.]+)/gu)) {
        const at = Math.round(Number(match[1]) * fps);
        if (at >= (scenes.at(-1) ?? 0) + fps * 0.25 && frames - at >= fps * 0.25) scenes.push(at);
      }
      const sound = asset.hasAudio
        ? levels(yield* fs.readFile(wav), fps, frames)
        : { pauses: [], waveform: [] };
      const captions =
        cmd.transcribe && sound.waveform.some((v) => v > 0.08)
          ? yield* transcribe(wav, fps, frames)
          : [];
      return { scenes: scenes.slice(0, 500), ...sound, captions } satisfies StudioFootage;
    },
    Effect.scoped,
    Effect.timeout("15 minutes"),
    Effect.mapError(failed),
    workers.withPermits(1),
  );
  return {
    scan,
    playback,
    status: (install: boolean) => status(install).pipe(workers.withPermits(1)),
  };
});
