import { useGT } from "gt-react";
import { PlusIcon, WandIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { CastGallery } from "./CastGallery";
import { useCastSlots, type CastSlot } from "./CastPicker";
import { useBatchDraft } from "./batches";
import { IconAction } from "./IconAction";
import type { StepProps } from "./StepControls";
import { Frame } from "./StudioMedia";
import { stepCast } from "./stepCast";

/** The three things a video is about, at a glance. Each one opens the choices for it. */
export function CastCards(props: StepProps) {
  const gt = useGT();
  const { session, shot, step } = props;
  const { campaign: c, environmentId, busy } = session;
  const slots = useCastSlots();
  const cast = stepCast(props);
  const [draft] = useBatchDraft(shot.id, step.id);
  const [open, show] = useState<CastSlot | null>(null);
  return (
    <div className="grid max-w-84 grid-cols-3 gap-2" role="group" aria-label={gt`Made with`}>
      {slots.map((slot) => {
        const [first, ...others] = cast.of(slot);
        const more = c.characters.filter(
          (item) =>
            slot.kinds.includes(item.kind) &&
            (others.includes(item) || (draft.also?.includes(item.id) && !cast.has(item.id))),
        );
        return (
          <div key={slot.id} className="group/slot relative grid min-w-0">
            <button
              type="button"
              disabled={shot.locked}
              aria-label={
                first
                  ? gt`${{ kind: slot.name }}: ${{ name: first.name }}. Change it.`
                  : gt`Choose: ${{ kind: slot.name }}`
              }
              onClick={() => show(slot)}
              className="grid min-w-0 cursor-pointer gap-1 rounded-xl text-center text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default"
            >
              <span
                className={cn(
                  "grid aspect-square w-full place-items-center overflow-hidden rounded-xl bg-muted",
                  !first &&
                    "border border-dashed border-foreground/20 bg-transparent text-muted-foreground group-hover/slot:bg-accent",
                )}
              >
                {first ? (
                  <Frame
                    environmentId={environmentId}
                    asset={c.assets.find((asset) => asset.id === first.primaryAssetId)}
                    thumbnail
                  />
                ) : slot.id === "place" ? (
                  <WandIcon className="size-4" />
                ) : (
                  <PlusIcon className="size-4" />
                )}
              </span>
              <span className="truncate" dir="auto">
                {first
                  ? more.length > 0
                    ? gt`${{ name: first.name }} +${{ count: more.length }}`
                    : first.name
                  : slot.id === "place"
                    ? gt`Any place`
                    : slot.name}
              </span>
            </button>
            {first && !shot.locked ? (
              <span className="absolute end-1 top-1 opacity-0 group-focus-within/slot:opacity-100 group-hover/slot:opacity-100">
                <IconAction
                  label={gt`Remove ${{ name: first.name }}`}
                  variant="media-close"
                  size="icon-micro"
                  disabled={busy}
                  onClick={() => void cast.choose(slot, null)}
                >
                  <XIcon />
                </IconAction>
              </span>
            ) : null}
          </div>
        );
      })}
      {open ? (
        <Dialog
          open
          onOpenChange={(next) => {
            if (!next) show(null);
          }}
        >
          <DialogPopup data-studio-paper="" className="max-w-2xl">
            <DialogHeader>
              <DialogTitle>{open.name}</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <CastGallery {...props} only={open.id} chosen={() => show(null)} />
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
    </div>
  );
}
