import {
  StudioError,
  type StudioCampaignView,
  type StudioCommand,
  type StudioDecision,
  type StudioShot,
  type StudioTake,
  type StudioWorkflow,
} from "@t3tools/contracts";
import { applyEdits, copyShot } from "@t3tools/shared/studio/draft";
import { inputsOf } from "@t3tools/shared/studio/graph";
import {
  workflowChanges,
  workflowFields,
  workflowShot,
  workflowSlots,
} from "@t3tools/shared/studio/workflows";
import * as Effect from "effect/Effect";
import type { Change } from "./campaign.ts";

const missing = new StudioError({
  code: "not_found",
  message: "That workflow or source shot is unavailable.",
});
const invalid = (message: string) => new StudioError({ code: "invalid", message });
const stale = new StudioError({
  code: "stale",
  message: "This workflow changed. Reopen the latest revision.",
});

export const saveWorkflow = Effect.fn("Studio.saveWorkflow")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { type: "workflow.save" | "workflow.archive" }>,
  id: string,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  const all = c.workflows ?? [];
  if (cmd.type === "workflow.archive") {
    const previous = all.find((w) => w.id === cmd.workflowId);
    if (!previous) return yield* missing;
    if (all.findLast((w) => w.seriesId === previous.seriesId)?.id !== previous.id)
      return yield* stale;
    const workflows = all.map((w) =>
      w.seriesId === previous.seriesId ? { ...w, archived: cmd.archived } : w,
    );
    return {
      next: { ...c, workflows },
      id: previous.id,
      label: (cmd.archived ? "Archive " : "Restore ") + previous.name,
    };
  }
  const original = c.draft.shots.find((s) => s.id === cmd.shotId);
  if (!original) return yield* missing;
  const shot = workflowShot(original, c.draft.rounds);
  if (!shot.nodes.length) return yield* invalid("Add a step before saving a workflow.");
  const previous = all.find((w) => w.id === cmd.previousId);
  if (
    cmd.previousId &&
    (!previous ||
      previous.archived ||
      all.findLast((w) => w.seriesId === previous.seriesId)?.id !== previous.id)
  )
    return yield* stale;
  const available = workflowSlots(shot, c.components);
  if (
    cmd.inputs.some((f) => !available.some((slot) => slot.key === f.key)) ||
    new Set(cmd.inputs.map((i) => i.key)).size !== cmd.inputs.length
  )
    return yield* invalid("Select a different input for each field.");
  const components: Record<string, string> = {};
  for (const node of shot.nodes) {
    if (!node.componentId) continue;
    const component = c.components.find((x) => x.id === node.componentId);
    if (!component || component.error)
      return yield* invalid("Restore the missing graphic template first.");
    components[node.componentId] = component.version;
  }
  const workflow: StudioWorkflow = {
    id,
    seriesId: previous?.seriesId ?? id,
    number: (previous?.number ?? 0) + 1,
    archived: false,
    name: cmd.name,
    createdAt: now,
    campaignId: c.id,
    campaignName: c.draft.name,
    fps: c.draft.format.fps,
    shot,
    inputs: cmd.inputs,
    components,
  };
  return {
    next: { ...c, workflows: [...all, workflow] },
    id,
    label: "Save " + workflow.name + " v" + workflow.number,
  };
});

