import type { StudioCharacter, StudioEdit, StudioInput } from "@t3tools/contracts";
import { modelOf } from "@t3tools/shared/studio/graph";
import { portsOf } from "@t3tools/shared/studio/models";
import { castEdit, type CastSlot } from "./CastPicker";
import type { StepProps } from "./StepControls";

/** Who and what a step shows, one of each kind. A model that has no room for them makes way. */
export function stepCast(props: StepProps) {
  const { session, shot, step } = props;
  const { campaign: c, edit } = session;
  const used = new Set(
    step.references.flatMap((ref: StudioInput) =>
      ref.type === "character" ? [ref.characterId] : [],
    ),
  );
  const of = ({ kinds }: Pick<CastSlot, "kinds">): ReadonlyArray<StudioCharacter> =>
    c.characters.filter((item) => used.has(item.id) && kinds.includes(item.kind));
  const choose = ({ kinds }: Pick<CastSlot, "kinds">, id: string | null) => {
    const change = castEdit(props, kinds, id);
    const needed = change.type === "node.input" ? change.inputs.length : 0;
    const model = modelOf(c.models, step);
    const fits =
      !model || (portsOf(step.kind, model).includes("references") && model.maxReferences >= needed);
    const other = fits
      ? undefined
      : c.models
          .filter(
            (m) =>
              m.task === step.kind &&
              !m.requiresStartFrame &&
              !m.requiresSourceVideo &&
              m.maxReferences >= needed &&
              c.connections.some((a) => a.id === m.connectionId && a.status === "connected"),
          )
          // The account that already pays goes first.
          .toSorted(
            (a, b) =>
              Number(b.connectionId === step.connectionId) -
              Number(a.connectionId === step.connectionId),
          )[0];
    const edits: StudioEdit[] = [
      ...(other
        ? [
            {
              type: "node.model" as const,
              shotId: shot.id,
              nodeId: step.id,
              connectionId: other.connectionId,
              modelId: other.id,
              acceptReset: true,
            },
          ]
        : []),
      change,
    ];
    return edit(...edits);
  };
  return { has: (id: string) => used.has(id), of, choose };
}
