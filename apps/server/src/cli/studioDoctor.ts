import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import packageJson from "../../package.json" with { type: "json" };
import * as ServerConfig from "../config.ts";
import { makeEditorCheck } from "../studio/editorCheck.ts";
import { makeEditorHandoff } from "../studio/editorHandoff.ts";
import { makeEditorZip } from "../studio/editorZip.ts";
import { hasStudioPackage } from "@t3tools/shared/HostProcess";

const peers = [
  ["Claude agent", "@anthropic-ai/claude-agent-sdk"],
  ["Cursor agent", "@cursor/sdk"],
  ["Dictation cleanup", "onnxruntime-node"],
] as const;

const status = (name: string, available: boolean | null, fix: string) =>
  available === null
    ? `  – ${name} skipped until FFmpeg works`
    : available
      ? `  ✓ ${name} ready`
      : `  – ${name} unavailable. ${fix}`;

export const runStudioDoctor = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* ServerConfig.ServerConfig;
  // Scope all generated clips and working directories outside the user's profile.
  const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "fieldwork-studio-doctor-" });
  const check = yield* makeEditorCheck(yield* makeEditorHandoff, yield* makeEditorZip).pipe(
    Effect.provide(ServerConfig.layer({ ...config, stateDir })),
  );
  yield* Console.log("Fieldwork Studio · testing a half-second export");
  const result = yield* check();
  yield* Console.log(
    status(
      "FFmpeg + ffprobe",
      result.video,
      "Install FFmpeg with ffprobe, libx264 and AAC on PATH.",
    ),
  );
  yield* Console.log(
    status(
      "Editor.zip",
      result.zip,
      "Check write access and free space in your temporary directory.",
    ),
  );
  yield* Console.log(
    status("Blender", result.blender, "Set FIELDWORK_BLENDER to the Blender 4.4+ executable."),
  );
  yield* Console.log(
    status(
      "Bloodshot",
      result.motion,
      "Set FIELDWORK_BLOODSHOT_DIR to the folder containing project and project_render.",
    ),
  );
  yield* Console.log("Optional packages · presence only, no sign-in or downloads");
  for (const [title, name] of peers) {
    const spec = `${name}@${packageJson.dependencies[name]}`;
    yield* Console.log(
      hasStudioPackage(name)
        ? `  ✓ ${title} installed`
        : `  – ${title} optional. npm install ${spec}`,
    );
  }
  yield* Console.log(
    "Install optional packages alongside Fieldwork. Add --global for a global installation and restart Fieldwork.",
  );
}).pipe(Effect.scoped);
