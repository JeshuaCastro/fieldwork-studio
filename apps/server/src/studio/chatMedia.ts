import type { StudioCampaignView, StudioChatGroup, StudioShot, ThreadId } from "@t3tools/contracts";
import { shotsOf } from "@t3tools/shared/studio/directions";
import { clipOf } from "@t3tools/shared/studio/versions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import { HEADER_IMAGE_EXTENSIONS } from "../assets/MediaFile.ts";

const VIDEOS = new Set([".mp4", ".mov", ".m4v", ".webm"]);
const MOST_GROUPS = 40;
const MOST_ITEMS = 24;
/** What an agent leaves behind while checking its own work, by the names agents give it. */
const SCRAPS =
  /^(?:test|check|proof|chunk|tmp|temp|debug|preview|sheet|contact|silent|mobile)[-_ ]?\d*$/iu;
const SKIPPED = /^(?:\..*|node_modules|frames|archive|tmp|temp|cache|dist|build|__pycache__)$/iu;
const SMALLEST = 6_000;
const DRAWN = "drawn";

const byName = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

interface Found {
  readonly path: string;
  readonly name: string;
  readonly folder: string;
  readonly kind: "image" | "video";
  readonly at: number;
  readonly drawn: boolean;
}
export interface ChatMedia {
  readonly groups: ReadonlyArray<StudioChatGroup>;
  /** A file saved again under the same name is a new one. */
  readonly keyOf: ReadonlyMap<string, string>;
}

const keyFor = (path: string, at: number) => `${path}@${at}`;

const wordsOf = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^\d+ (?=\S)/u, "");

