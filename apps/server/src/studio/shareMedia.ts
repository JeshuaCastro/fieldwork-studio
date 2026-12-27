// oxlint-disable-next-line effecttsgo/node-builtin-import -- Native clone flags avoid copying file contents on non-APFS volumes.
import * as NodeFSP from "node:fs/promises";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Verify a cloned file incrementally before replacing a newly imported file.
import * as NodeCrypto from "node:crypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

const cloneIO = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => ({ _tag: "CloneUnavailable" as const, cause }),
  });

// Share APFS blocks only. Independent inodes keep edits, rights and deletion separate.
// Build a size index lazily so matching a batch does not repeatedly scan the whole library.
export const makeMediaSharing = Effect.fn("Studio.makeMediaSharing")(function* (media: string) {
  const enabled = (yield* HostProcess.Platform) === "darwin";
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const bySize = new Map<bigint, Set<string>>();
  const remember = (size: bigint, name: string) => {
    const matches = bySize.get(size) ?? new Set<string>();
    matches.add(name);
    bySize.set(size, matches);
  };

  const index = yield* Effect.cached(
    Effect.gen(function* () {
      const dirs = yield* cloneIO(() => NodeFSP.readdir(media, { withFileTypes: true }));
      for (const dir of dirs) {
        if (!dir.isDirectory()) continue;
        const folder = path.join(media, dir.name);
        const items = yield* cloneIO(() => NodeFSP.readdir(folder, { withFileTypes: true })).pipe(
          Effect.orElseSucceed(() => []),
        );
        for (const item of items) {
          if (!item.isFile() || item.name.startsWith(".")) continue;
          const file = path.join(folder, item.name);
          const info = yield* fs.stat(file).pipe(Effect.option);
          if (info._tag === "Some" && info.value.type === "File") remember(info.value.size, file);
        }
      }
    }),
  );

  return Effect.fn("Studio.shareMedia")(function* (destination: string, sha: string, size: bigint) {
    if (!enabled) return;
    yield* index;
    remember(size, destination);
    const matches = bySize.get(size);
    if (!matches) return;
    for (const source of matches) {
      if (source === destination) continue;
      const temp = path.join(path.dirname(destination), ".clone-" + NodeCrypto.randomUUID());
      const { COPYFILE_FICLONE_FORCE, COPYFILE_EXCL } = NodeFSP.constants;
      const accepted = yield* Effect.acquireUseRelease(
        cloneIO(() => NodeFSP.copyFile(source, temp, COPYFILE_FICLONE_FORCE | COPYFILE_EXCL)),
        () =>
          Effect.gen(function* () {
            const hash = NodeCrypto.createHash("sha256");
            yield* Stream.runForEach(fs.stream(temp), (chunk) =>
              Effect.sync(() => void hash.update(chunk)),
            );
            if (hash.digest("hex") !== sha) return false;
            yield* fs.rename(temp, destination);
            return true;
          }),
        () => fs.remove(temp, { force: true }).pipe(Effect.ignore),
      ).pipe(Effect.orElseSucceed(() => false));
      if (accepted) return;
      if (!(yield* fs.exists(source))) matches.delete(source);
    }
  });
});
