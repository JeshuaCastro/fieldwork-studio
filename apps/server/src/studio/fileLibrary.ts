import {
  StudioError,
  type StudioCommand,
  type StudioCommandResult,
  type StudioFileAccount,
  type StudioFileChoice,
  type StudioStockFilter,
} from "@t3tools/contracts";
import { safeFileName } from "@t3tools/shared/studio/interchange";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { HttpClient, HttpClientRequest } from "effect/http";
import { cloudDownload, cloudNames, listCloud } from "./accounts/cloudFiles.ts";
import { listPrintful, readPrintful, mockupURL } from "./accounts/printful.ts";
import { readProductImage } from "./accounts/productImage.ts";
import { stockFile, RemoteFile } from "./accounts/stock.ts";
import { StudioActor } from "./actor.ts";
import { makeCampaignWriter, storage } from "./campaignWriter.ts";
import { blockFiles, makeFileAccounts, type FileCommand } from "./fileAccounts.ts";
import { makeFileDelivery } from "./fileDelivery.ts";
import { downloadFile, maxTransfer, transferLimit } from "./fileTransfer.ts";
import { makeBatchImporter } from "./importMedia.ts";
import { studioPaths } from "./mediaFiles.ts";
import { ProviderError } from "./providers/mcp.ts";
import { result, type StudioStore } from "./StudioStore.ts";

export const isFileCommand = (cmd: StudioCommand): cmd is FileCommand =>
  cmd.type.startsWith("files.");
type Query = {
  folder?: string;
  stock?: StudioStockFilter;
  cursor?: string;
  rest?: readonly RemoteFile[];
};
type Selection = { account: StudioFileAccount; expires: number } & (
  | { file: RemoteFile }
  | { query: Query }
);
const sameFile = Schema.toEquivalence(RemoteFile);
const isStudioError = Schema.is(StudioError);
const isProviderError = Schema.is(ProviderError);
const now = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
const expired = () => blockFiles("That selection expired. Open the folder or search again.");
const person = () => blockFiles("Only a person can access a connected media account.");
const failed = (e: unknown) =>
  isStudioError(e)
    ? e
    : isProviderError(e)
      ? new StudioError({
          code: e.reason === "signed_out" ? "blocked" : "unavailable",
          message: e.message,
        })
      : new StudioError({
          code: "unavailable",
          message: "Could not complete the transfer. Check free space on the host.",
        });
const publicChoice = (file: RemoteFile, pick: string): StudioFileChoice => {
  const { ref: _ref, name: _name, revision: _rev, digest: _digest, ...item } = file;
  return { ...item, pick };
};

