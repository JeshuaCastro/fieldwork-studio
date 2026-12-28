import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import {
  copyFileSync,
  createReadStream,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import server from "../apps/server/package.json" with { type: "json" };

const [, , action, input, arch] = process.argv;
if (action === "stage") {
  const id = JSON.parse(readFileSync("release/fieldwork-identity.json", "utf8"));
  assert.equal(id.productName, "Fieldwork");
  assert.equal(id.version, server.version);
  assert.equal(id.platform, input + "-" + arch);
  const types = { mac: ["dmg"], win: ["exe"], linux: ["AppImage", "deb"] }[input];
  mkdirSync("installers", { recursive: true });
  for (const ext of types) {
    const files = readdirSync("release").filter((n) => n.endsWith("." + ext));
    assert.equal(files.length, 1);
    const name = "Fieldwork-" + id.version + "-" + id.platform + "." + ext;
    const file = join("installers", name);
    copyFileSync(join("release", files[0]), file);
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    const checksum = hash.digest("hex") + "  " + name;
    writeFileSync(file + ".sha256", checksum + "\n");
    console.log(checksum);
  }
} else if (action === "open") {
  const home = mkdtempSync(join(tmpdir(), "fieldwork-launch-"));
  const child = spawn(
    input,
    [
      ...(process.platform === "linux" && process.env.CI ? ["--no-sandbox"] : []),
      "--remote-debugging-port=0",
      "--user-data-dir=" + join(home, "profile"),
    ],
    {
      stdio: ["ignore", "ignore", "pipe"],
      cwd: home,
      env: {
        ...process.env,
        FIELDWORK_HOME: join(home, "data"),
        FIELDWORK_DESKTOP_USER_DATA_DIR: join(home, "profile"),
        FIELDWORK_DISABLE_AUTO_UPDATE: "true",
        FIELDWORK_TELEMETRY_ENABLED: "false",
        LANG: "en_US.UTF-8",
      },
    },
  );
  let browser;
  try {
    const endpoint = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("No desktop debugging endpoint")), 60000);
      timer.unref();
      child.once("error", reject);
      child.once("exit", (code) => reject(new Error("Desktop exited " + code)));
      let buffer = "";
      child.stderr.on("data", (chunk) => {
        buffer = (buffer + chunk).slice(-5000);
        const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
        if (match) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
    });
    browser = await chromium.connectOverCDP(endpoint);
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? (await context.waitForEvent("page", { timeout: 60000 }));
    page.setDefaultTimeout(60000);
    const button = (name) => page.getByRole("button", { name });
    await button("Try another brief").click();
    await button(/Preview campaign: Give Fuzz/).click();
    await button("Continue").click();
    await page.getByText("Connect your AI assistant", { exact: true }).waitFor();
    console.log("Packaged Fieldwork opened onboarding and reached account setup.");
  } finally {
    await browser?.close().catch(() => {});
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = once(child, "exit");
      child.kill();
      await Promise.race([exited, delay(6000, undefined, { ref: false })]);
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 6 });
  }
} else throw new Error("Use stage or open");
