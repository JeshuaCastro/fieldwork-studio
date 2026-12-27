import { StudioError, type StudioCampaignView } from "@t3tools/contracts";
import { fileIdOf } from "@t3tools/shared/studio/clientReview";
import { toSrt, toWebVtt } from "@t3tools/shared/studio/interchange";
import { clearanceProblem } from "@t3tools/shared/studio/rights";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { cloudNames, uploadDropbox, uploadDrive } from "./accounts/cloudFiles.ts";
import { blockFiles, type FileCommand, type FileAccounts } from "./fileAccounts.ts";
import { changed, maxTransfer, transferHashes, transferLimit } from "./fileTransfer.ts";
import { findStudioMedia, studioPaths } from "./mediaFiles.ts";
import { result } from "./StudioStore.ts";

type Prepare = Extract<FileCommand, { type: "files.prepare" }>;
type Source = {
  name: string;
  mime: string;
  bytes: number;
} & ({ path: string; digest: string } | { text: string });
const isStudioError = Schema.is(StudioError);
const missing = () => blockFiles("The export is missing. Make a fresh copy first.");
const localError = Effect.mapError((e: unknown) => (isStudioError(e) ? e : missing()));
const same = (a: Source, b: Source) =>
  a.name === b.name &&
  a.bytes === b.bytes &&
  ("text" in a
    ? "text" in b && a.text === b.text
    : "path" in b && a.path === b.path && a.digest === b.digest);

