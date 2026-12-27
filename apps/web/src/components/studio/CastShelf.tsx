import type { StudioCharacter } from "@t3tools/contracts";
import { sheetViews } from "@t3tools/shared/studio/sheet";
import { useGT } from "gt-react";
import {
  CheckIcon,
  CopyPlusIcon,
  FilmIcon,
  ImagePlusIcon,
  LayersIcon,
  PersonStandingIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { cn, randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ownSteps, useBatchDraft } from "./batches";
import { CastSheet } from "./CastSheet";
import { useCastSlots, type CastSlot } from "./CastPicker";
import { useConnect } from "./creativeAccounts";
import { IconAction } from "./IconAction";
import { MakeCast } from "./MakeCast";
import type { StepProps } from "./StepControls";
import { Frame, MOVIES, PictureButton } from "./StudioMedia";
import { creatorPicture, CREATORS, useCreatorPerson, type Creator } from "./creators";
import { heightText } from "./SizeFields";
import { Activity } from "./StudioLoading";
import { CAST_DRAG, type Scene } from "./useScene";
import { useStudioCommands } from "./useStudio";

/** One small picture on the shelf, with what else can be done with it on its corners. */
function Tile({
  name,
  picked,
  disabled,
  onClick,
  children,
  corner,
  note,
  drag,
}: {
  name: string;
  picked: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
  corner?: ReactNode;
  note?: string | undefined;
  /** Whose tile this is, once it can be dragged onto the set. */
  drag?: string;
}) {
  return (
    <div
      data-cast-tile=""
      draggable={drag !== undefined && !disabled}
      onDragStart={(event) => {
        if (!drag) return;
        event.dataTransfer.setData(CAST_DRAG, drag);
        event.dataTransfer.effectAllowed = "copy";
      }}
      className="group/tile grid w-16 shrink-0 justify-items-center gap-1 text-center"
    >
      <span className="relative">
        <PictureButton
          label={name}
          picked={picked}
          disabled={disabled}
          onClick={onClick}
          className="block h-20 w-16 rounded-xl opacity-100"
        >
          {children}
        </PictureButton>
        {corner}
      </span>
      <span className="w-full truncate text-xs leading-tight" dir="auto">
        {name}
        {note ? <span className="block truncate text-muted-foreground">{note}</span> : null}
      </span>
    </div>
  );
}

function Add({
  label,
  onClick,
  disabled,
}: {
  label: string;
  onClick: () => void;
  disabled: boolean;
}) {
  return (
    <span className="flex h-20 items-center">
      <IconAction
        label={label}
        variant="outline"
        size="icon-sm-pill"
        disabled={disabled}
        onClick={onClick}
      >
        <PlusIcon />
      </IconAction>
    </span>
  );
}

/** Everyone and everything the company can put in a shot. Nothing here has to be used. */
export function CastShelf({
  scene,
  sheet,
  openSheet,
  ...props
}: StepProps & {
  scene: Scene;
  /** Whose sheet is open. */
  sheet: string | null;
  openSheet: (id: string | null) => void;
}) {
  const gt = useGT();
  const { session, shot, step } = props;
  const { campaign: c, environmentId, busy, edit } = session;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The client here is the current brand record.
  const { client: brand } = c;
  const slots = useCastSlots();
  const connect = useConnect(environmentId);
  const [draft, change] = useBatchDraft(shot.id, step.id);
  const [making, make] = useState<CastSlot | null>(null);
  const [clipless, warn] = useState<string | null>(null);
  const [choosing, chooseClip] = useState(false);
  const movie = useRef<HTMLInputElement>(null);
  const also = draft.also ?? [];
  const locked = shot.locked || busy;
  const who = c.characters.find((item) => item.id === sheet);
  const { addPerson } = useStudioCommands(environmentId);
  const creatorPerson = useCreatorPerson();
  const [arriving, setArriving] = useState<string | null>(null);
  const cast = async (creator: Creator) => {
    if (arriving) return;
    setArriving(creator.id);
    const person = await creatorPerson(creator, brand.id).catch(() => null);
    const saved = person && (await addPerson(person));
    if (saved?.id) await scene.toggle({ id: saved.id, kind: "character" });
    setArriving(null);
  };
  const finish = (id: string, drawn?: boolean) => {
    make(null);
    if (drawn) openSheet(id);
    void scene.toggle({ id, kind: making?.kinds[0] ?? "product" });
  };

  const clips = c.assets
    .filter((asset) => asset.kind === "video" && !asset.simulated && asset.origin.type !== "render")
    .toReversed();
  const video = step.kind === "video" ? step : ownSteps(c, shot).find((n) => n.kind === "video");
  const source = video?.source?.type === "asset" ? video.source.assetId : null;
  const followed = clips.find((clip) => clip.id === source);
  /** Points the video step at a clip, on a model that can follow one. */
  const follow = async (clip: { id: string }) => {
    chooseClip(false);
    warn(null);
    const nodeId = video?.id ?? randomUUID();
    const at = { shotId: shot.id, nodeId };
    const current = c.models.find(
      (m) => m.id === video?.modelId && m.connectionId === video.connectionId,
    );
    const able = current?.sourceVideo
      ? current
      : (c.models.find((m) => m.sourceVideo && m.maxReferences > 0) ??
        c.models.find((m) => m.sourceVideo));
    if (!able) return warn(clip.id);
    const cast = step.references.filter((ref) => ref.type === "character");
    const saved = await edit(
      ...(video ? [] : [{ type: "node.add" as const, ...at, kind: "video" as const }]),
      ...(able === current
        ? []
        : [
            {
              type: "node.model" as const,
              ...at,
              connectionId: able.connectionId,
              modelId: able.id,
              acceptReset: true,
            },
          ]),
      { type: "node.input", ...at, port: "source", inputs: [{ type: "asset", assetId: clip.id }] },
      ...(video !== step && cast.length > 0 && able.maxReferences > 0
        ? [
            {
              type: "node.input" as const,
              ...at,
              port: "references" as const,
              inputs: cast.slice(0, able.maxReferences),
            },
          ]
        : []),
    );
    if (saved && video !== step) void session.run({ type: "view", campaignId: c.id, ...at });
  };
  const release = () => {
    if (video)
      void edit({
        type: "node.input",
        shotId: shot.id,
        nodeId: video.id,
        port: "source",
        inputs: [],
      });
  };

  const tile = (item: StudioCharacter, slot: CastSlot) => {
    const picked = scene.has(item.id);
    const rival = c.characters.some(
      (other) => other.id !== item.id && slot.kinds.includes(other.kind) && scene.has(other.id),
    );
    const trying = !picked && also.includes(item.id);
    const views = sheetViews(item.kind);
    const known = item.references.filter((ref) => ref.approval === "approved").length;
    return (
      <Tile
        key={item.id}
        name={item.name}
        drag={item.id}
        picked={picked}
        disabled={locked}
        onClick={() => {
          if (trying) change({ also: also.filter((id) => id !== item.id) });
          void scene.toggle(item);
        }}
        note={
          trying
            ? gt`Extra`
            : known >= views.length
              ? gt`Full sheet`
              : known > 1
                ? gt`${{ count: known }} views`
                : gt`1 view`
        }
        corner={
          <>
            <span className="absolute -end-1.5 -top-1.5 rounded-full bg-background opacity-0 shadow-sm group-focus-within/tile:opacity-100 group-hover/tile:opacity-100">
              <IconAction
                label={gt`Open the sheet of ${{ name: item.name }}`}
                size="icon-xs-pill"
                variant="outline"
                onClick={() => {
                  // Focus comes back here when the sheet closes. On this button it would show its
                  // tooltip again, over the tiles beside it.
                  document.activeElement
                    ?.closest("[data-cast-tile]")
                    ?.querySelector("button")
                    ?.focus();
                  openSheet(item.id);
                }}
              >
                <LayersIcon />
              </IconAction>
            </span>
            {rival && !picked ? (
              <span
                className={cn(
                  "absolute -end-1.5 -bottom-1.5 rounded-full bg-background shadow-sm",
                  !trying &&
                    "opacity-0 group-focus-within/tile:opacity-100 group-hover/tile:opacity-100",
                )}
              >
                <IconAction
                  label={
                    trying
                      ? gt`Stop trying ${{ name: item.name }}`
                      : gt`Also make a version with ${{ name: item.name }}`
                  }
                  size="icon-xs-pill"
                  variant={trying ? "send" : "outline"}
                  pressed={trying}
                  disabled={shot.locked}
                  onClick={() =>
                    change({
                      also: trying ? also.filter((id) => id !== item.id) : [...also, item.id],
                    })
                  }
                >
                  {trying ? <CheckIcon /> : <CopyPlusIcon />}
                </IconAction>
              </span>
            ) : null}
          </>
        }
      >
        <Frame
          environmentId={environmentId}
          asset={c.assets.find((asset) => asset.id === item.primaryAssetId)}
          thumbnail
        />
      </Tile>
    );
  };
  return (
    <section aria-label={gt`Cast`} className="shrink-0 border-b">
      <div className="flex items-start gap-4 overflow-x-auto px-4 pt-3 pb-2.5 [scrollbar-width:none]">
        {slots
          .toSorted((a, b) => Number(b.id === "person") - Number(a.id === "person"))
          .map((slot) => (
            <div key={slot.id} role="group" aria-label={slot.name} className="flex gap-2">
              {c.characters
                .filter((item) => slot.kinds.includes(item.kind))
                .map((item) => tile(item, slot))}
              {slot.id === "person" && !c.characters.some((item) => slot.kinds.includes(item.kind))
                ? CREATORS.map((creator) => (
                    <Tile
                      key={creator.id}
                      name={creator.name}
                      note={heightText(creator.size, true)}
                      picked={false}
                      disabled={locked || arriving !== null}
                      onClick={() => void cast(creator)}
                    >
                      {arriving === creator.id ? (
                        <span className="grid size-full place-items-center">
                          <Activity />
                        </span>
                      ) : (
                        <img
                          src={creatorPicture(creator)}
                          alt=""
                          draggable={false}
                          className="size-full object-cover"
                        />
                      )}
                    </Tile>
                  ))
                : null}
              <Add label={slot.make} disabled={locked} onClick={() => make(slot)} />
            </div>
          ))}
        <div role="group" aria-label={gt`Movement`} className="flex gap-2">
          {followed ? (
            <Tile
              name={gt`Moves like this`}
              picked
              disabled={locked}
              onClick={() => chooseClip(true)}
              corner={
                <span className="absolute -end-1.5 -top-1.5 rounded-full bg-background shadow-sm">
                  <IconAction
                    label={gt`Stop following this clip`}
                    size="icon-xs-pill"
                    variant="outline"
                    disabled={locked}
                    onClick={release}
                  >
                    <XIcon />
                  </IconAction>
                </span>
              }
            >
              <Frame environmentId={environmentId} asset={followed} thumbnail />
            </Tile>
          ) : null}
          <Popover open={choosing} onOpenChange={chooseClip}>
            <PopoverTrigger
              render={
                <button
                  type="button"
                  disabled={locked}
                  className={cn(
                    "group/add grid w-20 shrink-0 cursor-pointer content-start justify-items-center gap-1 text-center text-xs outline-none disabled:cursor-default disabled:opacity-50",
                    followed && "sr-only",
                  )}
                />
              }
            >
              <span className="grid h-20 w-16 place-items-center rounded-xl border border-dashed border-foreground/25 text-muted-foreground group-hover/add:bg-accent group-focus-visible/add:ring-2 group-focus-visible/add:ring-ring group-focus-visible/add:ring-inset">
                <FilmIcon className="size-5" />
              </span>
              <span className="leading-tight text-balance">{gt`Copy a movement`}</span>
            </PopoverTrigger>
            <PopoverPopup width="md" padding="compact" align="end">
              <div className="grid gap-2 p-1 text-sm">
                <p className="text-xs text-muted-foreground">
                  {gt`Pick a clip. Your cast and product take the place of what is in it, and its movement, camera and timing stay.`}
                </p>
                {clips.length > 0 ? (
                  <div className="grid max-h-64 grid-cols-4 gap-2 overflow-auto">
                    {clips.map((clip) => (
                      <PictureButton
                        key={clip.id}
                        label={clip.name}
                        picked={clip.id === source}
                        onClick={() => void follow(clip)}
                        className="aspect-[3/4]"
                      >
                        <Frame environmentId={environmentId} asset={clip} thumbnail />
                      </PictureButton>
                    ))}
                  </div>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  className="justify-self-start"
                  disabled={busy}
                  onClick={() => movie.current?.click()}
                >
                  <ImagePlusIcon />
                  {gt`Add a clip from this computer`}
                </Button>
              </div>
            </PopoverPopup>
          </Popover>
          <input
            ref={movie}
            type="file"
            hidden
            accept={MOVIES}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              void session.upload(file).then((saved) => {
                if (saved?.id) void follow({ id: saved.id });
              });
            }}
          />
        </div>
      </div>
      {clipless ? (
        <p role="alert" className="flex items-center gap-2 px-4 pb-2 text-xs">
          <PersonStandingIcon className="size-4 shrink-0" />
          {gt`None of your connected models can follow a clip. Connect an account that offers one, such as Genjutsu on Higgsfield.`}
          <Button size="xs" variant="outline" onClick={() => connect("make")}>
            {gt`Connect an account`}
          </Button>
          <IconAction label={gt`Dismiss`} size="icon-xs" onClick={() => warn(null)}>
            <XIcon />
          </IconAction>
        </p>
      ) : null}
      {who ? <CastSheet session={session} who={who} close={() => openSheet(null)} /> : null}
      {making ? (
        <MakeCast session={session} slot={making} close={() => make(null)} added={finish} />
      ) : null}
    </section>
  );
}
