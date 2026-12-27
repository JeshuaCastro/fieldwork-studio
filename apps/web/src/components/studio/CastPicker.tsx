import type { StudioCharacter, StudioEdit } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MapPinIcon, PackageIcon, PlusIcon, LayersIcon, UserRoundIcon } from "lucide-react";
import { Button } from "../ui/button";
import type { StepProps } from "./StepControls";
import { Frame, PictureButton } from "./StudioMedia";

export type CastKind = StudioCharacter["kind"];

/** The product, person and place a shot can be about. */
export function useCastSlots() {
  const gt = useGT();
  return [
    {
      id: "product",
      name: gt`Product`,
      make: gt`New product`,
      Icon: PackageIcon,
      kinds: ["product"] as ReadonlyArray<CastKind>,
    },
    {
      id: "person",
      name: gt`Person`,
      make: gt`New person`,
      Icon: UserRoundIcon,
      kinds: ["character", "actor"] as ReadonlyArray<CastKind>,
    },
    {
      id: "place",
      name: gt`Place`,
      make: gt`New place`,
      Icon: MapPinIcon,
      kinds: ["location"] as ReadonlyArray<CastKind>,
    },
  ] as const;
}
export type CastSlot = ReturnType<typeof useCastSlots>[number];

/** Puts one of a kind on the step in place of the last one, or takes it off. */
export const castEdit = (
  { session: { campaign: c }, shot, step }: StepProps,
  kinds: ReadonlyArray<CastKind>,
  characterId: string | null,
): StudioEdit => {
  const others = step.references.filter(
    (ref) =>
      ref.type !== "character" ||
      !c.characters.some((item) => item.id === ref.characterId && kinds.includes(item.kind)),
  );
  return {
    type: "node.input",
    shotId: shot.id,
    nodeId: step.id,
    port: "references",
    inputs: characterId ? [...others, { type: "character", characterId }] : others,
  };
};

/** Everyone and everything of one kind saved for the brand, each kept once and reused everywhere. */
export function CastPicker({
  slot: { kinds, make: makeName },
  full,
  done,
  make,
  openSheet,
  ...props
}: StepProps & {
  slot: CastSlot;
  /** The model takes no more references. */
  full: boolean;
  done: () => void;
  make: () => void;
  /** Shows everything known about one of them. */
  openSheet: (id: string) => void;
}) {
  const gt = useGT();
  const { session, step } = props;
  const { campaign: c, edit, busy, environmentId } = session;
  const saved = c.characters.filter((item) => kinds.includes(item.kind));
  const used = saved.find((item) =>
    step.references.some((ref) => ref.type === "character" && ref.characterId === item.id),
  );
  return (
    <div className="grid gap-2">
      {saved.length ? (
        <div className="grid max-h-64 grid-cols-4 gap-2 overflow-auto">
          {saved.map((item) => (
            <div key={item.id} className="grid min-w-0 gap-0.5 text-center">
              <PictureButton
                label={item.name}
                picked={item === used}
                disabled={busy || (full && !used)}
                onClick={() => {
                  done();
                  void edit(castEdit(props, kinds, item === used ? null : item.id));
                }}
                className="aspect-square"
              >
                <Frame
                  environmentId={environmentId}
                  asset={c.assets.find((a) => a.id === item.primaryAssetId)}
                  thumbnail
                />
              </PictureButton>
              <span className="truncate text-xs" dir="auto">
                {item.name}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center">
        <Button size="sm" variant="ghost" onClick={make}>
          <PlusIcon />
          {makeName}
        </Button>
        {used?.primaryAssetId ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => openSheet(used.id)}>
            <LayersIcon />
            {gt`Open the sheet`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
