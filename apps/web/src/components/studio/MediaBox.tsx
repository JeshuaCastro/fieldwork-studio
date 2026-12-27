import type { StudioPort } from "@t3tools/contracts";
import { inputsOf, resolveInput } from "@t3tools/shared/studio/graph";
import { useGT } from "gt-react";
import { ImagePlusIcon, PlusIcon, XIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { cn } from "../../lib/utils";
import { ComposerControl } from "../chat/ComposerControl";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { CastPicker, castEdit, useCastSlots, type CastSlot } from "./CastPicker";
import { CastSheet } from "./CastSheet";
import { IconAction } from "./IconAction";
import { MakeCast } from "./MakeCast";
import type { StepProps } from "./StepControls";
import { InputPicker, usePortNames } from "./StepInputs";
import { Frame } from "./StudioMedia";
import { useFileDrop } from "./useFileDrop";

const StudioLibrary = lazy(() => import("./StudioLibrary"));
const PICTURE = "picture";

/** Everything the model gets to look at, in one place: frames, products, people, places, pictures. */
export function MediaBox({
  ports,
  limit,
  castElsewhere = false,
  ...props
}: StepProps & {
  ports: ReadonlyArray<StudioPort>;
  limit: number;
  /** People and products are picked beside this, so only pictures and clips belong here. */
  castElsewhere?: boolean;
}) {
  const gt = useGT();
  const { session, shot, step } = props;
  const { campaign: c, environmentId, edit, busy } = session;
  const slots = useCastSlots();
  const names = usePortNames(step.kind);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<string>(PICTURE);
  const [chosenPort, choosePort] = useState<StudioPort | null>(null);
  const [library, setLibrary] = useState(false);
  const [sheet, setSheet] = useState<string | null>(null);
  const shown = c.characters.find((item) => item.id === sheet);
  const [making, setMaking] = useState<CastSlot | null>(null);
  const given = inputsOf(step).filter((item) => ports.includes(item.port));
  const cast = ports.includes("references");
  const takesClip = ports.includes("source");
  const free = ports.find(
    (p) => p !== "references" && p !== "source" && !given.some((item) => item.port === p),
  );
  const port =
    chosenPort && ports.includes(chosenPort) ? chosenPort : (free ?? ports.at(-1) ?? "references");
  const full = step.references.length >= limit;
  const { over, handlers } = useFileDrop((files) => {
    if (shot.locked) return;
    const movie = files.find((file) => file.type.startsWith("video/"));
    if (movie && takesClip)
      void session.upload(movie, { shotId: shot.id, nodeId: step.id, as: "source" });
    const pictures = files.filter((file) => !/^(?:video|audio)\//u.test(file.type));
    // One picture opens the clip. Several are things to look at while making it.
    const as = pictures.length === 1 && free === "startFrame" && step.references.length === 0;
    for (const file of as || !cast ? pictures.slice(0, 1) : pictures)
      void session.upload(file, {
        shotId: shot.id,
        nodeId: step.id,
        as: as || !cast ? (free ?? "startFrame") : "references",
      });
  });
  if (ports.length === 0) return null;
  const slot = cast && !castElsewhere ? slots.find((s) => s.id === tab) : undefined;
  const done = () => setOpen(false);
  const shownHere = castElsewhere ? given.filter(({ input }) => input.type !== "character") : given;
  const items = shownHere.map(({ port: at, input }) => {
    const found = resolveInput(shot, input, c);
    const person =
      input.type === "character" ? c.characters.find((x) => x.id === input.characterId) : undefined;
    return {
      key: at + JSON.stringify(input),
      at,
      input,
      asset: found.ok ? c.assets.find((a) => a.id === found.assetId) : undefined,
      name: !found.ok
        ? found.reason
        : (person?.name ??
          (at === "references"
            ? input.type === "asset" && input.assetId === shot.layout?.assetId
              ? gt`Layout`
              : gt`Reference ${{ number: step.references.indexOf(input) + 1 }}`
            : names[at])),
    };
  });
  return (
    <div {...handlers}>
      <Popover open={open} onOpenChange={setOpen}>
        {items.length ? (
          <div className="grid grid-cols-4 gap-2" role="group" aria-label={gt`Made from`}>
            {items.map((item) => (
              <div key={item.key} className="group/item relative grid min-w-0 gap-1">
                <span className="aspect-square overflow-hidden rounded-lg bg-muted">
                  <Frame environmentId={environmentId} asset={item.asset} thumbnail />
                </span>
                <span className="break-words text-center text-xs" dir="auto">
                  {item.name}
                </span>
                {shot.locked ? null : (
                  <span className="absolute end-1 top-1">
                    <IconAction
                      label={gt`Remove ${{ name: item.name }}`}
                      variant="media-close"
                      size="icon-micro"
                      disabled={busy}
                      onClick={() =>
                        void edit({
                          type: "node.input",
                          shotId: shot.id,
                          nodeId: step.id,
                          port: item.at,
                          inputs: given
                            .filter((x) => x.port === item.at && x.input !== item.input)
                            .map((x) => x.input),
                        })
                      }
                    >
                      <XIcon />
                    </IconAction>
                  </span>
                )}
              </div>
            ))}
            {free ||
            (cast && !full) ||
            (takesClip && !given.some((item) => item.port === "source")) ? (
              <PopoverTrigger
                render={
                  <button
                    type="button"
                    disabled={shot.locked}
                    aria-label={
                      castElsewhere
                        ? gt`Add a picture or clip`
                        : gt`Add a product, person or picture`
                    }
                    className={cn(
                      "grid aspect-square cursor-pointer place-content-center rounded-lg border border-dashed border-foreground/20 text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
                      over && "border-solid border-foreground bg-accent",
                    )}
                  />
                }
              >
                <PlusIcon className="size-4" />
              </PopoverTrigger>
            ) : null}
          </div>
        ) : castElsewhere ? (
          <PopoverTrigger render={<ComposerControl size="xs" disabled={shot.locked} />}>
            <ImagePlusIcon />
            {gt`Add a picture or clip`}
          </PopoverTrigger>
        ) : (
          <PopoverTrigger
            render={
              <button
                type="button"
                disabled={shot.locked}
                className={cn(
                  "grid w-full cursor-pointer place-items-center gap-1 rounded-xl border border-dashed border-foreground/20 px-3 py-5 text-center text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:opacity-50",
                  over && "border-solid border-foreground bg-accent",
                )}
              />
            }
          >
            <ImagePlusIcon className="mb-0.5 size-5 text-muted-foreground" />
            {cast ? gt`Add a product, person or picture` : gt`Add a picture to start from`}
            <span className="text-xs text-muted-foreground">{gt`Optional. You can drop files here.`}</span>
          </PopoverTrigger>
        )}
        <PopoverPopup width="md" padding="compact" side="right" align="start">
          <div className="grid gap-2 p-1">
            {cast && !castElsewhere ? (
              <div className="flex flex-wrap gap-0.5" role="group" aria-label={gt`Kind`}>
                {[{ id: PICTURE, name: gt`Picture` }, ...slots].map((item) => (
                  <ComposerControl
                    key={item.id}
                    size="xs"
                    aria-pressed={item.id === (slot?.id ?? PICTURE)}
                    onClick={() => setTab(item.id)}
                  >
                    {item.name}
                  </ComposerControl>
                ))}
              </div>
            ) : null}
            {slot ? (
              <CastPicker
                {...props}
                slot={slot}
                full={full}
                done={done}
                openSheet={(id) => {
                  done();
                  setSheet(id);
                }}
                make={() => {
                  done();
                  setMaking(slot);
                }}
              />
            ) : (
              <>
                {ports.length > 1 ? (
                  <div
                    className="flex flex-wrap items-center gap-0.5 text-xs text-muted-foreground"
                    role="group"
                    aria-label={gt`Use it as`}
                  >
                    <span className="ps-1.5 pe-1">{gt`Use it as`}</span>
                    {ports.map((p) => (
                      <ComposerControl
                        key={p}
                        size="xs"
                        aria-pressed={p === port}
                        onClick={() => choosePort(p)}
                      >
                        {p === "references" ? gt`Reference` : names[p]}
                      </ComposerControl>
                    ))}
                  </div>
                ) : null}
                <InputPicker
                  key={port}
                  {...props}
                  cast={false}
                  port={port}
                  done={done}
                  openLibrary={() => {
                    done();
                    setLibrary(true);
                  }}
                />
              </>
            )}
          </div>
        </PopoverPopup>
      </Popover>
      {shown ? <CastSheet session={session} who={shown} close={() => setSheet(null)} /> : null}
      {library ? (
        <Suspense fallback={null}>
          <StudioLibrary session={session} close={() => setLibrary(false)} />
        </Suspense>
      ) : null}
      {making ? (
        <MakeCast
          session={session}
          slot={making}
          close={() => setMaking(null)}
          added={(id, drawn) => {
            void edit(castEdit(props, making.kinds, id));
            if (drawn) setSheet(id);
            setMaking(null);
          }}
        />
      ) : null}
    </div>
  );
}
