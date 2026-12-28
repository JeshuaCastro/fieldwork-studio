// oxlint-disable effecttsgo/node-builtin-import -- This file also runs directly under Node in storage-check.mjs and uses native APFS clones and zip.
import * as NodeFSP from "node:fs/promises";
import * as NodeFS from "node:fs";
import * as NodeCrypto from "node:crypto";
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import * as NodePath from "node:path";

const run = NodeUtil.promisify(NodeChildProcess.execFile);
const week = 7 * 86400_000;
const budget = 50 * 1024 ** 2;
type Entry = { name: string; sha: string; paths: string[] };
export type Recipe = { zip: string; entries: Entry[] };

async function children(dir: string) {
  const stat = await NodeFSP.lstat(dir).catch(() => null);
  return stat?.isDirectory() ? NodeFSP.readdir(dir, { withFileTypes: true }) : [];
}
async function* files(dir: string): AsyncGenerator<string> {
  for (const item of await children(dir)) {
    const file = NodePath.join(dir, item.name);
    if (item.isDirectory()) yield* files(file);
    else if (item.isFile()) yield file;
  }
}
export async function size(dir: string) {
  let total = 0;
  for await (const file of files(dir))
    total += (await NodeFSP.lstat(file).catch(() => null))?.size ?? 0;
  return total;
}
function inside(base: string, name: string) {
  const dest = NodePath.resolve(base, name);
  if (
    !name ||
    NodePath.isAbsolute(name) ||
    !dest.startsWith(base + NodePath.sep) ||
    name.split("/").includes("..")
  )
    throw Error("Invalid package path");
  return dest;
}
async function safeDir(root: string, relative: string) {
  const dir = inside(root, relative);
  if ((await NodeFSP.realpath(dir).catch(() => null)) !== dir)
    throw Error("Missing folder or symbolic link");
  return dir;
}
export async function recipes(root: string): Promise<Recipe[]> {
  const data = await NodeFSP.readFile(NodePath.join(root, "storage-recipes.json"), "utf8").catch(
    () => "[]",
  );
  return JSON.parse(data);
}
export async function projects(root: string) {
  if (!(await children(root)).some((e) => e.name === "scratch")) return [];
  const scratch = await safeDir(root, "scratch");
  const list = [];
  for (const item of await children(scratch)) {
    if (!item.isDirectory() || item.name.startsWith(".")) continue;
    const dir = NodePath.join(scratch, item.name);
    list.push({ dir, name: item.name, bytes: await size(dir) });
  }
  return list.sort((a, b) => b.bytes - a.bytes);
}
async function digest(file: string) {
  const hash = NodeCrypto.createHash("sha256");
  for await (const chunk of NodeFS.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
async function stage(root: string, dir: string, entry: Entry) {
  const dest = inside(dir, entry.name);
  await NodeFSP.mkdir(NodePath.dirname(dest), { recursive: true });
  for (const candidate of entry.paths) {
    if (!/^(scratch|userdata\/(attachments|studio\/media))\//.test(candidate)) continue;
    const src = inside(root, candidate);
    if (
      (await NodeFSP.realpath(src).catch(() => null)) !== src ||
      !(await NodeFSP.stat(src)).isFile()
    )
      continue;
    await NodeFSP.copyFile(
      src,
      dest,
      NodeFSP.constants.COPYFILE_FICLONE | NodeFSP.constants.COPYFILE_EXCL,
    );
    if (!entry.sha || (await digest(dest)) === entry.sha) return;
    await NodeFSP.unlink(dest);
  }
  throw Error("Missing or changed source: " + entry.name);
}
export async function exportsDir(root: string) {
  const dir = NodePath.join(root, "temporary-exports");
  await NodeFSP.mkdir(dir, { recursive: true, mode: 0o700 });
  return safeDir(root, "temporary-exports");
}
function projectKey(name: string) {
  return NodeCrypto.createHash("sha256").update(name).digest("hex").slice(0, 24);
}
export async function projectPackages(root: string, name: string, clear = false) {
  const out = await exportsDir(root);
  const prefix = projectKey(name) + "-";
  let bytes = 0;
  for (const item of await children(out)) {
    if (
      !item.isFile() ||
      !item.name.startsWith(prefix) ||
      !/^[0-9a-f-]{36}-.+\.zip$/i.test(item.name.slice(prefix.length))
    )
      continue;
    const file = NodePath.join(out, item.name);
    bytes += (await NodeFSP.lstat(file)).size;
    if (clear) await NodeFSP.unlink(file);
  }
  return bytes;
}
export async function packageZip(root: string, input: Recipe | string) {
  const out = await exportsDir(root);
  const job = await NodeFSP.mkdtemp(NodePath.join(out, "stage-"));
  const dir = NodePath.join(job, "content");
  const name =
    typeof input === "string" ? NodePath.basename(input) + ".zip" : NodePath.basename(input.zip);
  const projectName =
    typeof input === "string" ? NodePath.basename(input) : (input.zip.split("/")[1] ?? name);
  const result = NodePath.join(
    out,
    projectKey(projectName) + "-" + NodeCrypto.randomUUID() + "-" + name,
  );
  try {
    await NodeFSP.mkdir(dir);
    if (typeof input === "string") {
      const project = await safeDir(root, NodePath.relative(root, input));
      if (NodePath.dirname(project) !== NodePath.join(root, "scratch"))
        throw Error("Invalid project");
      for await (const src of files(project)) {
        const rel = NodePath.relative(project, src);
        if (
          rel.split("/").some((s) => s.startsWith(".") || s === "node_modules") ||
          /\.(zip|blend1)$/i.test(rel)
        )
          continue;
        await stage(root, dir, { name: rel, paths: [NodePath.relative(root, src)], sha: "" });
      }
    } else {
      for (const entry of input.entries) {
        if (!/^[a-f0-9]{64}$/.test(entry.sha)) throw Error("Invalid checksum");
        await stage(root, dir, entry);
      }
    }
    const archive = NodePath.join(job, "out.zip");
    await run("/usr/bin/zip", ["-q", "-X", "-r", archive, "."], {
      cwd: dir,
      env: { PATH: "/usr/bin:/bin" },
    });
    await run("/usr/bin/unzip", ["-tqq", archive]);
    await NodeFSP.rename(archive, result);
    return result;
  } finally {
    await NodeFSP.rm(job, { recursive: true, force: true });
  }
}
export async function maintain(root: string, clear = false) {
  // oxlint-disable-next-line effecttsgo/global-date -- Compare on-disk mtimes in this standalone desktop and CLI utility.
  const now = Date.now();
  let freed = 0;
  const out = await exportsDir(root);
  const work = await safeDir(root, "userdata/studio/work").catch(() => null);
  for (const dir of [out, work]) {
    if (!dir) continue;
    for (const item of await children(dir)) {
      const file = NodePath.join(dir, item.name);
      const archive =
        dir === out && item.isFile() && /^[a-f0-9]{24}-[0-9a-f-]{36}-.+\.zip$/i.test(item.name);
      const temp =
        item.isDirectory() &&
        (dir === out
          ? /^stage-\w{6}$/
          : /^(rough|graphic|tool|result|preview|scan|cover|transfer|probe)-\w{6}$/
        ).test(item.name);
      if (!archive && !temp) continue;
      const stat = await NodeFSP.lstat(file);
      if (!(archive && clear) && now - stat.mtimeMs < week) continue;
      if (temp) {
        let fresh = false;
        for await (const child of files(file))
          if (now - (await NodeFSP.lstat(child)).mtimeMs < week) {
            fresh = true;
            break;
          }
        if (fresh) continue;
      }
      const bytes = temp ? await size(file) : stat.size;
      await NodeFSP.rm(file, { recursive: temp, force: true });
      freed += bytes;
    }
  }
  const logs = await safeDir(root, "userdata/logs").catch(() => null);
  if (!logs) return freed;
  let total = 0;
  const rotated = [];
  for await (const file of files(logs)) {
    const stat = await NodeFSP.lstat(file).catch(() => null);
    if (!stat) continue;
    total += stat.size;
    if (
      /\.(?:ndjson|log)\.\d+$/.test(file) ||
      (/\/provider\/events\..+\.log$/.test(file) && now - stat.mtimeMs > week)
    )
      rotated.push({ file, stat });
  }
  for (const { file, stat } of rotated.sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs)) {
    if (!clear && total <= budget) break;
    const current = await NodeFSP.lstat(file).catch(() => null);
    if (current?.ino !== stat.ino || current.mtimeMs !== stat.mtimeMs) continue;
    await NodeFSP.unlink(file);
    total -= stat.size;
    freed += stat.size;
  }
  return freed;
}
