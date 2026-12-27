import {
  StudioError,
  type StudioAsset,
  type StudioCampaignView,
  type StudioCommand,
  type StudioConnection,
  type StudioModel,
  type StudioParamSpec,
  type StudioReview,
  type StudioRun,
  type StudioTake,
} from "@t3tools/contracts";
import { defaultParams } from "@t3tools/shared/studio/models";
import { planReview, snapshotKey } from "@t3tools/shared/studio/review";
import { applyEdits } from "@t3tools/shared/studio/draft";
import * as Effect from "effect/Effect";
import type { Change } from "./campaign.ts";

const choice = (
  id: string,
  label: string,
  values: readonly (string | number)[],
): StudioParamSpec => ({
  id,
  label,
  kind: "choice",
  choices: values.map((value) => ({
    value,
    label: String(value) + (id === "duration" ? "s" : ""),
  })),
  default: values[0] ?? "",
});
const audio: StudioParamSpec = {
  id: "audio",
  label: "Audio",
  kind: "toggle",
  default: false,
  choices: [],
};
const revision = "example-1";

/** A local catalog for exploring the workflow. It has no endpoint or credential. */
export function withExampleCatalog(c: StudioCampaignView): StudioCampaignView {
  const connections: StudioConnection[] = (["higgsfield", "fuser"] as const).map((provider) => ({
    id: c.id + "/" + provider,
    provider,
    mode: "demo",
    label: provider === "fuser" ? "Fuser" : "Higgsfield",
    endpoint: "",
    account: "Strata example",
    payer: provider === "fuser" ? "Strata · Fuser workspace" : "Strata · Higgsfield",
    workspaceId: null,
    workspaces: [],
    status: "connected",
    statusDetail: "Simulation only. No provider connection.",
    credits: null,
    tools: [],
    capabilityRevision: revision,
    checkedAt: null,
  }));
  const models: StudioModel[] = connections.flatMap((connection) => {
    const common = { connectionId: connection.id, capabilityRevision: revision };
    const image = {
      ...common,
      task: "image" as const,
      startFrame: false,
      endFrame: false,
      maxReferences: 4,
      params: [
        choice("aspect", "Aspect ratio", ["9:16", "16:9", "1:1"]),
        choice("resolution", "Resolution", ["1K", "2K"]),
      ],
    };
    const video = { ...common, task: "video" as const, startFrame: true, maxReferences: 0 };
    return [
      { ...image, id: "nano-2", name: "Nano Banana 2", hint: "Fast variations", fromCredits: 2 },
      {
        ...image,
        id: "gpt-image",
        name: "GPT Image 2",
        hint: "Product layouts and lettering",
        fromCredits: 5,
      },
      {
        ...video,
        id: "kling",
        name: "Kling 3.0",
        hint: "Start and end frames · Audio",
        fromCredits: 16,
        endFrame: true,
        params: [choice("duration", "Length", [5, 10]), audio],
      },
      {
        ...video,
        id: "seedance",
        name: "Seedance 2.0",
        hint: "Motion with references",
        fromCredits: 19,
        maxReferences: 3,
        endFrame: false,
        params: [choice("duration", "Length", [5, 10])],
      },
      {
        ...video,
        id: "veo",
        name: "Veo 3.1",
        hint: "Cinematic motion · Audio",
        fromCredits: 28,
        endFrame: false,
        params: [choice("duration", "Length", [4, 8]), audio],
      },
    ];
  });
  const shots = c.draft.shots.map((shot) => ({
    ...shot,
    nodes: shot.nodes.map((node) => {
      const m = models.find((candidate) => candidate.task === node.kind);
      return m
        ? {
            ...node,
            connectionId: m.connectionId,
            modelId: m.id,
            params: defaultParams(m),
            prompt:
              node.kind === "image"
                ? shot.name + " in early morning light, alpine campaign still."
                : "Slow push forward. Preserve the ridgeline.",
            references: [],
          }
        : node;
    }),
  }));
  return { ...c, connections, models, draft: { ...c.draft, shots } };
}

