import styles from "./studio.module.css";
import { resolveInput } from "@t3tools/shared/studio/graph";
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, rectSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { StudioShot } from "@t3tools/contracts";
import { clipsOf } from "@t3tools/shared/studio/versions";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CircleCheckIcon,
  CopyIcon,
  EllipsisIcon,
  LockIcon,
  Maximize2Icon,
  MessageCircleWarningIcon,
  MicIcon,
  MicOffIcon,
  MusicIcon,
  PlusIcon,
  Trash2Icon,
  UnlockIcon,
  XIcon,
} from "lucide-react";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { selectedScene } from "@t3tools/shared/studio/ugc";
import { SceneFrame } from "./SceneDirection";
import { IconAction } from "./IconAction";
import { Frame, shapeOf } from "./StudioMedia";
import type { FocusShot } from "./studioFlow";
import type { Session } from "./useStudio";

/** Seconds, the way people say them. */
const seconds = (frames: number, fps: number) => String(Number((frames / fps).toFixed(2)));

export function Length({ session, shot }: { session: Session; shot: StudioShot }) {
  const gt = useGT();
  const { fps } = session.campaign.draft.format;
  const field = (key: "durationFrames" | "sourceInFrame", label: string, least: number) => (
    <label className="flex items-center justify-between gap-3">
      {label}
      <span className="w-20">
        <DraftInput
          type="number"
          size="sm"
          min={0}
          step={0.1}
          value={seconds(shot[key], fps)}
          onCommit={(next) => {
            const frames = Math.max(least, Math.round(Number(next) * fps));
            if (Number.isFinite(frames) && frames !== shot[key])
              void session.edit({
                type: "shot.update",
                shotId: shot.id,
                patch: { [key]: frames },
              });
          }}
        />
      </span>
    </label>
  );
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={shot.locked}
            aria-label={gt`Length of ${{ name: shot.name }}`}
          >
            <span className="tabular-nums">{seconds(shot.durationFrames, fps)}s</span>
          </Button>
        }
      />
      <PopoverPopup padding="compact" align="end">
        <div className="grid gap-1.5 text-sm">
          {field("durationFrames", gt`Seconds`, 1)}
          {field("sourceInFrame", gt`Starts at`, 0)}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

