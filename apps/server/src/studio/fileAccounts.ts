import {
  StudioError,
  StudioFileAccount,
  type PrintfulStore,
  type StudioCommand,
  type StudioCommandResult,
  type StudioFileService,
  type StudioStockFilter,
} from "@t3tools/contracts";
import type { HttpClient } from "effect/http";
import type { ProviderError } from "./providers/mcp.ts";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { makeChannelSignIn } from "./accounts/channelSignIn.ts";
import {
  CLOUD_ENDPOINTS,
  cloudProfile,
  cloudSignIn,
  cloudToken,
  type CloudApp,
  type CloudService,
} from "./accounts/cloudFiles.ts";
import {
  searchStock,
  STOCK_ENDPOINTS,
  stockNames,
  StockPage,
  type StockService,
} from "./accounts/stock.ts";
import { listPrintful, PRINTFUL_API } from "./accounts/printful.ts";
import { GOOGLE_TOKEN } from "./accounts/youtube.ts";
import { storage } from "./campaignWriter.ts";
import { result, type StudioStore } from "./StudioStore.ts";

export type FileCommand = Extract<StudioCommand, { type: `files.${string}` }>;
type AccountCommand = Extract<
  FileCommand,
  {
    type:
      | "files.key"
      | "files.printful"
      | "files.authorize"
      | "files.finish"
      | "files.cancel"
      | "files.remove"
      | "files.list";
  }
>;
export const blockFiles = (message: string) => new StudioError({ code: "blocked", message });
const App = Schema.Struct({ id: Schema.String, secret: Schema.optionalKey(Schema.String) });
const Secret = Schema.fromJsonString(
  Schema.Struct({
    token: Schema.String,
    refresh: Schema.optionalKey(Schema.String),
    expires: Schema.optionalKey(Schema.Number),
    app: Schema.optionalKey(App),
  }),
);
const Saved = Schema.fromJsonString(StudioFileAccount);
const Page = Schema.fromJsonString(StockPage);
const encodeSecret = Schema.encodeEffect(Secret);
const decodeSecret = Schema.decodeUnknownEffect(Secret);
const encodeAccount = Schema.encodeEffect(Saved);
const decodeAccount = Schema.decodeUnknownEffect(Saved);
const encodePage = Schema.encodeEffect(Page);
const decodePage = Schema.decodeUnknownEffect(Page);
const now = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
const config = (name: string, value: string) =>
  Config.String(name).pipe(Config.withDefault(value), Effect.orDie);
