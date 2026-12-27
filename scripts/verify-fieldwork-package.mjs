// Smoke-test the actual archive without reading the user's Fieldwork or T3 Code profiles.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeEvents from "node:events";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import {
  archiveName,
  buildEnv,
  checkClient,
  checkNotices,
  npm,
  releaseName,
  version,
} from "./fieldwork-package.mjs";

export const packageDir = (prefix) =>
  NodePath.join(prefix, NodePath.sep === "\\" ? "" : "lib", "node_modules", releaseName);

function profile(home) {
  const env = buildEnv(process.env);
  for (const key of Object.keys(env))
    if (/^(?:APP_VERSION|VITE_|FIELDWORK_|VP_|XDG_|COREPACK_)/u.test(key)) delete env[key];
  return {
    ...env,
    HOME: home,
    USERPROFILE: home,
    LOCALAPPDATA: home,
    APPDATA: home,
    XDG_DATA_HOME: NodePath.join(home, "local"),
    XDG_CONFIG_HOME: NodePath.join(home, "config"),
    XDG_CACHE_HOME: NodePath.join(home, "cache"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: NodePath.join(home, ".gitconfig"),
    FIELDWORK_HOME: NodePath.join(home, ".fieldwork"),
    TMP: home,
    TEMP: home,
    TMPDIR: home,
    NO_COLOR: "1",
    npm_config_userconfig: NodePath.join(home, ".npmrc"),
    npm_config_cache: NodePath.join(home, "npm-cache"),
  };
}

async function freePort() {
  const server = NodeNet.createServer();
  server.listen(0, "127.0.0.1");
  await NodeEvents.once(server, "listening");
  const { port } = server.address();
  server.close();
  await NodeEvents.once(server, "close");
  return port;
}

async function checkTerminal(installed, cwd, env) {
  const load = NodeModule.createRequire(NodePath.join(installed, "package.json"));
  const pty = load("node-pty");
  const terminal = pty.spawn(process.execPath, ["-e", "process.stdout.write('fieldwork-ready')"], {
    cwd,
    env,
    cols: 80,
    rows: 24,
  });
  let output = "";
  try {
    await new Promise((resolve, reject) => {
      const limit = setTimeout(() => reject(new Error("Terminal did not exit")), 12000);
      terminal.onData((chunk) => {
        output += chunk;
      });
      terminal.onExit(({ exitCode }) => {
        clearTimeout(limit);
        if (exitCode !== 0) reject(new Error("Terminal exited with code " + exitCode));
        else resolve();
      });
    });
    NodeAssert.ok(
      output.includes("fieldwork-ready"),
      "Terminal could not run the installed Node executable",
    );
  } finally {
    try {
      terminal.kill();
    } catch {
      /* Process already exited. */
    }
  }
}

export async function exercise(prefix, home, walk) {
  const env = profile(home);
  const cwd = NodePath.join(home, "sample project");
  NodeFS.mkdirSync(cwd, { recursive: true });
  const installed = packageDir(prefix);
  const manifest = JSON.parse(
    NodeFS.readFileSync(NodePath.join(installed, "package.json"), "utf8"),
  );
  NodeAssert.equal(manifest.name, releaseName);
  NodeAssert.equal(manifest.version, version);
  NodeAssert.equal(manifest.license, "MIT");
  NodeAssert.equal(manifest.scripts, undefined);
  NodeAssert.deepEqual(Object.keys(manifest.bin), ["fieldwork"]);
  checkNotices(installed);
  checkClient(NodePath.join(installed, "dist/client"));
  await checkTerminal(installed, cwd, env);
  const win = NodePath.sep === "\\";
  const file = win ? process.execPath : NodePath.join(prefix, "bin/fieldwork");
  const first = win ? [NodePath.join(installed, manifest.bin.fieldwork)] : [];
  if (win) NodeAssert.ok(NodeFS.existsSync(NodePath.join(prefix, "fieldwork.cmd")));
  const cli = (...args) =>
    NodeChildProcess.execFileSync(file, [...first, ...args], {
      env,
      cwd,
      encoding: "utf8",
      timeout: 120000,
    });
  NodeAssert.equal(cli("--version").trim(), `fieldwork v${version}`);
  const { NO_COLOR: _color, ...ttyEnv } = env;
  const ttyVersion = NodeChildProcess.execFileSync(file, [...first, "--version"], {
    cwd,
    env: { ...ttyEnv, FORCE_COLOR: "1" },
    encoding: "utf8",
    timeout: 20000,
  });
  NodeAssert.equal(NodeUtil.stripVTControlCharacters(ttyVersion).trim(), `fieldwork v${version}`);
  NodeAssert.doesNotMatch(cli("auth", "--help"), /T3 Connect|connect-device/u);
  const help = cli("--help");
  NodeAssert.match(help, /unofficial fork of T3 Code/u);
  NodeAssert.doesNotMatch(help, /npx (?:t3|fieldwork)\b|T3 Connect|fieldwork\.invalid/u);
  const diagnosis = cli("doctor", "--studio");
  for (const item of [
    "FFmpeg + ffprobe",
    "Editor.zip",
    "Blender",
    "Bloodshot",
    "Claude agent",
    "Cursor agent",
    "Dictation cleanup",
  ])
    NodeAssert.ok(diagnosis.includes(item), `Missing ${item} in Studio diagnostics`);
  NodeAssert.ok(
    !NodeFS.existsSync(NodePath.join(home, ".fieldwork/userdata/studio")),
    "Diagnostics must not create a project",
  );
  NodeAssert.ok(
    !NodeFS.readdirSync(home).some((name) => name.startsWith("fieldwork-studio-doctor-")),
    "Diagnostics leaked temporary files",
  );
  NodeAssert.ok(!/fieldwork up|npx (?:t3|fieldwork)\b/u.test(cli("serve", "--help")));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = NodeChildProcess.spawn(
    file,
    [...first, "serve", "--host", "127.0.0.1", "--port", String(port)],
    {
      env,
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  const closed = NodeEvents.once(child, "close");
  const stop = () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  let deadline;
  try {
    const pairing = await new Promise((resolve, reject) => {
      deadline = setTimeout(() => reject(Error("No pairing address after 60s")), 60000);
      closed.then(
        ([code, signal]) => reject(Error(`Server exited before startup (${code ?? signal})`)),
        reject,
      );
      for (const pipe of [child.stdout, child.stderr]) {
        pipe.on("data", (data) => {
          output = (output + data.toString()).slice(-65000);
          const match = /pairing\s*url: (https?:\/\/\S+)[\r\n]/iu.exec(output);
          if (match) resolve(match[1]);
        });
      }
    });
    clearTimeout(deadline);
    NodeAssert.ok(
      new URL(pairing).origin === base,
      "Server did not bind to requested loopback port",
    );
    const get = async (endpoint) => {
      const res = await fetch(base + endpoint, {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
      });
      NodeAssert.equal(res.status, 200, endpoint);
      return res;
    };
    const html = await (await get("/")).text();
    NodeAssert.ok(html.includes("<title>Fieldwork</title>"));
    const mod = html.match(/<script [^>]*src="(\/assets\/[^"]+\.js)"/u)?.[1];
    NodeAssert.ok(mod, "Missing JS module");
    NodeAssert.match((await get(mod)).headers.get("content-type"), /javascript/iu);
    const licenses = await (await get("/third-party-licenses.json")).json();
    NodeAssert.ok(
      licenses.entries.some(
        (item) => item.name.includes("T3 Code source") && item.noticeText.includes("T3 Tools Inc."),
      ),
    );
    if (walk) await walk({ pairing, base, installed, cwd, env, home, cli });
    NodeAssert.ok(!NodeFS.existsSync(NodePath.join(home, ".t3/userdata")));
    console.log(
      "Verified CLI, terminal, version, independent profile, loopback server, web assets and licenses.",
    );
  } catch (error) {
    const errors = output
      .split(/\r?\n/u)
      .filter(
        (line) =>
          /Error|failed|cannot find/iu.test(line) &&
          !/(?:https?:|pair|token|settings|credential)/iu.test(line),
      );
    console.error(errors.join("\n").slice(-1200));
    throw error;
  } finally {
    clearTimeout(deadline);
    stop();
    const hard = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }, 12000);
    await closed.finally(() => {
      clearTimeout(hard);
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
    });
  }
}

