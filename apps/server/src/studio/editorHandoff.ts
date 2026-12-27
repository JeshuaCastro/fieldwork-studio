import {
  StudioError,
  type StudioAsset,
  type StudioClip,
  type StudioCommand,
  type StudioVersion,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { assetFrames } from "@t3tools/shared/studio/timeline";
import { timelineOf } from "@t3tools/shared/studio/versions";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { rawAsset } from "../rawAsset.ts";
import { bloodshotProject } from "./bloodshot.ts";
import {
  finalCutProject,
  otioProject,
  premiereProject,
  type EditorItem,
  type EditorProject,
} from "./editorProjects.ts";
import { fitFrame, runFfmpeg } from "./ffmpeg.ts";

type ExportOptions = Pick<
  Extract<StudioCommand, { type: "version.export" }>,
  "blender" | "handles" | "motion" | "motionStyle" | "transfer"
>;
const encodeProject = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }));
const readProbe = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      streams: Schema.Array(
        Schema.Struct({
          codec_type: Schema.String,
          width: Schema.optionalKey(Schema.Number),
          height: Schema.optionalKey(Schema.Number),
          nb_frames: Schema.optionalKey(Schema.String),
          duration: Schema.optionalKey(Schema.String),
        }),
      ),
    }),
  ),
);
const setting = (key: string) =>
  Config.String(key).pipe(
    Config.withDefault(""),
    Effect.orElseSucceed(() => ""),
  );
const stemNames: Readonly<Record<string, string>> = {
  "clips.wav": "Clip audio",
  "voice.wav": "Voiceover",
  "music.wav": "Soundtrack",
};

