import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";

export const studioPaths = Effect.fn("studioPaths")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const root = path.join(config.stateDir, "studio");
  return {
    root,
    database: path.join(root, "studio.sqlite"),
    media: path.join(root, "media"),
    work: path.join(root, "work"),
    exports: path.join(root, "exports"),
    components: path.join(root, "components"),
  };
});

/** Each asset owns a folder with exactly one file, which keeps its original name for editors. */
export const findStudioMedia = Effect.fn("findStudioMedia")(function* (assetId: string) {
  if (!/^[\w-]+$/u.test(assetId)) return null;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { media } = yield* studioPaths();
  // The media reader refuses any path that is not canonical, and a state folder may be a symlink.
  const folder = yield* fileSystem
    .realPath(path.join(media, assetId))
    .pipe(Effect.orElseSucceed(() => null));
  if (folder === null) return null;
  const canonicalRoot = yield* fileSystem.realPath(media).pipe(Effect.orElseSucceed(() => null));
  if (!canonicalRoot || path.join(canonicalRoot, assetId) !== folder) return null;
  const names = yield* fileSystem.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
  const fileName = names.find((name) => !name.startsWith("."));
  if (fileName === undefined) return null;
  const file = path.join(folder, fileName);
  const real = yield* fileSystem.realPath(file).pipe(Effect.orElseSucceed(() => null));
  return real === file ? { path: file, fileName } : null;
});

/** Only the signed media route can select a proxy. Editing, rights, downloads
 * and publishing always resolve the original through findStudioMedia. */
export const findStudioPlayback = Effect.fn("findStudioPlayback")(function* (
  assetId: string,
  playback?: string,
) {
  const source = yield* findStudioMedia(assetId);
  if (!source || playback === undefined) return source;
  const match = /^(\w{6})-([a-f0-9]{32})$/u.exec(playback);
  if (!match) return null;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { work } = yield* studioPaths();
  const root = yield* fs.realPath(work).pipe(Effect.orElseSucceed(() => null));
  if (!root) return null;
  const fileName = `${assetId}-${match[2]}.mp4`;
  const file = path.join(root, "preview-" + match[1], fileName);
  const real = yield* fs.realPath(file).pipe(Effect.orElseSucceed(() => null));
  return real === file ? { path: file, fileName } : null;
});
