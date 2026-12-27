import type {
  StudioCampaignView,
  StudioComponent,
  StudioDecision,
  StudioDraft,
  StudioInput,
  StudioPort,
  StudioShot,
  StudioWorkflow,
  StudioWorkflowSummary,
  StudioEdit,
} from "@t3tools/contracts";
import { dependsOn, inputsOf } from "./graph.ts";

type Target =
  | { type: "prompt" }
  | { type: "field"; field: string }
  | { type: "reference"; port: StudioPort; index: number };

export type WorkflowSlot = Target & {
  key: string;
  label: string;
  nodeId: string;
  value: string;
};

function referenceValue(input: StudioInput | null) {
  if (input?.type === "asset") return "asset:" + input.assetId;
  if (input?.type === "character") return "character:" + input.characterId;
  return "";
}

/**
 * The shot as a recipe. Batches leave a copied step for every version, and only the chosen one
 * matters next time, so it takes the place of the step it was copied from.
 */
export function workflowShot(shot: StudioShot, rounds: StudioDraft["rounds"] = []): StudioShot {
  const baseOf = new Map(
    rounds.flatMap((round) =>
      round.shotId === shot.id
        ? round.versions.map((version) => [version.nodeId, round.baseNodeId] as const)
        : [],
    ),
  );
  const rootOf = (id: string): string => {
    const base = baseOf.get(id);
    return base !== undefined && shot.nodes.some((node) => node.id === base) ? rootOf(base) : id;
  };
  if (!shot.nodes.some((node) => rootOf(node.id) !== node.id)) return shot;
  const used = shot.nodes.flatMap((node) =>
    inputsOf(node).flatMap(({ input }) => (input.type === "follow" ? [input.nodeId] : [])),
  );
  const chosen = new Map(
    [...used, ...(shot.outputNodeId === null ? [] : [shot.outputNodeId])].map((id) => [
      rootOf(id),
      id,
    ]),
  );
  const relink = (input: StudioInput): StudioInput =>
    input.type === "follow" ? { ...input, nodeId: rootOf(input.nodeId) } : input;
  const relinkOne = (input: StudioInput | null) => input && relink(input);
  return {
    ...shot,
    outputNodeId: shot.outputNodeId === null ? null : rootOf(shot.outputNodeId),
    nodes: shot.nodes
      .filter((node) => rootOf(node.id) === node.id)
      .map((node) => {
        const from = shot.nodes.find((n) => n.id === chosen.get(node.id)) ?? node;
        return {
          ...from,
          id: node.id,
          name: node.name,
          references: from.references.map(relink),
          startFrame: relinkOne(from.startFrame),
          endFrame: relinkOne(from.endFrame),
        };
      }),
  };
}

const outputPoster = (shot: StudioShot) =>
  shot.nodes.find((n) => n.id === shot.outputNodeId)?.selected?.assetId ??
  shot.nodes.find((n) => n.selected)?.selected?.assetId ??
  null;

/** Newest first, one entry for each series that is not archived. */
export function workflowSummaries(
  library: Pick<StudioCampaignView, "client" | "characters" | "workflows">,
  components: readonly StudioComponent[],
): StudioWorkflowSummary[] {
  const latest = new Map((library.workflows ?? []).map((w) => [w.seriesId, w]));
  return [...latest.values()]
    .filter((w) => !w.archived)
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map((w) => ({
      id: w.id,
      clientId: library.client.id,
      name: w.name,
      number: w.number,
      campaignName: w.campaignName,
      createdAt: w.createdAt,
      posterAssetId: outputPoster(w.shot),
      ready: Object.entries(w.components).every(([id, version]) =>
        components.some((c) => c.id === id && !c.error && c.version === version),
      ),
      steps: w.shot.nodes.map(({ id, kind, name, selected }) => ({
        id,
        kind,
        name,
        done: selected !== null,
      })),
      inputs: workflowFields(w, components).map(({ key, label, type, value }) => ({
        key,
        label,
        kind: type === "reference" ? ("picture" as const) : ("text" as const),
        value,
        assetId: value.startsWith("asset:")
          ? value.slice(6)
          : (library.characters.find((c) => "character:" + c.id === value)?.primaryAssetId ?? null),
      })),
    }));
}