const credential = (id: string) => "fieldwork-media-" + id;
const reconnect = () => blockFiles("Reconnect this media account in Connections.");
export const makeFileAccounts = Effect.fn("Studio.fileAccounts")(function* (
  db: StudioStore,
  publish: Effect.Effect<unknown>,
  googleApp: () => Effect.Effect<CloudApp | null, StudioError>,
) {
  const { sql } = db;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const signing = yield* makeChannelSignIn<{
    clientId: string;
    service: CloudService;
    app: CloudApp;
    personalDrive: boolean;
  }>();
  const changing = yield* Semaphore.make(1);
  const cloud = {
    drive: yield* config("FIELDWORK_DRIVE_API_URL", CLOUD_ENDPOINTS.drive),
    google: yield* config("FIELDWORK_GOOGLE_TOKEN_URL", GOOGLE_TOKEN),
    dropbox: yield* config("FIELDWORK_DROPBOX_API_URL", CLOUD_ENDPOINTS.dropbox),
    content: yield* config("FIELDWORK_DROPBOX_CONTENT_URL", CLOUD_ENDPOINTS.content),
  };
  const printful = yield* config("FIELDWORK_PRINTFUL_API_URL", PRINTFUL_API);
  const stock = {
    commons: yield* config("FIELDWORK_COMMONS_API_URL", STOCK_ENDPOINTS.commons),
    pexels: yield* config("FIELDWORK_PEXELS_API_URL", STOCK_ENDPOINTS.pexels),
    pixabay: yield* config("FIELDWORK_PIXABAY_API_URL", STOCK_ENDPOINTS.pixabay),
  };
  const agent = yield* config(
    "FIELDWORK_COMMONS_USER_AGENT",
    "FieldworkStudio/1.0 (interactive desktop media search)",
  );
  const dropboxApp = yield* config("FIELDWORK_DROPBOX_APP_KEY", "");
  yield* sql`CREATE TABLE IF NOT EXISTS file_accounts(id TEXT PRIMARY KEY,client_id TEXT NOT NULL REFERENCES clients(id),service TEXT NOT NULL,body TEXT NOT NULL,UNIQUE(client_id,service))`;
  yield* sql`CREATE TABLE IF NOT EXISTS stock_pages(account TEXT NOT NULL,term TEXT NOT NULL,until INTEGER NOT NULL,body TEXT NOT NULL,PRIMARY KEY(account,term))`;
  yield* sql`DELETE FROM stock_pages WHERE until <= ${yield* now}`;

  const overview = Effect.fn("Studio.mediaAccounts")(function* () {
    const rows = yield* sql<{ body: string }>`SELECT body FROM file_accounts ORDER BY rowid`;
    return yield* Effect.forEach(rows, (row) => decodeAccount(row.body));
  }, storage);
  const accountOf = Effect.fnUntraced(function* (
    clientId: string,
    id: string,
  ): Effect.fn.Return<StudioFileAccount, StudioError> {
    if (id === "commons")
      return { id, clientId, service: "commons", label: stockNames.commons, needsSignIn: false };
    const item = (yield* overview()).find((a) => a.id === id && a.clientId === clientId);
    if (!item) return yield* blockFiles("Choose a media account connected to this company.");
    return item;
  });
  const write = Effect.fnUntraced(function* (id: string, data: typeof Secret.Type) {
    const encoded = yield* encodeSecret(data).pipe(storage);
    yield* secrets.set(credential(id), new TextEncoder().encode(encoded)).pipe(storage);
  });
  const forget = Effect.fnUntraced(function* (id: string) {
    yield* secrets.remove(credential(id)).pipe(storage);
    yield* sql`DELETE FROM stock_pages WHERE account=${id}`.pipe(storage);
  });
  const save = Effect.fn("Studio.connectFiles")(
    function* (
      clientId: string,
      service: StudioFileService,
      label: string,
      data: typeof Secret.Type,
      options?: { personalDrive?: boolean; printful?: PrintfulStore },
    ) {
      const old = (yield* overview()).find((a) => a.clientId === clientId && a.service === service);
      const id = yield* random.uuidV4().pipe(storage);
      const body = yield* encodeAccount({
        id,
        clientId,
        service,
        label,
        needsSignIn: false,
        ...options,
      }).pipe(storage);
      yield* write(id, data);
      yield* sql`INSERT INTO file_accounts(id,client_id,service,body) VALUES(${id},${clientId},${service},${body}) ON CONFLICT(client_id,service) DO UPDATE SET id=excluded.id,body=excluded.body`.pipe(
        storage,
        Effect.onError(() => forget(id).pipe(Effect.ignore)),
      );
      yield* publish;
      if (old) yield* forget(old.id);
      return result("Media account connected", null, id);
    },
    changing.withPermits(1),
    Effect.uninterruptible,
  );
  const attention = Effect.fnUntraced(
    function* (account: StudioFileAccount) {
      const body = yield* encodeAccount({ ...account, needsSignIn: true });
      yield* sql`UPDATE file_accounts SET body=${body} WHERE id=${account.id}`;
      yield* publish;
    },
    (effect) => Effect.ignore(effect),
  );
  const tokenOf = Effect.fn("Studio.mediaToken")(function* (account: StudioFileAccount) {
    const { id, service } = account;
    if (service === "commons") return "";
    const item = yield* accountOf(account.clientId, id);
    if (item.needsSignIn) return yield* reconnect();
    const raw = yield* secrets.get(credential(id)).pipe(storage);
    if (Option.isNone(raw)) return yield* reconnect();
    const data = yield* decodeSecret(new TextDecoder().decode(raw.value)).pipe(
      Effect.mapError(reconnect),
    );
    if (!data.expires || data.expires > (yield* now) + 120_000) return data.token;
    if (!data.app || !data.refresh || (service !== "drive" && service !== "dropbox"))
      return yield* reconnect();
    const signed = yield* cloudToken(cloud, service, data.app, {
      grant_type: "refresh_token",
      refresh_token: data.refresh,
    });
    yield* write(id, {
      ...data,
      token: signed.token,
      refresh: signed.refresh ?? data.refresh,
      expires: (yield* now) + signed.seconds * 1000,
    });
    return signed.token;
  }, changing.withPermits(1));

  // Pixabay requires the same search to reuse its answer for 24 hours, even across restarts.
  const search = Effect.fn("Studio.stockPage")(function* (
    service: StockService,
    id: string,
    token: string,
    query: StudioStockFilter,
    offset?: string,
  ) {
    const at = yield* now;
    const identity = [query.kind, query.shape, offset ?? "", query.term].join("/");
    const [cached] = yield* sql<{
      body: string;
    }>`SELECT body FROM stock_pages WHERE account=${id} AND term=${identity} AND until>${at}`.pipe(
      storage,
    );
    if (cached) return yield* decodePage(cached.body).pipe(storage);
    const page = yield* searchStock(service, stock[service], token, query, offset, agent);
    const body = yield* encodePage(page).pipe(storage);
    const until = at + (service === "commons" ? 15 * 60_000 : 86_400_000);
    yield* sql`DELETE FROM stock_pages WHERE until<=${at}`.pipe(storage);
    yield* sql`INSERT OR REPLACE INTO stock_pages(account,term,until,body) VALUES(${id},${identity},${until},${body})`.pipe(
      storage,
    );
    return page;
  });
  const execute = Effect.fn("Studio.fileConnection")(function* (
    cmd: AccountCommand,
  ): Effect.fn.Return<StudioCommandResult, StudioError | ProviderError, HttpClient.HttpClient> {
    switch (cmd.type) {
      case "files.list": {
        const fileApps: StudioFileService[] = [];
        if (yield* googleApp()) fileApps.push("drive");
        if (dropboxApp) fileApps.push("dropbox");
        return {
          ...result("Media accounts", null, null),
          fileAccounts: (yield* overview()).filter((a) => a.clientId === cmd.clientId),
          fileApps,
        };
      }
      case "files.printful": {
        const { clientId, token, store } = cmd;
        if (!/^[\x21-\x7e]+$/u.test(token))
          return yield* blockFiles("Enter a valid Printful token.");
        yield* listPrintful({ base: printful, token, store }, "", 0);
        return yield* save(
          clientId,
          "printful",
          store.storeId ? "Printful · " + store.storeId : "Printful",
          { token },
          { printful: store },
        );
      }
      case "files.key": {
        if (!/^[\x21-\x7e]+$/u.test(cmd.key)) return yield* blockFiles("Enter a valid API key.");
        const { service, clientId } = cmd;
        yield* searchStock(
          service,
          stock[service],
          cmd.key,
          { kind: "image", shape: "any", term: "city" },
          undefined,
          agent,
        );
        return yield* save(clientId, service, stockNames[service], { token: cmd.key });
      }
      case "files.authorize": {
        const { clientId, service } = cmd;
        const app = cmd.app ?? (service === "drive" ? yield* googleApp() : { id: dropboxApp });
        if (!app?.id || (service === "drive" && !app.secret))
          return yield* blockFiles("Add your app in Connections first.");
        const personalDrive = service === "drive" && cmd.personalDrive === true;
        const { id, url } = yield* signing.start(
          { clientId, service, app, personalDrive },
          service === "drive" ? "/" : null,
          (details) => cloudSignIn(service, app, personalDrive, details),
        );
        return { ...result("Continue in your browser", null, id), url };
      }
      case "files.cancel": {
        yield* signing.cancel(cmd.attempt);
        return result("Sign-in canceled", null, null);
      }
      case "files.finish": {
        const back = yield* signing.finish(cmd.attempt, cmd.answer);
        if (!back) return result("Waiting for the browser", null, null);
        const { clientId, service, app, personalDrive } = back.who;
        const signed = yield* cloudToken(cloud, service, app, {
          grant_type: "authorization_code",
          code: back.code,
          code_verifier: back.verifier,
          ...(back.redirect ? { redirect_uri: back.redirect } : {}),
        });
        if (!signed.refresh) return yield* blockFiles("Sign in again and allow offline access.");
        const label = yield* cloudProfile(cloud, service, signed.token);
        return yield* save(
          clientId,
          service,
          label,
          {
            app,
            token: signed.token,
            refresh: signed.refresh,
            expires: (yield* now) + signed.seconds * 1000,
          },
          service === "drive" ? { personalDrive } : {},
        );
      }
      case "files.remove": {
        return yield* changing
          .withPermits(1)(
            Effect.gen(function* () {
              const item = yield* accountOf(cmd.clientId, cmd.accountId);
              if (item.service === "commons") return yield* blockFiles("Commons uses no account.");
              yield* forget(item.id);
              yield* sql`DELETE FROM file_accounts WHERE id=${item.id}`.pipe(storage);
              yield* publish;
              return result("Account disconnected", null, null);
            }),
          )
          .pipe(Effect.uninterruptible);
      }
    }
  });
  return { overview, accountOf, tokenOf, execute, cloud, printful, agent, search, attention };
});
export type FileAccounts = Effect.Success<ReturnType<typeof makeFileAccounts>>;
