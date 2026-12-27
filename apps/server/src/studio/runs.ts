import { shotsOf } from "@t3tools/shared/studio/directions";
import { billingKey } from "@t3tools/shared/studio/credits";
import {
  StudioError,
  type StudioAsset,
  type StudioCampaignView,
  type StudioCommand,
  type StudioReview,
  type StudioRun,
} from "@t3tools/contracts";
import { safeFileName } from "@t3tools/shared/studio/interchange";
import { planReview, snapshotKey } from "@t3tools/shared/studio/review";
import { applyEdits } from "@t3tools/shared/studio/draft";
import { roundStatus } from "@t3tools/shared/studio/rounds";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { parseCredentialDestination } from "../mcp/mcpUpstreamDestination.ts";
import type { Change } from "./campaign.ts";
import { asStudioError, type Connections } from "./connections.ts";
import type { makeImporter, ImportedMedia } from "./importMedia.ts";
import { findStudioMedia, studioPaths } from "./mediaFiles.ts";
import type { JobState, Quoted, RunRequest, UploadFile } from "./providers/adapter.ts";
import type { ProviderError, ProviderSession } from "./providers/mcp.ts";
import { result, type StudioStore } from "./StudioStore.ts";

type RunCommand = Extract<StudioCommand, { type: `run.${string}` | `round.${string}` }>;
type Job = Extract<JobState, { type: "succeeded" }>;

const MAX_RESULT_BYTES = 4 * 1024 ** 3;
export const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/webm": ".webm",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/mp4": ".m4a",
  "audio/ogg": ".ogg",
  "audio/flac": ".flac",
};
const ACTIVE: ReadonlySet<StudioRun["status"]> = new Set(["queued", "submitting", "running"]);

const planned = (c: StudioCampaignView, shotId: string, nodeId: string, now: string) => {
  const shot = shotsOf(c.draft).find((s) => s.id === shotId);
  const node = shot?.nodes.find((n) => n.id === nodeId);
  if (!shot || !node) return null;
  const plan = planReview({
    shot,
    node,
    library: c,
    takes: c.takes,
    models: c.models,
    connections: c.connections,
    today: now.slice(0, 10),
  });
  return { shot, node, ...plan };
};

const isStudioError = Schema.is(StudioError);
const stale = () =>
  new StudioError({ code: "stale", message: "The step or account changed. Review it again." });

/** The run one approval starts, once everything it covers has been checked again. */
const approveRun = Effect.fn("Studio.approveRun")(function* (
  c: StudioCampaignView,
  reviewId: string,
  acceptUnknownCost: boolean,
  id: string,
  now: string,
): Effect.fn.Return<{ next: StudioCampaignView; label: string }, StudioError> {
  const approved = c.reviews.find((r) => r.id === reviewId);
  if (approved?.status !== "open") return yield* stale();
  const plan = planned(c, approved.shotId, approved.nodeId, now);
  if (!plan?.snapshot || snapshotKey(plan.snapshot) !== approved.fingerprint) return yield* stale();
  const blockers = [...plan.blockers, ...approved.blockers];
  if (blockers.length > 0)
    return yield* new StudioError({ code: "blocked", message: blockers.join(" ") });
  if (approved.quote.type === "unknown" && !acceptUnknownCost)
    return yield* new StudioError({
      code: "needs_confirmation",
      message: `${approved.quote.reason} Confirm that you accept an unknown cost.`,
    });
  const payer = c.connections.find((a) => a.id === approved.snapshot.connectionId);
  if (!payer) return yield* stale();
  const run: StudioRun = {
    billingKey: billingKey(payer),
    id,
    reviewId: approved.id,
    campaignId: c.id,
    shotId: approved.shotId,
    nodeId: approved.nodeId,
    connectionId: approved.snapshot.connectionId,
    status: "submitting",
    idempotencyKey: id,
    providerJobId: null,
    providerUrl: approved.providerDraft?.url ?? null,
    quotedCredits: approved.quote.type === "estimate" ? approved.quote.credits : null,
    chargedCredits: null,
    detail: null,
    takeId: null,
    simulated: false,
    createdAt: now,
    completedAt: null,
  };
  return {
    next: {
      ...c,
      runs: [...c.runs, run],
      reviews: c.reviews.map((r) =>
        r.id === approved.id ? { ...r, status: "approved" as const } : r,
      ),
    },
    label: `Run ${approved.snapshot.modelName} for ${plan.shot.name}`,
  };
});

