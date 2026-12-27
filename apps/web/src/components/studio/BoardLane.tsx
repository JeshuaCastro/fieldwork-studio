import { useDraggable, useDroppable } from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { CheckIcon, FilmIcon, LockIcon, PlusIcon } from "lucide-react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { cn } from "../../lib/utils";
import { DraftInput } from "../ui/draft-input";
import { clock, lengthOf, type BoardClip, type BoardRow } from "./boardClips";
import { Length } from "./StudioBoard";
import { Frame, MediaThumb } from "./StudioMedia";
import { useFileDrop } from "./useFileDrop";
import type { Session } from "./useStudio";
import styles from "./studio.module.css";

export function FramePicture({
  environmentId,
  clip,
}: {
  environmentId: EnvironmentId;
  clip: BoardClip;
}) {
  const gt = useGT();
  const { media } = clip;
  if (!media)
    return (
      <span className="flex size-full flex-col justify-end gap-1 border bg-card p-2.5 text-start [container-type:size] rounded-[inherit]">
        <span className="text-xs font-medium text-muted-foreground">{gt`No picture yet`}</span>
        <span dir="auto" className={styles.storyBrief}>
          {clip.text || clip.line || clip.name}
        </span>
      </span>
    );
  return media.asset ? (
    <Frame environmentId={environmentId} asset={media.asset} thumbnail />
  ) : (
    <MediaThumb environmentId={environmentId} resource={media.resource} kind={media.kind} />
  );
}

interface FrameProps {
  session: Session;
  clip: BoardClip;
  index: number;
  picked: boolean;
  playing: boolean;
  pick: (event: MouseEvent) => void;
}

/** The picture of a frame: click to look at it, drag it anywhere on the board. */
function Picture({
  session,
  clip,
  index,
  picked,
  playing,
  pick,
  over,
  handle,
}: FrameProps & {
  over: boolean;
  handle: Pick<ReturnType<typeof useDraggable>, "setActivatorNodeRef" | "listeners">;
}) {
  const gt = useGT();
  const { format } = session.campaign.draft;
  return (
    <button
      ref={handle.setActivatorNodeRef}
      {...handle.listeners}
      type="button"
      aria-label={gt`Frame ${{ number: index + 1 }}, ${{ name: clip.name }}`}
      aria-pressed={picked}
      onClick={pick}
      style={{ aspectRatio: `${format.width} / ${format.height}` }}
      className={cn(
        "relative block w-full cursor-pointer overflow-hidden rounded-xl bg-muted outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring",
        picked && "after:ring-4 after:ring-inset after:ring-foreground",
        over && "after:bg-foreground/20 after:ring-4 after:ring-inset after:ring-foreground",
      )}
    >
      <FramePicture environmentId={session.environmentId} clip={clip} />
      <span className="absolute start-1.5 top-1.5 flex gap-1 text-2xs font-medium text-white *:grid *:h-5 *:min-w-5 *:place-items-center *:rounded-md *:bg-black/60 *:px-1 [&_svg]:size-3">
        <span className="tabular-nums">{index + 1}</span>
        {clip.media?.kind === "video" ? (
          <span role="img" aria-label={gt`Video`}>
            <FilmIcon />
          </span>
        ) : null}
        {clip.shot?.locked ? (
          <span role="img" aria-label={gt`Locked`}>
            <LockIcon />
          </span>
        ) : null}
      </span>
      {picked ? (
        <span className="absolute end-1.5 top-1.5 grid size-5 place-items-center rounded-full bg-foreground text-background">
          <CheckIcon className="size-3" />
        </span>
      ) : null}
      {playing ? (
        <span className="absolute inset-x-1.5 bottom-1.5 h-1 rounded-full bg-white shadow-sm" />
      ) : null}
    </button>
  );
}

