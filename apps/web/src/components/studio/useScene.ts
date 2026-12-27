import type { StudioCharacter, StudioEdit, StudioInput, StudioLayout } from "@t3tools/contracts";
import { modelOf } from "@t3tools/shared/studio/graph";
import { portsOf } from "@t3tools/shared/studio/models";
import { isPerson } from "@t3tools/shared/studio/sheet";
import { useState } from "react";
import { randomUUID } from "../../lib/utils";
import { whoIs, type SceneItem } from "./scene";
import type { StepProps } from "./StepControls";

type Subject = Pick<StudioCharacter, "id" | "kind">;
const NONE: StudioLayout["items"] = [];
/** Says that what is being dragged is someone from the shelf. */
export const CAST_DRAG = "application/x-fieldwork-cast";

/** Where something new goes until someone moves it. */
const place = (
  id: string,
  input: StudioInput,
  who: Subject | null,
  items: StudioLayout["items"],
  characters: ReadonlyArray<StudioCharacter>,
): SceneItem => {
  const base = { id, input, turn: 0 };
  if (who?.kind === "location") return { ...base, x: 0.5, y: 0.5, height: 1, backdrop: true };
  if (who && isPerson(who)) {
    const others = items.filter((item) => {
      const other = whoIs(item, characters);
      return other && isPerson(other);
    }).length;
    return {
      ...base,
      x: others === 0 ? 0.45 : Math.min(0.85, 0.45 + others * 0.25),
      y: 0.6,
      height: 0.8,
    };
  }
  return { ...base, x: 0.68, y: 0.62, height: 0.3 };
};

/** People stand behind what they hold, whichever was picked first. */
const put = (
  next: SceneItem,
  items: StudioLayout["items"],
  characters: ReadonlyArray<StudioCharacter>,
) => {
  if (next.backdrop) return [next, ...items.filter((item) => !item.backdrop)];
  const who = whoIs(next, characters);
  if (!who || !isPerson(who)) return [...items, next];
  const before = items.findIndex((item) => {
    const other = whoIs(item, characters);
    return !item.backdrop && !(other && isPerson(other));
  });
  return before < 0 ? [...items, next] : items.toSpliced(before, 0, next);
};

/** The saved arrangement, kept to what the step uses, whoever added or removed it. */
const stagedFor = (
  saved: StudioLayout["items"],
  references: ReadonlyArray<StudioInput>,
  characters: ReadonlyArray<StudioCharacter>,
  /** With every place taken, the set can still hold what the model will not see. */
  full: boolean,
) => {
  const cast = references.flatMap((ref) => (ref.type === "character" ? [ref] : []));
  const kept = full
    ? saved
    : saved.filter(
        ({ input }) =>
          input.type !== "character" || cast.some((ref) => ref.characterId === input.characterId),
      );
  return cast.reduce<StudioLayout["items"]>((items, input) => {
    const { characterId } = input;
    const who = characters.find((item) => item.id === characterId);
    if (
      !who ||
      items.some(
        (item) => item.input.type === "character" && item.input.characterId === characterId,
      )
    )
      return items;
    return put(place(characterId, input, who, items, characters), items, characters);
  }, kept);
};