const credits = (count: number) => `${count} credit${count === 1 ? "" : "s"}`;

export const roundOf = Effect.fn("Studio.roundOf")(function* (
  c: StudioCampaignView,
  roundId: string,
) {
  const round = c.draft.rounds?.find((r) => r.id === roundId);
  if (!round)
    return yield* new StudioError({ code: "not_found", message: "That round is no longer here." });
  return { round, ...roundStatus(c, round) };
});

/** One limit covers the whole round, so the versions are checked together before any of them runs. */
export const checkRound = Effect.fn("Studio.checkRound")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { type: "round.approve" }>,
) {
  const { round, priced } = yield* roundOf(c, cmd.roundId);
  const chosen = priced.filter((review) => cmd.reviewIds.includes(review.id));
  if (chosen.length !== new Set(cmd.reviewIds).size || chosen.length !== cmd.reviewIds.length)
    return yield* stale();
  const owed = new Map<string, number>();
  let total = 0;
  for (const { quote, snapshot } of chosen) {
    if (quote.type === "unknown")
      return yield* new StudioError({
        code: "blocked",
        message: `${snapshot.modelName} gives no price, so a limit cannot cover it. Run its versions one at a time.`,
      });
    total += quote.credits;
    owed.set(snapshot.connectionId, (owed.get(snapshot.connectionId) ?? 0) + quote.credits);
  }
  if (total > cmd.maxCredits)
    return yield* new StudioError({
      code: "blocked",
      message: `${round.name} costs about ${credits(total)}, over the limit of ${credits(cmd.maxCredits)}. Nothing ran.`,
    });
  for (const [id, cost] of owed) {
    const account = c.connections.find((a) => a.id === id);
    if (account?.credits != null && cost > account.credits)
      return yield* new StudioError({
        code: "blocked",
        message: `${account.label} has ${credits(account.credits)} left and this needs about ${credits(cost)}. Nothing ran.`,
      });
  }
  return round;
});

/**
 * Paid work. A run is written down before anything is sent, so a crash can lose an answer but never
 * the fact that something was asked for, and nothing is ever submitted twice.
 */