export const exampleRun = Effect.fn("Studio.exampleRun")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { type: "run.review" | "run.approve" }>,
  id: string,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  const review = cmd.type === "run.approve" ? c.reviews.find((r) => r.id === cmd.reviewId) : null;
  if (cmd.type === "run.approve" && review?.status !== "open")
    return yield* new StudioError({ code: "stale", message: "Review the current inputs again." });
  const shot = c.draft.shots.find(
    (s) => s.id === (cmd.type === "run.review" ? cmd.shotId : review?.shotId),
  );
  const node = shot?.nodes.find(
    (n) => n.id === (cmd.type === "run.review" ? cmd.nodeId : review?.nodeId),
  );
  if (!shot || !node)
    return yield* new StudioError({ code: "not_found", message: "Choose a step in this shot." });
  const account = c.connections.find((a) => a.id === node.connectionId);
  if (!c.client.demo || account?.mode !== "demo")
    return yield* new StudioError({
      code: "blocked",
      message: "Only local examples can be run without an authorized provider.",
    });
  const plan = planReview({
    shot,
    node,
    library: c,
    takes: c.takes,
    models: c.models,
    connections: c.connections,
    today: now.slice(0, 10),
  });
  const { snapshot } = plan;
  if (!snapshot || plan.blockers.length)
    return yield* new StudioError({
      code: "blocked",
      message: plan.blockers.join(" ") || "Check the step's inputs.",
    });
  const fingerprint = snapshotKey(snapshot);
  const base = {
    campaignId: c.id,
    shotId: shot.id,
    nodeId: node.id,
    simulated: true,
    createdAt: now,
  };
  if (!review) {
    const cost = c.models.find(
      (m) => m.id === snapshot.modelId && m.connectionId === account.id,
    )?.fromCredits;
    const price =
      cost === undefined || cost === null
        ? null
        : cost *
          (Number(snapshot.params.duration ?? 5) > 5 || snapshot.params.resolution === "2K"
            ? 2
            : 1);
    const record: StudioReview = {
      ...base,
      id,
      status: "open",
      providerDraft: null,
      fingerprint,
      snapshot,
      blockers: [],
      warnings: plan.warnings,
      credits: null,
      quote:
        price === null
          ? { type: "unknown", reason: "No sample price." }
          : { type: "estimate", source: "Example only", guessed: true, credits: price },
    };
    return {
      next: {
        ...c,
        reviews: [
          ...c.reviews.map((r) =>
            r.status === "open" && r.nodeId === node.id ? { ...r, status: "stale" as const } : r,
          ),
          record,
        ],
      },
      id,
      kind: "run",
      label: "Review example " + node.name,
    };
  }
  if (!review.simulated || fingerprint !== review.fingerprint)
    return yield* new StudioError({
      code: "stale",
      message: "The account or input changed. Review it again.",
    });
  // A virtual sample points at a quadrant of the bundled example artwork. It has no file or digest and cannot be published.
  const asset: StudioAsset = {
    id: id + "-sample",
    clientId: c.client.id,
    kind: snapshot.task,
    name: "Example " + snapshot.task + " " + (c.takes.length + 1),
    mimeType: "application/x-fieldwork-example",
    sizeBytes: 0,
    sha256: "",
    width: null,
    height: null,
    durationSeconds: null,
    frameRate: null,
    hasAudio: false,
    startTimecode: null,
    variableFrameRate: false,
    posterAssetId: null,
    origin: { type: "demo", detail: String((c.takes.length + 1) % 4), provider: account.provider },
    simulated: true,
    rights: { status: "unknown", expiresAt: null, note: "Example preview only" },
    createdAt: now,
  };
  const take: StudioTake = {
    ...base,
    id: id + "-take",
    runId: id,
    assetIds: [asset.id],
    snapshot,
    component: null,
    approval: "none",
  };
  const run: StudioRun = {
    ...base,
    id,
    reviewId: review.id,
    connectionId: account.id,
    status: "succeeded",
    idempotencyKey: review.id,
    providerJobId: null,
    providerUrl: null,
    quotedCredits: review.quote.type === "estimate" ? review.quote.credits : null,
    chargedCredits: 0,
    detail: "Example artwork only. Nothing submitted.",
    takeId: take.id,
    completedAt: now,
  };
  const next = {
    ...c,
    takes: [...c.takes, take],
    assets: [...c.assets, asset],
    runs: [...c.runs, run],
    reviews: c.reviews.map((r) => (r.id === review.id ? { ...r, status: "approved" as const } : r)),
  };
  const edit = applyEdits(
    next.draft,
    [{ type: "node.select", shotId: shot.id, nodeId: node.id, takeId: take.id, assetId: asset.id }],
    next,
  );
  if (!edit.ok) return yield* new StudioError({ code: edit.code, message: edit.message });
  return { next: { ...next, draft: edit.draft }, id, kind: "take", label: "Select " + asset.name };
});
