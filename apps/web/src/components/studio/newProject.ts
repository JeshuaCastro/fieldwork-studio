import type {
  EnvironmentId,
  ProjectId,
  StudioBrandProfile,
  StudioCommand,
  StudioCommandResult,
  StudioEdit,
  StudioModel,
  StudioParams,
  ThreadId,
} from "@t3tools/contracts";
import type { LookPart } from "@t3tools/shared/studio/looks";
import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useCompany } from "./company";
import { useStudioCommands } from "./useStudio";
import { useVideoPreference, videoDefault, type VideoDefault } from "./videoPreferences";

/** A shot with a still and a clip, neither waiting for the other. */
export function emptyShot(name: string, preferred?: VideoDefault): StudioEdit[] {
  const shotId = randomUUID();
  const nodeId = shotId + "-video";
  return [
    { type: "shot.add", shotId, name },
    { type: "node.input", shotId, nodeId, port: "startFrame", inputs: [] },
    ...(preferred
      ? [
          {
            type: "node.model" as const,
            shotId,
            nodeId,
            modelId: preferred.model.id,
            connectionId: preferred.model.connectionId,
          },
          ...(Object.keys(preferred.params).length
            ? [
                {
                  type: "node.update" as const,
                  shotId,
                  nodeId,
                  patch: { params: preferred.params },
                },
              ]
            : []),
        ]
      : []),
  ];
}

/** The start of a brief, cut between words, to name a project after. */
export function shortName(brief: string): string {
  const words = brief.replace(/\s+/gu, " ").trim();
  if (words.length <= 45) return words.replace(/[\s.,;:!?–—-]+$/u, "");
  const first = brief
    .trim()
    .split(/[.!?](?:\s|$)|\n/u)[0]
    ?.trim();
  if (first && first.length >= 6 && first.length <= 45) return first;
  const cut = words.slice(0, 46);
  const end = cut.lastIndexOf(" ");
  return cut.slice(0, end > 12 ? end : 45).replace(/[\s.,;:!?–—-]+$/u, "");
}

/** The saved choice, or the first model that can start from a picture. */
export function startingModel(
  preferred: VideoDefault | undefined,
  models: ReadonlyArray<StudioModel>,
): VideoDefault | undefined {
  if (preferred) return preferred;
  const videos = models.filter((m) => m.task === "video" && !m.requiresSourceVideo);
  const model = videos.find((m) => m.startFrame) ?? videos[0];
  return model && { model, params: {} };
}

/** A model that can show a person and a product at once, which is most of what UGC is. */
export function castingModel(
  preferred: VideoDefault | undefined,
  models: ReadonlyArray<StudioModel>,
): VideoDefault | undefined {
  const takesCast = (m: StudioModel) =>
    m.task === "video" && m.maxReferences > 1 && !m.requiresStartFrame && !m.requiresSourceVideo;
  if (preferred && takesCast(preferred.model)) return preferred;
  const model = models.find(takesCast);
  return model ? { model, params: {} } : startingModel(preferred, models);
}

export interface NewProject {
  readonly brief: string;
  readonly goal?: StudioBrandProfile["goal"];
  readonly kind?: "video" | "image";
  readonly movie?: File;
  readonly model?: StudioModel;
  readonly params?: StudioParams;
  readonly viaChat?: boolean;
  readonly sequence?: readonly { title: string; prompt: string }[];
  readonly frame?: boolean;
  readonly look?: Partial<Record<LookPart, string>>;
  readonly name?: string;
  /** Where its videos should lead. */
  readonly landingUrl?: string;
  readonly brandId: string | null;
  readonly brandName: string;
  readonly files: ReadonlyArray<File>;
  /** Someone saved for this company, shown to the model beside the files. */
  readonly characterId?: string;
  readonly threadId?: ThreadId;
  readonly projectId?: ProjectId;
}

/** A project whose first content comes from a workflow, new or already open. */
export interface WorkflowProject {
  readonly goal?: StudioBrandProfile["goal"];
  /** Says which workflow this is, so a retry continues the same start. */
  readonly key: string;
  readonly campaignId?: string | undefined;
  readonly name: string;
  readonly brief: string;
  readonly brandId: string | null;
  readonly brandName: string;
  readonly files: ReadonlyArray<File>;
  readonly work: (campaignId: string, files: ReadonlyMap<File, string>) => Promise<boolean>;
}