/** A shot on the board, with its words under it. */
function ShotFrame(props: FrameProps) {
  const gt = useGT();
  const { session, clip, index } = props;
  const { shot } = clip;
  const {
    setNodeRef,
    setActivatorNodeRef,
    listeners,
    transform,
    transition,
    isDragging,
    active,
    isOver,
  } = useSortable({ id: clip.id, disabled: session.busy });
  if (!shot) return null;
  const fromChat = active?.data.current?.chat === true;
  const save = (patch: { name?: string; line?: string }) =>
    void session.edit({ type: "shot.update", shotId: shot.id, patch });
  return (
    <li
      ref={setNodeRef}
      // A file from the chat lands on a frame, so the others hold still for it.
      style={fromChat ? undefined : { transform: CSS.Translate.toString(transform), transition }}
      className={cn(styles.frame, "grid content-start gap-0.5", isDragging && "opacity-35")}
    >
      <Picture {...props} over={isOver && fromChat} handle={{ setActivatorNodeRef, listeners }} />
      <span className="flex items-center text-xs font-medium">
        <DraftInput
          unstyled
          size="compact"
          className="min-w-0 flex-1"
          aria-label={gt`Name of frame ${{ number: index + 1 }}`}
          value={shot.name}
          disabled={shot.locked}
          onCommit={(next) => {
            const name = next.trim();
            if (name && name !== shot.name) save({ name });
          }}
        />
        <Length session={session} shot={shot} />
      </span>
      <span className="text-xs text-muted-foreground">
        <DraftInput
          unstyled
          size="compact"
          className="w-full"
          aria-label={gt`Words over ${{ name: shot.name }}`}
          placeholder={gt`Add words`}
          value={shot.line ?? clip.line}
          disabled={shot.locked}
          onCommit={(next) => {
            if (next.trim() !== clip.line) save({ line: next.trim() });
          }}
        />
      </span>
    </li>
  );
}

function ChatFrame(props: FrameProps) {
  const { clip } = props;
  const { setNodeRef, setActivatorNodeRef, listeners, isDragging } = useDraggable({
    id: clip.id,
    data: { chat: true },
  });
  return (
    <li
      ref={setNodeRef}
      className={cn(styles.frame, "grid content-start gap-1", isDragging && "opacity-35")}
    >
      <Picture {...props} over={false} handle={{ setActivatorNodeRef, listeners }} />
      <span dir="auto" className="truncate px-1 text-xs text-muted-foreground">
        {clip.name}
      </span>
    </li>
  );
}

/** One idea as a row of frames. */
export function BoardLane({
  session,
  row,
  onStage,
  at,
  picked,
  pick,
  add,
  drop,
  head,
}: {
  session: Session;
  row: BoardRow;
  onStage: boolean;
  /** The frame the stage is showing, when it is showing this row. */
  at: string | null;
  picked: ReadonlySet<string>;
  pick: (clip: BoardClip, event: MouseEvent) => void;
  add?: () => void;
  drop?: (files: ReadonlyArray<File>) => void;
  head: ReactNode;
}) {
  const gt = useGT();
  const { format } = session.campaign.draft;
  const end = useDroppable({ id: `end:${row.id}`, disabled: row.from === "chat" });
  const files = useFileDrop((dropped) => drop?.(dropped));
  const Item = row.from === "chat" ? ChatFrame : ShotFrame;
  const width =
    format.width > format.height ? "13rem" : format.width === format.height ? "9.5rem" : "7.75rem";
  const frames = row.clips.map((clip, index) => (
    <Item
      key={clip.id}
      session={session}
      clip={clip}
      index={index}
      picked={picked.has(clip.id)}
      playing={at === clip.id}
      pick={(event) => pick(clip, event)}
    />
  ));
  return (
    <section
      aria-label={row.name}
      data-row={row.id}
      {...(drop ? files.handlers : {})}
      className={cn(
        "grid min-w-0 gap-1.5 rounded-2xl border p-2.5 pb-1.5 motion-safe:transition-colors",
        onStage ? "border-foreground/25 bg-card" : "border-transparent bg-muted/40",
        files.over && "border-foreground",
      )}
    >
      <header className="flex min-h-7 min-w-0 items-center gap-1">
        {head}
        <span className="ms-auto shrink-0 ps-1 text-xs text-muted-foreground tabular-nums">
          {row.from === "chat" ? row.clips.length : clock(lengthOf(row.clips))}
        </span>
      </header>
      {row.angle ? (
        <p dir="auto" className="line-clamp-2 px-1.5 text-sm text-muted-foreground">
          {row.angle}
        </p>
      ) : null}
      <ol className={styles.lane} style={{ "--frame-width": width } as CSSProperties}>
        {row.from === "chat" ? (
          frames
        ) : (
          <SortableContext
            items={row.clips.map((clip) => clip.id)}
            strategy={horizontalListSortingStrategy}
          >
            {frames}
          </SortableContext>
        )}
        {add ? (
          <li ref={end.setNodeRef} className={styles.frame}>
            <button
              type="button"
              aria-label={gt`Add a frame to ${{ name: row.name }}`}
              disabled={session.busy}
              onClick={add}
              style={{ aspectRatio: `${format.width} / ${format.height}` }}
              className={cn(
                "grid w-full cursor-pointer place-content-center rounded-xl border border-dashed text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                end.isOver && "border-solid border-foreground bg-accent text-foreground",
              )}
            >
              <PlusIcon className="size-5" />
            </button>
          </li>
        ) : null}
      </ol>
    </section>
  );
}