function ShotMenu({ session, shot, index }: { session: Session; shot: StudioShot; index: number }) {
  const gt = useGT();
  const { edit, busy, campaign: c } = session;
  const shotId = shot.id;
  const fixed = busy || shot.locked;
  const judge = (approval: StudioShot["approval"]) =>
    void edit({
      type: "shot.update",
      shotId,
      patch: { approval: shot.approval === approval ? "none" : approval },
    });
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="media-close"
            aria-label={gt`More for ${{ name: shot.name }}`}
          >
            <EllipsisIcon />
          </Button>
        }
      />
      <MenuPopup align="end">
        <MenuItem disabled={fixed} onClick={() => judge("approved")}>
          <CircleCheckIcon />
          {shot.approval === "approved" ? gt`Remove approval` : gt`Approve`}
        </MenuItem>
        <MenuItem disabled={fixed} onClick={() => judge("changes")}>
          <MessageCircleWarningIcon />
          {shot.approval === "changes" ? gt`Clear changes` : gt`Needs changes`}
        </MenuItem>
        <MenuItem
          disabled={busy}
          onClick={() => void edit({ type: "shot.lock", shotId, locked: !shot.locked })}
        >
          {shot.locked ? <UnlockIcon /> : <LockIcon />}
          {shot.locked ? gt`Unlock` : gt`Lock`}
        </MenuItem>
        <MenuItem
          disabled={fixed || index === 0}
          onClick={() => void edit({ type: "shot.move", shotId, index: index - 1 })}
        >
          <ArrowLeftIcon />
          {gt`Move earlier`}
        </MenuItem>
        <MenuItem
          disabled={fixed || index === c.draft.shots.length - 1}
          onClick={() => void edit({ type: "shot.move", shotId, index: index + 1 })}
        >
          <ArrowRightIcon />
          {gt`Move later`}
        </MenuItem>
        <MenuItem
          disabled={busy}
          onClick={() => void edit({ type: "shot.duplicate", shotId, newShotId: randomUUID() })}
        >
          <CopyIcon />
          {gt`Duplicate`}
        </MenuItem>
        {shot.voiceAssetId ? (
          <MenuItem
            disabled={fixed}
            onClick={() =>
              void edit({ type: "shot.update", shotId, patch: { voiceAssetId: null } })
            }
          >
            <MicOffIcon />
            {gt`Remove voice`}
          </MenuItem>
        ) : null}
        <MenuItem
          variant="destructive"
          disabled={fixed}
          onClick={() => void edit({ type: "shot.remove", shotId })}
        >
          <Trash2Icon />
          {gt`Remove`}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function ShotCard({
  session,
  shot,
  index,
  assetId,
  focus,
  open,
}: {
  session: Session;
  shot: StudioShot;
  index: number;
  assetId: string | null;
  focus: FocusShot;
  open: () => void;
}) {
  const gt = useGT();
  const { campaign: c, environmentId, edit, busy } = session;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The campaign client is the brand record that owns the media.
  const { client: brand } = c;
  const image = shot.nodes.find((n) => n.kind === "image");
  const brief =
    image?.prompt.trim() ||
    shot.nodes.find((n) => n.kind === "video")?.prompt.trim() ||
    shot.description.trim();
  const ref = image?.references[0];
  const fallback = assetId === null && ref ? resolveInput(shot, ref, c) : null;
  const photo = fallback?.ok ? c.assets.find((a) => a.id === fallback.assetId) : undefined;
  const { listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: shot.id, disabled: busy || shot.locked });
  return (
    <article
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={isDragging ? "relative z-10 min-w-0 opacity-80" : "relative min-w-0"}
    >
      <button
        ref={setActivatorNodeRef}
        {...listeners}
        type="button"
        aria-label={gt`Open ${{ name: shot.name }}`}
        onClick={open}
        style={shapeOf(c)}
        className="block w-full cursor-pointer relative overflow-hidden rounded-xl bg-muted outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
      >
        {assetId === null && selectedScene(shot) ? (
          <SceneFrame session={session} shot={shot} />
        ) : assetId === null && !photo && !brand.demo && brief ? (
          <span className="absolute inset-0 flex flex-col justify-end gap-1 rounded-xl border bg-card px-3 pt-10 pb-3 text-start [container-type:size]">
            <span className="text-xs font-medium text-muted-foreground">
              {brief === shot.description.trim()
                ? gt`No picture yet`
                : image?.prompt.trim()
                  ? gt`First frame`
                  : gt`Clip`}
            </span>
            <span dir="auto" className={styles.storyBrief}>
              {brief}
            </span>
          </span>
        ) : (
          <Frame
            environmentId={environmentId}
            asset={c.assets.find((a) => a.id === assetId) ?? photo}
            sample={brand.demo ? index : undefined}
            thumbnail
          />
        )}
        {photo && !selectedScene(shot) ? (
          <span className="absolute start-2 bottom-2 rounded-md bg-black/60 px-2 py-1 text-xs text-white">{gt`Reference`}</span>
        ) : null}
      </button>
      <span className="pointer-events-none absolute start-2 top-2 flex gap-1 text-white *:rounded-full *:bg-black/60 *:p-1 [&_svg]:size-3.5">
        {shot.locked ? (
          <span role="img" aria-label={gt`Locked`}>
            <LockIcon />
          </span>
        ) : null}
        {shot.approval === "approved" ? (
          <span role="img" aria-label={gt`Approved`}>
            <CircleCheckIcon />
          </span>
        ) : shot.approval === "changes" ? (
          <span role="img" aria-label={gt`Needs changes`}>
            <MessageCircleWarningIcon />
          </span>
        ) : null}
        {shot.voiceAssetId ? (
          <span role="img" aria-label={gt`Has a voice`}>
            <MicIcon />
          </span>
        ) : null}
      </span>
      <span className="absolute end-2 top-2 flex gap-1">
        {shot.nodes.length ? (
          <IconAction
            variant="media-close"
            size="icon-xs"
            label={gt`Focus ${{ name: shot.name }}`}
            onClick={() => focus(shot)}
          >
            <Maximize2Icon />
          </IconAction>
        ) : null}
        <ShotMenu session={session} shot={shot} index={index} />
      </span>
      <div className="mt-1 flex items-center gap-1 text-xs">
        <DraftInput
          unstyled
          className="min-w-0 flex-1"
          aria-label={gt`Name of shot ${{ number: index + 1 }}`}
          value={shot.name}
          disabled={shot.locked}
          onCommit={(next) => {
            const name = next.trim();
            if (name && name !== shot.name)
              void edit({ type: "shot.update", shotId: shot.id, patch: { name } });
          }}
        />
        <Length session={session} shot={shot} />
      </div>
      {selectedScene(shot)?.line ? (
        <p className="line-clamp-3 px-1.5 text-sm text-muted-foreground">
          {selectedScene(shot)?.line}
        </p>
      ) : null}
      {shot.description && brief !== shot.description.trim() ? (
        <p dir="auto" className="line-clamp-3 px-3 text-sm text-muted-foreground">
          {shot.description}
        </p>
      ) : null}
    </article>
  );
}