/** Copy immutable source takes into the destination without inheriting their approvals or job ids. */
export const reuseShot = Effect.fn("Studio.reuseShot")(function* (
  c: StudioCampaignView,
  source: StudioCampaignView,
  original: StudioShot,
  fps: number,
  id: string,
  cmd: Extract<StudioCommand, { type: "workflow.use" | "library.reuse" }>,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  if (source.client.id !== c.client.id) return yield* missing;
  const workflow =
    cmd.type === "workflow.use"
      ? c.workflows?.find((w) => w.id === cmd.workflowId && !w.archived)
      : undefined;
  let label = source.draft.name + " · " + original.name;
  let shot = original;
  let invalidated = new Set<string>();
  if (cmd.type === "workflow.use") {
    if (!workflow || workflow.campaignId !== source.id) return yield* missing;
    for (const [key, version] of Object.entries(workflow.components)) {
      if (
        !c.components.some(
          (template) => template.id === key && !template.error && template.version === version,
        )
      )
        return yield* new StudioError({
          code: "blocked",
          message: "The pinned graphic template changed. Restore it or save a new revision.",
        });
    }
    label = workflow.name + " v" + workflow.number;
    const fields = workflowFields(workflow, c.components);
    const values = new Map(cmd.values.map((v) => [v.key, v.value]));
    if (
      values.size !== cmd.values.length ||
      cmd.values.some((v) => !fields.some((f) => f.key === v.key))
    )
      return yield* invalid("Only exposed workflow inputs can be changed here.");
    const changes = workflowChanges(shot, fields, values);
    const applied = applyEdits(
      { ...c.draft, shots: [{ ...shot, locked: false }] },
      changes.edits,
      c,
    );
    if (!applied.ok)
      return yield* new StudioError({ code: applied.code, message: applied.message });
    shot = applied.draft.shots[0] ?? shot;
    invalidated = changes.invalidated;
  } else {
    const version = source.versions.find((v) => v.id === cmd.versionId);
    if (!version || version.shotMapping === "unverified") return yield* missing;
    label = source.draft.name + " · " + version.name + " · " + original.name;
  }
  if (
    shot.nodes.some((node) =>
      inputsOf(node).some(
        ({ input }) =>
          (input.type === "character" && !c.characters.some((ch) => ch.id === input.characterId)) ||
          (input.type === "asset" && !c.assets.some((a) => a.id === input.assetId)),
      ),
    )
  )
    return yield* invalid("A saved reference is missing. Choose a replacement first.");
  const copy = copyShot(shot, id);
  const takes: StudioTake[] = [];
  const nodes = copy.nodes.map((node, i) => {
    const old = shot.nodes[i];
    const take = source.takes.find((t) => t.id === node.selected?.takeId);
    if (
      !old ||
      invalidated.has(old.id) ||
      !node.selected ||
      !take ||
      take.approval === "rejected" ||
      !take.assetIds.includes(node.selected.assetId) ||
      !c.assets.some((asset) => asset.id === node.selected?.assetId)
    )
      return { ...node, selected: null };
    const takeId = id + "-take-" + i;
    takes.push({
      ...take,
      id: takeId,
      runId: null,
      shotId: id,
      nodeId: node.id,
      campaignId: c.id,
      assetIds: [node.selected.assetId],
      approval: "none",
      createdAt: now,
    });
    return { ...node, selected: { ...node.selected, takeId } };
  });
  const scale = c.draft.format.fps / fps;
  const added: StudioShot = {
    ...copy,
    nodes,
    name: workflow?.name ?? shot.name,
    durationFrames: Math.max(1, Math.round(copy.durationFrames * scale)),
    sourceInFrame: Math.round(copy.sourceInFrame * scale),
    origin: {
      campaignId: source.id,
      shotId: shot.id,
      workflowId: workflow?.id ?? null,
      versionId: cmd.type === "library.reuse" ? cmd.versionId : null,
      label,
    },
  };
  return {
    next: {
      ...c,
      takes: [...c.takes, ...takes],
      draft: { ...c.draft, shots: [...c.draft.shots, added] },
      view: { ...c.view, shotId: id, nodeId: null },
    },
    id,
    label: "Add draft shot from " + label,
  };
});

/** Only send historical evidence and reusable shot ids. Drafts, provider sessions and raw facts stay out. */
export function decisionsOf(c: StudioCampaignView): StudioDecision[] {
  const takes = new Map(c.takes.map((take) => [take.id, take]));
  return c.versions.map((version) => {
    const releases = c.releases.filter((r) => r.versionId === version.id);
    const findings = c.findings.filter((f) =>
      releases.some((r) => r.id === f.controlReleaseId || r.id === f.comparedReleaseId),
    );
    return {
      campaignId: c.id,
      campaign: c.draft.name,
      versionId: version.id,
      name: version.name,
      createdAt: version.createdAt,
      approved: version.approval === "approved",
      hypothesis: version.test?.hypothesis || releases.find((r) => r.hypothesis)?.hypothesis || "",
      posterAssetId:
        version.clips.find((clip) => clip.assetId)?.assetId ??
        version.masterAssetId ??
        version.renderAssetId,
      changes: version.changes.map(
        (change) => change.field + " · " + change.from + " → " + change.to,
      ),
      references:
        version.shotMapping === "unverified"
          ? []
          : [
              ...new Set(
                version.clips.flatMap((clip) => {
                  const take = clip.takeId ? takes.get(clip.takeId) : null;
                  if (take?.snapshot)
                    return [
                      take.snapshot.modelName,
                      ...take.snapshot.inputs.map((input) => input.label),
                    ];
                  return take?.component
                    ? [take.component.id + " · " + take.component.version]
                    : [];
                }),
              ),
            ],
      placements: releases.map((r) =>
        [r.name, r.channel, r.tag, r.status, r.offer].filter(Boolean).join(" · "),
      ),
      shots:
        version.shotMapping === "unverified"
          ? []
          : version.clips.map((clip) => ({
              id: clip.shotId,
              name: clip.name,
              assetId: clip.assetId,
            })),
      findings: findings.toReversed().map((f) => ({
        id: f.id,
        headline: f.headline,
        detail: f.detail,
        window: f.evidence.window,
        currency: f.evidence.currency,
        rows: f.evidence.rows.filter(
          (row) =>
            row.releaseId !== null &&
            (row.releaseId === f.controlReleaseId || row.releaseId === f.comparedReleaseId),
        ),
        confidence: f.confidence,
        status: f.status,
        simulated: f.evidence.simulated,
      })),
    };
  });
}
