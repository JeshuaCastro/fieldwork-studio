import type { EnvironmentId, StudioFormat } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  PauseIcon,
  PlayIcon,
  SkipBackIcon,
  SkipForwardIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { clock, frameAt, lengthOf, startOf, type BoardClip, type BoardRow } from "./boardClips";
import { IconAction } from "./IconAction";
import { Frame, MediaPending } from "./StudioMedia";
import styles from "./studio.module.css";

/** Keeps one player on the stage's time. It is told again at every cut, pause and jump. */
function useInStep<Player extends HTMLMediaElement>(
  playing: boolean,
  seconds: number,
  moment: number,
) {
  const ref = useRef<Player>(null);
  const jumped = useRef(moment);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the browser's player is an external clock
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const jump = jumped.current !== moment;
    jumped.current = moment;
    const start = () => {
      // Between jumps a small drift is less noticeable than the seek that would fix it.
      if (jump || Math.abs(node.currentTime - seconds) > 0.12) node.currentTime = seconds;
      if (playing) void node.play().catch(() => undefined);
      else node.pause();
    };
    if (node.readyState >= 1) start();
    else node.addEventListener("loadedmetadata", start, { once: true });
    return () => node.removeEventListener("loadedmetadata", start);
  }, [playing, seconds, moment]);
  return ref;
}

function Sound({
  environmentId,
  assetId,
  at,
  playing,
  moment,
  quiet,
}: {
  environmentId: EnvironmentId;
  assetId: string;
  at: number;
  playing: boolean;
  moment: number;
  quiet: boolean;
}) {
  const state = useAssetUrlState(environmentId, { _tag: "studio-media", assetId });
  const ref = useInStep<HTMLAudioElement>(playing, at, moment);
  return state._tag === "Success" ? <audio ref={ref} src={state.url} muted={quiet} /> : null;
}

function Shown({
  environmentId,
  clip,
  offset,
  current,
  playing,
  moment,
  quiet,
}: {
  environmentId: EnvironmentId;
  clip: BoardClip;
  offset: number;
  current: boolean;
  playing: boolean;
  moment: number;
  quiet: boolean;
}) {
  const { media } = clip;
  const state = useAssetUrlState(environmentId, media?.resource ?? null);
  const ref = useInStep<HTMLVideoElement>(
    playing && current,
    clip.from + (current ? offset : 0),
    moment,
  );
  const place = cn("absolute inset-0 size-full", current ? "" : "invisible");
  if (!media)
    return (
      <div className={cn(place, styles.words)}>
        <p dir="auto">{clip.line || clip.name}</p>
        {clip.text && clip.text !== clip.line ? <small dir="auto">{clip.text}</small> : null}
      </div>
    );
  if (media.asset?.simulated)
    return (
      <div className={place}>
        <Frame environmentId={environmentId} asset={media.asset} thumbnail />
      </div>
    );
  if (state._tag !== "Success")
    return (
      <div className={place}>
        <MediaPending failed={state._tag === "Failure"} />
      </div>
    );
  return media.kind === "video" ? (
    <video
      ref={ref}
      src={state.url}
      playsInline
      preload="auto"
      muted={quiet || !current}
      className={cn(place, "object-cover")}
    />
  ) : (
    <img
      src={state.url}
      alt={clip.name}
      className={cn(place, "object-cover", styles.still)}
      style={{ animationDuration: `${Math.max(1, clip.seconds)}s` }}
      data-moving={current && playing ? "" : undefined}
    />
  );
}

