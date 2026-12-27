// Build the browser and server together, then npm-pack only the curated delivery directory.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { selectCliRuntimeExternalDependencies } from "./lib/cli-external-packages.ts";
import { findEsmImportsOfExternalPackages } from "./lib/cli-executable-imports.ts";
import server from "../apps/server/package.json" with { type: "json" };

export const root = NodePath.resolve(import.meta.dirname, "..");
export const releaseName = "fieldwork-studio";
export const version = server.version;
export const archiveName = `${releaseName}-${version}.tgz`;
const serverDir = NodePath.join(root, "apps/server");
const read = (file) => NodeFS.readFileSync(file, "utf8");
const sha256 = (file) =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(file)).digest("hex");
const optional = new Set(["@anthropic-ai/claude-agent-sdk", "@cursor/sdk", "onnxruntime-node"]);
export const documents = [
  "LICENSE",
  "NOTICE.md",
  "TRADEMARK.md",
  "docs/user/studio.md",
  "third-party-licenses/LGPL-3.0-and-GPL-3.0.txt",
  "third-party-licenses/resvg-wasm-2.6.2.txt",
];

// Resolve ranges and workspace catalogs to the actual versions used by the frozen install.
// Native bindings are installed by npm on the user's platform. Never copy this host's node_modules.
export function packageManifest() {
  NodeAssert.equal(server.name, releaseName);
  NodeAssert.equal(server.private, true);
  NodeAssert.match(version, /^\d+\.\d+\.\d+$/u);
  const external = selectCliRuntimeExternalDependencies(server.dependencies);
  const dependencies = {};
  const peerDependencies = {};
  for (const name of ["@anthropic-ai/claude-agent-sdk", ...Object.keys(external)].sort()) {
    const dep = JSON.parse(read(NodePath.join(serverDir, "node_modules", name, "package.json")));
    NodeAssert.equal(dep.name, name);
    NodeAssert.match(dep.version, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u);
    (optional.has(name) ? peerDependencies : dependencies)[name] = dep.version;
  }
  return {
    name: releaseName,
    version,
    description:
      "Fieldwork Studio • local video editing, product campaigns and ad reporting. Unofficial fork of T3 Code.",
    license: "MIT",
    keywords: ["video-editing", "creative-tools", "marketing", "ecommerce", "storyboard", "mcp"],
    type: "module",
    bin: { fieldwork: "./dist/bin.mjs" },
    engines: { node: ">=24.14.0" },
    os: ["darwin", "linux", "win32"],
    cpu: ["arm64", "x64"],
    files: ["dist", ...documents],
    dependencies,
    peerDependencies,
    peerDependenciesMeta: Object.fromEntries([...optional].map((id) => [id, { optional: true }])),
    repository: { type: "git", url: "git+https://github.com/JeshuaCastro/fieldwork-studio.git" },
    homepage: "https://github.com/JeshuaCastro/fieldwork-studio#readme",
    bugs: { url: "https://github.com/JeshuaCastro/fieldwork-studio/issues" },
    publishConfig: { access: "public", registry: "https://registry.npmjs.org/" },
  };
}

export function buildEnv(env) {
  const pass = [
    "HOME",
    "USER",
    "USERPROFILE",
    "HOMEDRIVE",
    "HOMEPATH",
    "PATH",
    "PATHEXT",
    "SYSTEMROOT",
    "COMSPEC",
    "WINDIR",
    "LOCALAPPDATA",
    "APPDATA",
    "TMP",
    "TEMP",
    "TMPDIR",
    "LANG",
    "LC_ALL",
    "VP_HOME",
    "VITE_PLUS_HOME",
    "COREPACK_HOME",
    "NODE_EXTRA_CA_CERTS",
    "XDG_CACHE_HOME",
  ];
  const values = Object.fromEntries(
    Object.entries(env).filter(([k]) => pass.includes(k.toUpperCase())),
  );
  return {
    ...values,
    CI: "1",
    APP_VERSION: version,
    FIELDWORK_NPM_BUILD: "1",
    FIELDWORK_WEB_SOURCEMAP: "0",
  };
}

export function build() {
  const env = buildEnv(process.env);
  NodeChildProcess.execFileSync(process.execPath, ["--run", "build"], {
    cwd: NodePath.join(root, "apps/web"),
    env,
    stdio: "inherit",
  });
  NodeChildProcess.execFileSync(process.execPath, ["scripts/cli.ts", "build"], {
    cwd: serverDir,
    env,
    stdio: "inherit",
  });
}

