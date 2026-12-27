import type {
  StudioCampaignView,
  StudioEdit,
  StudioInput,
  StudioNode,
  StudioShot,
} from "@t3tools/contracts";
import { inputsOf, modelOf } from "@t3tools/shared/studio/graph";
import { planModelSwitch, portsOf } from "@t3tools/shared/studio/models";
import { ownSteps } from "@t3tools/shared/studio/rounds";
import { activateHook } from "@t3tools/shared/studio/ugc";
import { stepForKind, type Making } from "./batches";
export { openingTitle } from "@t3tools/shared/studio/rounds";

export interface Variations {
  readonly steps: ReadonlyArray<StudioNode>;
  /** The one the shot uses. A shot that has not settled on this kind of step uses none. */
  readonly active: StudioNode | null;
  /** Makes the shot use another one. Null when nothing in the shot is waiting for it. */
  readonly use: ((step: StudioNode) => StudioEdit) | null;
}

const follows = (input: StudioInput | null, nodeId: string) =>
  input?.type === "follow" && input.nodeId === nodeId;

/**
 * The steps someone can swap for the one in the composer: what the shot plays, or the picture its
 * clip starts from. Null when this step feeds others, so it is a part of them and not a variation.
 */
export function variationsOf(
  c: StudioCampaignView,
  shot: StudioShot,
  step: StudioNode,
): Variations | null {
  const { rounds = [] } = c.draft;
  const written = ownSteps(c, shot).filter((n) => n.kind === step.kind);
  // What a batch made still counts as the step it came from.
  const from = (id: string) =>
    written.find(
      (n) =>
        n.id === (rounds.find((r) => r.versions.some((v) => v.nodeId === id))?.baseNodeId ?? id),
    ) ?? null;
  const part = (n: StudioNode) =>
    shot.nodes.some((other) =>
      inputsOf(other).some(({ port, input }) => port !== "startFrame" && follows(input, n.id)),
    );
  const steps = written.filter((n) => !part(n));
  if (!steps.some((n) => n.id === step.id)) return null;

  // The version of it someone kept last stands in for a step without a take of its own.
  const best = (chosen: StudioNode) => {
    const kept = rounds
      .filter((r) => r.shotId === shot.id && r.baseNodeId === chosen.id)
      .flatMap((r) => r.versions.filter((v) => v.verdict === "keep"))
      .flatMap((v) => shot.nodes.filter((n) => n.id === v.nodeId && n.selected));
    return chosen.selected ? chosen : (kept.at(-1) ?? chosen);
  };
  const play = (chosen: StudioNode) => activateHook(shot, best(chosen));

  const output = shot.nodes.find((n) => n.id === shot.outputNodeId);
  if (step.kind === "video" || !output || output.kind === step.kind)
    return { steps, active: output ? from(output.id) : null, use: play };
  const { startFrame } = output;
  if (startFrame?.type === "follow")
    return {
      steps,
      active: from(startFrame.nodeId),
      use: (chosen) => ({
        type: "node.input",
        shotId: shot.id,
        nodeId: output.id,
        port: "startFrame",
        inputs: [{ type: "follow", nodeId: best(chosen).id }],
      }),
    };
  // A new shot plays a clip nobody has started. Until someone does, a picture can be the shot.
  const untouched =
    !output.prompt.trim() &&
    !output.selected &&
    !inputsOf(output).length &&
    !rounds.some((r) => r.baseNodeId === output.id);
  return { steps, active: null, use: untouched ? play : null };
}

/** The step of a kind to go to: the variation the shot uses, in whichever shot it is. */
export const currentStep = (c: StudioCampaignView, shot: StudioShot, kind: Making) => {
  const step = stepForKind(c, shot, kind);
  return step && (variationsOf(c, shot, step)?.active ?? step);
};

/** Whether taking a step away loses nothing but its words, which undo brings back. */
export const unusedStep = (c: StudioCampaignView, shot: StudioShot, nodeId: string) =>
  shot.outputNodeId !== nodeId &&
  !c.takes.some((take) => take.nodeId === nodeId) &&
  !c.runs.some((run) => run.nodeId === nodeId) &&
  !c.draft.rounds?.some((round) => round.baseNodeId === nodeId) &&
  !shot.nodes.some((n) => inputsOf(n).some(({ input }) => follows(input, nodeId)));

/** An editable copy of a step as it reads now. The original stays, and stays in use. */
export function varyStep(
  c: StudioCampaignView,
  shot: StudioShot,
  from: StudioNode,
  words: string,
  nodeId: string,
  name: string,
): StudioEdit[] {
  const at = { shotId: shot.id, nodeId };
  // One model, file or person that is gone would refuse the whole copy, so only live ones follow.
  const model = modelOf(c.models, from);
  const live = (input: StudioInput) =>
    input.type === "asset"
      ? c.assets.some((a) => a.id === input.assetId)
      : input.type === "character"
        ? c.characters.some((item) => item.id === input.characterId)
        : shot.nodes.some((n) => n.id === input.nodeId);
  const inputs = {
    references: from.references.filter(live).slice(0, model?.maxReferences),
    startFrame: from.startFrame && live(from.startFrame) ? [from.startFrame] : [],
    endFrame: from.endFrame && live(from.endFrame) ? [from.endFrame] : [],
  };
  const ports = portsOf(from.kind, model);
  return [
    { type: "node.add", ...at, kind: from.kind, name },
    ...(model
      ? [
          {
            type: "node.model" as const,
            ...at,
            connectionId: model.connectionId,
            modelId: model.id,
          },
        ]
      : []),
    {
      type: "node.update",
      ...at,
      patch: {
        prompt: words,
        fields: from.fields,
        ...(model ? { params: planModelSwitch(from, model).params } : {}),
      },
    },
    ...(["references", "startFrame", "endFrame"] as const).flatMap((port) =>
      inputs[port].length && ports.includes(port)
        ? [{ type: "node.input" as const, ...at, port, inputs: inputs[port] }]
        : [],
    ),
  ];
}
