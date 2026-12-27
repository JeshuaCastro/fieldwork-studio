import { shotsOf } from "@t3tools/shared/studio/directions";
import { billingKey } from "@t3tools/shared/studio/credits";
import {
  StudioError,
  type StudioAsset,
  type StudioCampaignView,
  type StudioCommand,
  type StudioCommandResult,
  type StudioConnection,
  type StudioEdit,
  type StudioToolCall,
  type StudioToolEntry,
  type StudioToolItem,
} from "@t3tools/contracts";
import { readPrice } from "@t3tools/shared/studio/capabilities";
import { applyEdits } from "@t3tools/shared/studio/draft";
import { voiceEdit } from "@t3tools/shared/studio/sound";
import {
  readNextPage,
  readToolAnswer,
  readToolItems,
  statusToolOf,
  type ToolAnswer,
} from "@t3tools/shared/studio/toolAnswer";
import {
  asObject,
  checkToolInput,
  classifyTool,
  isLook,
  libraryIds,
  mapLibraryRefs,
  toolMakes,
  toolSchema,
  toolTitle,
  type ToolObject,
} from "@t3tools/shared/studio/toolCatalog";
import { mediaKindsOf, toolFields, withValue } from "@t3tools/shared/studio/toolForm";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { HttpClient } from "effect/http";
import { StudioActor } from "./actor.ts";
import { asStudioError, type Connections } from "./connections.ts";
import type { makeImporter, ImportedMedia } from "./importMedia.ts";
import { findStudioMedia, studioPaths } from "./mediaFiles.ts";
import type { UploadFile } from "./providers/adapter.ts";
import { ProviderError, type ProviderSession, type ProviderTool } from "./providers/mcp.ts";
import { EXTENSIONS, type makeRuns } from "./runs.ts";
import { result, type StudioStore } from "./StudioStore.ts";

type ToolCommand = Extract<StudioCommand, { type: `tool.${string}` }>;
type Action = Exclude<ToolCommand, { type: "tool.propose" | "tool.dismiss" }>;
type Request = Extract<Action, { type: "tool.review" }>;

interface Review {
  readonly request: Request;
  readonly account: StudioConnection;
  readonly tool: ProviderTool;
  readonly entry: StudioToolEntry;
  readonly files: ReadonlyArray<UploadFile>;
  readonly estimate: number | null;
  readonly expires: number;
}
interface Listing {
  readonly campaignId: string;
  readonly account: StudioConnection;
  readonly tool: string;
  readonly items: ReadonlyArray<StudioToolItem>;
  readonly expires: number;
}
/** What a finished call left to save. Inline files are held as bytes under a made-up address. */
interface Finished {
  readonly answer: ToolAnswer;
  readonly media: ReadonlyArray<string>;
  readonly inline: ReadonlyMap<string, Uint8Array>;
  /** The job that made each file, when each made exactly one. */
  readonly madeBy: ReadonlyArray<string>;
}

const MINUTE = 60_000;
/** A link an account hands out for its own result. Published lifetimes start at two hours. */
const LINK_LIFETIME = 100 * MINUTE;
const ACTIVE: ReadonlySet<StudioToolCall["state"]> = new Set(["sending", "working"]);

const blocked = (message: string) => new StudioError({ code: "blocked", message });
const stale = () =>
  new StudioError({ code: "stale", message: "The inputs or account changed. Check it again." });
const isStudioError = Schema.is(StudioError);
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const storage = Effect.mapError((cause: unknown) =>
  isStudioError(cause)
    ? cause
    : new StudioError({ code: "internal", message: "Studio storage is unavailable. Try again." }),
);
/** Collects files an answer carries inside itself. */
const receiver = () => {
  const inline = new Map<string, Uint8Array>();
  return {
    inline,
    capture: ({ mimeType, data }: { mimeType: string; data: string }) => {
      const extension = EXTENSIONS[mimeType.split(";")[0]?.trim().toLowerCase() ?? ""];
      if (extension === undefined || inline.size >= 20) return;
      const bytes = Buffer.from(data, "base64");
      if (bytes.length > 0) inline.set(`inline:${inline.size + 1}${extension}`, bytes);
    },
  };
};
const accountOf = (c: StudioCampaignView, id: string) =>
  c.connections.find((a) => a.id === id && a.mode === "live" && a.status === "connected");
const prune = <T extends { readonly expires: number }>(items: Map<string, T>, now: number) => {
  for (const [id, item] of items) if (item.expires <= now) items.delete(id);
  if (items.size >= 100) items.delete(items.keys().next().value ?? "");
};
const mentions = (value: unknown, key: string, depth = 0): boolean =>
  depth <= 6 &&
  typeof value === "object" &&
  value !== null &&
  Object.entries(value).some(([name, child]) => name === key || mentions(child, key, depth + 1));

