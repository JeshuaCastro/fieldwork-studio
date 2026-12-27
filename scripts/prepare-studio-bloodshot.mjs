// Stage only the two local macOS render hosts and the notices that accompany them.
// Run after setup in a trusted checkout of the pinned open-source revision.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const revision = "ff7732d4d40683674059ffa9d87e336167136947";
const toolchain = "blood-0.0.23-f3fc22cb0";
const folder = "bloodshot-v0.1.1-mac-arm64";

export function localMotionDirectory(env) {
  // An explicit empty value requests a local app without the optional runtime.
  if (env.FIELDWORK_DESKTOP_BLOODSHOT_DIR !== undefined) return env.FIELDWORK_DESKTOP_BLOODSHOT_DIR;
  if (!env.FIELDWORK_TOOLS) return "";
  const prepared = NodePath.resolve(env.FIELDWORK_TOOLS, folder);
  return NodeFS.existsSync(prepared) ? prepared : "";
}

function prepare(checkout, tools) {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone host check before compiling the two arm64 binaries.
  if (process.platform !== "darwin" || process.arch !== "arm64")
    throw Error("Local Bloodshot packaging needs an Apple silicon Mac.");
  if (!checkout || !tools || !NodePath.isAbsolute(tools))
    throw Error("Set FIELDWORK_TOOLS and pass the Bloodshot source directory.");
  const target = NodePath.join(tools, folder);
  if (NodeFS.existsSync(target)) throw Error("Already prepared at " + target);
  const cwd = NodeFS.realpathSync(checkout);
  const run = (command, args) =>
    NodeChildProcess.execFileSync(command, args, { cwd, encoding: "utf8" }).trim();
  if (run("git", ["rev-parse", "HEAD"]) !== revision || run("git", ["status", "--porcelain"]))
    throw Error("Use a clean Bloodshot checkout at " + revision);
  const notices = NodePath.join(".toolchain", toolchain, "bin");
  if (!NodeFS.existsSync(NodePath.join(cwd, notices)))
    throw Error("Run ./scripts/bloodshot setup in the pinned checkout first.");
  run("./scripts/bloodshot", ["project", "--help"]);
  run("./scripts/bloodshot", ["_project-render", "--build-only"]);
  const stage = NodeFS.mkdtempDisposableSync(target + ".stage-");
  try {
    const copy = (source, name) => {
      const file = NodePath.join(cwd, source);
      if (NodeFS.realpathSync(file) !== file || !NodeFS.lstatSync(file).isFile())
        throw Error("Expected a regular file at " + file);
      NodeFS.copyFileSync(file, NodePath.join(stage.path, name), NodeFS.constants.COPYFILE_EXCL);
    };
    for (const host of ["project", "project_render"]) {
      const binary = NodePath.join("target", host);
      run("/usr/bin/lipo", [binary, "-verify_arch", "arm64"]);
      NodeFS.accessSync(NodePath.join(cwd, binary), NodeFS.constants.X_OK);
      copy(binary, host);
    }
    NodeFS.mkdirSync(NodePath.join(stage.path, "Blood"));
    for (const file of ["LICENSE", "THIRD-PARTY-NOTICES.md", "UNICODE-LICENSE.txt"]) {
      if (file !== "UNICODE-LICENSE.txt") copy(file, file);
      copy(NodePath.join(notices, file), NodePath.join("Blood", file));
    }
    NodeFS.writeFileSync(
      NodePath.join(stage.path, "SOURCE.txt"),
      [
        "Bloodshot v0.1.1",
        "https://github.com/anomalyco/bloodshot/tree/" + revision,
        "Compiled for macOS arm64 with the project's pinned Blood 0.0.23 (f3fc22cb0).",
        "This directory contains the project and project_render commands and their license notices.",
        "FFmpeg and FFprobe run separately on the host.",
        "",
      ].join("\n"),
    );
    NodeFS.renameSync(stage.path, target);
    console.log("Prepared " + target);
  } finally {
    stage.remove();
  }
}

if (process.argv[1] === NodeURL.fileURLToPath(import.meta.url))
  prepare(process.argv[2], process.env.FIELDWORK_TOOLS);