/** The shots in order, as large pictures. Drag to reorder, tap to open. */
export function StudioBoard({
  session,
  open,
  focus,
}: {
  session: Session;
  open: FocusShot;
  focus: FocusShot;
}) {
  const gt = useGT();
  const { campaign: c, edit, busy } = session;
  const { shots, format } = c.draft;
  const music = c.assets.find((asset) => asset.id === c.draft.audioAssetId);
  const clips = clipsOf(c.draft, c);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const drop = ({ active, over }: DragEndEvent) => {
    const index = shots.findIndex((s) => s.id === over?.id);
    if (over && index !== -1 && active.id !== over.id)
      void edit({ type: "shot.move", shotId: String(active.id), index });
  };
  return (
    <div className="grid min-w-0 gap-3">
      <div
        className={
          format.width > format.height
            ? "grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-3"
            : "grid grid-cols-[repeat(auto-fill,minmax(min(45%,9rem),1fr))] gap-3"
        }
      >
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drop}>
          <SortableContext items={shots.map((s) => s.id)} strategy={rectSortingStrategy}>
            {shots.map((shot, index) => (
              <ShotCard
                key={shot.id}
                session={session}
                shot={shot}
                index={index}
                focus={focus}
                assetId={clips[index]?.assetId ?? null}
                open={() => open(shot)}
              />
            ))}
          </SortableContext>
        </DndContext>
        <button
          type="button"
          aria-label={gt`Add a shot`}
          disabled={busy}
          style={shapeOf(c)}
          onClick={() =>
            void edit({
              type: "shot.add",
              shotId: randomUUID(),
              name: gt`Shot ${{ number: shots.length + 1 }}`,
            })
          }
          className="grid w-full cursor-pointer place-content-center rounded-xl border border-dashed text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <PlusIcon className="size-6" />
        </button>
      </div>
      {music ? (
        <div className="flex items-center gap-2 text-sm">
          <MusicIcon className="size-4 text-muted-foreground" aria-label={gt`Music`} />
          <span className="w-80 max-w-full">
            <Frame environmentId={session.environmentId} asset={music} />
          </span>
          <IconAction
            label={gt`Remove music`}
            disabled={busy}
            onClick={() => void edit({ type: "campaign.update", patch: { audioAssetId: null } })}
          >
            <XIcon />
          </IconAction>
        </div>
      ) : null}
    </div>
  );
}
