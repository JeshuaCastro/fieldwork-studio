#!/usr/bin/env node
import * as fs from "node:fs/promises";
import { createReadStream, createWriteStream, realpathSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { arch, homedir, platform } from "node:os";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

export const platforms = {
  darwin: ["mac", "dmg"],
  win32: ["win", "exe"],
  linux: ["linux", "AppImage"],
};
export function select(os = platform(), cpu = arch(), env = process.env, run = execFileSync) {
  if (os === "darwin" && cpu === "x64") {
    try {
      if (
        run("/usr/sbin/sysctl", ["-in", "sysctl.proc_translated"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim() === "1"
      )
        cpu = "arm64";
    } catch {
      /* Intel Mac */
    }
  }
  if (
    os === "win32" &&
    [env.PROCESSOR_ARCHITEW6432, env.PROCESSOR_ARCHITECTURE].some(
      (v) => v?.toUpperCase() === "ARM64",
    )
  )
    cpu = "arm64";
  if (!Object.hasOwn(platforms, os) || !["x64", "arm64"].includes(cpu))
    throw Error("No desktop installer for " + os + " " + cpu);
  const [name, extension] = platforms[os];
  return { os, key: name + "-" + cpu, extension };
}
export function asset(manifest, target) {
  const { version, sha256 } = manifest;
  const name = "Fieldwork-" + version + "-" + target.key + "." + target.extension;
  if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[a-f0-9]{64}$/.test(sha256[name] ?? ""))
    throw Error("Missing release checksum for " + name);
  return {
    name,
    sha: sha256[name],
    url:
      "https://github.com/JeshuaCastro/fieldwork-studio/releases/download/v" + version + "/" + name,
  };
}
async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}
export async function download(asset, dir, request = fetch) {
  const path = join(dir, asset.name);
  await fs.mkdir(dir, { recursive: true });
  const stat = await fs.lstat(path).catch((err) => {
    if (err.code !== "ENOENT") throw err;
  });
  if (stat) {
    if (!stat.isFile() || (await digest(path)) !== asset.sha)
      throw Error(
        "A different file already exists at " + path + ". Choose another folder with --dir.",
      );
    return path;
  }
  const temp = await fs.mkdtemp(join(dir, ".fieldwork-"));
  try {
    const file = join(temp, asset.name);
    const response = await request(asset.url, { signal: AbortSignal.timeout(1800000) });
    if (!response.ok || !response.body)
      throw Error("Download failed (HTTP " + response.status + "). Please try again.");
    await pipeline(response.body, createWriteStream(file, { flags: "wx", mode: 0o600 }));
    if ((await digest(file)) !== asset.sha)
      throw Error("Checksum mismatch. The downloaded file was discarded.");
    await fs.link(file, path);
    return path;
  } finally {
    await fs.rm(temp, { recursive: true, force: true });
  }
}
export async function openInstaller(path, target, launch = spawn) {
  if (target.os === "linux") await fs.chmod(path, 0o700);
  const mac = target.os === "darwin";
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  await new Promise((resolve, reject) => {
    const child = launch(mac ? "/usr/bin/open" : path, mac ? [path] : [], {
      env,
      detached: !mac,
      stdio: "ignore",
    });
    child.once("error", reject);
    if (mac)
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(Error("Open the downloaded disk image in Finder.")),
      );
    else
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
  });
}
async function main() {
  const { values } = parseArgs({
    options: {
      "download-only": { type: "boolean" },
      dir: { type: "string" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help)
    return console.log(
      "npx fieldwork-studio [--download-only] [--dir PATH]\nDownload and open the desktop app installer for this computer.",
    );
  const manifest = JSON.parse(await fs.readFile(new URL("desktop.json", import.meta.url), "utf8"));
  if (values.version) return console.log("Fieldwork desktop v" + manifest.version);
  const target = select(),
    file = asset(manifest, target);
  console.log("Downloading " + file.name + " from the Fieldwork GitHub release…");
  const path = await download(file, resolve(values.dir || join(homedir(), "Downloads")));
  console.log("Verified SHA-256 • " + path);
  if (values["download-only"]) return;
  if (target.os === "darwin")
    console.log("Drag Fieldwork into Applications. This preview has not been notarized by Apple.");
  if (target.os === "win32") console.log("Opening the unsigned Windows preview installer.");
  if (target.os === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    await fs.chmod(path, 0o700);
    return console.log("Open the AppImage from your Linux desktop.");
  }
  await openInstaller(path, target);
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message + "\nDirect downloads: https://tryfieldwork.vercel.app/#install");
    process.exitCode = 1;
  });
}
