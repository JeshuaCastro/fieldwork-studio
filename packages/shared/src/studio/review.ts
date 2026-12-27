import type {
  StudioConnection,
  StudioModel,
  StudioNode,
  StudioReviewInput,
  StudioRunSnapshot,
  StudioShot,
  StudioTake,
} from "@t3tools/contracts";

import {
  filledInputsOf,
  modelOf,
  promptWithCharacters,
  referencedCharacterIds,
  resolveInput,
  staleReason,
  type StudioLibrary,
} from "./graph.ts";
import { paramProblem } from "./models.ts";
import { profileWarnings } from "./profile.ts";
import { extraViews, withLegend } from "./sheet.ts";

export interface ReviewPlan {
  /** Null when the step is not set up far enough to describe a run. */
  readonly snapshot: StudioRunSnapshot | null;
  readonly blockers: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
}

const PROVIDER_NAMES = {
  higgsfield: "Higgsfield",
  fuser: "Fuser",
  elevenlabs: "ElevenLabs",
  artlist: "Artlist",
} as const;

/**
 * Exactly what one run would send, with every link resolved to a fixed file. Used for the review
 * sheet and again at dispatch, so an approval only ever covers what is still true.
 */
export const planReview = (input: {
  readonly shot: StudioShot;
  readonly node: StudioNode;
  readonly library: StudioLibrary;
  readonly takes: ReadonlyArray<StudioTake>;
  readonly models: ReadonlyArray<StudioModel>;
  readonly connections: ReadonlyArray<StudioConnection>;
  readonly today: string;
}): ReviewPlan => {
  const { shot, node, library } = input;
  const blockers: Array<string> = [];
  const warnings: Array<string> = [];
  if (node.kind !== "image" && node.kind !== "video") {
    return { snapshot: null, blockers: [`${node.name} does not run a model.`], warnings };
  }
  if (shot.locked) blockers.push(`${shot.name} is locked for this test.`);
  const connection = input.connections.find((candidate) => candidate.id === node.connectionId);
  const model = modelOf(input.models, node);
  if (connection === undefined) {
    return {
      snapshot: null,
      blockers: [...blockers, "Choose a model and the account that pays for it."],
      warnings,
    };
  }
  if (connection.status !== "connected") {
    blockers.push(`${connection.label} is not connected. Reconnect it or choose another account.`);
  }
  if (model === null) {
    return {
      snapshot: null,
      blockers: [...blockers, "This model is no longer offered by the account."],
      warnings,
    };
  }
  const prompt = promptWithCharacters(node, shot, library);
  if (prompt === "" && !(model.sourceVideo && node.source)) blockers.push("Add a prompt.");
  const problem = paramProblem(model, node.params);
  if (problem !== null) blockers.push(problem);

  const crosses = ({ origin }: (typeof library.assets)[number]) =>
    origin.provider !== null && origin.provider !== connection.provider
      ? PROVIDER_NAMES[origin.provider]
      : null;
  const inputs: Array<StudioReviewInput> = [];
  const filled = filledInputsOf(shot, node);
  if (model.requiresStartFrame && !filled.some((entry) => entry.port === "startFrame"))
    blockers.push(`Add a starting frame for ${model.name}, or choose another model.`);
  if (model.requiresSourceVideo && !filled.some((entry) => entry.port === "source"))
    blockers.push(`Add the clip ${model.name} should follow, or choose another model.`);
  for (const { port, input: binding } of filled) {
    const resolved = resolveInput(shot, binding, library);
    if (!resolved.ok) {
      blockers.push(resolved.reason);
      continue;
    }
    const asset = library.assets.find((candidate) => candidate.id === resolved.assetId);
    if (asset === undefined) {
      blockers.push("An input file is missing from the library.");
      continue;
    }
    const wanted = port === "source" ? "video" : "image";
    if (asset.kind !== wanted)
      blockers.push(`${asset.name} is not ${wanted === "video" ? "a video" : "an image"}.`);
    const { rights } = asset;
    if (rights.status === "restricted") {
      blockers.push(`${asset.name} is restricted${rights.note === "" ? "" : `: ${rights.note}`}.`);
    } else if (rights.expiresAt !== null && rights.expiresAt.slice(0, 10) < input.today) {
      blockers.push(`The rights to ${asset.name} ended on ${rights.expiresAt}.`);
    } else if (rights.status === "pending") {
      warnings.push(`Rights to ${asset.name} are still pending.`);
    }
    const crossesFrom = crosses(asset);
    if (crossesFrom !== null) {
      warnings.push(
        `${asset.name} was made with ${crossesFrom} and would be shared with ${PROVIDER_NAMES[connection.provider]}.`,
      );
    }
    if (binding.type === "follow") {
      const source = shot.nodes.find((candidate) => candidate.id === binding.nodeId);
      const take = input.takes.find((candidate) => candidate.id === source?.selected?.takeId);
      if (source !== undefined && staleReason(shot, source, take ?? null, library) !== null) {
        warnings.push(`${source.name} has newer settings. This run uses its saved take.`);
      }
    }
    inputs.push({
      port,
      assetId: asset.id,
      sha256: asset.sha256,
      label: resolved.label,
      crossesFrom,
      transfers: connection.mode === "live",
    });
  }
  const pictures: Array<{ assetId: string; label: string; role?: string }> = inputs.filter(
    ({ port }) => port === "references",
  );
  for (const { asset, name, role } of extraViews(
    shot,
    node,
    library,
    inputs.map(({ assetId }) => assetId),
    model.maxReferences - pictures.length,
    input.today,
  )) {
    pictures.push({ assetId: asset.id, label: name, role });
    inputs.push({
      port: "references",
      assetId: asset.id,
      sha256: asset.sha256,
      label: role ? `${name}, ${role.toLowerCase()}` : name,
      extra: true,
      crossesFrom: crosses(asset),
      transfers: connection.mode === "live",
    });
  }
  const ids = referencedCharacterIds(node, shot);
  const cast = library.characters.filter((candidate) => ids.has(candidate.id));
  warnings.push(...profileWarnings(cast));
  for (const character of cast) {
    if (character.rights.status === "restricted") {
      blockers.push(`${character.name} is not cleared for use.`);
    } else if (
      character.rights.expiresAt !== null &&
      character.rights.expiresAt.slice(0, 10) < input.today
    ) {
      blockers.push(`${character.name}’s release ended on ${character.rights.expiresAt}.`);
    } else if (character.kind === "actor" && character.rights.status !== "cleared") {
      blockers.push(`${character.name} needs a cleared release before a model can use them.`);
    }
  }
  const count = node.params["count"];
  return {
    snapshot: {
      task: node.kind,
      connectionId: connection.id,
      provider: connection.provider,
      payer: connection.payer,
      modelId: model.id,
      modelName: model.name,
      capabilityRevision: model.capabilityRevision,
      prompt: withLegend(
        prompt,
        pictures,
        shot.layout?.assetId,
        pictures.length > 0 && cast.some(({ kind }) => kind !== "location"),
      ),
      params: node.params,
      inputs,
      outputs: typeof count === "number" ? count : 1,
    },
    blockers,
    warnings,
  };
};

/** Stable text for hashing: the same run always reads the same, whatever order it was built in. */
export const snapshotKey = (snapshot: StudioRunSnapshot): string =>
  JSON.stringify([
    snapshot.connectionId,
    snapshot.payer,
    snapshot.modelId,
    snapshot.capabilityRevision,
    snapshot.prompt,
    Object.entries(snapshot.params).toSorted(([a], [b]) => (a < b ? -1 : 1)),
    snapshot.inputs.map((input) => [input.port, input.assetId, input.sha256]),
  ]);
