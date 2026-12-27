import type {
  StudioAsset,
  StudioCharacter,
  StudioInput,
  StudioModel,
  StudioNode,
  StudioPort,
  StudioRunSnapshot,
  StudioShot,
  StudioTake,
} from "@t3tools/contracts";

import { lookOf, lookText } from "./looks.ts";
import { sceneOf, performanceText } from "./performance.ts";
import { profileDirection } from "./profile.ts";
import { scaleDirection } from "./scale.ts";

export const LEGEND = "\n\nWhat each reference picture shows:\n";
/** A sent prompt without the list of its pictures, which is written again for every run. */
export const withoutLegend = (prompt: string) => prompt.split(LEGEND)[0] ?? prompt;

export interface StudioLibrary {
  readonly assets: ReadonlyArray<StudioAsset>;
  readonly characters: ReadonlyArray<StudioCharacter>;
}

export type ResolvedInput =
  | { readonly ok: true; readonly assetId: string; readonly label: string }
  | { readonly ok: false; readonly reason: string };

export const inputsOf = (
  node: StudioNode,
): ReadonlyArray<{ readonly port: StudioPort; readonly input: StudioInput }> => [
  ...(node.source === null ? [] : [{ port: "source" as const, input: node.source }]),
  ...node.references.map((input) => ({ port: "references" as const, input })),
  ...(node.startFrame === null ? [] : [{ port: "startFrame" as const, input: node.startFrame }]),
  ...(node.endFrame === null ? [] : [{ port: "endFrame" as const, input: node.endFrame }]),
];

/**
 * The inputs a run would use. A new shot comes with an empty reference step, and leaving it empty
 * means working from the prompt alone.
 */
export const filledInputsOf = (shot: StudioShot, node: StudioNode) =>
  inputsOf(node).filter(({ port, input }) => {
    if (port !== "references" || input.type !== "follow") return true;
    const source = shot.nodes.find((candidate) => candidate.id === input.nodeId);
    return source?.kind !== "reference" || source.source !== null;
  });

/** The file a step currently hands on, without running anything. */
export const outputOf = (
  shot: StudioShot,
  nodeId: string,
  library: StudioLibrary,
): ResolvedInput => {
  const node = shot.nodes.find((candidate) => candidate.id === nodeId);
  if (node === undefined) return { ok: false, reason: "The linked step was removed." };
  if (node.kind === "reference") {
    return node.source === null
      ? { ok: false, reason: `${node.name} has no file yet.` }
      : resolveInput(shot, node.source, library);
  }
  return node.selected === null
    ? { ok: false, reason: `${node.name} has no selected take yet.` }
    : { ok: true, assetId: node.selected.assetId, label: `${node.name} take` };
};

export const resolveInput = (
  shot: StudioShot,
  input: StudioInput,
  library: StudioLibrary,
): ResolvedInput => {
  if (input.type === "follow") return outputOf(shot, input.nodeId, library);
  if (input.type === "asset") {
    const asset = library.assets.find((candidate) => candidate.id === input.assetId);
    return asset === undefined
      ? { ok: false, reason: "The pinned file is missing." }
      : { ok: true, assetId: asset.id, label: asset.name };
  }
  const character = library.characters.find((candidate) => candidate.id === input.characterId);
  if (character === undefined) return { ok: false, reason: "That character was removed." };
  const approved = character.references.filter((reference) => reference.approval === "approved");
  const chosen =
    approved.find((reference) => reference.assetId === input.assetIds?.[0]) ??
    approved.find((reference) => reference.assetId === character.primaryAssetId) ??
    approved[0];
  return chosen === undefined
    ? { ok: false, reason: `${character.name} has no approved reference yet.` }
    : { ok: true, assetId: chosen.assetId, label: character.name };
};

/** Whether `nodeId` already depends on `sourceId`'s output, directly or through other steps. */
export const dependsOn = (shot: StudioShot, nodeId: string, sourceId: string): boolean => {
  const seen = new Set<string>();
  const queue = [nodeId];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (id === sourceId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = shot.nodes.find((candidate) => candidate.id === id);
    if (node === undefined) continue;
    for (const { input } of inputsOf(node)) if (input.type === "follow") queue.push(input.nodeId);
  }
  return false;
};