/** Everything a new project needs before someone can type into its composer. */
export function useNewProject(environmentId: EnvironmentId) {
  const gt = useGT();
  const {
    data: overview,
    error: loadError,
    refresh,
  } = useEnvironmentQuery(serverEnvironment.studioOverview({ environmentId, input: {} }));
  const { company, companies, chooseCompany, data } = useCompany(environmentId, overview);
  const { run, upload, addPerson, error } = useStudioCommands(environmentId);
  const [pref] = useVideoPreference(environmentId);
  const preferred = videoDefault(pref, data?.connections, data?.videoModels);
  const [opening, setOpening] = useState(false);
  const inFlight = useRef(false);
  // Keep the saved part of a failed import so a retry continues in the same project.
  const pending = useRef<{
    key: string;
    campaignId: string;
    edits: StudioEdit[];
    saved: boolean;
    next: number;
    assetId?: string;
  } | null>(null);
  const brands = data?.clients.filter((b) => !b.demo) ?? [];
  const brandOf = (input: Pick<NewProject, "brandId" | "brandName">) => {
    const brand = brands.find((b) => b.id === input.brandId);
    return { id: brand?.id, name: brand?.name ?? (input.brandName.trim() || gt`My brand`) };
  };
  const createCampaign = async (
    input: Pick<
      NewProject,
      "brandId" | "brandName" | "name" | "goal" | "threadId" | "projectId" | "landingUrl"
    >,
    brief: string,
    openingShot?: Extract<StudioCommand, { type: "campaign.create" }>["openingShot"],
  ) => {
    const { id, name } = brandOf(input);
    const clientId =
      id ??
      (
        await run({
          type: "client.save",
          name,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          currency: "USD",
        })
      )?.id;
    if (!clientId) return null;
    const number = 1 + (data?.campaigns.filter((c) => c.clientId === clientId).length ?? 0);
    const created = await run({
      type: "campaign.create",
      ...(openingShot ? { openingShot } : {}),
      ...(input.goal ? { goal: input.goal } : {}),
      clientId,
      ...(input.threadId ? { threadId: input.threadId } : {}),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      name:
        input.name?.trim().slice(0, 64) ||
        shortName(brief) ||
        gt`${{ name }} · Project ${{ number }}`,
      brief,
    });
    if (created?.id && input.landingUrl)
      await run({
        type: "edit",
        campaignId: created.id,
        edits: [{ type: "campaign.update", patch: { landingUrl: input.landingUrl } }],
      });
    return created?.id ?? null;
  };
  /** Keeps what a failed start already saved, so trying again does not make a second project. */
  const started = useRef<{ key: string; campaignId: string; files: Map<File, string> } | null>(
    null,
  );
  const startWith = async (input: WorkflowProject) => {
    const key = JSON.stringify([input.key, input.campaignId, brandOf(input)]);
    let progress = started.current;
    if (progress?.key !== key) {
      const campaignId = input.campaignId ?? (await createCampaign(input, input.brief.trim()));
      if (!campaignId) return null;
      progress = { key, campaignId, files: new Map() };
      started.current = progress;
    }
    const { campaignId, files } = progress;
    for (const file of input.files) {
      if (files.has(file)) continue;
      const id = (await upload(campaignId, file))?.id;
      if (!id) return null;
      files.set(file, id);
    }
    if (!(await input.work(campaignId, files))) return null;
    started.current = null;
    return campaignId;
  };
  const startEdit = (
    input: Pick<NewProject, "brandId" | "brief" | "files"> & {
      name: string;
      landingUrl?: string | null | undefined;
      product?: { title: string; labels: readonly string[]; price?: string };
    },
  ) =>
    startWith({
      ...input,
      brandName: "",
      ...(input.product ? { goal: "purchases" as const } : {}),
      key: JSON.stringify([
        "edit",
        input.brief,
        input.landingUrl,
        input.product,
        input.files.map((file) => [file.name, file.size, file.lastModified]),
      ]),
      work: async (campaignId, uploads) => {
        const edits: StudioEdit[] = [];
        if (input.landingUrl)
          edits.push({ type: "campaign.update", patch: { landingUrl: input.landingUrl } });
        for (const [index, file] of input.files.entries()) {
          const assetId = uploads.get(file);
          if (!assetId) return false;
          const shotId = randomUUID();
          const nodeId = shotId + "-file";
          const label =
            input.product?.labels[index]?.trim() ||
            (input.product
              ? gt`${{ title: input.product.title }} · View ${{ number: index + 1 }}`
              : file.name
                  .replace(/\.[a-z0-9]{2,6}$/iu, "")
                  .replaceAll("_", " ")
                  .trim() || file.name);
          edits.push(
            { type: "shot.add", shotId, name: label.slice(0, 120).trim() },
            { type: "node.add", shotId, nodeId, kind: "reference" },
            {
              type: "node.input",
              shotId,
              nodeId,
              port: "source",
              inputs: [{ type: "asset", assetId }],
            },
            {
              type: "shot.update",
              shotId,
              patch: {
                outputNodeId: nodeId,
                ...(input.product ? { crop: { x: 0.5, y: 0.5 } } : {}),
                ...(input.product?.price && index === input.files.length - 1
                  ? {
                      overlay: {
                        text: input.product.title.trim(),
                        detail: input.product.price,
                        position: "lower" as const,
                        style: "label" as const,
                        color: "#FFFFFF",
                      },
                    }
                  : {}),
              },
            },
          );
        }
        return !edits.length || !!(await run({ type: "edit", campaignId, edits }));
      },
    });
  const make = async (input: NewProject) => {
    const brief = input.brief.trim();
    const { name } = brandOf(input);
    const key = JSON.stringify([
      environmentId,
      input.brandId,
      input.goal,
      name,
      input.name,
      brief,
      input.kind,
      input.model?.connectionId,
      input.model?.id,
      input.params,
      input.viaChat,
      input.threadId,
      input.projectId,
      input.look,
      input.frame,
      input.characterId,
      input.landingUrl,
      input.sequence,
      (input.movie ? [input.movie] : input.files).map((file) => [
        file.name,
        file.lastModified,
        file.size,
      ]),
    ]);
    let progress = pending.current;
    if (progress?.key !== key) {
      const connected = new Set(
        data?.connections.filter((a) => a.status === "connected").map((a) => a.id),
      );
      const video =
        input.model?.task === "video"
          ? {
              model: input.model,
              params: input.params ?? (preferred?.model === input.model ? preferred.params : {}),
            }
          : startingModel(
              preferred,
              data?.videoModels?.filter((m) => connected.has(m.connectionId)) ?? [],
            );
      const edits = emptyShot(gt`Shot 1`, video);
      const first = edits[0];
      const opening =
        input.kind === "video" && first?.type === "shot.add"
          ? {
              kind: "video" as const,
              shotId: first.shotId,
              ...(input.sequence ? { sequence: input.sequence } : {}),
              ...(input.look ? { look: input.look } : {}),
              ...(video
                ? {
                    video: {
                      modelId: video.model.id,
                      connectionId: video.model.connectionId,
                      params: video.params,
                    },
                  }
                : {}),
            }
          : undefined;
      const campaignId = await createCampaign(input, brief, opening);
      if (!campaignId) return null;
      progress = { key, campaignId, edits, saved: !!opening, next: 0 };
      pending.current = progress;
    }
    const { campaignId, edits } = progress;
    if (input.movie) {
      const assetId = progress.assetId ?? (await upload(campaignId, input.movie))?.id;
      if (!assetId) return null;
      progress.assetId = assetId;
      if (
        !(await run({
          type: "version.add",
          campaignId,
          assetId,
          name: input.movie.name.replace(/\.[^.]+$/u, ""),
        }))
      )
        return null;
      pending.current = null;
      return { campaignId, at: null };
    }
    const [first] = edits;
    if (first?.type !== "shot.add") return null;
    const image = input.kind === "image";
    const at = { shotId: first.shotId, nodeId: first.shotId + (image ? "-image" : "-video") };
    if (!progress.saved) {
      const initial = [...edits];
      if (image && input.model)
        initial.push({
          type: "node.model",
          ...at,
          modelId: input.model.id,
          connectionId: input.model.connectionId,
        });
      if (image && input.model && input.params)
        initial.push({ type: "node.update", ...at, patch: { params: input.params } });
      if (image && input.viaChat)
        initial.push({ type: "node.update", ...at, patch: { useChatImage: true } });
      if (image)
        initial.push({
          type: "shot.update",
          shotId: at.shotId,
          patch: { outputNodeId: at.nodeId },
        });
      if (brief || input.look)
        initial.push({
          type: "node.update",
          ...at,
          patch: { prompt: brief, ...(input.look ? { fields: input.look } : {}) },
        });
      if (!(await run({ type: "edit", campaignId, edits: initial }))) return null;
      progress.saved = true;
    }
    if (image && !(await run({ type: "view", campaignId, ...at }))) return null;
    if (
      input.characterId &&
      progress.next === 0 &&
      !(await run({
        type: "edit",
        campaignId,
        edits: [
          {
            type: "node.input",
            ...at,
            port: "references",
            inputs: [{ type: "character", characterId: input.characterId }],
          },
        ],
      }))
    )
      return null;
    for (const file of input.files.slice(progress.next)) {
      if (
        !(await upload(campaignId, file, {
          ...at,
          as:
            !image && input.files.length === 1 && (input.frame ?? input.model?.startFrame ?? true)
              ? "startFrame"
              : "references",
        }))
      )
        return null;
      progress.next++;
    }
    pending.current = null;
    return { campaignId, at };
  };
  const guard = async <A>(work: () => Promise<A>) => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setOpening(true);
    return work().finally(() => {
      inFlight.current = false;
      setOpening(false);
    });
  };
  return {
    data,
    company,
    companies,
    chooseCompany,
    loadError,
    refresh,
    brands,
    error,
    opening,
    environmentId,
    run,
    upload,
    addPerson,
    guard,
    preferred,
    startWith: (input: WorkflowProject) => guard(() => startWith(input)),
    startEdit: (input: Parameters<typeof startEdit>[0]) => guard(() => startEdit(input)),
    create: (input: NewProject) => guard(async () => (await make(input))?.campaignId ?? null),
    start: (
      input: NewProject,
      finish: (id: string, at: { shotId: string; nodeId: string } | null) => Promise<void>,
    ) =>
      guard(async () => {
        const result = await make(input);
        if (result) await finish(result.campaignId, result.at);
      }),
    example: () => guard(async () => (await run({ type: "demo.create" }))?.campaignId ?? null),
  };
}

export type RunStudio = (input: StudioCommand) => Promise<StudioCommandResult | null>;