/** A row as it would play: stills held for their length, clips running, words on top. */
function Screen({
  environmentId,
  row,
  format,
  at,
  playing,
  moment,
  quiet,
  music,
  toggle,
}: {
  environmentId: EnvironmentId;
  row: BoardRow;
  format: StudioFormat;
  at: number;
  playing: boolean;
  moment: number;
  quiet: boolean;
  music: string | null;
  toggle: () => void;
}) {
  const gt = useGT();
  const { index, offset } = frameAt(row.clips, at);
  const clip = row.clips[index];
  return (
    <div
      className={cn(styles.screen, "relative overflow-hidden rounded-2xl bg-muted")}
      style={{ aspectRatio: `${format.width} / ${format.height}` }}
    >
      {row.clips.slice(index < 0 ? 0 : index, index + 2).map((item) => (
        <Shown
          key={item.id}
          environmentId={environmentId}
          clip={item}
          current={item === clip}
          offset={offset}
          playing={playing}
          moment={moment}
          quiet={quiet}
        />
      ))}
      {clip?.media && clip.line ? (
        <p dir="auto" className={styles.caption}>
          {clip.line}
        </p>
      ) : null}
      {clip?.voice ? (
        <Sound
          key={clip.id}
          environmentId={environmentId}
          assetId={clip.voice}
          at={offset}
          playing={playing}
          moment={moment}
          quiet={quiet}
        />
      ) : null}
      {music ? (
        <Sound
          environmentId={environmentId}
          assetId={music}
          at={at}
          playing={playing}
          moment={moment}
          quiet={quiet}
        />
      ) : null}
      <button
        type="button"
        aria-label={playing ? gt`Pause` : gt`Play ${{ name: row.name }}`}
        onClick={toggle}
        className={cn(
          "group/play absolute inset-0 grid cursor-pointer rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          clip?.media ? "place-items-center" : "place-items-end p-3",
        )}
      >
        {playing ? null : (
          <span
            className={cn(
              "grid place-items-center rounded-full bg-black/60 text-white shadow-lg motion-safe:transition-transform group-hover/play:scale-105",
              clip?.media ? "size-14" : "size-9",
            )}
          >
            <PlayIcon
              className={cn("translate-x-px fill-current", clip?.media ? "size-6" : "size-4")}
            />
          </span>
        )}
      </button>
    </div>
  );
}

function Timeline({ row, at, jump }: { row: BoardRow; at: number; jump: (at: number) => void }) {
  const gt = useGT();
  const { index } = frameAt(row.clips, at);
  return (
    <div className="flex h-6 w-full items-center gap-0.5" role="group" aria-label={gt`Frames`}>
      {row.clips.map((clip, position) => (
        <button
          key={clip.id}
          type="button"
          aria-label={gt`Go to ${{ name: clip.name }}`}
          aria-current={position === index ? "true" : undefined}
          onClick={() => jump(startOf(row.clips, clip.id))}
          style={{ flexGrow: clip.seconds }}
          className="group/bit flex h-full min-w-1 basis-0 cursor-pointer items-center rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span
            className={cn(
              "relative h-1 w-full overflow-hidden rounded-full bg-foreground/15 group-hover/bit:h-1.5",
              position < index && "bg-foreground/70",
            )}
          >
            {position === index ? (
              <span
                data-progress
                className="absolute inset-0 origin-left bg-foreground/70 rtl:origin-right"
              />
            ) : null}
          </span>
        </button>
      ))}
    </div>
  );
}

export interface Cue {
  /** Where the stage was last told to be. Playing runs on from here. */
  readonly at: number;
  readonly playing: boolean;
}