export const makeFileLibrary = Effect.fn("Studio.fileLibrary")(function* (
  db: StudioStore,
  publish: Effect.Effect<unknown>,
  google: Parameters<typeof makeFileAccounts>[2],
  reopen: (
    cmd: Extract<StudioCommand, { type: "version.import" }>,
  ) => Effect.Effect<StudioCommandResult, StudioError>,
) {
  const accounts = yield* makeFileAccounts(db, publish, google);
  const deliver = yield* makeFileDelivery(accounts);
  const batch = yield* makeBatchImporter;
  const { campaignOf } = makeCampaignWriter(db, publish);
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const path = yield* Path.Path;
  const fs = yield* FileSystem.FileSystem;
  const { work } = yield* studioPaths();
  const queue = yield* Semaphore.make(2);
  const picks = new Map<string, Selection>();
  const keep = Effect.fnUntraced(function* (
    account: StudioFileAccount,
    payload: { file: RemoteFile } | { query: Query },
  ) {
    const id = yield* random.uuidV4().pipe(storage);
    if (picks.size >= 2048) picks.delete(picks.keys().next().value ?? "");
    picks.set(id, { account, expires: (yield* now) + 30 * 60_000, ...payload });
    return id;
  });
  const selection = Effect.fnUntraced(function* (id: string, clientId: string, accountId?: string) {
    const item = picks.get(id);
    if (
      !item ||
      item.account.clientId !== clientId ||
      (accountId && item.account.id !== accountId) ||
      item.expires <= (yield* now)
    )
      return yield* expired();
    return item;
  });
  const withAccess = <A, E, R>(
    account: StudioFileAccount,
    run: (token: string) => Effect.Effect<A, E, R>,
  ) =>
    accounts.tokenOf(account).pipe(
      Effect.flatMap(run),
      Effect.tapError((e) =>
        isProviderError(e) && e.reason === "signed_out" ? accounts.attention(account) : Effect.void,
      ),
    );
  // A refreshed folder or catalog can point to the same immutable file. Reuse its
  // selection only while all metadata, the account and the company still match.
  const choices = (account: StudioFileAccount) => {
    const previous = new Map<string, string>();
    const identity = (file: RemoteFile) => file.ref + "\n" + file.name;
    for (const [id, entry] of picks) {
      if (
        "file" in entry &&
        entry.account.id === account.id &&
        entry.account.clientId === account.clientId
      )
        previous.set(identity(entry.file), id);
    }
    return Effect.fnUntraced(function* (file: RemoteFile) {
      const key = identity(file);
      const found = previous.get(key);
      const item = found ? picks.get(found) : undefined;
      if (found && item && "file" in item && sameFile(item.file, file)) {
        item.expires = (yield* now) + 30 * 60_000;
        return publicChoice(item.file, found);
      }
      const id = yield* keep(account, { file });
      previous.set(key, id);
      return publicChoice(file, id);
    });
  };
  const catalog = Effect.fn("Studio.browseProducts")(function* (
    cmd: Extract<FileCommand, { type: "files.product" | "files.products" | "files.mockup" }>,
  ): Effect.fn.Return<StudioCommandResult, StudioError | ProviderError, HttpClient.HttpClient> {
    const account = yield* accounts.accountOf(cmd.clientId, cmd.accountId);
    const store = account.printful;
    if (account.service !== "printful" || !store)
      return yield* blockFiles("Select a Printful store connected to this company.");
    const answer = result("Printful products", null, null);
    if (cmd.type === "files.mockup") {
      yield* accounts.tokenOf(account);
      const selected = yield* selection(cmd.pick, cmd.clientId, account.id);
      const url = "file" in selected ? mockupURL(selected.file.ref) : null;
      if (!url) return yield* expired();
      return { ...answer, shopImage: yield* readProductImage(url) };
    }
    const access = (token: string) => ({ base: accounts.printful, store, token });
    if (cmd.type === "files.products") {
      const page = yield* withAccess(account, (token) =>
        listPrintful(access(token), cmd.query, cmd.offset),
      );
      return { ...answer, printfulProducts: page };
    }
    const product = yield* withAccess(account, (token) =>
      readPrintful(access(token), cmd.productId),
    );
    const photo = choices(account);
    const variants = yield* Effect.forEach(product.variants, (variant) =>
      Effect.gen(function* () {
        return { ...variant, photos: yield* Effect.forEach(variant.photos, photo) };
      }),
    );
    return {
      ...answer,
      printfulProduct: {
        summary: product.summary,
        variants,
        ...(product.cover ? { cover: yield* photo(product.cover) } : {}),
      },
    };
  });
  const browse = Effect.fn("Studio.browseMedia")(function* (
    cmd: Extract<FileCommand, { type: "files.browse" }>,
  ) {
    const { clientId, accountId } = cmd;
    const account = yield* accounts.accountOf(clientId, accountId);
    const { service } = account;
    if (service === "printful") return yield* blockFiles("Choose a Printful product first.");
    let query: Query = cmd.stock ? { stock: cmd.stock } : {};
    if (cmd.next) {
      const item = yield* selection(cmd.next, clientId, accountId);
      if (!("query" in item)) return yield* expired();
      query = item.query;
    } else if (cmd.folder) {
      const item = yield* selection(cmd.folder, clientId, accountId);
      if (!("file" in item) || item.file.kind !== "folder") return yield* expired();
      query = { folder: item.file.ref };
    }
    const page = query.rest
      ? { files: query.rest, next: query.cursor }
      : yield* withAccess(account, (token) => {
          if (service === "drive" || service === "dropbox")
            return listCloud(accounts.cloud, service, token, query.folder, query.cursor);
          if (!query.stock) return Effect.fail(blockFiles("Enter a search first."));
          return accounts.search(service, account.id, token, query.stock, query.cursor);
        });
    const items = yield* Effect.forEach(page.files.slice(0, 100), choices(account));
    // Dropbox's limit is a hint. Drain overflow before advancing its cursor.
    const rest = page.files.slice(100);
    const next =
      page.next || rest.length
        ? yield* keep(account, {
            query: {
              ...(query.stock ? { stock: query.stock } : {}),
              ...(query.folder ? { folder: query.folder } : {}),
              ...(page.next ? { cursor: page.next } : {}),
              ...(rest.length ? { rest } : {}),
            },
          })
        : null;
    return {
      ...result("Available files", null, null),
      filePage: { items, ...(next ? { next } : {}) },
    };
  });
  const receive = Effect.fn("Studio.importFiles")(
    function* (
      cmd: Extract<FileCommand, { type: "files.import" }>,
      clientId: string,
      assistant: boolean,
    ) {
      if (new Set(cmd.picks).size !== cmd.picks.length)
        return yield* blockFiles("Choose each file only once.");
      const chosen = yield* Effect.forEach(cmd.picks, (pick) =>
        Effect.gen(function* () {
          const item = yield* selection(pick, clientId);
          if (!("file" in item) || item.file.kind === "folder") return yield* expired();
          if (assistant && item.account.service !== "commons") return yield* person();
          return item;
        }),
      );
      const edit = chosen.some((s) => s.file.kind === "edit");
      if (edit && chosen.length !== 1) return yield* blockFiles("Open one Editor.zip by itself.");
      if (chosen.reduce((sum, item) => sum + (item.file.bytes ?? 0), 0) > maxTransfer)
        return yield* transferLimit();
      yield* fs.makeDirectory(work, { recursive: true, mode: 0o700 });
      const folder = yield* fs.makeTempDirectoryScoped({ directory: work, prefix: "transfer-" });
      let remaining = maxTransfer;
      const names = new Set<string>();
      const sources = yield* Effect.forEach(chosen, ({ account, file }) =>
        withAccess(account, (token) =>
          Effect.gen(function* () {
            const service = account.service;
            const cloud = service === "drive" || service === "dropbox";
            const ext = path.extname(file.name).toLowerCase();
            if (
              !/^\.[a-z0-9]{2,5}$/u.test(ext) ||
              (!cloud &&
                !(service === "printful" ? mockupURL(file.ref) : stockFile(service, file.ref)))
            )
              return yield* expired();
            const output = path.join(
              folder,
              safeFileName(
                file.credit || service === "printful"
                  ? file.title
                  : file.name.slice(0, -ext.length),
                ext,
                names,
              ),
            );
            const request = cloud
              ? yield* cloudDownload(accounts.cloud, service, token, file)
              : HttpClientRequest.get(file.ref, { headers: { "user-agent": accounts.agent } });
            remaining -= yield* downloadFile(fs, service, request, output, remaining, file);
            return { type: "path" as const, path: output };
          }),
        ),
      );
      const first = sources[0];
      if (!first) return yield* expired();
      if (edit)
        return yield* reopen({
          type: "version.import",
          campaignId: cmd.campaignId,
          expectedRevision: cmd.expectedRevision,
          from: first,
        });
      return yield* batch(sources, (assets) => {
        const files = assets.map((asset, index) => {
          const choice = chosen[index];
          if (!choice) return asset;
          const {
            file,
            account: { service },
          } = choice;
          const brand =
            service === "dropbox" || service === "drive"
              ? cloudNames[service]
              : service === "printful"
                ? "Printful"
                : file.credit?.source;
          return {
            ...asset,
            origin: { ...asset.origin, detail: [brand, file.title].filter(Boolean).join(" · ") },
            ...(file.credit ? { credit: file.credit } : {}),
          };
        });
        return db.sql.withTransaction(db.execute(cmd, undefined, undefined, undefined, files)).pipe(
          storage,
          Effect.tap(() => publish),
          Effect.uninterruptible,
        );
      });
    },
    Effect.scoped,
    queue.withPermits(1),
  );
  const execute = Effect.fn("Studio.mediaFiles")(
    function* (cmd: FileCommand) {
      const assistant = (yield* StudioActor) === "assistant";
      if (
        assistant &&
        !(cmd.type === "files.browse" && cmd.accountId === "commons") &&
        cmd.type !== "files.import"
      )
        return yield* person();
      const at = yield* now;
      for (const [id, item] of picks) if (item.expires <= at) picks.delete(id);
      if ("clientId" in cmd && (yield* db.getLibrary(cmd.clientId).pipe(storage)).client.demo)
        return yield* blockFiles("Use your own company for connected media.");
      if ("campaignId" in cmd) {
        const c = yield* campaignOf(cmd.campaignId);
        if (c.client.demo) return yield* blockFiles("Open a project in your own company first.");
        if (cmd.type === "files.import") return yield* receive(cmd, c.client.id, assistant);
        return yield* deliver(c, cmd).pipe(queue.withPermits(1));
      }
      if (cmd.type === "files.browse") return yield* browse(cmd);
      if (
        cmd.type === "files.products" ||
        cmd.type === "files.product" ||
        cmd.type === "files.mockup"
      )
        return yield* catalog(cmd);
      const answer = yield* accounts.execute(cmd);
      if (cmd.type === "files.remove")
        for (const [id, item] of picks) if (item.account.id === cmd.accountId) picks.delete(id);
      return answer;
    },
    Effect.provideService(HttpClient.HttpClient, http),
    Effect.mapError(failed),
  );
  return { execute };
});