/** Finds the pictures and videos a chat made, where it left them. */
export const makeChatMedia = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  // Threads live in the server's own database. Studio is built below the services that read it.
  const threads = yield* Effect.serviceOption(SqlClient.SqlClient);

  const inspect = Effect.fnUntraced(function* (file: string, root: string | null, drawn: boolean) {
    const extension = path.extname(file).toLowerCase();
    const kind = HEADER_IMAGE_EXTENSIONS.has(extension)
      ? ("image" as const)
      : VIDEOS.has(extension)
        ? ("video" as const)
        : null;
    const name = path.basename(file, path.extname(file));
    if (kind === null || SCRAPS.test(name)) return null;
    const real = yield* fs.realPath(file);
    if (root !== null && !real.startsWith(root + path.sep)) return null;
    const info = yield* fs.stat(real);
    if (info.type !== "File" || Number(info.size) < SMALLEST) return null;
    return {
      path: file,
      name,
      folder: root === null ? "" : path.relative(root, path.dirname(file)),
      kind,
      at: Option.match(info.mtime, { onNone: () => 0, onSome: (at) => at.getTime() }),
      size: Number(info.size),
      drawn,
    };
  });

  return Effect.fn("Studio.chatMedia")(
    function* (threadId: ThreadId) {
      if (Option.isNone(threads)) return { groups: [], keyOf: new Map() } satisfies ChatMedia;
      const sql = threads.value;
      const [thread] = yield* sql<{ folder: string | null; created: string }>`
        SELECT coalesce(json_extract(t.payload_json,'$.worktreePath'),
          -- Chats without a project keep their folders side by side in one, and stay out of each other's.
          CASE WHEN EXISTS (SELECT 1 FROM orchestration_v2_projection_threads other
            WHERE other.project_id = t.project_id
              AND json_extract(other.payload_json,'$.worktreePath') LIKE p.workspace_root || '/%')
          THEN NULL ELSE p.workspace_root END) AS folder,
          t.created_at AS created
        FROM orchestration_v2_projection_threads t
        LEFT JOIN projection_projects p ON p.project_id = t.project_id
        WHERE t.thread_id = ${threadId}`;
      const drawings = yield* sql<{ file: string | null }>`
        SELECT json_extract(payload_json,'$.output.savedPath') AS file
        FROM orchestration_v2_projection_turn_items
        WHERE thread_id = ${threadId} AND type = 'dynamic_tool' AND status = 'completed'
          AND json_extract(payload_json,'$.toolName') = 'image_gen.imagegen'
        ORDER BY ordinal DESC LIMIT 60`;
      const since = thread ? Date.parse(thread.created) : 0;
      const files: Array<Found & { size: number }> = [];
      const root = thread?.folder
        ? yield* fs.realPath(thread.folder).pipe(Effect.orElseSucceed(() => null))
        : null;
      if (root !== null) {
        const queue = [{ folder: root, depth: 0 }];
        // Bounded, since a chat can also work in a large project.
        for (let seen = 0; queue.length > 0 && seen < 300; seen += 1) {
          const { folder, depth } = queue.shift()!;
          const names = yield* fs.readDirectory(folder).pipe(Effect.orElseSucceed(() => []));
          // A long run of numbered stills is a video taken apart, not a set of pictures.
          const isDump = names.filter((name) => /^\d+\.\w+$/u.test(name)).length > MOST_ITEMS;
          for (const name of names.slice(0, 2000)) {
            const file = path.join(folder, name);
            if (SKIPPED.test(name)) continue;
            const extension = path.extname(name).toLowerCase();
            if (HEADER_IMAGE_EXTENSIONS.has(extension) || VIDEOS.has(extension)) {
              if (isDump) continue;
              const found = yield* inspect(file, root, false).pipe(
                Effect.orElseSucceed(() => null),
              );
              // What was there before the chat began is the project's own.
              if (found && found.at >= since) files.push(found);
            } else if (extension === "" && depth < 5) {
              const inside = yield* fs.realPath(file).pipe(Effect.orElseSucceed(() => ""));
              if (inside !== file) continue;
              const info = yield* fs.stat(file).pipe(Effect.orElseSucceed(() => null));
              if (info?.type === "Directory") queue.push({ folder: file, depth: depth + 1 });
            }
          }
        }
      }
      const sizes = new Set(files.map((file) => file.size));
      for (const { file } of drawings.toReversed()) {
        if (!file || !path.isAbsolute(file)) continue;
        const found = yield* inspect(file, null, true).pipe(Effect.orElseSucceed(() => null));
        // A drawing the chat then saved under a proper name is shown once, by that name.
        if (found && !sizes.has(found.size)) files.push(found);
      }
      const folders = new Map<string, Array<Found>>();
      for (const file of files) {
        const id = file.drawn ? DRAWN : `folder:${file.folder}`;
        const group = folders.get(id);
        if (group) group.push(file);
        else folders.set(id, [file]);
      }
      const groups = [...folders]
        .map(([id, items]) => ({
          id,
          name: items[0]?.folder.split(path.sep).at(-1) ?? "",
          drawn: id === DRAWN,
          at: Math.max(...items.map((item) => item.at)),
          items: items
            .toSorted((a, b) =>
              a.drawn ? a.at - b.at : byName.compare(a.name, b.name) || a.at - b.at,
            )
            .slice(0, MOST_ITEMS)
            .map(({ path, name, kind, at }) => ({ path, name, kind, key: keyFor(path, at) })),
        }))
        .toSorted((a, b) => b.at - a.at);
      // The same set saved once per channel is one idea.
      const seen = new Set<string>();
      const distinct = groups.filter((group) => {
        const key = [group.name, ...group.items.map((item) => item.name)].join("\n");
        if (group.name && seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return {
        keyOf: new Map(files.map((file) => [file.path, keyFor(file.path, file.at)])),
        groups: distinct.filter((group, index) => group.drawn || index < MOST_GROUPS),
      } satisfies ChatMedia;
    },
    Effect.catch((cause) =>
      Effect.logDebug("Studio could not read the chat's files", { cause }).pipe(
        Effect.as({ groups: [], keyOf: new Map() } satisfies ChatMedia),
      ),
    ),
  );
});

/** Shots with nothing to show yet, or an older save, and the file that carries their name. */
export function namesakes(c: StudioCampaignView, { groups, keyOf }: ChatMedia) {
  const known = c.chatFiles ?? {};
  const files = new Map<string, { path: string; video: boolean }>();
  const offer = (name: string, path: string, video: boolean) => {
    const words = wordsOf(name);
    const found = files.get(words);
    if (words && (!found || (video && !found.video))) files.set(words, { path, video });
  };
  for (const group of groups) {
    for (const item of group.items) offer(item.name, item.path, item.kind === "video");
    const first = group.items[0];
    if (first && !group.drawn) offer(group.name, first.path, false);
  }
  const isOlderSave = (shot: StudioShot, path: string) => {
    const { assetId } = clipOf(shot, c);
    return (
      assetId !== null &&
      Object.entries(known).some(([key, id]) => id === assetId && key.startsWith(`${path}@`))
    );
  };
  return shotsOf(c.draft).flatMap((shot) => {
    const file = files.get(wordsOf(shot.name));
    const key = file && keyOf.get(file.path);
    if (!file || !key || shot.locked || key in known) return [];
    return clipOf(shot, c).assetId === null || isOlderSave(shot, file.path)
      ? [{ shotId: shot.id, path: file.path }]
      : [];
  });
}