/** One idea, or two in step, playing. */
export function BoardStage({
  environmentId,
  rows,
  format,
  music,
  cue,
  setCue,
  closeSecond,
  actions,
}: {
  environmentId: EnvironmentId;
  rows: readonly [BoardRow] | readonly [BoardRow, BoardRow];
  format: StudioFormat;
  music: string | null;
  cue: Cue;
  setCue: (cue: Cue) => void;
  closeSecond: () => void;
  actions: (row: BoardRow) => React.ReactNode;
}) {
  const gt = useGT();
  const [quiet, setQuiet] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const now = useRef(cue.at);
  const told = useRef(cue);
  const [moment, setMoment] = useState(0);
  const total = Math.max(...rows.map((row) => lengthOf(row.clips)));
  const first = rows[0];
  const { index } = frameAt(first.clips, cue.at);
  const go = (next: Cue) => {
    setMoment((value) => value + 1);
    setCue(next);
  };
  const toggle = () =>
    go({
      at: cue.playing ? now.current : cue.at >= total - 0.05 ? 0 : cue.at,
      playing: !cue.playing,
    });
  const step = (by: number) => {
    const next = first.clips[Math.max(0, Math.min(first.clips.length - 1, index + by))];
    if (next) go({ at: startOf(first.clips, next.id), playing: cue.playing });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- playback follows the display's clock and only renders at a cut
  useEffect(() => {
    // Anything else on the board can change while this plays, and that is no reason to jump back.
    if (told.current !== cue) now.current = cue.at;
    told.current = cue;
    const paint = () => {
      const bars = root.current?.querySelectorAll<HTMLElement>("[data-progress]") ?? [];
      for (const [position, bar] of [...bars].entries()) {
        const clips = rows[position]?.clips ?? [];
        const frame = frameAt(clips, now.current);
        const length = clips[frame.index]?.seconds ?? 1;
        bar.style.scale = `${Math.min(1, frame.offset / length)} 1`;
      }
      const label = root.current?.querySelector("[data-clock]");
      if (label) label.textContent = clock(Math.min(now.current, total));
    };
    paint();
    if (!cue.playing) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(time) {
      now.current += Math.max(0, time - last) / 1000;
      last = time;
      if (now.current >= total) return setCue({ at: total, playing: false });
      if (
        rows.some(
          (row) => frameAt(row.clips, now.current).index !== frameAt(row.clips, cue.at).index,
        )
      )
        return setCue({ at: now.current, playing: true });
      paint();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [cue, rows, total, setCue]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- space and the arrows drive the stage from anywhere on the board
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          "input, textarea, select, [contenteditable], [role=textbox], [role=dialog], [role=menu], [data-studio-chat]",
        )
      )
        return;
      if (event.key === " ") {
        event.preventDefault();
        toggle();
      } else if (event.key === "ArrowRight") step(1);
      else if (event.key === "ArrowLeft") step(-1);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });

  return (
    <section
      ref={root}
      aria-label={gt`Stage`}
      data-wide={format.width > format.height ? "" : undefined}
      data-two={rows.length > 1 ? "" : undefined}
      className={styles.boardStage}
    >
      <div className={styles.screens}>
        {rows.map((row, position) => (
          <div key={row.id} className="grid min-w-0 grid-cols-1 content-start gap-1.5">
            <div className="flex min-h-7 items-center gap-1">
              <h2 dir="auto" className="min-w-0 flex-1 truncate text-sm font-semibold">
                {row.name}
              </h2>
              {position === 1 ? (
                <IconAction label={gt`Stop comparing`} size="icon-xs" onClick={closeSecond}>
                  <XIcon />
                </IconAction>
              ) : null}
            </div>
            <Screen
              environmentId={environmentId}
              row={row}
              format={format}
              at={cue.at}
              playing={cue.playing}
              moment={moment}
              quiet={quiet || position === 1}
              music={row.from === "direction" && position === 0 ? music : null}
              toggle={toggle}
            />
            <Timeline row={row} at={cue.at} jump={(at) => go({ at, playing: cue.playing })} />
            <div className="grid pt-1">{actions(row)}</div>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-0.5">
        <IconAction label={gt`Previous frame`} onClick={() => step(-1)}>
          <SkipBackIcon />
        </IconAction>
        <Button
          size="icon-sm-pill"
          variant="send"
          aria-label={cue.playing ? gt`Pause` : gt`Play`}
          onClick={toggle}
        >
          {cue.playing ? <PauseIcon /> : <PlayIcon />}
        </Button>
        <IconAction label={gt`Next frame`} onClick={() => step(1)}>
          <SkipForwardIcon />
        </IconAction>
        <span className="ms-1 whitespace-nowrap text-xs text-muted-foreground tabular-nums">
          <span data-clock>{clock(cue.at)}</span> / {clock(total)}
        </span>
        <span className="ms-auto flex items-center gap-1">
          <IconAction
            label={quiet ? gt`Turn sound on` : gt`Turn sound off`}
            onClick={() => setQuiet(!quiet)}
          >
            {quiet ? <VolumeXIcon /> : <Volume2Icon />}
          </IconAction>
        </span>
      </div>
    </section>
  );
}
