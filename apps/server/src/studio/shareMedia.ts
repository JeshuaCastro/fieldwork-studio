// This native APFS helper also runs in the standalone storage check after workspace
// dependencies are removed. Node's COPYFILE_FICLONE_FORCE returns ENOSYS on macOS.
/* oxlint-disable effecttsgo/node-builtin-import -- Self-contained host storage primitive. */
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
/* oxlint-enable effecttsgo/node-builtin-import */

const copy = NodeUtil.promisify(NodeChildProcess.execFile);

// A clone gets an independent inode. Always verify the staged copy before renaming
// because the other asset may have changed, or just have the same size.
async function cloneMatch(source: string, destination: string, sha: string, signal?: AbortSignal) {
  const temp = NodePath.join(NodePath.dirname(destination), ".clone-" + NodeCrypto.randomUUID());
  try {
    await copy("/bin/cp", ["-c", source, temp], { signal });
    if (!(await NodeFSP.lstat(temp)).isFile()) return false;
    const digest = NodeCrypto.createHash("sha256");
    for await (const chunk of NodeFS.createReadStream(temp, { signal })) digest.update(chunk);
    if (digest.digest("hex") !== sha) return false;
    signal?.throwIfAborted();
    await NodeFSP.rename(temp, destination);
    return true;
  } finally {
    await NodeFSP.rm(temp, { force: true });
  }
}

export function makeMediaSharing(media: string, platform: NodeJS.Platform) {
  // The index belongs to one Studio profile. Scan once on first use instead of
  // walking the whole library for every file in a batch.
  const folders = new Map<bigint, Map<string, string | null>>();
  const remember = (size: bigint, name: string, sha: string | null) => {
    const bucket = folders.get(size) ?? new Map<string, string | null>();
    bucket.set(name, sha);
    folders.set(size, bucket);
    return bucket;
  };
  let ready: Promise<void> | undefined;
  const index = async () => {
    for (const dir of await NodeFSP.readdir(media, { withFileTypes: true })) {
      if (!dir.isDirectory()) continue;
      const folder = NodePath.join(media, dir.name);
      for (const item of await NodeFSP.readdir(folder, { withFileTypes: true }).catch(() => [])) {
        if (!item.isFile() || item.name.startsWith(".")) continue;
        const source = NodePath.join(folder, item.name);
        const info = await NodeFSP.lstat(source, { bigint: true }).catch(() => null);
        if (info?.isFile()) remember(info.size, source, null);
      }
    }
  };
  return async (destination: string, sha: string, size: bigint, signal?: AbortSignal) => {
    if (platform !== "darwin") return false;
    await (ready ??= index());
    const matches = remember(size, destination, sha);
    for (const [source, known] of matches) {
      signal?.throwIfAborted();
      if (source === destination || (known !== null && known !== sha)) continue;
      const stat = await NodeFSP.lstat(source, { bigint: true }).catch(() => null);
      if (!stat?.isFile() || stat.size !== size) {
        matches.delete(source);
        continue;
      }
      if (await cloneMatch(source, destination, sha, signal)) {
        matches.set(source, sha);
        return true;
      }
    }
    return false;
  };
}
