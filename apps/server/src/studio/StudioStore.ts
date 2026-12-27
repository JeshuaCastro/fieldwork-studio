import { reopened, shotsOf } from "@t3tools/shared/studio/directions";
import { base64UrlEncode } from "../auth/utils.ts";
import { parseRetention } from "@t3tools/shared/studio/ugc";
import { creditDays } from "@t3tools/shared/studio/credits";
import type { RevisedVideo } from "@t3tools/shared/studio/revise";
import type { SqlError } from "effect/sql/SqlError";
import { planCutVariants } from "@t3tools/shared/studio/timeline";
import { workflowSummaries } from "@t3tools/shared/studio/workflows";
import { decisionsOf, reuseShot, saveWorkflow } from "./workflows.ts";
import { StudioActor } from "./actor.ts";
import { adAccount, adNetworks } from "@t3tools/shared/studio/csv";
import type { PackageRecord } from "./finishing.ts";
import type { RenderedGraphic } from "./graphics.ts";
import { exampleResults } from "./exampleResults.ts";
import { exampleRun, withExampleCatalog } from "./example.ts";
import { seriesOverview } from "./series.ts";
import type { StudioReportInput } from "@t3tools/contracts";
import { setupMeasurement, makeFinding, changeFinding, localDay } from "./measurement.ts";
import { answerReview, changeReview, openReview } from "./clientReviews.ts";
import {
  addFinished,
  assembleCut,
  changeRelease,
  changeVersion,
  checkpointCampaign,
  makeRevisions,
  makeVariations,
} from "./releases.ts";
import {
  StudioClient,
  StudioCompanyProposal,
  StudioWorkflow,
  StudioCampaignView,
  StudioAsset,
  StudioCharacter,
  StudioSource,
  type StudioComponent,
  StudioDraft,
  StudioError,
  StudioModel,
  StudioConnection,
  type StudioEdit,
  type StudioActivity,
  type StudioOverview,
  type StudioReview,
  type StudioReviewAnswer,
  type StudioCampaignInput,
  type StudioCommand,
  type StudioCommandResult,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as DateTime from "effect/DateTime";
import { inputsOf } from "@t3tools/shared/studio/graph";
import { fileIdOf } from "@t3tools/shared/studio/clientReview";
import { planReview, snapshotKey } from "@t3tools/shared/studio/review";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { studioPaths } from "./mediaFiles.ts";
import { ModelRoute } from "./providers/adapter.ts";
import type { ImportedMedia } from "./importMedia.ts";
import {
  attachMedia,
  changeCampaign,
  checkRights,
  editCampaign,
  focusOf,
  newCampaign,
  overviewOf,
  type Change,
  withoutProduct,
} from "./campaign.ts";

const Library = Schema.Struct({
  client: StudioClient,
  workflows: Schema.optionalKey(Schema.Array(StudioWorkflow)),
  assets: Schema.Array(StudioAsset),
  characters: Schema.Array(StudioCharacter),
  /** An agency runs many campaigns for one client on the same ad account and store. */
  sources: Schema.Array(StudioSource).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
});
const Account = Schema.Struct({
  connection: StudioConnection,
  models: Schema.Array(Schema.Struct({ ...ModelRoute.fields, model: StudioModel })),
});
export type Account = typeof Account.Type;
const proposalJson = Schema.fromJsonString(StudioCompanyProposal);
const readProposal = Schema.decodeUnknownEffect(proposalJson);
const writeProposal = Schema.encodeEffect(proposalJson);
const readAccount = Schema.decodeUnknownEffect(Schema.fromJsonString(Account));
const writeAccount = Schema.encodeEffect(Schema.fromJsonString(Account));
const readLibrary = Schema.decodeUnknownEffect(Schema.fromJsonString(Library));
const readCampaign = Schema.decodeUnknownEffect(Schema.fromJsonString(StudioCampaignView));
const readDraft = Schema.decodeUnknownEffect(Schema.fromJsonString(StudioDraft));
const writeDraft = Schema.encodeEffect(Schema.fromJsonString(StudioDraft));
const writeCampaign = Schema.encodeEffect(Schema.fromJsonString(StudioCampaignView));
const writeLibrary = Schema.encodeEffect(Schema.fromJsonString(Library));
const missing = new StudioError({ code: "not_found", message: "This campaign no longer exists." });

export const result = (
  message: string,
  campaignId: string | null,
  id: string | null,
  revision: number | null = null,
): StudioCommandResult => ({
  message,
  campaignId,
  id,
  revision,
  handled: true,
  url: null,
  preview: null,
});

export type StudioStore = Effect.Success<ReturnType<typeof makeStore>>;
export const makeStore = Effect.fn("StudioStore.open")(function* (
  templates: Effect.Effect<ReadonlyArray<StudioComponent>>,
) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* studioPaths();
  const random = yield* SecureRandom.SecureRandom;
  yield* fs.makeDirectory(paths.root, { recursive: true, mode: 0o700 });
  // Use our own client. A transaction here must never migrate or write the orchestration database.
  const db = yield* Layer.build(NodeSqliteClient.layer({ filename: paths.database }));
  const sql = Context.get(db, SqlClient.SqlClient);
  yield* sql`PRAGMA foreign_keys = ON`;
  yield* sql`PRAGMA busy_timeout = 5000`;
  yield* sql`CREATE TABLE IF NOT EXISTS company_proposals(thread_id TEXT PRIMARY KEY, run_id TEXT, body TEXT NOT NULL, updated_at TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS clients(id TEXT PRIMARY KEY, library TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS campaigns(
  id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id),thread_id TEXT UNIQUE,
  updated_at TEXT NOT NULL, body TEXT NOT NULL)`;
  yield* sql`CREATE INDEX IF NOT EXISTS campaign_client ON campaigns(client_id)`;
  yield* sql`CREATE TABLE IF NOT EXISTS draft_history(
  id INTEGER PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  label TEXT NOT NULL,before_json TEXT NOT NULL,after_json TEXT NOT NULL,
  undone INTEGER NOT NULL DEFAULT 0)`;
  yield* sql`CREATE INDEX IF NOT EXISTS campaign_history ON draft_history(campaign_id,undone,id)`;

  yield* sql`CREATE TABLE IF NOT EXISTS timelines(campaign_id TEXT REFERENCES campaigns(id),version_id TEXT PRIMARY KEY,draft TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS review_links(link_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL REFERENCES campaigns(id))`;
  yield* sql`CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, body TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS provider_files(
  connection_id TEXT NOT NULL, sha256 TEXT NOT NULL, url TEXT NOT NULL, PRIMARY KEY(connection_id,sha256))`;
  yield* sql`CREATE TABLE IF NOT EXISTS provider_canvases(
  campaign_id TEXT NOT NULL REFERENCES campaigns(id), connection_id TEXT NOT NULL, workspace TEXT NOT NULL,
  canvas_id TEXT NOT NULL, PRIMARY KEY(campaign_id,connection_id,workspace))`;
  const measurement = yield* setupMeasurement(sql);
  // A catalog is large and every campaign read needs it, so it is parsed once.
  const accounts = new Map<string, Account>();
  for (const { id, body } of yield* sql<{
    id: string;
    body: string;
  }>`SELECT id,body FROM accounts ORDER BY rowid`)
    accounts.set(id, yield* readAccount(body));
  const saveAccount = Effect.fn("StudioStore.saveAccount")(function* (account: Account) {
    const { id } = account.connection;
    const body = yield* writeAccount(account);
    yield* sql`INSERT INTO accounts(id,body) VALUES (${id},${body})
     ON CONFLICT(id) DO UPDATE SET body=excluded.body`;
    accounts.set(id, account);
  });
  const removeAccount = Effect.fn("StudioStore.removeAccount")(function* (id: string) {
    yield* sql`DELETE FROM accounts WHERE id=${id}`;
    yield* sql`DELETE FROM provider_files WHERE connection_id=${id}`;
    yield* sql`DELETE FROM provider_canvases WHERE connection_id=${id}`;
    accounts.delete(id);
  });
  /** The example keeps its simulated accounts apart, so it can never reach a paid one. */
  const withAccounts = (c: StudioCampaignView): StudioCampaignView =>
    c.client.demo
      ? c
      : {
          ...c,
          connections: [...accounts.values()].map(({ connection }) => connection),
          models: [...accounts.values()].flatMap(({ connection, models }) =>
            connection.status === "disconnected" ? [] : models.map(({ model }) => model),
          ),
        };
  const snapshot = Effect.fn("StudioStore.snapshot")(function* (
    campaignId: string,
    versionId: string,
  ) {
    const [row] = yield* sql<{
      draft: string;
    }>`SELECT draft FROM timelines WHERE campaign_id=${campaignId} AND version_id=${versionId}`;
    return row ? yield* readDraft(row.draft) : null;
  });
  /** A saved cut's draft, ready to replace the current one without losing its other directions. */
  const reopen = Effect.fnUntraced(function* (c: StudioCampaignView, versionId: string) {
    const saved = yield* snapshot(c.id, versionId);
    return saved && reopened(saved, c.draft);
  });
  const getLibrary = Effect.fn("StudioStore.library")(function* (id: string) {
    const [row] = yield* sql<{ library: string }>`SELECT library FROM clients WHERE id=${id}`;
    if (!row) return yield* new StudioError({ code: "not_found", message: "Client not found." });
    return yield* readLibrary(row.library);
  });
  const saveLibrary = Effect.fn("StudioStore.saveLibrary")(function* (data: typeof Library.Type) {
    const library = yield* writeLibrary(data);
    yield* sql`INSERT INTO clients(id,library) VALUES (${data.client.id},${library})
     ON CONFLICT(id) DO UPDATE SET library=excluded.library`;
  });
  const campaign = Effect.fn("StudioStore.campaign")(function* (input: StudioCampaignInput) {
    const predicate =
      "campaignId" in input ? sql`c.id=${input.campaignId}` : sql`c.thread_id=${input.threadId}`;
    const [row] = yield* sql<{
      body: string;
      library: string;
    }>`SELECT c.body,clients.library FROM campaigns c JOIN clients ON c.client_id=clients.id WHERE ${predicate}`;
    if (!row) return null;
    return withAccounts({
      ...(yield* readCampaign(row.body)),
      ...(yield* readLibrary(row.library)),
      components: yield* templates,
    });
  });
  const report = Effect.fn("StudioStore.report")(function* (input: StudioReportInput) {
    const c = yield* campaign({ campaignId: input.campaignId });
    if (!c) return yield* missing;
    return yield* measurement.report(c, input.window, DateTime.formatIso(yield* DateTime.now));
  });
  const list = Effect.fn("StudioStore.overview")(function* (renderer: StudioOverview["renderer"]) {
    const rows = yield* sql<{ library: string }>`SELECT library FROM clients ORDER BY rowid`;
    const libraries = yield* Effect.forEach(rows, (r) => readLibrary(r.library));
    const byId = new Map(libraries.map((l) => [l.client.id, l]));
    const records = yield* sql<{
      body: string;
    }>`SELECT body FROM campaigns ORDER BY updated_at DESC`;
    const campaigns = yield* Effect.forEach(records, (r) => readCampaign(r.body));
    const components = libraries.some((l) => l.workflows?.length) ? yield* templates : [];
    const offered = [...accounts.values()].flatMap((a) => a.models.map(({ model }) => model));
    return {
      sources: libraries.flatMap((library) => library.sources),
      workflows: libraries.flatMap((library) => workflowSummaries(library, components)),
      series: campaigns.flatMap((c) =>
        seriesOverview(
          { ...c, client: byId.get(c.client.id)?.client ?? c.client },
          c.client.demo ? c.models : offered,
        ),
      ),
      imageModels: [...accounts.values()].flatMap(({ connection, models }) =>
        connection.mode === "live" && connection.status === "connected"
          ? models.flatMap(({ model }) => (model.task === "image" ? [model] : []))
          : [],
      ),
      videoModels: [...accounts.values()].flatMap(({ connection, models }) =>
        connection.mode === "live" && connection.status === "connected"
          ? models.flatMap(({ model }) =>
              model.task === "video" && !model.requiresSourceVideo ? [model] : [],
            )
          : [],
      ),
      creditDays: creditDays(
        campaigns,
        [...accounts.values()].map((a) => a.connection),
        DateTime.toEpochMillis(yield* DateTime.now),
      ),
      ...overviewOf(
        libraries.map((l) => l.client),
        campaigns.map((c) => ({ ...c, ...byId.get(c.client.id) })),
        DateTime.formatIso(yield* DateTime.now),
        renderer,
      ),
      connections: [...accounts.values()].map(({ connection }) => connection),
    };
  });
  const save = Effect.fn("StudioStore.save")(function* (c: StudioCampaignView) {
    if (c.threadId !== null) {
      const conflict =
        yield* sql`SELECT id FROM campaigns WHERE thread_id=${c.threadId} AND id<>${c.id}`;
      if (conflict.length > 0)
        return yield* new StudioError({
          code: "blocked",
          message: "This thread is already linked to another campaign.",
        });
    }
    const body = yield* writeCampaign({
      ...c,
      assets: [],
      workflows: [],
      characters: [],
      components: [],
      sources: [],
      ...(c.client.demo ? {} : { connections: [], models: [] }),
    });
    yield* sql`INSERT INTO campaigns(id,client_id,thread_id,updated_at,body) VALUES
    (${c.id},${c.client.id},${c.threadId},${c.updatedAt},${body})
    ON CONFLICT(id) DO UPDATE SET thread_id=excluded.thread_id,updated_at=excluded.updated_at,body=excluded.body`;
  });

  const record = Effect.fn("StudioStore.record")(function* (
    c: StudioCampaignView,
    change: Change,
    cmd: StudioCommand | { readonly type: "background" },
    now: string,
  ) {
    let { next, label } = change;
    if (change.handled === false) return { ...result(label, c.id, null), handled: false };
    const libraryChanged =
      next.workflows !== c.workflows ||
      next.assets !== c.assets ||
      next.characters !== c.characters ||
      next.sources !== c.sources;
    if (libraryChanged) {
      const { client, assets, characters, sources } = next;
      yield* saveLibrary({ client, assets, characters, sources, workflows: next.workflows ?? [] });
    }
    if (cmd.type === "view" || change.quiet) {
      yield* save(next);
      return result(label, c.id, null);
    }
    let historyId: number | null = null;
    if (change.history !== undefined) {
      const undo = change.history === "undo";
      const direction = undo ? sql`DESC` : sql`ASC`;
      const [row] = yield* sql<{
        id: number;
        label: string;
        before_json: string;
        after_json: string;
      }>`
       SELECT id,label,before_json,after_json FROM draft_history
       WHERE campaign_id=${c.id} AND undone=${undo ? 0 : 1} ORDER BY id ${direction} LIMIT 1`;
      if (!row)
        return yield* new StudioError({
          code: "invalid",
          message: "Nothing to " + change.history + ".",
        });
      yield* sql`UPDATE draft_history SET undone=${undo ? 1 : 0} WHERE id=${row.id}`;
      next = { ...next, draft: yield* readDraft(undo ? row.before_json : row.after_json) };
      label = (undo ? "Undo " : "Redo ") + row.label;
    } else if (next.draft !== c.draft && cmd.type !== "version.create") {
      // Saving a cut only moves the draft's parent. An undo that appeared to do nothing would mislead.
      yield* sql`DELETE FROM draft_history WHERE campaign_id=${c.id} AND undone=1`;
      const [entry] = yield* sql<{
        id: number;
      }>`INSERT INTO draft_history(campaign_id,label,before_json,after_json)
     VALUES (${c.id},${label},${yield* writeDraft(c.draft)},${yield* writeDraft(next.draft)}) RETURNING id`;
      historyId = entry?.id ?? null;
      yield* sql`DELETE FROM draft_history WHERE campaign_id=${c.id} AND id IN
       (SELECT id FROM draft_history WHERE campaign_id=${c.id} ORDER BY id DESC LIMIT -1 OFFSET 100)`;
    }
    if (next.draft !== c.draft) {
      const [labels] = yield* sql<{ undo: string | null; redo: string | null }>`SELECT
       (SELECT label FROM draft_history WHERE campaign_id=${c.id} AND undone=0 ORDER BY id DESC LIMIT 1) AS undo,
       (SELECT label FROM draft_history WHERE campaign_id=${c.id} AND undone=1 ORDER BY id ASC LIMIT 1) AS redo`;
      next = {
        ...next,
        undo: labels?.undo ?? null,
        redo: labels?.redo ?? null,
        view: focusOf(next.draft, next.view),
      };
    }
    if (libraryChanged) {
      // A sibling campaign might be reviewing this same actor or file in another thread.
      if (
        cmd.type === "media.rights" ||
        cmd.type === "character.save" ||
        cmd.type === "character.remove"
      ) {
        const siblings = yield* sql<{
          body: string;
        }>`SELECT body FROM campaigns WHERE client_id=${c.client.id} AND id<>${c.id}`;
        for (const row of siblings) {
          const sibling = yield* readCampaign(row.body);
          yield* save({
            ...sibling,
            revision: sibling.revision + 1,
            reviews: sibling.reviews.map((review) =>
              review.status === "open" ? { ...review, status: "stale" as const } : review,
            ),
          });
        }
      }
    }
    if (next.draft.primaryMetric !== c.draft.primaryMetric) {
      next = {
        ...next,
        goalSince: now,
        findings: next.findings.map((f) =>
          f.status === "open" ? { ...f, status: "dismissed" as const } : f,
        ),
      };
    }
    const entry: StudioActivity = {
      id: yield* random.uuidV4(),
      campaignId: c.id,
      at: now,
      kind: change.kind ?? "edit",
      actor:
        cmd.type === "background"
          ? "system"
          : cmd.type === "instruct"
            ? "assistant"
            : yield* StudioActor,
      prompt: cmd.type === "instruct" ? cmd.text : null,
      text: label,
      shotId: next.view.shotId,
      nodeId: next.view.nodeId,
      refId: change.id ?? null,
      historyId,
    };
    // An open review stands until something it covers is different, not whenever anything is.
    const current = (review: StudioReview) => {
      const shot = shotsOf(next.draft).find((s) => s.id === review.shotId);
      const node = shot?.nodes.find((n) => n.id === review.nodeId);
      if (!shot || !node) return false;
      const { snapshot: planned, blockers } = planReview({
        shot,
        node,
        library: next,
        takes: next.takes,
        models: next.models,
        connections: next.connections,
        today: now.slice(0, 10),
      });
      return (
        planned !== null && blockers.length === 0 && snapshotKey(planned) === review.fingerprint
      );
    };
    // A result arriving on its own changes nothing a person could be in the middle of editing.
    const revision = c.revision + (cmd.type === "background" && next.draft === c.draft ? 0 : 1);
    yield* save({
      ...next,
      revision,
      updatedAt: now,
      activity: [...next.activity.slice(-199), entry],
      reviews: next.reviews.map((r) =>
        r.status === "open" && !current(r) ? { ...r, status: "stale" as const } : r,
      ),
    });
    const reply = result(label, c.id, change.id ?? null, revision);
    if (cmd.type === "media.import" && !cmd.use) {
      const imported = next.assets.find((asset) => asset.id === change.id);
      if (imported) return { ...reply, imported };
    }
    return reply;
  });

  /** For work that finishes on its own time: it always starts from the campaign as it is now. */
  const change = Effect.fn("StudioStore.change")(function* (
    campaignId: string,
    make: (c: StudioCampaignView, now: string) => Effect.Effect<Change, StudioError>,
    cmd: StudioCommand | { readonly type: "background" } = { type: "background" },
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const c = yield* campaign({ campaignId });
    if (c === null) return yield* missing;
    return yield* record(c, yield* make(c, now), cmd, now);
  });
  /** Saves changed copies of videos with the timeline each was made from. */
  const revise = Effect.fn("StudioStore.revise")(function* (
    cmd: Extract<StudioCommand, { type: "version.revise" }>,
    plan: (
      c: StudioCampaignView,
    ) => Effect.Effect<ReadonlyArray<RevisedVideo>, StudioError | SqlError | Schema.SchemaError>,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const c = yield* campaign({ campaignId: cmd.campaignId });
    if (c === null) return yield* missing;
    const videos = yield* Effect.forEach(yield* plan(c), (video) =>
      random.uuidV4().pipe(Effect.map((id) => ({ ...video, id }))),
    );
    const made = yield* makeRevisions(c, videos, cmd.replace, now);
    for (const { version, draft } of made.saved)
      yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${c.id},${version.id},${yield* writeDraft(draft)})`;
    const saved = yield* record(c, made.change, cmd, now);
    return { saved, versions: made.saved.map(({ version }) => version) };
  });
  /** The review a link opens now. Every other link is refused alike. */
  const linkedReview = Effect.fn("StudioStore.linkedReview")(function* (linkId: string) {
    const [row] = yield* sql<{
      campaign_id: string;
    }>`SELECT campaign_id FROM review_links WHERE link_id=${linkId}`;
    return yield* openReview(row ? yield* campaign({ campaignId: row.campaign_id }) : null, linkId);
  });
  const recordOpened = Effect.fn("StudioStore.recordReviewOpened")(function* (linkId: string) {
    const { c, review } = yield* linkedReview(linkId);
    if (review.link.openedAt !== null) return false;
    const openedAt = DateTime.formatIso(yield* DateTime.now);
    yield* save({
      ...c,
      clientReviews: (c.clientReviews ?? []).map((item) =>
        item.id === review.id ? { ...item, link: { ...item.link, openedAt } } : item,
      ),
    });
    return true;
  });
  const recordAnswer = Effect.fn("StudioStore.recordReviewAnswer")(function* (
    linkId: string,
    browserId: string,
    answer: StudioReviewAnswer,
  ) {
    const { c } = yield* linkedReview(linkId);
    yield* change(c.id, (current, now) =>
      answerReview(current, linkId, browserId, answer, random.uuidV4(), now),
    );
  });
  const files = Effect.fn("StudioStore.providerFiles")(function* (connectionId: string) {
    const rows = yield* sql<{
      sha256: string;
      url: string;
    }>`SELECT sha256,url FROM provider_files WHERE connection_id=${connectionId}`;
    return new Map(rows.map((row) => [row.sha256, row.url]));
  });
  const saveFiles = Effect.fn("StudioStore.saveProviderFiles")(function* (
    connectionId: string,
    urls: ReadonlyMap<string, string>,
  ) {
    for (const [sha256, url] of urls)
      yield* sql`INSERT OR REPLACE INTO provider_files(connection_id,sha256,url) VALUES (${connectionId},${sha256},${url})`;
  });
  const forgetFile = (connectionId: string, sha256: string) =>
    sql`DELETE FROM provider_files WHERE connection_id=${connectionId} AND sha256=${sha256}`;
  const canvas = Effect.fn("StudioStore.canvas")(function* (
    campaignId: string,
    connection: StudioConnection,
  ) {
    const [row] = yield* sql<{ canvas_id: string }>`SELECT canvas_id FROM provider_canvases
     WHERE campaign_id=${campaignId} AND connection_id=${connection.id} AND workspace=${connection.workspaceId ?? ""}`;
    return row?.canvas_id ?? null;
  });
  const saveCanvas = (campaignId: string, connection: StudioConnection, canvasId: string) =>
    sql`INSERT OR REPLACE INTO provider_canvases(campaign_id,connection_id,workspace,canvas_id)
     VALUES (${campaignId},${connection.id},${connection.workspaceId ?? ""},${canvasId})`;
  const allCampaigns = Effect.fn("StudioStore.allCampaigns")(function* () {
    const ids = yield* sql<{ id: string }>`SELECT id FROM campaigns`;
    const found = yield* Effect.forEach(ids, ({ id }) => campaign({ campaignId: id }));
    return found.filter((c) => c !== null);
  });
  const siblingsOf = Effect.fn("StudioStore.siblings")(function* (c: StudioCampaignView) {
    const rows = yield* sql<{
      body: string;
    }>`SELECT body FROM campaigns WHERE client_id=${c.client.id} AND id<>${c.id}`;
    return yield* Effect.forEach(rows, (row) => readCampaign(row.body));
  });
  /** Ads another campaign of this client already accounts for. */
  const boundElsewhere = Effect.fn("StudioStore.boundElsewhere")(function* (c: StudioCampaignView) {
    const own = new Set(c.releases.flatMap((r) => r.bindings.map((b) => b.externalId)));
    const siblings = yield* siblingsOf(c);
    return new Set(
      siblings
        .flatMap((s) => s.releases.flatMap((r) => r.bindings.map((b) => b.externalId)))
        .filter((id) => !own.has(id)),
    );
  });
  /** Read from inside the stored campaigns, so looking for the next episode never parses them all. */
  const plannedSeries = () =>
    sql<{ campaignId: string; seriesId: string; nextAt: string }>`
     SELECT campaigns.id AS campaignId, json_extract(series.value,'$.id') AS seriesId,
      json_extract(series.value,'$.nextAt') AS nextAt
     FROM campaigns, json_each(campaigns.body,'$.series') AS series
     WHERE json_extract(series.value,'$.nextAt') IS NOT NULL`;
  /** Paid runs that had not finished when the server last stopped. */
  const unfinished = Effect.fn("StudioStore.unfinished")(function* () {
    const rows = yield* sql<{ body: string }>`SELECT body FROM campaigns`;
    const campaigns = yield* Effect.forEach(rows, (row) => readCampaign(row.body));
    return campaigns.flatMap((c) =>
      c.runs.filter(
        (run) => !run.simulated && ["queued", "submitting", "running"].includes(run.status),
      ),
    );
  });

  const execute = Effect.fn("StudioStore.execute")(function* (
    cmd: StudioCommand,
    media?: ImportedMedia,
    exported?: PackageRecord,
    graphic?: RenderedGraphic,
    additionalMedia: ReadonlyArray<ImportedMedia> = [],
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const id = yield* random.uuidV4();
    if (cmd.type === "client.propose") {
      const [approved] = yield* sql<{
        id: string;
      }>`SELECT id FROM clients WHERE json_extract(library, '$.client.setupThreadId')=${cmd.threadId} LIMIT 1`;
      if (approved)
        return yield* new StudioError({
          code: "invalid",
          message: "This company is already set up. Use Company settings to make changes.",
        });
      yield* sql`DELETE FROM company_proposals WHERE updated_at < datetime('now', '-30 days')`;
      yield* sql`INSERT OR REPLACE INTO company_proposals(thread_id,run_id,body,updated_at)
        VALUES(${cmd.threadId},${cmd.runId},${yield* writeProposal(cmd.proposal)},datetime('now'))`;
      return result("Draft ready in Review company. Only the creator can approve it.", null, null);
    }
    if (cmd.type === "client.proposal") {
      const [row] = yield* sql<{
        body: string;
        run_id: string | null;
      }>`SELECT body,run_id FROM company_proposals WHERE thread_id=${cmd.threadId} AND updated_at >= datetime('now', '-30 days')`;
      return {
        ...result("Company draft", null, null),
        ...(row ? { proposal: yield* readProposal(row.body), proposalRunId: row.run_id } : {}),
      };
    }
    if (cmd.type === "preset.save" || cmd.type === "preset.remove") {
      const library = yield* getLibrary(cmd.clientId);
      const previous = library.client.presets ?? [];
      const adding = cmd.type === "preset.save";
      const name = adding ? cmd.preset.name : cmd.name;
      const rest = previous.filter((p) => p.name.toLowerCase() !== name.toLowerCase());
      if (adding && rest.length !== previous.length)
        return yield* new StudioError({
          code: "invalid",
          message: "A preset already has that name.",
        });
      if (
        adding &&
        !cmd.preset.params &&
        !cmd.preset.prompt.trim() &&
        !Object.values(cmd.preset.look ?? {}).some((v) => v.trim())
      )
        return yield* new StudioError({
          code: "invalid",
          message: "Write a prompt or choose a look first.",
        });
      const presets = adding ? [...previous, cmd.preset] : rest;
      yield* saveLibrary({ ...library, client: { ...library.client, presets } });
      return result(adding ? "Saved preset" : "Removed preset", null, cmd.clientId);
    }
    if (cmd.type === "person.create") {
      yield* checkRights(cmd.rights);
      const library = yield* getLibrary(cmd.clientId);
      const { from, rights } = cmd;
      const picture = media
        ? { ...media, clientId: cmd.clientId, createdAt: now }
        : library.assets.find((a) => from.type === "asset" && a.id === from.assetId);
      if (picture?.kind !== "image")
        return yield* new StudioError({ code: "invalid", message: "Choose a picture of them." });
      if (additionalMedia.some(({ kind }) => kind !== "image"))
        return yield* new StudioError({
          code: "invalid",
          message: "Every view must be a picture.",
        });
      const more = additionalMedia.map((view) => ({
        ...view,
        rights,
        clientId: cmd.clientId,
        createdAt: now,
      }));
      yield* saveLibrary({
        ...library,
        assets: [
          ...library.assets.filter((a) => a.id !== picture.id),
          { ...picture, rights },
          ...more,
        ],
        characters: [
          ...library.characters,
          {
            id,
            clientId: cmd.clientId,
            name: cmd.name,
            kind: cmd.kind,
            description: cmd.description,
            references: [picture, ...more].map((view, index) => ({
              assetId: view.id,
              role: (index === 0 ? cmd.role : cmd.views?.[index - 1]?.role) ?? "",
              approval: "approved" as const,
            })),
            ...(cmd.size ? { profile: { size: cmd.size } } : {}),
            primaryAssetId: picture.id,
            known: [],
            rights,
            updatedAt: now,
          },
        ],
      });
      return result("Added " + cmd.name, null, id);
    }
    if (cmd.type === "client.save") {
      const validZone = yield* Effect.try({
        try: () =>
          new Intl.DateTimeFormat("en-US", { timeZone: cmd.timezone }).resolvedOptions().timeZone,
        catch: () => new StudioError({ code: "invalid", message: "Choose a valid time zone." }),
      });
      if (!/^[A-Z]{3}$/u.test(cmd.currency))
        return yield* new StudioError({
          code: "invalid",
          message: "Choose a three-letter currency.",
        });
      const previous = cmd.clientId === undefined ? null : yield* getLibrary(cmd.clientId);
      const profile = cmd.profile ?? previous?.client.profile;
      const setupThreadId = previous?.client.setupThreadId ?? cmd.setupThreadId;
      const client = {
        ...(previous?.client.presets ? { presets: previous.client.presets } : {}),
        ...(setupThreadId ? { setupThreadId } : {}),
        ...(profile ? { profile } : {}),
        id: cmd.clientId ?? id,
        name: cmd.name,
        timezone: validZone,
        currency: cmd.currency,
        demo: previous?.client.demo ?? false,
      };
      yield* saveLibrary({
        client,
        assets: previous?.assets ?? [],
        characters: previous?.characters ?? [],
        sources: previous?.sources ?? [],
        workflows: previous?.workflows ?? [],
      });
      if (cmd.setupThreadId)
        yield* sql`DELETE FROM company_proposals WHERE thread_id = ${cmd.setupThreadId}`;
      return result("Saved " + client.name, null, client.id);
    }
    if (cmd.type === "campaign.create" || cmd.type === "demo.create") {
      const client =
        cmd.type === "demo.create"
          ? {
              id: yield* random.uuidV4(),
              name: "Strata",
              timezone: "America/Los_Angeles",
              currency: "USD",
              demo: true,
            }
          : (yield* getLibrary(cmd.clientId)).client;
      if (cmd.type === "demo.create")
        yield* saveLibrary({ client, assets: [], characters: [], sources: [] });
      const created = newCampaign(id, client, cmd, now);
      if (cmd.type === "demo.create") {
        const example = exampleResults(
          withExampleCatalog(created),
          localDay(now, client.timezone),
          now,
        );
        yield* save(example.next);
        for (const version of example.next.versions)
          yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${id},${version.id},${yield* writeDraft(example.next.draft)})`;
        yield* measurement.replaceFacts(id, example.accountId, example.window, example.facts);
        yield* measurement.replaceOrders(
          id,
          "strata.example",
          example.window,
          example.orders,
          example.days,
        );
      } else if (cmd.openingShot) {
        // The first draft is a single write. A failed shot must never leave an empty campaign.
        const { kind, sequence, look } = cmd.openingShot;
        const video = kind === "video" ? cmd.openingShot.video : undefined;
        if (sequence && kind !== "video")
          return yield* new StudioError({
            code: "invalid",
            message: "A shot list needs a video project.",
          });
        const firstId = cmd.openingShot.shotId ?? (yield* random.uuidV4());
        const firstNode = firstId + "-" + kind;
        const edits: StudioEdit[] = [];
        for (const [index, step] of (
          sequence ?? [{ title: cmd.name, prompt: cmd.brief }]
        ).entries()) {
          const shotId = index === 0 ? firstId : yield* random.uuidV4();
          const nodeId = shotId + "-" + kind;
          edits.push(
            { type: "shot.add", shotId, name: step.title },
            {
              type: "node.input",
              shotId,
              nodeId: shotId + "-video",
              port: "startFrame",
              inputs: [],
            },
          );
          if (video)
            edits.push({
              type: "node.model",
              shotId,
              nodeId,
              connectionId: video.connectionId,
              modelId: video.modelId,
            });
          edits.push({
            type: "node.update",
            shotId,
            nodeId,
            patch: {
              prompt: step.prompt,
              ...(look ? { fields: look } : {}),
              ...(video ? { params: video.params } : {}),
            },
          });
          if (kind === "image")
            edits.push({ type: "shot.update", shotId, patch: { outputNodeId: nodeId } });
        }
        const { next } = yield* editCampaign(withAccounts(created), edits);
        yield* save({
          ...next,
          view: { ...next.view, shotId: firstId, nodeId: firstNode },
          draft: { ...next.draft, audience: client.profile?.audience ?? "" },
        });
      } else yield* save(created);
      return result("Created " + created.draft.name, id, id);
    }
    if (cmd.type === "connection.disconnect" || cmd.type === "connection.refresh") {
      const [campaignId] = cmd.connectionId.split("/");
      const c = campaignId ? yield* campaign({ campaignId }) : null;
      if (c?.connections.some((a) => a.id === cmd.connectionId && a.mode === "demo")) {
        const connected = cmd.type === "connection.refresh";
        const next: StudioCampaignView = {
          ...c,
          connections: c.connections.map((a) =>
            a.id === cmd.connectionId
              ? { ...a, status: connected ? "connected" : "disconnected" }
              : a,
          ),
          reviews: c.reviews.map((r) =>
            r.status === "open" && r.snapshot.connectionId === cmd.connectionId
              ? { ...r, status: "stale" }
              : r,
          ),
        };
        return yield* record(
          c,
          { next, label: connected ? "Reconnect example account" : "Disconnect example account" },
          cmd,
          now,
        );
      }
    }
    if (!("campaignId" in cmd) || cmd.type === "site.link")
      return yield* new StudioError({
        code: "unavailable",
        message: "Connections are not configured.",
      });
    const c = yield* campaign({ campaignId: cmd.campaignId });
    if (c === null) return yield* missing;
    if (cmd.expectedRevision !== undefined && cmd.expectedRevision !== c.revision) {
      return yield* new StudioError({
        code: "stale",
        message: "The campaign changed. Review the latest draft and try again.",
      });
    }
    switch (cmd.type) {
      case "files.import": {
        const importedFiles = additionalMedia.map((asset) => ({
          ...asset,
          clientId: c.client.id,
          createdAt: now,
        }));
        const first = importedFiles[0];
        if (!first) return yield* missing;
        const saved = yield* record(
          c,
          {
            next: { ...c, assets: [...c.assets, ...importedFiles] },
            kind: "import",
            id: first.id,
            label:
              importedFiles.length === 1
                ? "Import " + first.name
                : "Import " + importedFiles.length + " files",
          },
          cmd,
          now,
        );
        return { ...saved, imported: first, importedFiles };
      }
      case "library.decisions": {
        const decisions = [c, ...(yield* siblingsOf(c))]
          .flatMap(decisionsOf)
          .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt));
        return { ...result("Client decisions", c.id, null), decisions };
      }
      case "workflow.save":
      case "workflow.archive":
        return yield* record(c, yield* saveWorkflow(c, cmd, id, now), cmd, now);
      case "workflow.use":
      case "library.reuse": {
        const workflow =
          cmd.type === "workflow.use"
            ? c.workflows?.find((w) => w.id === cmd.workflowId && !w.archived)
            : undefined;
        const sourceId = cmd.type === "library.reuse" ? cmd.sourceCampaignId : workflow?.campaignId;
        if (!sourceId) return yield* missing;
        const source = sourceId === c.id ? c : yield* campaign({ campaignId: sourceId });
        if (!source || source.client.id !== c.client.id) return yield* missing;
        const saved =
          cmd.type === "library.reuse" ? yield* snapshot(source.id, cmd.versionId) : null;
        const shot =
          cmd.type === "library.reuse"
            ? saved?.shots.find((s) => s.id === cmd.shotId)
            : workflow?.shot;
        const fps = saved?.format.fps ?? workflow?.fps;
        if (!shot || !fps) return yield* missing;
        return yield* record(c, yield* reuseShot(c, source, shot, fps, id, cmd, now), cmd, now);
      }
      case "version.cover": {
        const version = c.versions.find((v) => v.id === cmd.versionId);
        if (!version || fileIdOf(version) !== cmd.assetId || !media || media.kind !== "image")
          return yield* missing;
        const cover = {
          ...media,
          createdAt: now,
          clientId: c.client.id,
          origin: {
            type: "render",
            provider: null,
            detail: version.name + " · Frame " + cmd.frame,
          },
          sourceAssetIds: [cmd.assetId],
        } satisfies StudioAsset;
        const assets = c.assets.map((asset) =>
          asset.id === cmd.assetId ? { ...asset, posterAssetId: cover.id } : asset,
        );
        return yield* record(
          c,
          {
            next: { ...c, assets: [...assets, cover] },
            label: "Save cover for " + version.name,
            id: cover.id,
          },
          cmd,
          now,
        );
      }
      case "version.render":
      case "version.export": {
        const version = c.versions.find((v) => v.id === cmd.versionId);
        if (!version) return yield* missing;
        const rendered = Effect.fnUntraced(function* (movie: ImportedMedia, detail: string) {
          const timeline = yield* snapshot(c.id, version.id);
          if (!timeline) return yield* missing;
          return {
            ...movie,
            sourceAssetIds: [
              ...new Set(
                [
                  ...version.clips.flatMap((clip) => [clip.assetId, clip.voiceAssetId]),
                  timeline.audioAssetId,
                ].filter((assetId) => assetId != null),
              ),
            ],
            createdAt: now,
            clientId: c.client.id,
            origin: { type: "render", provider: null, detail },
          } satisfies StudioAsset;
        });
        if (cmd.type === "version.export" && exported) {
          const motion = media ? yield* rendered(media, version.name + " · Bloodshot") : null;
          const recordOfExport = {
            ...exported,
            createdAt: now,
            ...(motion
              ? { motionAssetId: motion.id, motionStyle: cmd.motionStyle ?? "product" }
              : {}),
          };
          return yield* record(
            c,
            {
              next: {
                ...c,
                assets: motion ? [...c.assets, motion] : c.assets,
                versions: c.versions.map((v) =>
                  v.id === version.id ? { ...v, exports: [...v.exports, recordOfExport] } : v,
                ),
              },
              id: version.id,
              label: "Export " + version.name,
              kind: "export",
            },
            cmd,
            now,
          );
        }
        if (
          cmd.type !== "version.render" ||
          !media ||
          version.renderAssetId ||
          version.masterAssetId ||
          version.approval === "approved"
        ) {
          return yield* new StudioError({
            code: "stale",
            message: "This version can no longer be rendered.",
          });
        }
        if (
          media.durationSeconds === null ||
          Math.abs(version.durationFrames - media.durationSeconds * version.format.fps) > 1
        ) {
          return yield* new StudioError({
            code: "invalid",
            message: "The movie length does not match the saved video.",
          });
        }
        const asset = yield* rendered(media, version.name);
        return yield* record(
          c,
          {
            next: {
              ...c,
              assets: [...c.assets, asset],
              versions: c.versions.map((v) =>
                v.id === version.id ? { ...v, renderAssetId: asset.id, renderStatus: "ready" } : v,
              ),
            },
            id: asset.id,
            label: "Render " + version.name,
            kind: "version",
          },
          cmd,
          now,
        );
      }
      case "component.render": {
        const shot = shotsOf(c.draft).find((s) => s.id === cmd.shotId);
        const node = shot?.nodes.find((n) => n.id === cmd.nodeId);
        if (!shot || !node || !media || !graphic) return yield* missing;
        const asset: StudioAsset = {
          ...media,
          sourceAssetIds: graphic.sourceAssetIds,
          clientId: c.client.id,
          createdAt: now,
          origin: { type: "component", provider: null, detail: graphic.component.id },
          // Nobody else holds rights to a picture this server drew; footage behind it keeps its own.
          rights: { status: "cleared", note: "Drawn by a Fieldwork template", expiresAt: null },
        };
        const taken = {
          ...c,
          assets: [...c.assets, asset],
          takes: [
            ...c.takes,
            {
              id,
              campaignId: c.id,
              shotId: shot.id,
              nodeId: node.id,
              runId: null,
              assetIds: [asset.id],
              snapshot: null,
              component: graphic.component,
              approval: "none" as const,
              simulated: false,
              createdAt: now,
            },
          ],
        };
        const change = yield* editCampaign(
          taken,
          [
            {
              type: "node.select",
              shotId: shot.id,
              nodeId: node.id,
              takeId: id,
              assetId: asset.id,
            },
          ],
          "Draw " + node.name + " for " + shot.name,
        );
        return yield* record(c, { ...change, id, kind: "take" }, cmd, now);
      }
      case "character.remove": {
        const used = [c, ...(yield* siblingsOf(c))].flatMap((campaign) =>
          shotsOf(campaign.draft)
            .filter((shot) =>
              shot.nodes.some((node) =>
                inputsOf(node).some(
                  ({ input }) =>
                    input.type === "character" && input.characterId === cmd.characterId,
                ),
              ),
            )
            .map((shot) => shot.name + " in " + campaign.draft.name),
        );
        const character = c.characters.find((item) => item.id === cmd.characterId);
        if (!character)
          return yield* new StudioError({ code: "not_found", message: "Profile not found." });
        if (used.length > 0)
          return yield* new StudioError({
            code: "blocked",
            message: character.name + " is still used by " + used.slice(0, 3).join(", ") + ".",
          });
        return yield* record(
          c,
          {
            next: { ...c, characters: withoutProduct(c.characters, character.id) },
            label: "Remove " + character.name,
          },
          cmd,
          now,
        );
      }
      case "version.variations": {
        const ids = yield* Effect.forEach(cmd.assetIds, () => random.uuidV4());
        const made = yield* makeVariations(c, cmd, ids, now);
        for (const { version, draft } of made.saved)
          yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${c.id},${version.id},${yield* writeDraft(draft)})`;
        const result = yield* record(c, made.change, cmd, now);
        return { ...result, createdVersionIds: made.saved.map(({ version }) => version.id) };
      }
      case "version.assemble": {
        const outputs = cmd.variants ? planCutVariants(cmd.timeline, cmd.variants, c) : [];
        if (!outputs)
          return yield* new StudioError({
            code: "invalid",
            message:
              "Choose different sizes and distinct opening shots long enough for the first clip. Mute its original audio before changing its picture.",
          });
        const parent = cmd.timeline.parentVersionId
          ? yield* snapshot(c.id, cmd.timeline.parentVersionId)
          : null;
        // A transfer adds its prepared media and timeline in the same transaction.
        const library = additionalMedia.length
          ? {
              ...c,
              assets: [
                ...c.assets,
                ...additionalMedia.map((file) => ({
                  ...file,
                  clientId: c.client.id,
                  createdAt: now,
                })),
              ],
            }
          : c;
        const added = yield* assembleCut(library, cmd, id, now, parent);
        yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${c.id},${id},${yield* writeDraft(added.draft)})`;
        // Commit the family together. Every comparison is against this exact cut.
        const createdVersionIds = [id];
        let next = added.change.next;
        for (const output of outputs) {
          const copyId = yield* random.uuidV4();
          const copy = yield* assembleCut(
            next,
            {
              type: "version.assemble",
              campaignId: c.id,
              render: false,
              timeline: { ...output.timeline, parentVersionId: id },
              name: cmd.name.slice(0, 240) + " · " + output.label,
            },
            copyId,
            now,
            added.draft,
          );
          yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${c.id},${copyId},${yield* writeDraft(copy.draft)})`;
          createdVersionIds.push(copyId);
          next = copy.change.next;
        }
        const result = yield* record(
          c,
          {
            ...added.change,
            next,
            label: outputs.length
              ? "Save " + createdVersionIds.length + " cuts of " + cmd.name
              : added.change.label,
          },
          cmd,
          now,
        );
        return { ...result, createdVersionIds };
      }
      case "version.add": {
        const source = c.versions.find((v) =>
          v.exports.some((item) => item.motionAssetId === cmd.assetId),
        );
        const original = source ? yield* snapshot(c.id, source.id) : null;
        if (source && !original) return yield* missing;
        const added = yield* addFinished(
          c,
          cmd,
          id,
          now,
          original && source ? { ...original, parentVersionId: source.id } : null,
        );
        yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${c.id},${id},${yield* writeDraft(added.draft)})`;
        return yield* record(c, added.change, cmd, now);
      }
      case "review.send":
      case "review.link":
      case "review.close":
      case "review.withdraw":
      case "review.answer":
      case "review.record": {
        const change = yield* changeReview(
          c,
          cmd,
          {
            record: random.uuidV4(),
            link: random.randomBytes(12).pipe(Effect.map(base64UrlEncode)),
          },
          now,
        );
        for (const { link } of change.next.clientReviews ?? [])
          yield* sql`INSERT OR IGNORE INTO review_links(link_id,campaign_id) VALUES(${link.id},${c.id})`;
        return yield* record(c, change, cmd, now);
      }
      case "run.review":
      case "run.approve":
        return yield* record(c, yield* exampleRun(c, cmd, id, now), cmd, now);
      case "version.create":
      case "version.open":
      case "version.master":
      case "version.label":
      case "version.approve": {
        const saved = cmd.type === "version.open" ? yield* reopen(c, cmd.versionId) : null;
        const change = yield* changeVersion(c, cmd, id, now, saved);
        if (cmd.type === "version.open" && cmd.followUp && c.draft.shots.length) {
          const checkpoint = yield* changeVersion(
            checkpointCampaign(c),
            {
              type: "version.create",
              campaignId: c.id,
              name: "Before opening test",
              render: false,
            },
            id,
            now,
            null,
          );
          yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${c.id},${id},${yield* writeDraft(c.draft)})`;
          return yield* record(
            c,
            { ...change, next: { ...change.next, versions: checkpoint.next.versions } },
            cmd,
            now,
          );
        }
        if (cmd.type === "version.create")
          yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${c.id},${id},${yield* writeDraft(c.draft)})`;
        return yield* record(c, change, cmd, now);
      }
      case "release.save":
      case "release.approve":
      case "release.publish":
      case "release.confirm":
      case "release.end":
      case "release.remove":
        return yield* record(c, yield* changeRelease(c, cmd, id, now), cmd, now);
      case "results.retention": {
        const item = c.releases.find((r) => r.id === cmd.releaseId);
        const version = c.versions.find((v) => v.id === item?.versionId);
        if (
          !item?.liveAt ||
          !item.frozen ||
          item.frozen.sha256 !== cmd.sha256 ||
          !version ||
          version.shotMapping === "unverified" ||
          item.simulated
        )
          return yield* new StudioError({
            code: "blocked",
            message: "Choose a live release with verified shot timings.",
          });
        const points = parseRetention(
          cmd.text,
          cmd.window,
          version.durationFrames / version.format.fps,
        );
        if (typeof points === "string")
          return yield* new StudioError({ code: "invalid", message: points });
        const { from, to } = cmd.window;
        const kept = (item.retention ?? []).filter(
          (entry) => entry.from !== from || entry.to !== to,
        );
        const retention = [...kept, { from, to, at: now, sha256: cmd.sha256, points }];
        if (retention.length > 24)
          return yield* new StudioError({
            code: "blocked",
            message: "Up to 24 report periods per release. Choose an existing period to replace.",
          });
        return yield* record(
          c,
          {
            next: {
              ...c,
              releases: c.releases.map((r) => (r.id === item.id ? { ...r, retention } : r)),
            },
            kind: "import",
            label: "Audience retention · " + item.name + " · " + from + " – " + to,
          },
          cmd,
          now,
        );
      }
      case "results.import": {
        // A manual ad handoff and its first report are one transaction. A check
        // runs the same release rules against a temporary copy and writes nothing.
        let linked = c;
        for (const link of cmd.linkAds ?? []) {
          const release = linked.releases.find((r) => r.id === link.releaseId);
          if (
            !cmd.ad ||
            cmd.kind !== "ads_csv" ||
            !release ||
            release.publisher !== "manual" ||
            release.status !== "awaiting_confirmation" ||
            !release.frozen ||
            release.channel !== cmd.ad.network ||
            (yield* StudioActor) !== "person"
          ) {
            return yield* new StudioError({
              code: "blocked",
              message: "Choose an approved manual ad awaiting confirmation in this account.",
            });
          }
          const action = yield* changeRelease(
            linked,
            {
              type: "release.confirm",
              campaignId: c.id,
              releaseId: release.id,
              externalId: link.externalId,
              effectiveFrom: link.firstDay,
              accountId: adAccount(cmd.ad.network, cmd.accountId),
            },
            yield* random.uuidV4(),
            now,
          );
          linked = action.next;
        }
        const preview = yield* measurement.ingest(linked, cmd);
        if (cmd.preview) return { ...result("Preview " + cmd.name, c.id, null), preview };
        const entry = {
          id,
          clientId: c.client.id,
          kind: cmd.kind,
          ...(cmd.ad ? { ad: cmd.ad } : {}),
          ...(preview.from && preview.to
            ? { reportWindow: { from: preview.from, to: preview.to } }
            : {}),
          name: cmd.name,
          at: now,
          rows: preview.rows,
          summary:
            (cmd.ad ? adNetworks[cmd.ad.network] + " · " : "") +
            preview.rows +
            " rows from " +
            cmd.name +
            (cmd.linkAds?.length ? " · " + cmd.linkAds.length + " linked" : ""),
        };
        return yield* record(
          c,
          {
            next: { ...linked, imports: [...c.imports, entry] },
            id,
            kind: "import",
            label: entry.summary,
          },
          cmd,
          now,
        );
      }
      case "finding.create": {
        const evidence = yield* measurement.report(c, cmd.window, now);
        const finding = makeFinding(c, evidence, id, now);
        if (!finding)
          return yield* new StudioError({
            code: "blocked",
            message: "Two releases with comparable measurements are needed.",
          });
        return yield* record(c, finding, cmd, now);
      }
      case "finding.dismiss":
      case "finding.try": {
        const f = c.findings.find((item) => item.id === cmd.findingId);
        const v = c.releases.find((r) => r.id === f?.controlReleaseId)?.versionId;
        const saved = v && cmd.type === "finding.try" ? yield* reopen(c, v) : null;
        const change = yield* changeFinding(c, cmd, saved);
        if (cmd.type === "finding.try" && c.draft.shots.length) {
          // Keep a named, reopenable checkpoint even after the undo history rolls off.
          const checkpoint = yield* changeVersion(
            checkpointCampaign(c),
            {
              type: "version.create",
              campaignId: c.id,
              name: "Before " + (f?.headline ?? "new test"),
              render: false,
            },
            id,
            now,
            null,
          );
          yield* sql`INSERT INTO timelines(campaign_id,version_id,draft) VALUES(${c.id},${id},${yield* writeDraft(c.draft)})`;
          return yield* record(
            c,
            { ...change, next: { ...change.next, versions: checkpoint.next.versions } },
            cmd,
            now,
          );
        }
        return yield* record(c, change, cmd, now);
      }
    }
    const change =
      cmd.type === "media.import" && media
        ? yield* attachMedia(c, cmd, media, id, now)
        : yield* changeCampaign(c, cmd, id, now);
    return yield* record(c, change, cmd, now);
  });
  return {
    sql,
    getLibrary,
    campaign,
    list,
    execute,
    report,
    snapshot,
    change,
    revise,
    linkedReview,
    recordOpened,
    recordAnswer,
    accounts,
    saveAccount,
    removeAccount,
    files,
    saveFiles,
    forgetFile,
    canvas,
    saveCanvas,
    unfinished,
    measurement,
    allCampaigns,
    plannedSeries,
    boundElsewhere,
  };
});