export function checkNotices(directory) {
  // Compare with the two notice files in the upstream revision recorded in NOTICE.md.
  const originals = {
    LICENSE: "935d8f2af0c703f9c39517ee57cc4930b19d02d533be930b63f0e82f93614b43",
    "TRADEMARK.md": "a2aeff79391de7b582a70bb74973112f9d0b90b7e3bf05bfcd1e89ce555481c5",
  };
  for (const [name, expected] of Object.entries(originals)) {
    const contents = read(NodePath.join(directory, name)).replaceAll("\r\n", "\n");
    NodeAssert.equal(
      NodeCrypto.createHash("sha256").update(contents).digest("hex"),
      expected,
      name,
    );
  }
  for (const doc of ["README.md", "NOTICE.md"]) {
    const content = read(NodePath.join(directory, doc));
    NodeAssert.match(content, /unofficial fork of \[?T3 Code/u);
    NodeAssert.match(
      content,
      /not affiliated with, endorsed by, maintained by or supported by T3 Tools, Inc\./u,
    );
  }
}

const webIcons = {
  "favicon.ico": "web-favicon.ico",
  "favicon-16x16.png": "web-favicon-16x16.png",
  "favicon-32x32.png": "web-favicon-32x32.png",
  "icon-192x192.png": "web-icon-192x192.png",
  "icon-512x512.png": "web-icon-512x512.png",
  "apple-touch-icon.png": "web-apple-touch-180.png",
};

export function checkClient(client) {
  const web = JSON.parse(read(NodePath.join(client, "manifest.webmanifest")));
  NodeAssert.equal(web.name, "Fieldwork");
  NodeAssert.equal(web.short_name, "Fieldwork");
  const html = read(NodePath.join(client, "index.html"));
  for (const entry of [html, read(NodePath.join(client, "epub-preview.html"))]) {
    NodeAssert.ok(
      entry.includes("<title>Fieldwork</title>"),
      "Unexpected title on a Fieldwork entry page",
    );
  }
  for (const [target, icon] of Object.entries(webIcons))
    NodeAssert.equal(
      sha256(NodePath.join(client, target)),
      sha256(NodePath.join(root, "assets/fieldwork", icon)),
      target,
    );
  for (const file of NodeFS.readdirSync(NodePath.join(client, "assets"))) {
    NodeAssert.doesNotMatch(
      file,
      /^(?:Browser|Electron)ManagedAuthShell-/u,
      "Hosted sign-in must stay out of the local npm build",
    );
    NodeAssert.doesNotMatch(
      file,
      /^(?:t3-(?:black|white|logo|blueprint|icon|wordmark)|T3AppIcon|T3Wordmark)/iu,
      "Unexpected upstream brand asset",
    );
    if (/\.(?:png|ico)$/iu.test(file))
      NodeAssert.notEqual(
        sha256(NodePath.join(client, "assets", file)),
        "0a380d584db609cff025d0b99965062358021378f2102cf37196c616e444d1c8",
        "Unexpected upstream icon",
      );
  }
  const decoder = NodeFS.readdirSync(NodePath.join(client, "assets")).filter((file) =>
    /^heic-to-[\w-]+\.js$/u.test(file),
  );
  NodeAssert.equal(decoder.length, 1, "The replaceable HEIC decoder must remain a separate module");
  const notices = JSON.parse(read(NodePath.join(client, "third-party-licenses.json")));
  NodeAssert.equal(notices.schemaVersion, 1);
  for (const bundle of ["web", "server"]) {
    NodeAssert.ok(
      notices.entries.some((item) => item.bundles.includes(bundle) && item.noticeText?.trim()),
      `Missing ${bundle} notices`,
    );
  }
  for (const [, asset] of html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/gu)) {
    NodeAssert.ok(NodeFS.existsSync(NodePath.join(client, asset)), `Missing web asset ${asset}`);
  }
}

export function checkPackageFiles(files) {
  for (const name of [
    ...documents,
    "package.json",
    "README.md",
    "dist/bin.mjs",
    "dist/studio-graphic-worker.mjs",
    "dist/claude-history-worker.mjs",
    "dist/client/index.html",
    "dist/client/third-party-licenses.json",
  ])
    NodeAssert.ok(files.includes(name), `Missing package file ${name}`);
  for (const name of files) {
    NodeAssert.ok(
      !name.includes("\\") && NodePath.posix.normalize(name) === name && !name.endsWith("/"),
      "Unsafe archive path",
    );
    if (documents.includes(name) || name === "package.json" || name === "README.md") continue;
    NodeAssert.match(name, /^dist\/(?:[^/]+\.mjs|client\/[^/].+)$/u, name);
    NodeAssert.doesNotMatch(
      name,
      /(?:^|\/)(?:\.|node_modules\/|__tests__\/)|\.(?:map|env|ts|tsx|pem|key|sqlite|db|log|tgz|zip|dmg|asar|node)$/iu,
      name,
    );
  }
}