/** Who and what a shot shows, and where they stand. The step's references follow along. */
export function useScene({ session, shot, step }: StepProps) {
  const { campaign: c, edit } = session;
  const saved = shot.layout?.items ?? NONE;
  const from = JSON.stringify([saved, step.references]);
  const [live, setLive] = useState<{ from: string; items: StudioLayout["items"] } | null>(null);
  const model = modelOf(c.models, step);
  const takesReferences = portsOf(step.kind, model).includes("references");
  const limit = takesReferences ? (model?.maxReferences ?? 14) : 0;
  const items =
    live?.from === from
      ? live.items
      : stagedFor(
          saved,
          step.references,
          c.characters,
          !takesReferences || step.references.length >= limit,
        );
  const has = (id: string) =>
    step.references.some((ref) => ref.type === "character" && ref.characterId === id);
  const staged = (id: string) =>
    items.some(({ input }) => input.type === "character" && input.characterId === id);
  const move = (next: StudioLayout["items"]) => setLive({ from, items: next });
  const references = (inputs: ReadonlyArray<StudioInput>): StudioEdit => ({
    type: "node.input",
    shotId: shot.id,
    nodeId: step.id,
    port: "references",
    inputs: [...inputs],
  });
  const save = async (next: StudioLayout["items"], ...also: ReadonlyArray<StudioEdit>) => {
    move(next);
    const { assetId } = shot.layout ?? {};
    const done = await edit(
      {
        type: "shot.update",
        shotId: shot.id,
        patch: { layout: { items: next, ...(assetId ? { assetId, moved: true } : {}) } },
      },
      ...also,
    );
    if (!done) setLive(null);
    return done !== null;
  };
  return {
    items,
    model,
    takesReferences,
    /** The model has room to look at one more. */
    room: step.references.length < limit,
    limit,
    has: (id: string) => has(id) || (!takesReferences && staged(id)),
    move,
    save,
    /** Puts someone where they were dropped, in from the shelf or from elsewhere on the set. */
    drop: (who: Subject, at: { x: number; y: number }) => {
      const input = { type: "character" as const, characterId: who.id };
      const there = (item: SceneItem) =>
        item.input.type === "character" && item.input.characterId === who.id;
      if (items.some(there))
        return save(items.map((item) => (there(item) ? { ...item, ...at } : item)));
      return save(
        put(
          { ...place(randomUUID(), input, who, items, c.characters), ...at },
          items,
          c.characters,
        ),
        ...(!has(who.id) && step.references.length < limit
          ? [references([...step.references, input])]
          : []),
      );
    },
    toggle: (who: Subject) => {
      const mine = (input: StudioInput) =>
        input.type === "character" && input.characterId === who.id;
      if (has(who.id) || staged(who.id))
        return save(
          items.filter((item) => !mine(item.input)),
          ...(has(who.id) ? [references(step.references.filter((ref) => !mine(ref)))] : []),
        );
      const input = { type: "character" as const, characterId: who.id };
      return save(
        put(place(randomUUID(), input, who, items, c.characters), items, c.characters),
        ...(step.references.length < limit ? [references([...step.references, input])] : []),
      );
    },
    addPicture: (assetId: string) =>
      save([...items, place(randomUUID(), { type: "asset", assetId }, null, items, c.characters)]),
    remove: (item: SceneItem) => {
      const { input } = item;
      const rest = items.filter((other) => other.id !== item.id);
      const gone =
        input.type === "character" &&
        has(input.characterId) &&
        !rest.some(
          (other) =>
            other.input.type === "character" && other.input.characterId === input.characterId,
        );
      return save(
        rest,
        ...(gone
          ? [
              references(
                step.references.filter(
                  (ref) => ref.type !== "character" || ref.characterId !== input.characterId,
                ),
              ),
            ]
          : []),
      );
    },
    /** Hands the arrangement to the step as a picture, in place of the one before. */
    guide: (assetId: string | null) => {
      const before = shot.layout?.assetId;
      const rest = step.references.filter((ref) => ref.type !== "asset" || ref.assetId !== before);
      return edit(
        {
          type: "shot.update",
          shotId: shot.id,
          patch: { layout: { items, ...(assetId ? { assetId } : {}) } },
        },
        ...(takesReferences
          ? [references(assetId ? [...rest, { type: "asset", assetId }] : rest)]
          : []),
      );
    },
    guiding: step.references.some(
      (ref) => ref.type === "asset" && ref.assetId === shot.layout?.assetId,
    ),
    outdated: shot.layout?.moved === true || (live === null && items.length !== saved.length),
  };
}
export type Scene = ReturnType<typeof useScene>;