export const makeFileDelivery = Effect.fn("Studio.fileDelivery")(function* (
  accounts: FileAccounts,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const root = yield* studioPaths();
  const media = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const tickets = new Map<string, { cmd: Prepare; source: Source; expires: number }>();
  const now = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
  const describe = Effect.fn("Studio.describeCloudFile")(function* (
    c: StudioCampaignView,
    cmd: Prepare,
  ) {
    const version = c.versions.find((v) => v.id === cmd.versionId);
    if (!version) return yield* missing();
    const at = yield* now;
    const base =
      "FW" +
      version.number +
      " " +
      Array.from(version.name.replace(/[<>:"/\\|?*\p{Cc}\p{Cf}]/gu, "-"))
        .slice(0, 54)
        .join("")
        .trim();
    const cleared = Effect.fnUntraced(function* (id: string | null | undefined) {
      const file = c.assets.find((a) => a.id === id);
      if (!file || file.simulated) return yield* missing();
      const issue = clearanceProblem(file, c.assets, at);
      if (issue) return yield* blockFiles(issue);
      return file;
    });
    const local = Effect.fnUntraced(function* (
      src: string,
      name: string,
      mime: string,
      digest: string,
    ) {
      const info = yield* fs.lstat(src);
      if (info.type !== "File" || !info.size || (yield* fs.realPath(src)) !== src)
        return yield* missing();
      if (Number(info.size) > maxTransfer) return yield* transferLimit();
      return { path: src, name, mime, digest, bytes: Number(info.size) };
    });
    if (cmd.file === "package") {
      const saved = version.exports.find(
        (e) => e.packageSha256 && e.packageSha256 === cmd.packageSha256,
      );
      if (!saved?.packageSha256 || !saved.packageAssetIds?.length) return yield* missing();
      yield* Effect.forEach(saved.packageAssetIds, cleared, { discard: true });
      const exports = yield* fs.realPath(root.exports);
      const dir = path.join(exports, path.basename(saved.path));
      if (
        path.dirname(saved.path) !== root.exports ||
        !path.basename(saved.path).startsWith("cut-") ||
        (yield* fs.realPath(saved.path)) !== dir
      )
        return yield* missing();
      return yield* local(
        path.join(dir, "Editor.zip"),
        base + " Editor.zip",
        "application/zip",
        saved.packageSha256,
      );
    }
    const video = yield* cleared(fileIdOf(version));
    if (cmd.file === "subtitles" || cmd.file === "webvtt") {
      if (!version.captions?.length || version.shotMapping === "unverified")
        return yield* missing();
      const web = cmd.file === "webvtt";
      const text = (web ? toWebVtt : toSrt)(version.captions, version.format.fps);
      return {
        text,
        name: base + (web ? ".vtt" : ".srt"),
        mime: web ? "text/vtt" : "application/x-subrip",
        bytes: new TextEncoder().encode(text).byteLength,
      };
    }
    const asset = cmd.file === "video" ? video : yield* cleared(video.posterAssetId);
    const src = yield* findStudioMedia(asset.id).pipe(Effect.provide(media));
    if (!src) return yield* missing();
    const name = base + (cmd.file === "cover" ? " Cover" : "") + path.extname(src.fileName);
    return yield* local(src.path, name, asset.mimeType, asset.sha256);
  }, localError);

  // Freeze a private copy and verify it against Studio before the first byte goes to the provider.
  const stage = Effect.fn("Studio.stageCloudFile")(function* (source: Source) {
    yield* fs.makeDirectory(root.work, { recursive: true, mode: 0o700 });
    const dir = yield* fs.makeTempDirectoryScoped({ directory: root.work, prefix: "transfer-" });
    const file = path.join(dir, "upload");
    const hash = transferHashes();
    const data =
      "text" in source
        ? Stream.make(new TextEncoder().encode(source.text))
        : fs.stream(source.path);
    yield* data.pipe(
      Stream.tap((part) =>
        Effect.suspend(() =>
          hash.update(part) > source.bytes ? Effect.fail(changed()) : Effect.void,
        ),
      ),
      Stream.run(fs.sink(file, { flag: "wx", mode: 0o600 })),
    );
    const sums = hash.finish();
    if (sums.bytes !== source.bytes || ("digest" in source && sums.sha256 !== source.digest))
      return yield* changed();
    return { ...sums, file, name: source.name, mime: source.mime };
  }, localError);
  return Effect.fn("Studio.deliverFile")(function* (
    c: StudioCampaignView,
    cmd: Prepare | Extract<FileCommand, { type: "files.send" }>,
  ) {
    const at = yield* now;
    for (const [id, review] of tickets) if (review.expires <= at) tickets.delete(id);
    const held = cmd.type === "files.send" ? tickets.get(cmd.ticket) : null;
    if (cmd.type === "files.send") tickets.delete(cmd.ticket);
    const plan = cmd.type === "files.prepare" ? cmd : held?.cmd;
    if (!plan || plan.campaignId !== c.id)
      return yield* blockFiles("Review the file again before uploading.");
    const account = yield* accounts.accountOf(c.client.id, plan.accountId);
    const service = account.service;
    if ((service !== "dropbox" && service !== "drive") || account.needsSignIn)
      return yield* blockFiles("Connect a cloud account first.");
    const source = yield* describe(c, plan);
    if (!held) {
      if (tickets.size >= 100) tickets.delete(tickets.keys().next().value ?? "");
      const ticket = yield* random.uuidV4().pipe(localError);
      tickets.set(ticket, { cmd: plan, source, expires: at + 5 * 60_000 });
      return {
        ...result("Review upload", c.id, null),
        transfer: {
          ticket,
          name: source.name,
          bytes: source.bytes,
          destination: cloudNames[service] + " · " + account.label,
        },
      };
    }
    if (!same(source, held.source)) return yield* changed();
    const upload = yield* stage(source);
    const uploadedName = yield* accounts.tokenOf(account).pipe(
      Effect.flatMap((token) =>
        (service === "drive" ? uploadDrive : uploadDropbox)(accounts.cloud, token, fs, upload),
      ),
      Effect.tapError((e) =>
        e._tag === "ProviderError" && e.reason === "signed_out"
          ? accounts.attention(account)
          : Effect.void,
      ),
      Effect.mapError((e) =>
        isStudioError(e)
          ? e
          : e.reason === "lost"
            ? blockFiles("The receipt was lost. Check the cloud folder before uploading again.")
            : blockFiles(e.message),
      ),
    );
    return { ...result("Uploaded to " + cloudNames[service], c.id, null), uploadedName };
  }, Effect.scoped);
});