// "npm" on Windows is a cmd shim. Run its JavaScript entry point where possible.
export function npm(args, options = {}) {
  const entry = process.env.npm_execpath;
  const cli =
    entry && NodePath.basename(entry) === "npm-cli.js"
      ? entry
      : NodePath.join(NodePath.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
  if (NodeFS.existsSync(cli))
    return NodeChildProcess.execFileSync(process.execPath, [cli, ...args], options);
  return NodeChildProcess.execFileSync("npm", args, options);
}

export function stagePackage(directory) {
  const manifest = packageManifest();
  const dist = NodePath.join(serverDir, "dist");
  const files = NodeFS.readdirSync(dist);
  NodeAssert.ok(files.includes("client"));
  const modules = files.filter((name) => name.endsWith(".mjs"));
  let correctBuild = false;
  for (const name of modules) {
    const code = read(NodePath.join(dist, name));
    NodeAssert.ok(!code.includes(root), `Private checkout path in ${name}`);
    NodeAssert.ok(
      !code.includes("github.com/apps/t3-code-for-github/"),
      "Unexpected upstream app link",
    );
    if (code.includes("Fieldwork is an unofficial fork of T3 Code")) correctBuild = true;
    for (const spec of findEsmImportsOfExternalPackages(code)) {
      const dependency = spec
        .split("/")
        .slice(0, spec.startsWith("@") ? 2 : 1)
        .join("/");
      NodeAssert.ok(
        Object.hasOwn(manifest.dependencies, dependency) ||
          Object.hasOwn(manifest.peerDependencies, dependency),
        `Undeclared runtime import ${spec}`,
      );
    }
  }
  NodeAssert.ok(correctBuild, "Missing Fieldwork CLI attribution");
  for (const name of documents) {
    NodeFS.mkdirSync(NodePath.dirname(NodePath.join(directory, name)), { recursive: true });
    NodeFS.copyFileSync(NodePath.join(root, name), NodePath.join(directory, name));
  }
  NodeFS.writeFileSync(
    NodePath.join(directory, "README.md"),
    read(NodePath.join(root, "packaging/npm/README.md")).replaceAll("{{version}}", version),
  );
  NodeFS.writeFileSync(
    NodePath.join(directory, "package.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  checkNotices(directory);
  checkClient(NodePath.join(dist, "client"));
  const assets = NodePath.join(dist, "client/assets");
  const decoder = NodeFS.readdirSync(assets).find((file) => /^heic-to-[\w-]+\.js$/u.test(file));
  NodeAssert.equal(
    sha256(NodePath.join(assets, decoder)),
    sha256(NodePath.join(root, "apps/web/node_modules/heic-to/dist/csp/heic-to.js")),
    "The external HEIC decoder was modified by the build",
  );
  NodeFS.cpSync(dist, NodePath.join(directory, "dist"), {
    recursive: true,
    mode: NodeFS.constants.COPYFILE_FICLONE,
    filter: (file) => {
      const rel = NodePath.relative(dist, file).split(NodePath.sep).join("/");
      if (rel.split("/").some((p) => p.startsWith(".")) || rel.endsWith(".map")) return false;
      if (rel && rel !== "client" && !rel.startsWith("client/") && !modules.includes(rel))
        return false;
      NodeAssert.ok(
        !NodeFS.lstatSync(file).isSymbolicLink(),
        `Unexpected link in distribution: ${file}`,
      );
      return true;
    },
  });
  NodeFS.chmodSync(NodePath.join(directory, "dist/bin.mjs"), 0o755);
}

export function pack(out) {
  NodeFS.mkdirSync(out, { recursive: true });
  const work = NodeFS.mkdtempDisposableSync(NodePath.join(out, ".pack-"));
  try {
    const dir = NodePath.join(work.path, "package");
    stagePackage(dir);
    const [result] = JSON.parse(
      npm(["pack", "--json", "--ignore-scripts", "--pack-destination", work.path], {
        cwd: dir,
        encoding: "utf8",
        maxBuffer: 8 * 1024 * 1024,
      }),
    );
    NodeAssert.equal(result.filename, archiveName);
    checkPackageFiles(result.files.map((x) => x.path));
    const tarball = NodePath.join(work.path, archiveName);
    NodeFS.writeFileSync(tarball + ".sha256", `${sha256(tarball)}  ${archiveName}\n`);
    for (const name of [archiveName, archiveName + ".sha256"])
      NodeFS.renameSync(NodePath.join(work.path, name), NodePath.join(out, name));
    console.log(
      `Packed ${archiveName}, ${result.entryCount} files, ${(result.size / 1e6).toFixed(1)} MB.`,
    );
  } finally {
    work.remove();
  }
}

if (import.meta.main) {
  const { values } = NodeUtil.parseArgs({
    options: {
      "out-dir": { type: "string", default: "release" },
      "build-only": { type: "boolean" },
    },
  });
  build();
  if (!values["build-only"]) pack(NodePath.resolve(values["out-dir"]));
}