export const makeEditorHandoff = Effect.gen(function* () {
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const blender = yield* setting("FIELDWORK_BLENDER");
  const runtime = yield* setting("FIELDWORK_BLOODSHOT_DIR");
  const executableDir = path.dirname(yield* HostProcess.ExecutablePath);
  const bloodshot =
    runtime ||
    (path.basename(executableDir) === "MacOS"
      ? path.join(executableDir, "..", "Resources", "bloodshot")
      : "");
  const home = yield* setting("HOME");
  const findBlender = Effect.fn("Studio.findBlender")(function* () {
    if (blender && path.isAbsolute(blender)) return blender;
    for (const root of ["/Applications", ...(home ? [path.join(home, "Applications")] : [])]) {
      const apps = yield* fs.readDirectory(root).pipe(Effect.orElseSucceed(() => []));
      for (const app of apps
        .filter((item) => /^Blender(?:[- ][0-9.]+)?\.app$/u.test(item))
        .toSorted((a, b) => b.localeCompare(a, undefined, { numeric: true }))) {
        const file = path.join(root, app, "Contents", "MacOS", "Blender");
        if (yield* fs.exists(file)) return file;
      }
    }
    return "blender";
  });
  const runTool = Effect.fnUntraced(function* (command: ChildProcess.Command) {
    const proc = yield* spawner.spawn(command);
    yield* Stream.runDrain(proc.all);
    return Number(yield* proc.exitCode) === 0;
  });
  const nativeProject = Effect.fn("Studio.blender")(
    function* (dir: string) {
      const executable = yield* findBlender();
      const file = path.join(dir, "Fieldwork.blend");
      // The Video Editing workspace persists its file browser's home directory,
      // even with factory settings. Never give the child the user's home.
      const profile = ".blender";
      const temporary = path.join(dir, profile);
      yield* Effect.acquireRelease(fs.makeDirectory(temporary, { mode: 0o700 }), () =>
        fs.remove(temporary, { recursive: true, force: true }).pipe(Effect.ignore),
      );
      const env = yield* HostProcess.Environment;
      const success = yield* runTool(
        ChildProcess.make(
          executable,
          [
            "--background",
            "--factory-startup",
            "--disable-autoexec",
            "--offline-mode",
            "-t",
            "2",
            "--python-exit-code",
            "1",
            "--python",
            path.join(dir, "Fieldwork.py"),
          ],
          {
            cwd: dir,
            extendEnv: false,
            env: {
              HOME: profile,
              USERPROFILE: profile,
              APPDATA: profile,
              LOCALAPPDATA: profile,
              TMPDIR: profile,
              TEMP: profile,
              TMP: profile,
              PATH: env.PATH,
              ...(env.SystemRoot ? { SystemRoot: env.SystemRoot } : {}),
            },
          },
        ),
      );
      if (!success || (yield* fs.lstat(file)).type !== "File") return false;
      // Require an inspectable project before adding it to a portable ZIP.
      const bytes = Buffer.from(yield* fs.readFile(file));
      const privatePaths = [path.basename(dir), home, env.USERPROFILE].filter(
        (value): value is string => !!value && value.length > 3,
      );
      return (
        bytes.subarray(0, 7).toString() === "BLENDER" &&
        !privatePaths.some((value) => bytes.includes(value))
      );
    },
    Effect.scoped,
    Effect.timeout("3 minutes"),
    Effect.orElseSucceed(() => false),
  );
  const verifyMovie = Effect.fn("Studio.verifyMovie")(
    function* (file: string, format: StudioVersion["format"], expected: number, sound = false) {
      const probe = yield* spawner.spawn(
        ChildProcess.make("ffprobe", [
          "-v",
          "error",
          "-protocol_whitelist",
          "file",
          "-show_entries",
          "stream=codec_type,width,height,nb_frames,duration",
          "-of",
          "json",
          file,
        ]),
      );
      const raw = yield* Stream.mkString(Stream.decodeText(probe.all));
      if (Number(yield* probe.exitCode) !== 0) return false;
      const { streams } = yield* readProbe(raw);
      const { width, height, fps } = format;
      const timed = (duration?: string) => Math.abs(Number(duration) * fps - expected) <= 1;
      return (
        streams.some(
          (s) =>
            s.codec_type === "video" &&
            s.width === width &&
            s.height === height &&
            Number(s.nb_frames) === expected &&
            timed(s.duration),
        ) &&
        (!sound || streams.some((s) => s.codec_type === "audio" && timed(s.duration)))
      );
    },
    Effect.scoped,
    Effect.timeout("20 seconds"),
    Effect.orElseSucceed(() => false),
  );

  const renderMotion = Effect.fn("Studio.bloodshot")(
    function* (dir: string, project: EditorProject) {
      if (
        !path.isAbsolute(bloodshot) ||
        !(yield* fs.exists(path.join(bloodshot, "project"))) ||
        !(yield* fs.exists(path.join(bloodshot, "project_render")))
      ) {
        return "Bloodshot is unavailable on this host. Set FIELDWORK_BLOODSHOT_DIR to the folder containing project and project_render, or use the editable project in README.txt.";
      }
      // A Finder launch caches the minimal PATH in Config before the server locates the user's tools.
      const toolPath = (yield* HostProcess.Environment).PATH;
      // Bloodshot may leave its own staging files next to the target on failure. Keep the
      // entire attempt scoped and only move a verified output into the handoff.
      const scratch = yield* fs.makeTempDirectoryScoped({ directory: dir, prefix: ".motion-" });
      const file = path.join(scratch, "Motion.mp4");
      const success = yield* runTool(
        ChildProcess.make(
          path.join(bloodshot, "project"),
          ["render", path.join(dir, "bloodshot-vfx.json"), "-o", file],
          {
            cwd: scratch,
            extendEnv: false,
            env: {
              HOME: scratch,
              TMPDIR: scratch,
              PATH: toolPath,
              BLOODSHOT_PROJECT_RENDER: path.join(bloodshot, "project_render"),
            },
          },
        ),
      );
      if (!success)
        return "Bloodshot could not render Motion.mp4. Check FFmpeg, FFprobe and available space. See README.txt to retry.";
      if (!(yield* verifyMovie(file, project.format, project.duration, project.audio.length > 0)))
        return "The Bloodshot render did not match the timeline. Motion.mp4 was discarded. Check timing, dimensions and audio against the reference.";
      yield* fs.rename(file, path.join(dir, "Motion.mp4"));
      return null;
    },
    Effect.scoped,
    Effect.timeout("15 minutes"),
    Effect.orElseSucceed(
      () =>
        "Bloodshot could not start or took longer than 15 minutes. See README.txt to render the project separately.",
    ),
  );

  const handoff = Effect.fn("Studio.editorHandoff")(function* (
    dir: string,
    version: StudioVersion,
    options: ExportOptions,
    media: ReadonlyMap<string, { asset: StudioAsset; source: string }>,
    holds: ReadonlyMap<number, string>,
    stems: readonly string[],
    captions: EditorProject["captions"],
    titleFiles: ReadonlyMap<number, string>,
  ) {
    const { fps } = version.format;
    const clips: EditorItem[] = [];
    const urls = new Map<string, string>();
    const notes: string[] = [];
    const local = (file: string) => path.join(dir, ...file.split("/"));
    yield* fs.makeDirectory(local("Plates"));
    const conform = Effect.fnUntraced(function* (
      index: number,
      clip: StudioClip & { startFrame: number },
    ) {
      const file = "Plates/" + String(index + 1).padStart(3, "0") + ".mp4";
      const dest = local(file);
      const item = clip.assetId ? media.get(clip.assetId) : undefined;
      if (!item)
        return yield* new StudioError({
          code: "not_found",
          message: "One of the clips is missing from the export.",
        });
      const sourceFrames = assetFrames(item.asset, fps);
      const start = clip.sourceInFrame;
      const end = start + clip.durationFrames;
      const still = holds.get(index);
      const handle = options.handles && !still ? fps : 0;
      const head = Math.min(handle, start);
      const tail = Math.min(handle, Math.max(0, sourceFrames - end));
      const frames = head + clip.durationFrames + tail;
      if (still) yield* fs.copyFile(still, dest);
      else {
        if (item.asset.kind !== "video" || start < 0 || end > sourceFrames)
          return yield* new StudioError({
            code: "invalid",
            message: clip.name + " is outside the source. Check its trim points.",
          });
        yield* runFfmpeg(
          [
            "-protocol_whitelist",
            "file",
            "-threads",
            "2",
            "-ss",
            String((start - head) / fps),
            "-t",
            String((frames + 1) / fps),
            "-i",
            item.source,
            "-map",
            "0:v:0",
            "-an",
            "-vf",
            fitFrame(version.format, clip.crop) +
              ",tpad=stop_mode=clone:stop_duration=1,trim=end_frame=" +
              frames +
              ",setpts=PTS-STARTPTS",
            "-frames:v",
            String(frames),
            dest,
          ],
          "Could not prepare " + clip.name + " for editing. Check FFmpeg and free disk space.",
          undefined,
          fps,
        ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
      }
      if (!(yield* verifyMovie(dest, version.format, frames)))
        return yield* new StudioError({
          code: "unavailable",
          message:
            clip.name +
            " did not produce the expected number of frames. Check FFprobe and the source file.",
        });
      clips.push({
        name: clip.name,
        file,
        at: clip.startFrame,
        in: head,
        duration: clip.durationFrames,
        frames,
        sound: !!item.asset.hasAudio && clip.gain !== 0,
        voice: !!clip.voiceAssetId,
        ...(item.asset.credit ? { credit: item.asset.credit } : {}),
      });
    });
    for (const [i, clip] of timelineOf(version.clips).entries()) yield* conform(i, clip);
    const audio = stems.flatMap((file) => {
      const name = stemNames[file];
      return name
        ? [
            {
              name,
              file: "Audio/" + file,
              at: 0,
              in: 0,
              frames: version.durationFrames,
              duration: version.durationFrames,
            },
          ]
        : [];
    });
    const titles = clips.flatMap((item, index) => {
      const file = titleFiles.get(index);
      const overlay = version.clips[index]?.overlay;
      return file && overlay
        ? [
            {
              name: overlay.text,
              file,
              at: item.at,
              in: 0,
              duration: item.duration,
              frames: item.duration,
              overlay,
            },
          ]
        : [];
    });
    for (const item of [...clips, ...audio, ...titles])
      urls.set(item.file, (yield* path.toFileUrl(local(item.file))).href);
    const project: EditorProject = {
      name: version.name,
      format: version.format,
      duration: version.durationFrames,
      clips,
      titles,
      audio,
      captions,
    };
    const write = (file: string, body: string) => fs.writeFileString(local(file), body);
    yield* write("timeline.json", yield* encodeProject(project));
    const credits = clips.flatMap(({ file, credit }) =>
      credit
        ? [
            [
              file,
              [credit.title, credit.by, credit.source].filter(Boolean).join(" · "),
              credit.page,
              credit.license,
              credit.terms,
            ].join("\n"),
          ]
        : [],
    );
    if (credits.length)
      yield* write(
        "Credits.txt",
        credits.join("\n\n") +
          "\n\nCheck the source terms and describe your edits when required.\n",
      );
    yield* write("sequence.otio", otioProject(project));
    yield* write("Premiere.xml", premiereProject(project, urls));
    yield* write("Final Cut.fcpxml", finalCutProject(project, urls));
    const clean = bloodshotProject(project);
    yield* write("bloodshot.json", clean.body);
    // HyperFrames reserves *.motion.json for validation specs in the same directory.
    yield* write(
      "bloodshot-vfx.json",
      bloodshotProject(project, options.motionStyle ?? "product").body,
    );
    if (clean.skipped)
      notes.push(
        "Bloodshot omitted " +
          clean.skipped +
          " captions too large for a text layer. Use captions.srt for all words.",
      );
    yield* write("Fieldwork.py", rawAsset("studio/blender.raw.py"));
    if (options.blender && !(yield* nativeProject(dir))) {
      yield* fs.remove(local("Fieldwork.blend"), { force: true }).pipe(Effect.ignore);
      notes.push(
        "Could not build Fieldwork.blend. Set FIELDWORK_BLENDER to the Blender executable or use Fieldwork.py with Blender 4.4+ as described in README.txt.",
      );
    }
    if (options.motion) {
      if (clean.skipped) {
        notes.push(
          "Skipped Motion.mp4 to avoid losing captions. Shorten long captions before rendering again.",
        );
      } else {
        const issue = yield* renderMotion(dir, project);
        if (issue) {
          yield* fs.remove(local("Motion.mp4"), { force: true }).pipe(Effect.ignore);
          notes.push(issue);
        }
      }
    }
    return { project, notes };
  });
  return { handoff, nativeProject, verifyMovie, renderMotion };
});

export function editorInstructions(options: ExportOptions, transfer = false) {
  return [
    "",
    "Open an editable timeline",
    ...(transfer
      ? [
          "Fieldwork - open Studio > Edit footage and drop Editor.zip onto the editor. This saves a new cut with editable titles and prepared media.",
        ]
      : []),
    "Keep the folder together. Plates contains one silent, constant-frame-rate movie per edit with Studio framing applied. Audio contains aligned 48 kHz stereo stems when the cut has sound.",
    "On-screen text from Edit has its own transparent PNG layer in Titles. The words, appearance and frame ranges are in timeline.json. Replace a PNG or change the copy in Fieldwork and export again.",
    options.handles
      ? "Movie files may include up to a second of extra material at each end for trimming. Import the timeline to recover the correct in and out points."
      : "For a manual assembly in CapCut or another editor, place Plates in numeric order without transitions, add all Audio stems at zero and import captions.srt if present.",
    "Web players - use captions.vtt as a UTF-8 text/vtt captions track if present. The reference movie may already have captions burned in.",
    "DaVinci Resolve - import sequence.otio as a timeline. Relink Plates, Titles and Audio if prompted. Caption markers are included. For subtitles import the SRT.",
    "Premiere Pro - import Premiere.xml (Final Cut Pro 7 interchange) and add captions.srt if present.",
    "Final Cut Pro - import Final Cut.fcpxml. Captions are connected to the shot where they start.",
    transfer
      ? "For XML, relink the placeholder Fieldwork paths to Plates, Titles and Audio after extraction. Check sync and color against the reference before delivery."
      : "XML uses absolute media paths on this host. After moving the folder, relink from Plates, Titles and Audio. Verify sync and color against the reference before delivery.",
    transfer
      ? "HyperFrames - open the extracted folder as a project. Its index.html uses the prepared plates and any separate audio stems."
      : "HyperFrames - open this folder as a project. Its index.html uses original sources and the reference mix or separate audio stems.",
    "",
    "Blender Video Sequencer",
    "Open Fieldwork.blend if present. The Home key fits all strips. To build a new copy, run the following from this folder in a terminal with Blender 4.4+ on PATH. Move any existing Fieldwork.blend first.",
    'blender --background --factory-startup --disable-autoexec --offline-mode --python-exit-code 1 --python "Fieldwork.py"',
    "Run scripts only from your own trusted export. The script loads timeline.json and the local plates and stems into a new Video Editing workspace.",
    "",
    "Bloodshot (experimental, project schema v1 tested with 0.1.1)",
    ...(options.motion
      ? [
          "Motion.mp4, when present, is a separate preview. Compare it with the reference before using it as a new master.",
        ]
      : []),
    "bloodshot.json is the clean edit. bloodshot-vfx.json uses the " +
      (options.motionStyle ?? "product") +
      " treatment. Captions are separate text layers. Check line breaks before delivery.",
    "From a configured Bloodshot checkout, replace PATH with the full path to this folder.",
    './scripts/bloodshot project validate "PATH/bloodshot.json"',
    './scripts/bloodshot project render "PATH/bloodshot-vfx.json" -o "PATH/Motion.mp4"',
    "",
    "Bring the final movie back through Videos > More > Use a finished file. Only confirm shot mapping if timing still matches.",
  ];
}
