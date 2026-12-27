import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as HostProcess from "./HostProcess.ts";

/** Where a T3 Code install keeps live state. Everything else under its home, such as worktrees, is the user's. */
const T3_CODE_STATE_DIRECTORIES = ["userdata", "dev", "runtime", "caches", "secrets"];

export class T3CodeHomeRefusedError extends Schema.TaggedError<T3CodeHomeRefusedError>()(
  "T3CodeHomeRefusedError",
  { directory: Schema.String },
) {
  override get message(): string {
    return `Fieldwork cannot use ${this.directory} because T3 Code keeps its data there. Choose a different folder.`;
  }
}

/** Resolves links first: a private-looking path that points into T3 Code's data is refused too. */
export const refuseT3CodeHome = Effect.fn("isolatedHome.refuseT3CodeHome")(function* (
  baseDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const realPath = (file: string) => fs.realPath(file).pipe(Effect.orElseSucceed(() => file));

  const upstreamHomes = [path.join(yield* HostProcess.HomeDirectory, ".t3")];
  const configured = (yield* HostProcess.Environment).T3CODE_HOME?.trim();
  if (configured) upstreamHomes.push(path.resolve(configured));

  const candidates = [baseDir, path.join(baseDir, "userdata"), path.join(baseDir, "dev")];
  for (const home of upstreamHomes) {
    for (const root of new Set([home, yield* realPath(home)])) {
      const liveState = T3_CODE_STATE_DIRECTORIES.map((name) => path.join(root, name));
      for (const candidate of candidates) {
        const resolved = yield* realPath(candidate);
        const inside = liveState.some(
          (directory) => resolved === directory || resolved.startsWith(directory + path.sep),
        );
        if (resolved === root || inside) {
          return yield* new T3CodeHomeRefusedError({ directory: candidate });
        }
      }
    }
  }
  return baseDir;
});
