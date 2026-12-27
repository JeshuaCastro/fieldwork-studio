import { StudioError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { rawAsset } from "../rawAsset.ts";
import { bloodshotProject } from "./bloodshot.ts";
import type { makeEditorHandoff } from "./editorHandoff.ts";
import { otioProject, type EditorProject } from "./editorProjects.ts";
import type { makeEditorZip } from "./editorZip.ts";
import { runFfmpeg } from "./ffmpeg.ts";
import { studioPaths } from "./mediaFiles.ts";

const sample: EditorProject = {
  name: "Fieldwork",
  format: { width: 320, height: 180, fps: 24 },
  duration: 12,
  clips: [{ name: "Video check", file: "Plates/001.mp4", at: 0, in: 0, duration: 12, frames: 12 }],
  titles: [],
  audio: [],
  captions: [],
};
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const attempt = <E>(job: Effect.Effect<boolean, E>) =>
  job.pipe(
    Effect.timeout("30 seconds"),
    Effect.orElseSucceed(() => false),
  );

/** On demand only. Actually encode and open a half-second clip with the
 * production helpers, never touch a campaign file or the user's Blender. */
export const makeEditorCheck = Effect.fn("Studio.makeEditorCheck")(function* (
  editors: Effect.Success<typeof makeEditorHandoff>,
  transfer: Effect.Success<typeof makeEditorZip>,
) {
  const { work } = yield* studioPaths();
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const lock = yield* Semaphore.make(1);
  return Effect.fn("Studio.checkVideoTools")(
    function* () {
      yield* fs.makeDirectory(work, { recursive: true });
      const dir = yield* fs.makeTempDirectoryScoped({ directory: work, prefix: "probe-" });
      const local = (name: string) => path.join(dir, name);
      const file = local("Plates/001.mp4");
      yield* fs.makeDirectory(local("Plates"));
      const video = yield* attempt(
        runFfmpeg(
          [
            "-f",
            "lavfi",
            "-i",
            "testsrc2=s=320x180:r=24:d=0.5",
            "-f",
            "lavfi",
            "-i",
            "anullsrc=r=48000:cl=stereo:d=0.5",
            file,
          ],
          "Video check failed.",
        ).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.andThen(editors.verifyMovie(file, sample.format, sample.duration, true)),
        ),
      );
      if (!video) return { video, blender: null, motion: null, zip: null };
      yield* fs.writeFileString(local("timeline.json"), yield* encode(sample));
      yield* fs.writeFileString(local("Fieldwork.py"), rawAsset("studio/blender.raw.py"));
      yield* fs.writeFileString(local("bloodshot.json"), bloodshotProject(sample).body);
      yield* fs.writeFileString(
        local("bloodshot-vfx.json"),
        bloodshotProject(sample, "product").body,
      );
      yield* fs.writeFileString(local("sequence.otio"), otioProject(sample));
      const [blender, motion] = yield* Effect.all(
        [
          attempt(editors.nativeProject(dir)),
          attempt(editors.renderMotion(dir, sample).pipe(Effect.map((issue) => issue === null))),
        ],
        { concurrency: 2 },
      );
      const zip = yield* attempt(transfer(dir, sample, {}));
      return { video, blender, motion, zip };
    },
    Effect.scoped,
    Effect.catch((cause) =>
      Effect.logDebug("Video check preparation failed", { stage: cause._tag }).pipe(
        Effect.andThen(
          Effect.fail(
            new StudioError({
              code: "unavailable",
              message: "Could not prepare the video check. Check free space on the host.",
            }),
          ),
        ),
      ),
    ),
    lock.withPermits(1),
  );
});