// A successful npm publish can leave latest pointing at a temporary placeholder.
// Require both the advertised version and the exact archive before installing.
export function registrySpec(metadata, archive) {
  NodeAssert.equal(metadata.name, releaseName);
  NodeAssert.equal(
    metadata.version,
    version,
    `npm latest is ${metadata.version}, expected ${version}. Check publication status before retrying.`,
  );
  NodeAssert.equal(
    metadata.dist?.integrity,
    "sha512-" + NodeCrypto.createHash("sha512").update(archive).digest("base64"),
    "npm and the tested archive have different integrity values",
  );
  // Pin the install so a change to the latest tag cannot switch releases during this check.
  return `${releaseName}@${version}`;
}

export async function verify(tarball, walk, { fromRegistry = false } = {}) {
  const sum = NodeFS.readFileSync(tarball + ".sha256", "utf8")
    .trim()
    .split(/\s+/u);
  const archive = NodeFS.readFileSync(tarball);
  NodeAssert.deepEqual(sum, [
    NodeCrypto.createHash("sha256").update(archive).digest("hex"),
    archiveName,
  ]);
  const work = NodeFS.mkdtempDisposableSync(
    NodePath.join(NodeFS.realpathSync(NodeOS.tmpdir()), "fieldwork-verify-"),
  );
  try {
    const prefix = NodePath.join(work.path, "install");
    const env = profile(work.path);
    const registry = "--registry=https://registry.npmjs.org/";
    let spec = tarball;
    if (fromRegistry) {
      const metadata = npm(
        ["view", `${releaseName}@latest`, "--json", "--prefer-online", registry],
        { cwd: work.path, env, encoding: "utf8", timeout: 60_000 },
      );
      spec = registrySpec(JSON.parse(metadata), archive);
      console.log(`Verified npm latest and SHA-512 integrity for ${spec}.`);
    }
    npm(
      [
        "install",
        "--global",
        "--prefix",
        prefix,
        "--no-audit",
        "--no-fund",
        "--no-update-notifier",
        registry,
        spec,
      ],
      { cwd: work.path, env, stdio: "inherit", timeout: 300_000 },
    );
    await exercise(prefix, work.path, walk);
  } finally {
    work.remove();
  }
}

if (import.meta.main) {
  const { positionals, values } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: { browser: { type: "boolean" }, "from-registry": { type: "boolean" } },
  });
  const walk = values.browser ? (await import("./studio-browser.mjs")).testCreativeFlow : undefined;
  await verify(NodePath.resolve(positionals[0] ?? NodePath.join("release", archiveName)), walk, {
    fromRegistry: values["from-registry"],
  });
}