/** A wire is internal to the recipe. Only external references are swappable. */
export function workflowSlots(shot: StudioShot, components: readonly StudioComponent[]) {
  const slots: WorkflowSlot[] = [];
  for (const [i, node] of shot.nodes.entries()) {
    const add = (target: Target, label: string, value: string) => {
      const suffix =
        target.type === "reference"
          ? target.port + "." + target.index
          : target.type === "field"
            ? "field." + target.field
            : "prompt";
      slots.push({
        ...target,
        key: i + "." + suffix,
        label: node.name + " · " + label,
        nodeId: node.id,
        value,
      });
    };
    if (node.kind === "image" || node.kind === "video")
      add({ type: "prompt" }, "Prompt", node.prompt);
    const reference = (input: StudioInput | null, port: StudioPort, label: string, index = 0) => {
      if (input?.type !== "follow")
        add({ type: "reference", port, index }, label, referenceValue(input));
    };
    if (node.kind === "reference") reference(node.source, "source", "File or character");
    node.references.forEach((input, index) =>
      reference(input, "references", "Reference " + (index + 1), index),
    );
    if (node.startFrame) reference(node.startFrame, "startFrame", "First frame");
    if (node.endFrame) reference(node.endFrame, "endFrame", "Last frame");
    if (node.kind === "graphic") {
      const component = components.find((c) => c.id === node.componentId);
      for (const field of component?.fields ?? []) {
        if (field.kind === "text")
          add(
            { type: "field", field: field.id },
            field.label,
            String(node.fields[field.id] ?? field.default),
          );
      }
    }
  }
  return slots;
}

export function workflowFields(workflow: StudioWorkflow, components: readonly StudioComponent[]) {
  const slots = workflowSlots(workflow.shot, components);
  return workflow.inputs.flatMap(({ key, label }) => {
    const slot = slots.find((field) => field.key === key);
    return slot ? [{ ...slot, label }] : [];
  });
}

export function workflowChanges(
  shot: StudioShot,
  fields: readonly WorkflowSlot[],
  values: ReadonlyMap<string, string>,
) {
  const edits: StudioEdit[] = [];
  const changed = new Set<string>();
  for (const node of shot.nodes) {
    const ref = { shotId: shot.id, nodeId: node.id };
    const references = [...node.references];
    let replaced = false;
    for (const field of fields) {
      if (field.nodeId !== node.id) continue;
      const value = values.get(field.key);
      if (value === undefined || field.value === value) continue;
      changed.add(node.id);
      if (field.type === "reference") {
        const input: StudioInput = value.startsWith("character:")
          ? { type: "character", characterId: value.slice(10) }
          : { type: "asset", assetId: value.startsWith("asset:") ? value.slice(6) : value };
        if (field.port === "references") {
          references[field.index] = input;
          replaced = true;
        } else
          edits.push({
            ...ref,
            type: "node.input",
            port: field.port,
            inputs: value ? [input] : [],
          });
      } else {
        const patch =
          field.type === "prompt" ? { prompt: value } : { fields: { [field.field]: value } };
        edits.push({ ...ref, type: "node.update", patch });
      }
    }
    if (replaced)
      edits.push({ ...ref, type: "node.input", port: "references", inputs: references });
  }
  const invalidated = new Set(
    shot.nodes
      .filter(
        (node) =>
          changed.has(node.id) || [...changed].some((source) => dependsOn(shot, node.id, source)),
      )
      .map((node) => node.id),
  );
  return { edits, invalidated };
}

export const matchesDecision = (item: StudioDecision, query: string) =>
  [
    item.name,
    item.campaign,
    item.hypothesis,
    ...item.placements,
    ...item.references,
    ...item.changes,
    ...item.shots.map((s) => s.name),
    ...item.findings.map((f) => f.headline + " " + f.detail),
  ]
    .join(" ")
    .toLowerCase()
    .includes(query.trim().toLowerCase());
