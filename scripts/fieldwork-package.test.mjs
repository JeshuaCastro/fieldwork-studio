import * as NodeAssert from "node:assert/strict";
import * as NodeTest from "node:test";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import { makeMediaSharing } from "../apps/server/src/studio/shareMedia.ts";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { registrySpec } from "./verify-fieldwork-package.mjs";
import {
  buildEnv,
  checkNotices,
  checkPackageFiles,
  documents,
  packageManifest,
  releaseName,
  root,
  version,
} from "./fieldwork-package.mjs";

NodeTest.test("only install a registry release matching the tested npm archive", () => {
  const archive = Buffer.from("test release");
  const integrity = "sha512-" + NodeCrypto.createHash("sha512").update(archive).digest("base64");
  const pkg = { name: releaseName, version, dist: { integrity } };
  NodeAssert.equal(registrySpec(pkg, archive), `${releaseName}@${version}`);
  NodeAssert.throws(
    () => registrySpec({ name: releaseName, version: "0.0.0-stage" }, archive),
    /npm latest is 0\.0\.0-stage/u,
  );
  NodeAssert.throws(() => registrySpec({ ...pkg, name: "unrelated" }, archive));
  NodeAssert.throws(() => registrySpec({ name: releaseName, version }, archive), /integrity/u);
  NodeAssert.throws(() => registrySpec(pkg, Buffer.from("altered")), /integrity/u);
});

NodeTest.test(
  "the staged package has one CLI and no lifecycle hooks, workspace paths or upstream registry target",
  () => {
    const pkg = packageManifest();
    NodeAssert.equal(pkg.name, "fieldwork-studio");
    NodeAssert.equal(pkg.version, version);
    NodeAssert.equal(pkg.license, "MIT");
    NodeAssert.equal(pkg.scripts, undefined);
    NodeAssert.equal(pkg.private, undefined);
    NodeAssert.deepEqual(pkg.bin, { fieldwork: "./dist/bin.mjs" });
    NodeAssert.equal(pkg.publishConfig.registry, "https://registry.npmjs.org/");
    NodeAssert.equal(pkg.publishConfig.access, "public");
    NodeAssert.match(pkg.repository.url, /\/JeshuaCastro\/fieldwork-studio\.git$/u);
    const all = { ...pkg.dependencies, ...pkg.peerDependencies };
    for (const [key, value] of Object.entries(all)) {
      NodeAssert.doesNotMatch(key, /^@t3tools\//u);
      NodeAssert.match(value, /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/u);
    }
    for (const name of ["@anthropic-ai/claude-agent-sdk", "@cursor/sdk", "onnxruntime-node"]) {
      NodeAssert.ok(Object.hasOwn(pkg.peerDependencies, name));
      NodeAssert.ok(!Object.hasOwn(pkg.dependencies, name));
      NodeAssert.equal(pkg.peerDependenciesMeta[name].optional, true);
    }
  },
);

NodeTest.test("untrusted build inputs stay out of the process environment", () => {
  const env = buildEnv({
    PATH: "/test/bin",
    HOME: "/test/home",
    APP_VERSION: "wrong",
    VITE_APP_URL: "private",
    NPM_TOKEN: "private",
    GITHUB_TOKEN: "private",
    OPENAI_API_KEY: "private",
    NODE_OPTIONS: "private",
    FIELDWORK_HOME: "private",
    FIELDWORK_TELEMETRY_ENDPOINT: "private",
    npm_config_userconfig: "private",
    T3_HOME: "private",
  });
  NodeAssert.equal(env.PATH, "/test/bin");
  NodeAssert.equal(env.FIELDWORK_NPM_BUILD, "1");
  NodeAssert.equal(env.APP_VERSION, version);
  NodeAssert.ok(!Object.values(env).includes("private"));
});

NodeTest.test("only the requested archive layout is publishable", () => {
  const good = [
    ...documents,
    "README.md",
    "package.json",
    "dist/bin.mjs",
    "dist/studio-graphic-worker.mjs",
    "dist/claude-history-worker.mjs",
    "dist/client/index.html",
    "dist/client/third-party-licenses.json",
    "dist/client/assets/entry-123.js",
  ];
  checkPackageFiles(good);
  for (const name of [
    "dist/client/.env",
    "dist/client/../../outside.js",
    "dist/client/assets/src.js.map",
    "dist/client/assets/profile.sqlite",
    "dist/client/assets/node_modules/runtime.mjs",
    "dist/client/secret.key",
    "dist/client/old-build.zip",
    "dist/client/a\\b",
    "unlisted.md",
    "apps/server/.env",
    "dist/.temp.mjs",
  ]) {
    NodeAssert.throws(() => checkPackageFiles([...good, name]), "Should reject " + name);
  }
  for (const name of documents)
    NodeAssert.throws(() => checkPackageFiles(good.filter((p) => p !== name)), name);
});

NodeTest.test(
  "both distributions preserve the upstream MIT and trademark text and a prominent fork notice",
  () => {
    checkNotices(root);
    const temp = NodeFS.mkdtempDisposableSync(
      NodePath.join(NodeOS.tmpdir(), releaseName + "-notice-"),
    );
    try {
      for (const name of ["NOTICE.md", "TRADEMARK.md", "LICENSE", "README.md"])
        NodeFS.copyFileSync(NodePath.join(root, name), NodePath.join(temp.path, name));
      for (const name of ["LICENSE", "TRADEMARK.md", "NOTICE.md", "README.md"]) {
        const file = NodePath.join(temp.path, name);
        const original = NodeFS.readFileSync(file, "utf8");
        NodeFS.writeFileSync(file, "Fieldwork");
        NodeAssert.throws(() => checkNotices(temp.path), name);
        NodeFS.writeFileSync(file, original);
      }
    } finally {
      temp.remove();
    }
  },
);

NodeTest.test(
  "APFS sharing preserves separate files and never substitutes a same-size clip",
  async () => {
    const temp = NodeFS.mkdtempDisposableSync(NodePath.join(NodeOS.tmpdir(), "fieldwork-clone-"));
    try {
      const make = (id, data) => {
        const folder = NodePath.join(temp.path, id);
        NodeFS.mkdirSync(folder);
        const file = NodePath.join(folder, "take.mp4");
        NodeFS.writeFileSync(file, data);
        return file;
      };
      const first = make("one", "first");
      const second = make("two", "first");
      const sha = (value) => NodeCrypto.createHash("sha256").update(value).digest("hex");
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Test the actual OS and volume on which contributors install the package.
      const platform = NodeOS.platform();
      const share = makeMediaSharing(temp.path, platform);
      const original = NodeFS.statSync(second).ino;
      NodeAssert.equal(await share(second, sha("first"), 5n), platform === "darwin");
      if (platform === "darwin") NodeAssert.notEqual(NodeFS.statSync(second).ino, original);
      NodeAssert.notEqual(NodeFS.statSync(second).ino, NodeFS.statSync(first).ino);
      NodeFS.writeFileSync(first, "other");
      NodeAssert.equal(NodeFS.readFileSync(second, "utf8"), "first");
      NodeFS.rmSync(second);
      const third = make("three", "first");
      NodeAssert.equal(await share(third, sha("first"), 5n), false);
      NodeAssert.equal(NodeFS.readFileSync(third, "utf8"), "first");
      NodeAssert.deepEqual(NodeFS.readdirSync(NodePath.dirname(third)), ["take.mp4"]);
    } finally {
      temp.remove();
    }
  },
);
