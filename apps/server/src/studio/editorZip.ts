import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import { openZipArchive } from "../zipArchive.ts";
import { editorInstructions } from "./editorHandoff.ts";
import { finalCutProject, premiereProject, type EditorProject } from "./editorProjects.ts";
import { hyperframesProject } from "./hyperframes.ts";

/** Prepare a transfer without the campaign manifest, clearance notes, originals or host XML paths.
 * Never walk the user's export directory. Only explicit, generated names belong in a ZIP. */
export const makeEditorZip = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const windows = (yield* HostProcess.Platform) === "win32";
  return Effect.fn("Studio.editorZip")(
    function* (
      dir: string,
      project: EditorProject,
      options: Parameters<typeof editorInstructions>[0],
    ) {
      const stage = yield* fs.makeTempDirectoryScoped({ directory: dir, prefix: ".transfer-" });
      const packed = new Map<string, number>();
      const assetPaths = new Map<string, string>();
      const add = Effect.fnUntraced(function* (file: string, body?: string) {
        const dest = path.join(stage, file);
        if (body !== undefined) yield* fs.writeFileString(dest, body);
        else {
          const source = path.join(dir, file);
          if ((yield* fs.lstat(source)).type !== "File") return false;
          yield* fs.link(source, dest).pipe(Effect.catch(() => fs.copyFile(source, dest)));
        }
        packed.set(file, Number((yield* fs.stat(dest)).size));
        return true;
      });
      yield* fs.makeDirectory(path.join(stage, "Plates"));
      yield* fs.makeDirectory(path.join(stage, "Audio"));
      if (project.titles.length) yield* fs.makeDirectory(path.join(stage, "Titles"));
      if (project.captions.length) {
        yield* fs.makeDirectory(path.join(stage, "Fonts"));
        if (!(yield* add("Fonts/DMSans-Bold.ttf")) || !(yield* add("Fonts/OFL.txt"))) return false;
      }
      for (const { file } of [...project.clips, ...project.audio, ...project.titles]) {
        if (!(yield* add(file))) return false;
        assetPaths.set(file, "file:///Fieldwork/" + file);
      }
      for (const file of [
        "timeline.json",
        ...(project.clips.some((clip) => clip.credit) ? ["Credits.txt"] : []),
        "sequence.otio",
        "bloodshot.json",
        "bloodshot-vfx.json",
        "Fieldwork.py",
      ]) {
        if (!(yield* add(file))) return false;
      }
      for (const file of [
        "Reference.mp4",
        "Motion.mp4",
        "Fieldwork.blend",
        "captions.srt",
        "captions.vtt",
      ]) {
        if ((yield* fs.exists(path.join(dir, file))) && !(yield* add(file))) return false;
      }
      yield* add("Premiere.xml", premiereProject(project, assetPaths));
      yield* add("Final Cut.fcpxml", finalCutProject(project, assetPaths));
      yield* add("index.html", hyperframesProject(project));
      yield* add(
        "README.txt",
        [
          "Fieldwork · " + project.name,
          "Extract this folder before opening the project.",
          "This package contains prepared media for the edit. Ask the sender for originals if you need to reframe or grade.",
          ...editorInstructions(options, true),
        ].join("\n"),
      );
      const name = "Editor.zip";
      const files = Array.from(packed.keys());
      const command = windows
        ? ChildProcess.make("tar", ["-a", "-cf", name, ...files], { cwd: stage })
        : ChildProcess.make("zip", ["-0", "-q", "-X", name, ...files], {
            cwd: stage,
            extendEnv: false,
            env: { PATH: (yield* HostProcess.Environment).PATH },
          });
      const proc = yield* spawner.spawn(command);
      yield* Stream.runDrain(proc.all);
      if (Number(yield* proc.exitCode) !== 0) return false;
      const archive = path.join(stage, name);
      const valid = yield* Effect.scoped(
        Effect.gen(function* () {
          const zip = yield* openZipArchive(archive, (message) => message);
          if (zip.entryCount !== packed.size) return false;
          for (let entry = yield* zip.next; entry; entry = yield* zip.next) {
            if (packed.get(entry.fileName) !== entry.uncompressedSize) return false;
            packed.delete(entry.fileName);
          }
          return packed.size === 0;
        }),
      );
      if (valid) yield* fs.rename(archive, path.join(dir, name));
      return valid;
    },
    Effect.scoped,
    Effect.timeout("10 minutes"),
    Effect.orElseSucceed(() => false),
  );
});