/** Who and what a step looks at as references, in order, each once. */
export const castOnStep = (shot: StudioShot, node: StudioNode) => {
  const cast = node.references.flatMap((input) => {
    const from =
      input.type === "follow"
        ? shot.nodes.find((candidate) => candidate.id === input.nodeId)?.source
        : input;
    return from?.type === "character" ? [from] : [];
  });
  return cast.filter(
    (item, index) => cast.findIndex((x) => x.characterId === item.characterId) === index,
  );
};

/** Both prompt assembly and rights review must follow references through the graph. */
export const referencedCharacterIds = (node: StudioNode, shot: StudioShot) => {
  const ids = new Set<string>();
  for (const { input } of inputsOf(node)) {
    if (input.type === "character") ids.add(input.characterId);
    if (input.type === "follow") {
      const source = shot.nodes.find((candidate) => candidate.id === input.nodeId)?.source;
      if (source?.type === "character") ids.add(source.characterId);
    }
  }
  return ids;
};

/** Character text the prompt gains, so the person can see exactly what a model receives. */
export const promptWithCharacters = (
  node: StudioNode,
  shot: StudioShot,
  library: StudioLibrary,
): string => {
  const ids = referencedCharacterIds(node, shot);
  const scene = sceneOf(node);
  if (scene && node.startFrame?.type === "follow") {
    const sourceId = node.startFrame.nodeId;
    const source = shot.nodes.find((n) => n.id === sourceId);
    if (source) for (const id of referencedCharacterIds(source, shot)) ids.add(id);
  }
  const notes = [...ids].flatMap((id) => {
    const character = library.characters.find((candidate) => candidate.id === id);
    return character && (character.description.trim() || character.profile || scene)
      ? [profileDirection(character)]
      : [];
  });
  const cast = library.characters.filter((candidate) => ids.has(candidate.id));
  const direction =
    node.kind === "image" && typeof node.fields.referenceDirection === "string"
      ? node.fields.referenceDirection.trim()
      : "";
  const look = lookText(node);
  return [
    node.prompt.trim(),
    direction,
    look,
    scene ? performanceText(scene, lookOf(node, "lookCamera") !== "") : "",
    ...notes,
    scaleDirection(cast),
  ]
    .filter((part) => part !== "")
    .join("\n\n");
};

const sameParams = (left: object, right: object) => {
  const sorted = (value: object) =>
    JSON.stringify(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)));
  return sorted(left) === sorted(right);
};

/** What changed since the selected take was made, or null when it still matches. */
export const staleReason = (
  shot: StudioShot,
  node: StudioNode,
  take: StudioTake | null,
  library: StudioLibrary,
): string | null => {
  const snapshot: StudioRunSnapshot | null = take?.snapshot ?? null;
  if (snapshot === null) return null;
  if (node.modelId !== snapshot.modelId || node.connectionId !== snapshot.connectionId) {
    return "Model changed since this take";
  }
  if (promptWithCharacters(node, shot, library) !== withoutLegend(snapshot.prompt)) {
    return "Prompt changed since this take";
  }
  if (!sameParams(node.params, snapshot.params)) return "Settings changed since this take";
  const current = filledInputsOf(shot, node).map(({ port, input }) => {
    const resolved = resolveInput(shot, input, library);
    return `${port}:${resolved.ok ? resolved.assetId : ""}`;
  });
  const used = snapshot.inputs.flatMap((input) =>
    input.extra ? [] : `${input.port}:${input.assetId}`,
  );
  return current.join() === used.join() ? null : "Input changed since this take";
};

export const modelOf = (
  models: ReadonlyArray<StudioModel>,
  node: Pick<StudioNode, "connectionId" | "modelId">,
): StudioModel | null =>
  models.find((model) => model.connectionId === node.connectionId && model.id === node.modelId) ??
  null;
