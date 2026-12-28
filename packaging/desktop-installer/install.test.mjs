import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { EventEmitter } from "node:events";
import { select, asset, download, openInstaller } from "./install.mjs";

const sha = createHash("sha256").update("fixture").digest("hex");
const file = { name: "Test.AppImage", url: "https://example.invalid/test", sha };
function scratch(t) {
  return mkdtemp(join(tmpdir(), "fieldwork-test-")).then((path) => {
    t.after(() => rm(path, { recursive: true, force: true }));
    return path;
  });
}
for (const [os, kind, ext] of [
  ["darwin", "mac", "dmg"],
  ["linux", "linux", "AppImage"],
  ["win32", "win", "exe"],
]) {
  for (const cpu of ["arm64", "x64"])
    test(os + " " + cpu + " downloads and opens the correct native asset", async (t) => {
      const target = select(os, cpu, {}, () => "0");
      const name = "Fieldwork-0.1.75-" + kind + "-" + cpu + "." + ext;
      const entry = asset({ version: "0.1.75", sha256: { [name]: sha } }, target);
      assert.equal(
        entry.url,
        "https://github.com/JeshuaCastro/fieldwork-studio/releases/download/v0.1.75/" + name,
      );
      const dir = await scratch(t);
      const path = await download(entry, dir, async () => new Response("fixture"));
      assert.equal(await readFile(path, "utf8"), "fixture");
      assert.equal(await download(entry, dir, () => assert.fail("cache miss")), path);
      await openInstaller(path, target, (command, args, options) => {
        assert.deepEqual([command, ...args], os === "darwin" ? ["/usr/bin/open", path] : [path]);
        assert.equal(options.env.ELECTRON_RUN_AS_NODE, undefined);
        const child = new EventEmitter();
        child.unref = () => {};
        queueMicrotask(() => child.emit(os === "darwin" ? "exit" : "spawn", 0));
        return child;
      });
      if (os === "linux" && process.platform !== "win32")
        assert.equal((await stat(path)).mode & 0o777, 0o700);
    });
}
test("recognizes translation on Apple and Windows ARM", () => {
  assert.equal(select("darwin", "x64", {}, () => "1\n").key, "mac-arm64");
  assert.equal(select("win32", "x64", { PROCESSOR_ARCHITEW6432: "ARM64" }).key, "win-arm64");
  assert.throws(() => select("freebsd", "x64"));
  assert.throws(() => select("win32", "ia32"));
  assert.throws(() => asset({ version: "0.1.75", sha256: {} }, select("linux", "x64")));
});
test("rejects failed downloads without leaving untrusted files", async (t) => {
  const dir = await scratch(t);
  await assert.rejects(
    download(file, dir, async () => new Response("other")),
    /Checksum/,
  );
  await assert.rejects(
    download(file, dir, async () => new Response("", { status: 404 })),
    /HTTP 404/,
  );
  assert.deepEqual(await readdir(dir), []);
});
test("never overwrites unrelated files or follows a substituted link", async (t) => {
  const dir = await scratch(t);
  const path = join(dir, file.name);
  await writeFile(path, "private");
  await assert.rejects(download(file, dir), /different file/);
  assert.equal(await readFile(path, "utf8"), "private");
  if (process.platform !== "win32") {
    await rm(path);
    await symlink("missing", path);
    await assert.rejects(download(file, dir), /different file/);
  }
});