/** The account's own way to price a request without running it. */
const pricing = (
  tool: ProviderTool,
  args: ToolObject,
  tools: ReadonlyArray<ProviderTool>,
): { readonly name: string; readonly args: ToolObject } | null => {
  const { root, resolve } = toolSchema(tool.inputSchema);
  const path = [[], ["params"]].find((prefix) =>
    Object.hasOwn(
      asObject(
        prefix.reduce((node, key) => resolve(asObject(node.properties)[key]), root).properties,
      ),
      "get_cost",
    ),
  );
  if (path !== undefined)
    return { name: tool.name, args: withValue(args, [...path, "get_cost"], true) };
  const kind = /^generate_(image|video|audio)$/u.exec(tool.name)?.[1];
  const estimator = `estimate_${kind}_cost`;
  return kind !== undefined && tools.some(({ name }) => name === estimator)
    ? { name: estimator, args }
    : null;
};

/** An account's own tools, asked for by a person and followed until their results are in the library. */
export const makeCreativeTools = Effect.fn("Studio.creativeTools")(function* (
  db: StudioStore,
  connections: Connections,
  runs: Effect.Success<ReturnType<typeof makeRuns>>,
  importMedia: Effect.Success<typeof makeImporter>,
  publish: Effect.Effect<unknown>,
) {
  const random = yield* SecureRandom.SecureRandom;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths();
  const http = yield* HttpClient.HttpClient;
  const mediaContext = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const workers = yield* FiberMap.make<string>();

  // One-time approvals and provider links stay in memory. Neither belongs in chat or on disk.
  const reviews = new Map<string, Review>();
  const listings = new Map<string, Listing>();
  const catalogs = new Map<string, { revision: string; tools: ReadonlyArray<ProviderTool> }>();
  const links = new Map<string, { readonly url: string; readonly expires: number }>();
  /** Results that were ready but could not be saved, for another try. */
  const unsaved = new Map<string, Finished>();

  const commit = (campaignId: string, make: Parameters<typeof db.change>[1]) =>
    db.sql.withTransaction(db.change(campaignId, make)).pipe(
      storage,
      Effect.tap(() => publish),
      Effect.uninterruptible,
    );
  const patchCall = (campaignId: string, id: string, patch: Partial<StudioToolCall>) =>
    commit(campaignId, (c) =>
      Effect.succeed({
        next: {
          ...c,
          toolCalls: (c.toolCalls ?? []).map((call) =>
            call.id === id ? { ...call, ...patch } : call,
          ),
        },
        label: "Update " + id,
        quiet: true,
      }),
    );
  const campaignOf = Effect.fn("Studio.toolCampaign")(function* (campaignId: string) {
    const c = yield* db.campaign({ campaignId }).pipe(storage);
    if (!c || c.client.demo)
      return yield* blocked("Start your own campaign to use a connected account.");
    return c;
  });
  const toolsOf = Effect.fn("Studio.toolsOf")(function* (
    account: StudioConnection,
    session?: ProviderSession,
  ) {
    const known = catalogs.get(account.id);
    if (session === undefined && known?.revision === account.capabilityRevision) return known.tools;
    const tools = yield* (session ?? (yield* connections.open(account))).tools;
    catalogs.set(account.id, { revision: account.capabilityRevision, tools });
    return tools;
  }, Effect.mapError(asStudioError));
  const entryOf = (
    tool: ProviderTool,
    account: StudioConnection,
    names: ReadonlyArray<string>,
  ): StudioToolEntry | null => {
    const about = classifyTool(tool, account.provider);
    const fields = toolFields(tool, {}, names);
    return (
      about && {
        ...about,
        name: tool.name,
        title:
          tool.title ??
          toolTitle(isLook(tool) ? tool.name.replace(/^(?:list|show|get)_/u, "") : tool.name),
        about: tool.description.split(/(?<=[.!?])\s/u)[0]?.slice(0, 240) ?? "",
        looks: isLook(tool),
        accepts: mediaKindsOf(fields),
        makes: toolMakes(tool.name),
        picks: [...new Set(fields.flatMap((field) => (field.kind === "pick" ? [field.from] : [])))],
      }
    );
  };
  const find = Effect.fn("Studio.findTool")(function* (
    account: StudioConnection,
    name: string,
    session?: ProviderSession,
  ) {
    const tools = yield* toolsOf(account, session);
    const tool = tools.find((item) => item.name === name);
    if (!tool)
      return yield* blocked(`${account.label} no longer offers this. Refresh the account.`);
    const entry = entryOf(
      tool,
      account,
      tools.map((item) => item.name),
    );
    if (!entry) return yield* blocked(`Use this one in ${account.label} itself.`);
    return { tool, entry, tools };
  });
  const takesFiles = (account: StudioConnection) =>
    account.keyed === true ||
    connections.adapterOf(account).files?.available(account.tools) === true;

  /** The library files a request names, each one real, permitted and still on disk. */
  const filesFor = Effect.fn("Studio.toolFiles")(function* (
    c: StudioCampaignView,
    args: ToolObject,
  ) {
    const ids = libraryIds(args);
    if (ids.length > 20) return yield* blocked("Use up to 20 files at once.");
    const today = DateTime.formatIsoDate(yield* DateTime.now);
    const refused = (rights: StudioAsset["rights"]) =>
      rights.status === "restricted" ||
      rights.status === "pending" ||
      (rights.expiresAt !== null && rights.expiresAt.slice(0, 10) < today);
    const files: Array<UploadFile> = [];
    for (const assetId of ids) {
      const asset = c.assets.find((a) => a.id === assetId);
      if (!asset || asset.simulated || asset.kind === "file")
        return yield* blocked("Choose a real picture, video or sound from the library.");
      const person = c.characters.find((character) =>
        character.references.some(
          (ref) =>
            ref.assetId === assetId &&
            (ref.approval !== "approved" ||
              refused(character.rights) ||
              (character.kind === "actor" && character.rights.status !== "cleared")),
        ),
      );
      if (refused(asset.rights) || person)
        return yield* blocked(
          `Clear the rights to ${person?.name ?? asset.name} before sending it.`,
        );
      const media = yield* findStudioMedia(assetId).pipe(Effect.provide(mediaContext), storage);
      if (!media) return yield* blocked(`${asset.name} is missing from the library.`);
      files.push({
        assetId,
        name: media.fileName,
        path: media.path,
        sha256: asset.sha256,
        mimeType: asset.mimeType,
        sizeBytes: asset.sizeBytes,
      });
    }
    return files;
  });
  /** What the account already calls each file, by content. */
  const heldBy = Effect.fn("Studio.toolHeld")(function* (account: StudioConnection) {
    // With a key, files travel inside each request, so every request sends them.
    if (account.keyed) return new Map<string, string>();
    const now = yield* Clock.currentTimeMillis;
    prune(links, now);
    const held = new Map(takesFiles(account) ? yield* db.files(account.id).pipe(storage) : []);
    for (const [key, { url }] of links)
      if (key.startsWith(account.id + ":")) held.set(key.slice(account.id.length + 1), url);
    return held;
  });
  const hold = Effect.fn("Studio.toolHold")(function* (
    account: StudioConnection,
    session: ProviderSession,
    files: ReadonlyArray<UploadFile>,
  ) {
    const { attach } = session;
    if (attach !== undefined) return new Map(files.map((file) => [file.assetId, attach(file)]));
    const known = yield* heldBy(account);
    const missing = files.filter((file) => !known.has(file.sha256));
    if (missing.length > 0) {
      const { files: sender } = connections.adapterOf(account);
      if (sender === undefined || !takesFiles(account))
        return yield* blocked(
          `${account.label} takes a link here, or something it made in the last hour.`,
        );
      const sent = yield* sender
        .hold(session, missing)
        .pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* db.saveFiles(account.id, sent).pipe(storage);
      for (const [sha, ref] of sent) known.set(sha, ref);
    }
    const refs = new Map<string, string>();
    for (const file of files) {
      const ref = known.get(file.sha256);
      if (ref === undefined) return yield* blocked(`${account.label} did not accept ${file.name}.`);
      refs.set(file.assetId, ref);
    }
    return refs;
  });
  const resolved = (args: ToolObject, refs: ReadonlyMap<string, string>) =>
    mapLibraryRefs(args, (id) => refs.get(id) ?? "");
  const priceOf = (
    session: ProviderSession,
    ask: { readonly name: string; readonly args: ToolObject },
  ) =>
    session.call(ask.name, ask.args, 60).pipe(
      Effect.map(readPrice),
      // Asking for a price runs nothing, so a refusal only means the price is unknown.
      Effect.orElseSucceed(() => null),
    );

  /** Files first, then one write: a call never says it is done without what it made. */
  const save = Effect.fn("Studio.saveToolResult")(function* (
    campaignId: string,
    call: StudioToolCall,
    account: StudioConnection,
    finished: Finished,
  ) {
    const { answer, media, inline } = finished;
    yield* fs.makeDirectory(paths.work, { recursive: true });
    const folder = yield* fs.makeTempDirectoryScoped({ directory: paths.work, prefix: "tool-" });
    const files = yield* Effect.forEach(
      media,
      Effect.fnUntraced(function* (url, index) {
        const name = media.length > 1 ? `${call.title} ${index + 1}` : call.title;
        const bytes = inline.get(url);
        if (bytes !== undefined) {
          const file = path.join(folder, `${name}${path.extname(url)}`);
          yield* fs.writeFile(file, bytes);
          return file;
        }
        if (!fetchable(url, account))
          return yield* blocked("The result came from an address Fieldwork does not open.");
        return yield* runs
          .download(url, folder, name)
          .pipe(Effect.retry({ schedule: Schedule.exponential("2 seconds"), times: 3 }));
      }),
    );
    const c = yield* campaignOf(campaignId);
    const step = shotsOf(c.draft)
      .find((shot) => shot.id === call.shotId)
      ?.nodes.find((node) => node.id === call.nodeId);
    const commitAll = (done: ReadonlyArray<ImportedMedia>): Effect.Effect<void, StudioError> => {
      const file = files[done.length];
      if (file !== undefined)
        return importMedia({ type: "path", path: file }, (asset) => commitAll([...done, asset]));
      return commit(campaignId, (latest, now) => {
        const assets = done.map((asset): StudioAsset => ({
          ...asset,
          clientId: latest.client.id,
          createdAt: now,
          origin: { type: "generated", provider: account.provider, detail: call.title },
          sourceAssetIds: libraryIds(call.args),
        }));
        const fits = assets.filter((asset) => step !== undefined && asset.kind === step.kind);
        const takeId = call.id + "-take";
        const next: StudioCampaignView = {
          ...latest,
          assets: [...latest.assets, ...assets],
          takes:
            step === undefined || call.shotId === null || fits.length === 0
              ? latest.takes
              : [
                  ...latest.takes,
                  {
                    id: takeId,
                    campaignId,
                    shotId: call.shotId,
                    nodeId: step.id,
                    runId: null,
                    assetIds: fits.map((asset) => asset.id),
                    snapshot: null,
                    component: null,
                    approval: "none",
                    simulated: false,
                    createdAt: now,
                  },
                ],
          toolCalls: (latest.toolCalls ?? []).map((item) =>
            item.id === call.id
              ? {
                  ...item,
                  state: "done",
                  detail: null,
                  assetIds: assets.map((asset) => asset.id),
                  charged: answer.credits,
                  text: answer.text,
                  facts: answer.facts,
                  links: answer.links,
                }
              : item,
          ),
        };
        const [first] = fits;
        const speech = assets.find((asset) => asset.kind === "audio");
        const shot = shotsOf(next.draft).find(({ id }) => id === call.shotId);
        // The first result fills an empty place. After that, choosing is the person's decision.
        const edits: ReadonlyArray<StudioEdit> =
          first && shot && step && !step.selected
            ? [
                {
                  type: "node.select",
                  shotId: shot.id,
                  nodeId: step.id,
                  takeId,
                  assetId: first.id,
                },
              ]
            : speech && shot && !step && !shot.voiceAssetId
              ? [voiceEdit(next.draft, next, shot.id, speech)]
              : [];
        const picked = edits.length > 0 ? applyEdits(next.draft, edits, next) : null;
        return Effect.succeed({
          next: picked?.ok ? { ...next, draft: picked.draft } : next,
          id: call.id,
          kind: "import" as const,
          label: `${account.label} finished ${call.title}`,
        });
      }).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            const now = yield* Clock.currentTimeMillis;
            for (const [index, asset] of done.entries()) {
              const url = media[index];
              const job = finished.madeBy[index];
              if (takesFiles(account) && job !== undefined && account.provider === "higgsfield")
                yield* db.saveFiles(account.id, new Map([[asset.sha256, job]])).pipe(Effect.ignore);
              else if (url !== undefined && !inline.has(url))
                links.set(`${account.id}:${asset.sha256}`, { url, expires: now + LINK_LIFETIME });
            }
          }),
        ),
      );
    };
    yield* commitAll([]);
  }, Effect.scoped);

  const finish = Effect.fn("Studio.finishTool")(function* (
    campaignId: string,
    call: StudioToolCall,
    account: StudioConnection,
    finished: Finished,
  ) {
    yield* save(campaignId, call, account, finished).pipe(
      Effect.tap(() => Effect.sync(() => void unsaved.delete(call.id))),
      Effect.tapError((cause) => Effect.logWarning("Could not save a tool result", { cause })),
      Effect.catch(() =>
        Effect.sync(() => void unsaved.set(call.id, finished)).pipe(
          Effect.andThen(
            patchCall(campaignId, call.id, {
              state: "uncertain",
              detail: "It is ready, but could not be downloaded.",
              charged: finished.answer.credits,
              links: finished.answer.links,
            }),
          ),
        ),
      ),
    );
    yield* connections.refreshBalance(account.id, call.billingKey);
  });

  const follow = Effect.fn("Studio.followTool")(function* (
    campaignId: string,
    call: StudioToolCall,
  ) {
    const waiting = new Set(call.jobIds);
    const answers = new Map<string, ToolAnswer>();
    const failures: Array<string> = [];
    const { inline, capture } = receiver();
    let session: ProviderSession | null = null;
    let refusals = 0;
    let shown = call.detail;
    const tell = (detail: string | null) =>
      Effect.suspend(() => {
        if (shown === detail) return Effect.void;
        shown = detail;
        return patchCall(campaignId, call.id, { detail });
      });
    while (waiting.size > 0) {
      const { connection } = yield* connections.get(call.accountId);
      const status = statusToolOf(yield* toolsOf(connection));
      if (status === null) break;
      const failure: ProviderError | null = yield* Effect.gen(function* () {
        session ??= yield* connections.open(connection);
        for (const id of call.jobIds.filter((job) => waiting.has(job))) {
          const answer = readToolAnswer(
            yield* session.call(status.name, { [status.field]: id }, 600, capture),
          );
          const { phase, media } = answer;
          if (phase === "running" || (phase === null && media.length === 0)) continue;
          waiting.delete(id);
          if (phase === "failed" || phase === "cancelled")
            failures.push(answer.detail ?? `${connection.label} could not make this.`);
          else answers.set(id, answer);
        }
        return null;
      }).pipe(Effect.catch((error) => Effect.succeed(error)));
      if (failure === null) {
        refusals = 0;
        yield* tell(null);
        if (waiting.size > 0) yield* Effect.sleep("5 seconds");
        continue;
      }
      session = null;
      if (failure.reason === "refused" && (refusals += 1) >= 5)
        return yield* patchCall(campaignId, call.id, {
          state: "uncertain",
          detail: failure.message,
        });
      yield* tell(
        failure.reason === "signed_out"
          ? `Sign in to ${connection.label} again to follow this.`
          : `Waiting for ${connection.label} to answer.`,
      );
      yield* Effect.sleep("20 seconds");
    }
    const { connection } = yield* connections.get(call.accountId);
    const made = call.jobIds.flatMap((id) => {
      const answer = answers.get(id);
      return answer === undefined ? [] : [{ id, answer }];
    });
    const last = made.at(-1)?.answer;
    if (last === undefined)
      return yield* patchCall(campaignId, call.id, {
        state: failures.length > 0 ? "failed" : "uncertain",
        detail: failures[0] ?? `${connection.label} did not say how this ended.`,
      });
    yield* finish(campaignId, call, connection, {
      answer: last,
      media: [...inline.keys(), ...made.flatMap(({ answer }) => answer.media)],
      inline,
      madeBy: made.every(({ answer }) => answer.media.length === 1) ? made.map(({ id }) => id) : [],
    });
  });

  /** Sends an approved request once. After the call goes out, only an answer or a person ends it. */
  const send = Effect.fn("Studio.sendTool")(function* (
    campaignId: string,
    call: StudioToolCall,
    approved: Review,
  ) {
    const { account, request, files, estimate, entry } = approved;
    const failed = (detail: string) =>
      patchCall(campaignId, call.id, { state: "failed", detail, charged: 0 });
    const { inline, capture } = receiver();
    const prepared = yield* Effect.gen(function* () {
      const session = yield* connections.open(account);
      const { tool, tools } = yield* find(account, request.tool, session);
      // Someone approved this tool as it was described then.
      if ((yield* encode(tool)) !== (yield* encode(approved.tool))) return yield* stale();
      const args = resolved(request.args, yield* hold(account, session, files));
      const ask = estimate === null ? null : pricing(tool, args, tools);
      if (estimate !== null && ask !== null) {
        const price = yield* priceOf(session, ask);
        if (price === null || price > estimate)
          return yield* blocked("The price went up. Check it again.");
      }
      return { session, args, tools };
    }).pipe(
      Effect.catch((error) =>
        failed(`${"message" in error ? error.message : "Storage failed."} Nothing ran.`).pipe(
          Effect.as(null),
        ),
      ),
    );
    if (prepared === null) return;
    const { session, args, tools } = prepared;
    const ask = (input: ToolObject) => session.call(request.tool, input, 600, capture);
    const answered = yield* ask(args).pipe(
      // Asked which allowance pays, Higgsfield has started nothing. Credits are what was approved.
      Effect.filterOrElse(
        (answer) => !mentions(answer, "unlim_choice"),
        () => ask(withValue(args, ["params", "use_unlim"], false)),
      ),
      Effect.map((value) => ({ value })),
      Effect.catch((error) =>
        patchCall(campaignId, call.id, {
          state: error.reason === "lost" ? "uncertain" : "failed",
          detail: error.message,
        }).pipe(Effect.as(null)),
      ),
    );
    if (answered === null) return;
    const answer = readToolAnswer(answered.value);
    const media = [...inline.keys(), ...answer.media];
    if (answer.phase === "failed" || answer.phase === "cancelled")
      return yield* patchCall(campaignId, call.id, {
        state: "failed",
        detail: answer.detail ?? `${account.label} could not make this.`,
        charged: answer.credits,
      });
    if (
      entry.spends &&
      media.length === 0 &&
      answer.jobs.length > 0 &&
      answer.phase !== "succeeded" &&
      statusToolOf(tools) !== null
    ) {
      const working = { ...call, state: "working" as const, jobIds: answer.jobs };
      yield* patchCall(campaignId, call.id, { state: "working", jobIds: answer.jobs });
      return yield* follow(campaignId, working);
    }
    yield* finish(campaignId, { ...call, jobIds: answer.jobs }, account, {
      answer,
      media,
      inline,
      madeBy: [],
    });
  });

  const start = (campaignId: string, id: string, work: Effect.Effect<unknown, StudioError>) =>
    FiberMap.run(
      workers,
      id,
      work.pipe(
        Effect.catch((error) =>
          Effect.logWarning("Studio tool stopped", { callId: id, code: error.code }).pipe(
            Effect.andThen(
              patchCall(campaignId, id, { state: "uncertain", detail: error.message }).pipe(
                Effect.ignore,
              ),
            ),
          ),
        ),
      ),
    ).pipe(Effect.asVoid);

  const review = Effect.fn("Studio.reviewTool")(function* (c: StudioCampaignView, cmd: Request) {
    const account = accountOf(c, cmd.accountId);
    if (!account) return yield* blocked("Sign in to this account first.");
    const { tool, entry, tools } = yield* find(account, cmd.tool);
    if (cmd.shotId && !shotsOf(c.draft).some((shot) => shot.id === cmd.shotId))
      return yield* stale();
    if (cmd.proposalId && !c.toolProposals?.some(({ id }) => id === cmd.proposalId))
      return yield* stale();
    const problem = checkToolInput(tool, cmd.args);
    if (problem !== null || (yield* encode(cmd.args).pipe(storage)).length > 64_000)
      return yield* blocked(problem ?? "Shorten the inputs.");
    const files = yield* filesFor(c, cmd.args);
    let held = yield* heldBy(account);
    const priced = entry.spends ? pricing(tool, cmd.args, tools) : null;
    let estimate: number | null = null;
    if (priced !== null && (cmd.sendFiles === true || files.every((f) => held.has(f.sha256)))) {
      const session = yield* connections.open(account).pipe(Effect.mapError(asStudioError));
      const refs = yield* hold(account, session, files).pipe(
        Effect.mapError((error) => (error._tag === "ProviderError" ? asStudioError(error) : error)),
      );
      held = yield* heldBy(account);
      estimate = yield* priceOf(session, { ...priced, args: resolved(priced.args, refs) });
    }
    const id = yield* random.uuidV4();
    const now = yield* Clock.currentTimeMillis;
    prune(reviews, now);
    reviews.set(id, {
      request: structuredClone(cmd),
      account,
      tool,
      entry,
      files,
      estimate,
      expires: now + 10 * MINUTE,
    });
    const sends = files.filter((file) => !held.has(file.sha256)).map((file) => file.assetId);
    return {
      ...result("Check " + entry.title, c.id, id),
      toolReview: {
        estimate,
        priceNeedsFiles: priced !== null && estimate === null && sends.length > 0,
        spends: entry.spends,
        effect: entry.effect,
        sends,
      },
    };
  });

  const confirm = Effect.fn("Studio.confirmTool")(function* (
    c: StudioCampaignView,
    reviewId: string,
  ) {
    const approved = reviews.get(reviewId);
    // One approval, one request, whatever happens next.
    reviews.delete(reviewId);
    const now = yield* Clock.currentTimeMillis;
    if (!approved || approved.expires <= now || approved.request.campaignId !== c.id)
      return yield* stale();
    const { request, entry } = approved;
    const account = accountOf(c, approved.account.id);
    if (!account || account.capabilityRevision !== approved.account.capabilityRevision)
      return yield* stale();
    // Rights can change while someone is deciding.
    const files = yield* filesFor(c, request.args);
    const id = yield* random.uuidV4();
    let call: StudioToolCall | undefined;
    // Written down before anything is sent, so a crash can lose an answer but never the request.
    const saved = yield* commit(c.id, (latest, at) => {
      if (request.proposalId && !latest.toolProposals?.some((p) => p.id === request.proposalId))
        return Effect.fail(stale());
      call = {
        id,
        accountId: account.id,
        billingKey: billingKey(account),
        provider: account.provider,
        tool: request.tool,
        title: entry.title,
        args: request.args,
        at,
        state: "sending",
        shotId: request.shotId ?? null,
        nodeId: request.nodeId ?? null,
        jobIds: [],
        estimate: approved.estimate,
        charged: null,
        detail: null,
        text: "",
        facts: [],
        links: [],
        assetIds: [],
      };
      return Effect.succeed({
        next: {
          ...latest,
          toolProposals: (latest.toolProposals ?? []).filter((p) => p.id !== request.proposalId),
          toolCalls: [...(latest.toolCalls ?? []), call].slice(-200),
        },
        label: `${entry.title} with ${account.label}`,
        id,
        kind: "run" as const,
      });
    });
    if (call !== undefined)
      yield* start(c.id, id, send(c.id, call, { ...approved, account, files }));
    return saved;
  });

  const browse = Effect.fn("Studio.browseTool")(function* (
    c: StudioCampaignView,
    cmd: Extract<Action, { type: "tool.browse" }>,
  ) {
    const account = accountOf(c, cmd.accountId);
    if (!account) return yield* blocked("Sign in to this account first.");
    const { tool } = yield* find(account, cmd.tool);
    if (!isLook(tool, cmd.args)) return yield* blocked("Check this one before it runs.");
    const problem = checkToolInput(tool, cmd.args);
    if (problem !== null) return yield* blocked(problem);
    const session = yield* connections.open(account).pipe(Effect.mapError(asStudioError));
    const refs = yield* hold(account, session, yield* filesFor(c, cmd.args)).pipe(
      Effect.mapError((error) => (error._tag === "ProviderError" ? asStudioError(error) : error)),
    );
    const value = yield* session
      .call(cmd.tool, resolved(cmd.args, refs), 60)
      .pipe(Effect.mapError(asStudioError));
    const items = readToolItems(value);
    const { text, facts, links: pages } = readToolAnswer(value);
    const id = yield* random.uuidV4();
    const now = yield* Clock.currentTimeMillis;
    prune(listings, now);
    listings.set(id, {
      campaignId: c.id,
      account,
      tool: cmd.tool,
      items,
      expires: now + LINK_LIFETIME,
    });
    return {
      ...result(tool.title ?? toolTitle(cmd.tool), c.id, id),
      listing: {
        items,
        next: readNextPage(value),
        text: text || (items.length === 0 && facts.length === 0 ? yield* legible(value) : ""),
        facts: items.length > 0 ? [] : facts,
        links: pages,
      },
    };
  });

  const importListed = Effect.fn("Studio.importListed")(function* (
    c: StudioCampaignView,
    cmd: Extract<Action, { type: "tool.import" }>,
  ) {
    const listing = listings.get(cmd.listId);
    const item = listing?.items[cmd.index];
    const now = yield* Clock.currentTimeMillis;
    if (!listing || !item?.media || listing.campaignId !== c.id || listing.expires <= now)
      return yield* blocked("This list is old. Open it again.");
    const { account } = listing;
    const url = item.media;
    if (!fetchable(url, account))
      return yield* blocked("The file came from an address Fieldwork does not open.");
    return yield* Effect.scoped(
      Effect.gen(function* () {
        yield* fs.makeDirectory(paths.work, { recursive: true }).pipe(storage);
        const folder = yield* fs
          .makeTempDirectoryScoped({ directory: paths.work, prefix: "tool-" })
          .pipe(storage);
        const file = yield* runs.download(url, folder, item.title.slice(0, 60));
        const command: StudioCommand = {
          type: "media.import",
          campaignId: c.id,
          from: { type: "path", path: file },
          ...(cmd.target ? { use: { ...cmd.target, as: "take" } } : {}),
        };
        return yield* importMedia(command.from, (asset) =>
          db.sql
            .withTransaction(
              db.execute(command, {
                ...asset,
                origin: { type: "generated", detail: item.title, provider: account.provider },
              }),
            )
            .pipe(
              storage,
              Effect.tap(() => publish),
              Effect.tap(() =>
                // Its own library already holds this file, so using it later sends nothing.
                account.provider === "higgsfield" &&
                /^show_(?:generations|medias)$/u.test(listing.tool)
                  ? db.saveFiles(account.id, new Map([[asset.sha256, item.id]])).pipe(Effect.ignore)
                  : Effect.void,
              ),
              Effect.map((saved) => ({ ...saved, id: asset.id })),
              Effect.uninterruptible,
            ),
        );
      }),
    );
  });

  const execute = Effect.fn("Studio.tools.execute")(function* (
    cmd: Action,
  ): Effect.fn.Return<StudioCommandResult, StudioError> {
    const c = yield* campaignOf(cmd.campaignId);
    if (cmd.type === "tool.describe" || cmd.type === "tool.catalog") {
      const account = accountOf(c, cmd.accountId);
      if (!account) return yield* blocked("Sign in to this account first.");
      if (cmd.type === "tool.describe") {
        const { tool } = yield* find(account, cmd.tool);
        const { name, description, inputSchema, readOnly, destructive } = tool;
        return {
          ...result(tool.title ?? toolTitle(name), c.id, null),
          spec: {
            name,
            description: description.slice(0, 6000),
            inputSchema,
            readOnly,
            destructive,
          },
        };
      }
      const tools = yield* toolsOf(account);
      const names = tools.map((tool) => tool.name);
      const entries = tools
        .map((tool) => entryOf(tool, account, names))
        .filter((entry) => entry !== null)
        .toSorted((a, b) => a.rank - b.rank || a.title.localeCompare(b.title));
      return {
        ...result(account.label, c.id, account.id),
        catalog: {
          tools: entries,
          elsewhere: tools.length - entries.length,
          takesFiles: takesFiles(account),
        },
      };
    }
    if ((yield* StudioActor) !== "person")
      return yield* blocked("Only the person can use an account's tools. Propose it instead.");
    switch (cmd.type) {
      case "tool.browse":
        return yield* browse(c, cmd);
      case "tool.review":
        return yield* review(c, cmd);
      case "tool.confirm":
        return yield* confirm(c, cmd.reviewId);
      case "tool.import":
        return yield* importListed(c, cmd);
    }
    const call = c.toolCalls?.find(({ id }) => id === cmd.callId);
    if (call?.state !== "uncertain") return yield* stale();
    if (cmd.type === "tool.settle") {
      yield* patchCall(c.id, call.id, { state: "failed", detail: "It never ran.", charged: 0 });
      return result("Closed", c.id, call.id);
    }
    const ready = unsaved.get(call.id);
    if (ready === undefined && call.jobIds.length === 0)
      return yield* blocked("Look for this in the account, then say whether it ran.");
    const { connection } = yield* connections.get(call.accountId);
    yield* patchCall(c.id, call.id, { state: "working", detail: null });
    yield* start(
      c.id,
      call.id,
      ready === undefined
        ? follow(c.id, { ...call, detail: null })
        : finish(c.id, call, connection, ready),
    );
    return result("Checking", c.id, call.id);
  });

  const recover = Effect.gen(function* () {
    for (const c of yield* db.allCampaigns().pipe(storage))
      for (const call of c.toolCalls ?? [])
        if (ACTIVE.has(call.state))
          yield* call.state === "working"
            ? start(c.id, call.id, follow(c.id, call))
            : patchCall(c.id, call.id, {
                state: "uncertain",
                detail: "Fieldwork stopped while sending this. Check whether it ran.",
              });
  });
  return { execute, recover };
});

const show = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown, { space: 2 }));
const legible = (value: unknown) =>
  typeof value === "string"
    ? Effect.succeed(value.slice(0, 8000))
    : show(value ?? null).pipe(
        Effect.map((text) => text.slice(0, 8000)),
        Effect.orElseSucceed(() => ""),
      );

/** A public address, or the account's own server when a local stand-in plays it. */
const fetchable = (address: string, account: StudioConnection) => {
  const url = URL.parse(address);
  return (
    url !== null &&
    (url.origin === new URL(account.endpoint).origin ||
      (url.protocol === "https:" &&
        url.hostname.includes(".") &&
        !/^(?:[0-9.]+|.*\.(?:local|localhost|internal))$/iu.test(url.hostname)))
  );
};
