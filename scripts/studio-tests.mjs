// A portable, bounded Studio suite. The explicit list keeps unrelated upstream
// integration tests from assuming a desktop app, personal accounts or a device.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

export const studioSuites = [
  "packages/shared/src/studio/*.test.ts",
  "packages/client-runtime/src/studioEdit.test.ts",
  "packages/contracts/src/rpc.test.ts",
  "apps/server/src/mcp/toolkits/studio/handlers.test.ts",
  "apps/server/src/studio/*.test.ts",
  "apps/server/src/cli/{doctor,invocation,install,pair,browser}.test.ts",
  "apps/server/src/binCli.test.ts",
  "apps/server/src/preview/ServerBrowserStream.test.ts",
  "apps/server/src/auth/McpOAuth.test.ts",
  "apps/server/src/provider/{ClaudeAuth,ClaudeCapabilitiesProbe}.test.ts",
  "packages/provider-cursor/src/server/status.test.ts",
  "packages/source-control-github/src/server/GitHubRest.test.ts",
  "packages/shared/src/FeatureFlags.test.ts",
  "apps/web/src/components/studio/*.test.ts",
];
export const browserSuites = [
  "apps/web/src/components/studio/*.browser.test.tsx",
  "apps/web/src/components/store/*.browser.test.tsx",
];

export function suiteFiles(root, patterns) {
  return patterns
    .flatMap((pattern) => {
      const files = NodeFS.globSync(pattern, { cwd: root });
      if (!files.length) throw new Error(`No tests matched ${pattern}`);
      return files.map((file) => file.split(NodePath.sep).join("/"));
    })
    .sort();
}

if (import.meta.main) {
  const root = NodePath.resolve(import.meta.dirname, "..");
  const { values } = NodeUtil.parseArgs({
    options: {
      browser: { type: "boolean" },
      media: { type: "boolean" },
      types: { type: "boolean" },
    },
  });
  // Use a short Unix socket path even in a deeply nested source checkout.
  const base = NodePath.sep === "\\" ? NodeOS.tmpdir() : "/tmp";
  const temp = NodeFS.mkdtempDisposableSync(NodePath.join(base, "fw-test-"));
  try {
    const files = suiteFiles(root, values.browser ? browserSuites : studioSuites);
    const env = {
      ...process.env,
      TMP: temp.path,
      TEMP: temp.path,
      TMPDIR: temp.path,
      FIELDWORK_TELEMETRY_ENABLED: "0",
      FIELDWORK_HOME: NodePath.join(temp.path, "profile"),
      ...(values.media ? { FIELDWORK_TEST_FFMPEG: "1" } : {}),
    };
    const invoke = (...args) =>
      NodeChildProcess.execFileSync(process.execPath, args, { cwd: root, env, stdio: "inherit" });
    if (values.types) {
      const tsc = NodePath.join(import.meta.dirname, "node_modules/typescript-legacy/bin/tsc");
      for (const project of ["apps/server", "apps/web"])
        invoke("--max-old-space-size=6144", tsc, "--noEmit", "--project", project);
    } else {
      if (!values.browser) invoke("--test", "scripts/fieldwork-package.test.mjs");
      const vp = JSON.parse(
        NodeFS.readFileSync(NodePath.join(root, "node_modules/vite-plus/package.json"), "utf8"),
      ).bin;
      const entry = NodePath.resolve(
        root,
        "node_modules/vite-plus",
        typeof vp === "string" ? vp : vp.vp,
      );
      invoke(entry, "test", "run", ...files);
    }
  } finally {
    temp.remove();
  }
}