export const makeRuns = Effect.fn("Studio.makeRuns")(function* (
  db: StudioStore,
  connections: Connections,
  importMedia: Effect.Success<typeof makeImporter>,
  publish: Effect.Effect<unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const paths = yield* studioPaths();
  const http = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;
  const context = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const workers = yield* FiberMap.make<string>();

  const storage = Effect.mapError((error: unknown) =>
    isStudioError(error)
      ? error
      : new StudioError({ code: "internal", message: "Studio storage is unavailable. Try again." }),
  );
  const commit = (
    campaignId: string,
    make: (c: StudioCampaignView, now: string) => Effect.Effect<Change, StudioError>,
    cmd?: RunCommand,
  ) =>
    db.sql.withTransaction(db.change(campaignId, make, cmd)).pipe(
      storage,
      Effect.tap(() => publish),
      Effect.uninterruptible,
    );
  const patchRun = (run: Pick<StudioRun, "id" | "campaignId">, patch: Partial<StudioRun>) =>
    commit(run.campaignId, (c) =>
      Effect.succeed({
        next: { ...c, runs: c.runs.map((r) => (r.id === run.id ? { ...r, ...patch } : r)) },
        label: "Update run",
        quiet: true,
      }),
    );
  const finish = Effect.fn("Studio.finishRun")(function* (
    run: StudioRun,
    status: "failed" | "cancelled" | "uncertain",
    detail: string,
    charged: number | null = null,
  ) {
    const completedAt = status === "uncertain" ? null : DateTime.formatIso(yield* DateTime.now);
    yield* patchRun(run, { status, detail, chargedCredits: charged, completedAt });
  });
  const campaignOf = Effect.fn("Studio.runCampaign")(function* (campaignId: string) {
    const c = yield* db.campaign({ campaignId }).pipe(storage);
    if (!c)
      return yield* new StudioError({
        code: "not_found",
        message: "This campaign no longer exists.",
      });
    return c;
  });

  const requestFor = Effect.fn("Studio.runRequest")(function* (
    session: ProviderSession,
    snapshot: StudioReview["snapshot"],
    title: string,
  ): Effect.fn.Return<RunRequest, StudioError> {
    const { connection, models } = yield* connections.get(snapshot.connectionId);
    const live = models.find(({ model }) => model.id === snapshot.modelId);
    if (!live) return yield* stale();
    const known = yield* db.files(connection.id).pipe(storage);
    return { session, connection, live, snapshot, title, known };
  });

  const reviewOf = (
    base: Pick<
      StudioReview,
      "id" | "campaignId" | "shotId" | "nodeId" | "createdAt" | "fingerprint"
    >,
    request: RunRequest,
    quoted: Quoted,
    warnings: ReadonlyArray<string>,
  ): StudioReview => ({
    ...base,
    snapshot: {
      ...request.snapshot,
      inputs: request.snapshot.inputs.map((input) => ({
        ...input,
        transfers: !request.known.has(input.sha256),
      })),
    },
    quote: quoted.quote,
    credits: quoted.credits,
    blockers: quoted.blockers,
    warnings: [...warnings, ...quoted.warnings],
    simulated: false,
    status: "open",
    providerDraft: quoted.draft,
  });
  const withReview = (c: StudioCampaignView, review: StudioReview): StudioCampaignView => ({
    ...c,
    reviews: [
      ...c.reviews.map((r) =>
        r.status === "open" && r.nodeId === review.nodeId && r.shotId === review.shotId
          ? { ...r, status: "stale" as const }
          : r,
      ),
      review,
    ],
  });

  const review = Effect.fn("Studio.reviewRun")(function* (
    cmd: Pick<Extract<RunCommand, { type: "run.review" }>, "campaignId" | "shotId" | "nodeId">,
  ) {
    const { campaignId, shotId, nodeId } = cmd;
    const now = DateTime.formatIso(yield* DateTime.now);
    const c = yield* campaignOf(campaignId);
    const plan = planned(c, shotId, nodeId, now);
    if (!plan)
      return yield* new StudioError({ code: "not_found", message: "Choose a step in this shot." });
    const { snapshot } = plan;
    if (!snapshot || plan.blockers.length > 0)
      return yield* new StudioError({
        code: "blocked",
        message: plan.blockers.join(" ") || "Check the step's inputs.",
      });
    const { connection } = yield* connections.get(snapshot.connectionId);
    const adapter = connections.adapterOf(connection);
    const id = yield* random.uuidV4();
    const session = yield* connections.open(connection).pipe(Effect.mapError(asStudioError));
    const request = yield* requestFor(
      session,
      snapshot,
      `${c.draft.name} · ${plan.shot.name} · ${plan.node.name}`,
    );
    const canvas = yield* db.canvas(campaignId, connection).pipe(storage);
    const quoted = yield* adapter
      .quote(request, { canvas, key: id })
      .pipe(Effect.mapError(asStudioError));
    if (quoted.draft !== null && quoted.draft.canvasId !== canvas)
      yield* db.saveCanvas(campaignId, connection, quoted.draft.canvasId).pipe(storage);
    const fingerprint = snapshotKey(snapshot);
    const { revision } = yield* commit(
      campaignId,
      Effect.fnUntraced(function* (latest) {
        // The draft can change while the provider is working out a price.
        const again = planned(latest, shotId, nodeId, now)?.snapshot;
        if (!again || snapshotKey(again) !== fingerprint) return yield* stale();
        const record = reviewOf(
          { id, campaignId, shotId, nodeId, createdAt: now, fingerprint },
          request,
          quoted,
          plan.warnings,
        );
        return {
          next: withReview(latest, record),
          id,
          kind: "run" as const,
          label: "Review " + plan.node.name + " for " + plan.shot.name,
        };
      }),
      { type: "run.review", campaignId, shotId, nodeId },
    );
    return result("Review the run", campaignId, id, revision);
  });

  const download = Effect.fn("Studio.downloadResult")(function* (
    url: string,
    folder: string,
    name: string,
  ) {
    const failed = new StudioError({
      code: "unavailable",
      message: "The result could not be downloaded.",
    });
    if (parseCredentialDestination(url) === undefined) return yield* failed;
    const response = yield* http.execute(HttpClientRequest.get(url)).pipe(
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout("60 seconds"),
      Effect.mapError(() => failed),
    );
    const type = (response.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    const ext = EXTENSIONS[type] ?? path.extname(new URL(url).pathname).toLowerCase();
    if (response.status !== 200 || !Object.values(EXTENSIONS).includes(ext)) return yield* failed;
    const file = path.join(folder, safeFileName(name, ext, new Set()));
    let size = 0;
    yield* response.stream.pipe(
      Stream.tap((chunk) => {
        size += chunk.byteLength;
        return size > MAX_RESULT_BYTES ? Effect.fail(failed) : Effect.void;
      }),
      Stream.run(fs.sink(file)),
      Effect.timeout("30 minutes"),
      Effect.mapError(() => failed),
    );
    return file;
  });

  /** Files first, then one write: a take never appears without all of its pictures. */
  const collect = Effect.fn("Studio.collectResult")(function* (
    run: StudioRun,
    approved: StudioReview,
    job: Job,
  ) {
    const c = yield* campaignOf(run.campaignId);
    const shot = shotsOf(c.draft).find((s) => s.id === run.shotId);
    const { snapshot } = approved;
    yield* fs.makeDirectory(paths.work, { recursive: true });
    const folder = yield* fs.makeTempDirectoryScoped({ directory: paths.work, prefix: "result-" });
    const files = yield* Effect.forEach(job.urls, (url, index) =>
      download(url, folder, [shot?.name ?? "shot", snapshot.modelName, index + 1].join(" ")).pipe(
        Effect.retry({ schedule: Schedule.exponential("2 seconds"), times: 3 }),
      ),
    );
    const save = (media: ReadonlyArray<ImportedMedia>): Effect.Effect<void, StudioError> => {
      const file = files[media.length];
      if (file !== undefined)
        return importMedia({ type: "path", path: file }, (asset) => save([...media, asset]));
      return commit(
        run.campaignId,
        Effect.fnUntraced(function* (latest, now) {
          const assets = media.map((asset): StudioAsset => ({
            ...asset,
            clientId: latest.client.id,
            createdAt: now,
            origin: { type: "generated", provider: snapshot.provider, detail: snapshot.modelName },
            sourceAssetIds: [...new Set(snapshot.inputs.map((input) => input.assetId))],
          }));
          const [first] = assets;
          if (!first)
            return yield* new StudioError({ code: "invalid", message: "The result was empty." });
          const takeId = run.id + "-take";
          const next: StudioCampaignView = {
            ...latest,
            assets: [...latest.assets, ...assets],
            takes: [
              ...latest.takes,
              {
                id: takeId,
                campaignId: run.campaignId,
                shotId: run.shotId,
                nodeId: run.nodeId,
                runId: run.id,
                assetIds: assets.map((asset) => asset.id),
                snapshot,
                component: null,
                approval: "none",
                simulated: false,
                createdAt: now,
              },
            ],
            runs: latest.runs.map((r) =>
              r.id === run.id
                ? {
                    ...r,
                    status: "succeeded",
                    takeId,
                    chargedCredits: job.charged,
                    detail: null,
                    completedAt: now,
                  }
                : r,
            ),
          };
          const node = latest.draft.shots
            .find((s) => s.id === run.shotId)
            ?.nodes.find((n) => n.id === run.nodeId);
          // The first take fills an empty step. After that, choosing is the person's decision.
          const picked =
            node && !node.selected
              ? applyEdits(
                  next.draft,
                  [
                    {
                      type: "node.select",
                      shotId: run.shotId,
                      nodeId: run.nodeId,
                      takeId,
                      assetId: first.id,
                    },
                  ],
                  next,
                )
              : null;
          return {
            next: picked?.ok ? { ...next, draft: picked.draft } : next,
            id: takeId,
            kind: "take" as const,
            label: `${snapshot.modelName} finished ${shot?.name ?? "a shot"}`,
          };
        }),
      ).pipe(
        Effect.andThen(
          db
            .saveFiles(
              snapshot.connectionId,
              new Map(
                media.flatMap((asset, index) =>
                  job.held[index] ? [[asset.sha256, job.held[index]]] : [],
                ),
              ),
            )
            .pipe(Effect.ignore),
        ),
      );
    };
    yield* save([]);
  }, Effect.scoped);

  const settle = Effect.fn("Studio.settleJob")(function* (
    run: StudioRun,
    approved: StudioReview,
    job: JobState,
  ) {
    if (job.type === "succeeded") {
      yield* collect(run, approved, job).pipe(
        Effect.catch(() =>
          finish(
            run,
            "uncertain",
            "The result is ready but could not be downloaded. Check status to try again.",
            job.charged,
          ),
        ),
      );
    } else if (job.type === "failed") yield* finish(run, "failed", job.detail, job.charged);
    else if (job.type === "cancelled") yield* finish(run, "cancelled", "Cancelled.", job.charged);
    if (job.type !== "running" && !run.simulated)
      yield* connections.refreshBalance(run.connectionId, run.billingKey);
  });

  const follow = Effect.fn("Studio.followRun")(function* (
    run: StudioRun,
    approved: StudioReview,
    jobId: string,
  ) {
    const connectionId = approved.snapshot.connectionId;
    let session: ProviderSession | null = null;
    let refusals = 0;
    let shown = run.detail;
    while (true) {
      const { connection } = yield* connections.get(connectionId);
      const step: { readonly job: JobState } | { readonly error: ProviderError } =
        yield* Effect.gen(function* () {
          session ??= yield* connections.open(connection);
          return {
            job: yield* connections
              .adapterOf(connection)
              .poll({ session, connection }, { id: jobId, draft: approved.providerDraft }),
          };
        }).pipe(Effect.catch((error) => Effect.succeed({ error })));
      if ("job" in step) {
        refusals = 0;
        if (step.job.type !== "running") return yield* settle(run, approved, step.job);
        if (shown !== null) yield* patchRun(run, { detail: null });
        shown = null;
        yield* Effect.sleep("5 seconds");
        continue;
      }
      session = null;
      if (step.error.reason === "refused" && (refusals += 1) >= 5)
        return yield* finish(run, "uncertain", step.error.message);
      // The provider keeps working while we cannot reach it, so the run stays open.
      const detail =
        step.error.reason === "signed_out"
          ? `Sign in to ${connection.label} again to follow this run.`
          : `Waiting for ${connection.label} to answer.`;
      if (shown !== detail) yield* patchRun(run, { detail });
      shown = detail;
      yield* Effect.sleep("20 seconds");
    }
  });

  const submit = Effect.fn("Studio.submitRun")(function* (run: StudioRun, approved: StudioReview) {
    const { snapshot, providerDraft: draft } = approved;
    const { connection } = yield* connections.get(snapshot.connectionId);
    const adapter = connections.adapterOf(connection);
    const c = yield* campaignOf(run.campaignId);
    const shot = shotsOf(c.draft).find((s) => s.id === run.shotId);
    const nothingSent = (error: ProviderError) =>
      finish(run, "failed", `${error.message} Nothing ran.`, 0);

    const prepared = yield* Effect.gen(function* () {
      const session = yield* connections.open(connection);
      const request = yield* requestFor(session, snapshot, `${c.draft.name} · ${shot?.name ?? ""}`);
      const waiting = new Map<string, UploadFile>();
      for (const input of snapshot.inputs) {
        if (request.known.has(input.sha256) || waiting.has(input.sha256)) continue;
        const asset = c.assets.find((a) => a.id === input.assetId);
        const media = yield* findStudioMedia(input.assetId).pipe(Effect.provide(context));
        if (!asset || !media)
          return yield* new StudioError({
            code: "not_found",
            message: `${input.label} is missing from the library.`,
          });
        waiting.set(input.sha256, {
          assetId: asset.id,
          path: media.path,
          name: media.fileName,
          mimeType: asset.mimeType,
          sizeBytes: asset.sizeBytes,
          sha256: asset.sha256,
        });
      }
      if (waiting.size === 0) return request;
      const sent = yield* adapter
        .upload(request, draft, [...waiting.values()])
        .pipe(Effect.provideService(HttpClient.HttpClient, http));
      yield* db.saveFiles(connection.id, sent).pipe(storage);
      return { ...request, known: new Map([...request.known, ...sent]) };
    }).pipe(
      Effect.catch((error) =>
        (error._tag === "ProviderError"
          ? nothingSent(error)
          : finish(run, "failed", `${error.message} Nothing ran.`, 0)
        ).pipe(Effect.as(null)),
      ),
    );
    if (prepared === null) return;

    const credits = approved.quote.type === "estimate" ? approved.quote.credits : null;
    const send = adapter.submit(prepared, { draft, credits, key: run.id });
    const answer = yield* (
      adapter.idempotent
        ? send.pipe(
            Effect.retry({
              schedule: Schedule.exponential("2 seconds"),
              times: 3,
              while: (error) => error.reason === "lost",
            }),
          )
        : send
    ).pipe(
      Effect.catch((error) =>
        (error.reason === "lost"
          ? finish(run, "uncertain", error.message)
          : Effect.gen(function* () {
              // An address the provider no longer honors would fail every later try the same way.
              for (const input of snapshot.inputs)
                yield* db.forgetFile(connection.id, input.sha256).pipe(Effect.ignore);
              // Without a published contract, a tool's error does not prove that nothing was charged.
              if (adapter.idempotent) yield* nothingSent(error);
              else yield* finish(run, "failed", error.message);
            })
        ).pipe(Effect.as(null)),
      ),
    );
    if (answer === null) return;
    if (answer.type === "uncertain") return yield* finish(run, "uncertain", answer.detail);
    if (answer.type === "finished") return yield* settle(run, approved, answer.job);
    if (answer.type === "started") {
      yield* patchRun(run, {
        status: "running",
        providerJobId: answer.jobId,
        providerUrl: answer.url,
        detail: null,
      });
      return yield* follow(run, approved, answer.jobId);
    }
    const id = yield* random.uuidV4();
    yield* commit(run.campaignId, (latest, now) =>
      Effect.succeed({
        next: {
          ...withReview(
            latest,
            reviewOf(
              {
                id,
                campaignId: run.campaignId,
                shotId: run.shotId,
                nodeId: run.nodeId,
                createdAt: now,
                fingerprint: approved.fingerprint,
              },
              prepared,
              answer.quoted,
              [],
            ),
          ),
          runs: latest.runs.map((r) =>
            r.id === run.id
              ? {
                  ...r,
                  status: "cancelled",
                  chargedCredits: 0,
                  completedAt: now,
                  detail: "Nothing ran. The confirmed price needs your approval.",
                }
              : r,
          ),
        },
        id,
        kind: "run" as const,
        label: "Confirm the new price for " + (shot?.name ?? "a shot"),
      }),
    );
  });

  const work = Effect.fn("Studio.runWorker")(function* (campaignId: string, runId: string) {
    const c = yield* campaignOf(campaignId);
    const run = c.runs.find((r) => r.id === runId);
    const approved = c.reviews.find((r) => r.id === run?.reviewId);
    if (!run || !approved) return;
    yield* run.providerJobId === null
      ? submit(run, approved)
      : follow(run, approved, run.providerJobId);
  });
  const start = (run: Pick<StudioRun, "id" | "campaignId">) =>
    FiberMap.run(
      workers,
      run.id,
      work(run.campaignId, run.id).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Studio run stopped", { runId: run.id, code: error.code }).pipe(
            Effect.andThen(
              patchRun(run, { status: "uncertain", detail: error.message }).pipe(Effect.ignore),
            ),
          ),
        ),
      ),
    ).pipe(Effect.asVoid);

  const execute = Effect.fn("Studio.runs.execute")(function* (cmd: RunCommand) {
    if (cmd.type === "run.review") return yield* review(cmd);
    const { campaignId } = cmd;
    if (cmd.type === "run.approve") {
      const id = yield* random.uuidV4();
      const { revision } = yield* commit(
        campaignId,
        Effect.fnUntraced(function* (c, now) {
          if (cmd.expectedRevision !== undefined && cmd.expectedRevision !== c.revision)
            return yield* stale();
          const started = yield* approveRun(
            c,
            cmd.reviewId,
            cmd.acceptUnknownCost === true,
            id,
            now,
          );
          return { ...started, id, kind: "run" as const };
        }),
        cmd,
      );
      yield* start({ id, campaignId });
      return result("Started", campaignId, id, revision);
    }
    if (cmd.type === "round.quote") {
      const { round, toMake: all } = yield* roundOf(yield* campaignOf(campaignId), cmd.roundId);
      const toMake = all.filter(({ node }) => node.kind !== "image" || node.modelId !== null);
      if (toMake.length === 0)
        return yield* new StudioError({
          code: "blocked",
          message: "Every version is made, on its way or free to make.",
        });
      const price = ({ node, letter }: (typeof toMake)[number]) =>
        review({ campaignId, shotId: round.shotId, nodeId: node.id }).pipe(
          Effect.as(null),
          Effect.catch((error) => Effect.succeed({ letter, error })),
        );
      const accounts = Map.groupBy(toMake, ({ node }) => node.connectionId);
      const problems = (yield* Effect.forEach(
        accounts.values(),
        Effect.fnUntraced(function* (versions) {
          const id = versions[0]?.node.connectionId;
          const provider = id
            ? yield* connections.get(id).pipe(
                Effect.map(({ connection }) => connection.provider),
                Effect.orElseSucceed(() => null),
              )
            : null;
          // Fuser prices on one shared canvas, which its first price makes.
          return yield* Effect.forEach(versions, price, {
            concurrency: provider === "fuser" ? 1 : 4,
          });
        }),
        { concurrency: "unbounded" },
      )).flat();
      const failed = problems.filter((problem) => problem !== null);
      const [first] = failed;
      if (first && failed.length === toMake.length) return yield* first.error;
      const { revision } = yield* campaignOf(campaignId);
      return result(
        first
          ? `Priced, except ${failed.map(({ letter }) => letter).join(", ")}: ${first.error.message}`
          : "Priced",
        campaignId,
        round.id,
        revision,
      );
    }
    if (cmd.type === "round.approve") {
      const ids = yield* Effect.forEach(cmd.reviewIds, () => random.uuidV4());
      const { revision } = yield* commit(
        campaignId,
        Effect.fnUntraced(function* (c, now) {
          const round = yield* checkRound(c, cmd);
          let next = c;
          for (const [k, reviewId] of cmd.reviewIds.entries())
            next = (yield* approveRun(next, reviewId, false, ids[k]!, now)).next;
          return {
            next,
            id: round.id,
            kind: "run" as const,
            label: `Run ${ids.length} version${ids.length === 1 ? "" : "s"} of ${round.name}`,
          };
        }),
        cmd,
      );
      yield* Effect.forEach(ids, (id) => start({ id, campaignId }), { discard: true });
      return result("Started", campaignId, cmd.roundId, revision);
    }
    const c = yield* campaignOf(campaignId);
    const run = c.runs.find((r) => r.id === cmd.runId);
    const approved = c.reviews.find((r) => r.id === run?.reviewId);
    if (!run || !approved)
      return yield* new StudioError({ code: "not_found", message: "Run not found." });
    const { connection } = yield* connections.get(run.connectionId);
    const adapter = connections.adapterOf(connection);
    if (cmd.type === "run.cancel") {
      if (run.status !== "running" || run.providerJobId === null)
        return yield* new StudioError({
          code: "blocked",
          message: ACTIVE.has(run.status)
            ? "This run is still being sent. Try again in a moment."
            : "This run has already ended.",
        });
      const job = { id: run.providerJobId, draft: approved.providerDraft };
      yield* connections.open(connection).pipe(
        Effect.flatMap((session) => adapter.cancel({ session, connection }, job)),
        Effect.mapError(asStudioError),
      );
      yield* patchRun(run, { detail: "Cancelling. Work already under way may still be charged." });
      return result("Cancelling", campaignId, run.id);
    }
    if (run.status !== "uncertain")
      return yield* new StudioError({
        code: "stale",
        message: "This run no longer needs a check.",
      });
    if (cmd.type === "run.settle") {
      if (cmd.outcome.type === "not_started") {
        yield* finish(run, "failed", "Confirmed as not started.", 0);
        return result("Closed", campaignId, run.id);
      }
      yield* patchRun(run, {
        status: "running",
        providerJobId: cmd.outcome.providerJobId,
        detail: null,
      });
      yield* start(run);
      return result("Following the run", campaignId, run.id);
    }
    if (run.providerJobId === null && !adapter.idempotent)
      return yield* new StudioError({
        code: "needs_confirmation",
        message: `Look for this run in ${connection.label}, then say whether it started.`,
      });
    yield* patchRun(run, {
      status: run.providerJobId === null ? "submitting" : "running",
      detail: null,
    });
    yield* start(run);
    return result("Checking", campaignId, run.id);
  });

  const recover = Effect.gen(function* () {
    for (const run of yield* db.unfinished().pipe(storage)) {
      const account = db.accounts.get(run.connectionId);
      const safe =
        run.providerJobId !== null ||
        (account !== undefined && connections.adapterOf(account.connection).idempotent);
      if (safe) yield* start(run);
      else
        yield* finish(
          run,
          "uncertain",
          "Fieldwork stopped while sending this run. Check whether it started.",
        );
    }
  });
  return {
    execute,
    download,
    recover,
    isActive: FiberMap.size(workers).pipe(Effect.map((size) => size > 0)),
  };
});
