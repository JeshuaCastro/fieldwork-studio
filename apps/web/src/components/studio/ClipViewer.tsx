import type { StudioShot } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { Dialog, DialogPopup, DialogTitle } from "../ui/dialog";
import type { Tile } from "./batches";
import { BrandLogo, makerOf } from "./BrandLogo";
import { IconAction } from "./IconAction";
import { Frame, shapeOf } from "./StudioMedia";
import type { ClipResult } from "./clipResults";
import { TileDetails, type ClipActions } from "./TileDetails";
import type { Session } from "./useStudio";

/** How long one frame lasts, from an exact rate such as `30000/1001`. */
const frameOf = (rate: string | null | undefined) => {
  const [frames = 0, seconds = 1] = (rate ?? "").split("/").map(Number);
  return frames > 0 && seconds > 0 ? seconds / frames : 1 / 30;
};
const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${(Math.floor((seconds % 60) * 10) / 10).toFixed(1).padStart(4, "0")}`;

function Screen({
  session,
  tile,
  heard,
  hold,
  toggle,
  moved,
}: {
  session: Session;
  tile: Tile;
  heard: boolean;
  hold: (element: HTMLVideoElement | null) => void;
  toggle: () => void;
  moved: ((element: HTMLVideoElement) => void) | null;
}) {
  const { asset } = tile;
  const state = useAssetUrlState(
    session.environmentId,
    asset ? { _tag: "studio-media", assetId: asset.id } : null,
  );
  if (asset?.kind !== "video" || asset.simulated)
    return <Frame environmentId={session.environmentId} asset={asset ?? undefined} thumbnail />;
  return state._tag === "Success" ? (
    <video
      ref={hold}
      src={state.url}
      autoPlay
      loop={moved !== null}
      playsInline
      muted={!heard}
      aria-label={asset.name}
      className="size-full cursor-pointer object-contain"
      onClick={toggle}
      {...(moved
        ? {
            onTimeUpdate: (event) => moved(event.currentTarget),
            onLoadedMetadata: (event) => moved(event.currentTarget),
          }
        : {})}
    />
  ) : null;
}

/** One clip large, or up to four held to the same moment. */
export function ClipViewer({
  session,
  shot,
  tiles,
  act: actions,
  results,
  step,
  close,
}: {
  session: Session;
  shot: StudioShot;
  tiles: ReadonlyArray<Tile>;
  act: ClipActions;
  results: ReadonlyMap<string, ClipResult>;
  /** Goes to the clip before or after when only one is open. */
  step: (by: 1 | -1) => void;
  close: () => void;
}) {
  const gt = useGT();
  const stage = useRef<HTMLDivElement>(null);
  const players = useRef(new Map<string, HTMLVideoElement>());
  const [playing, setPlaying] = useState(true);
  const [heard, hear] = useState<string | null>(null);
  const [at, setAt] = useState({ time: 0, length: 0 });
  const [one] = tiles;
  const single = tiles.length === 1;
  const movies = tiles.filter((t) => t.asset?.kind === "video" && !t.asset.simulated);
  // The longest one keeps the time. Shorter ones hold their last frame until it starts again.
  const lead = movies.toSorted(
    (a, b) => (b.asset?.durationSeconds ?? 0) - (a.asset?.durationSeconds ?? 0),
  )[0];
  const frame = frameOf(lead?.asset?.frameRate);
  const follow = (from: HTMLVideoElement) => {
    for (const element of players.current.values()) {
      if (element === from || !element.duration) continue;
      const time = Math.min(from.currentTime, element.duration);
      if (Math.abs(element.currentTime - time) < (from.paused ? frame / 2 : 0.08)) continue;
      element.currentTime = time;
      if (!from.paused && time < element.duration) void element.play().catch(() => undefined);
    }
    setAt({ time: from.currentTime, length: from.duration || 0 });
  };
  const speaking = heard ?? (single ? (one?.key ?? null) : null);
  const toggle = () => {
    for (const element of players.current.values())
      if (playing) element.pause();
      else void element.play().catch(() => undefined);
    setPlaying(!playing);
  };
  const seek = (time: number) => {
    for (const element of players.current.values())
      element.currentTime = Math.min(Math.max(0, time), element.duration || 0);
    setAt((now) => ({ ...now, time }));
  };
  const nudge = (by: number) => {
    if (playing) toggle();
    seek(Math.min(at.length, Math.max(0, at.time + by)));
  };
  const label = (tile: Tile) =>
    [tile.cast, tile.text].filter(Boolean).join(" · ") || tile.modelName;
  if (!one) return null;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup
        ref={stage}
        initialFocus={stage}
        className="h-[calc(100dvh-4rem)] max-w-[min(96vw,90rem)]"
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          if (event.target instanceof HTMLInputElement) return;
          const act = {
            " ": toggle,
            k: single ? () => actions.judge(one, "keep") : undefined,
            x: single ? () => actions.judge(one, "cut") : undefined,
            e: single ? () => actions.change(one) : undefined,
            ArrowLeft: single ? () => step(-1) : () => nudge(-frame),
            ArrowRight: single ? () => step(1) : () => nudge(frame),
            ",": () => nudge(-frame),
            ".": () => nudge(frame),
          }[event.key];
          if (!act) return;
          event.preventDefault();
          act();
        }}
      >
        <DialogTitle className="sr-only">
          {single ? label(one) : gt`Compare ${{ count: tiles.length }}`}
        </DialogTitle>
        <div className="flex min-h-0 flex-1 flex-col gap-3 p-4 lg:flex-row">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
            <div
              className="grid min-h-0 flex-1 gap-3"
              style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}
            >
              {tiles.map((tile) => (
                <figure key={tile.key} className="flex min-h-0 min-w-0 flex-col items-center gap-2">
                  <div
                    className="min-h-0 max-w-full flex-1 overflow-hidden rounded-xl bg-black"
                    style={shapeOf(session.campaign, tile.asset ?? undefined)}
                  >
                    <Screen
                      session={session}
                      tile={tile}
                      heard={speaking === tile.key}
                      hold={(element) => {
                        if (element) players.current.set(tile.key, element);
                        else players.current.delete(tile.key);
                      }}
                      toggle={toggle}
                      moved={tile === lead ? follow : null}
                    />
                  </div>
                  {single ? null : (
                    <figcaption className="grid w-full max-w-72 gap-1 text-xs">
                      <span className="line-clamp-2 min-h-8 text-sm leading-4" dir="auto">
                        {[tile.cast, tile.text].filter(Boolean).join(" · ")}
                      </span>
                      <span className="flex items-center gap-1 text-muted-foreground">
                        <BrandLogo brand={makerOf(tile.modelName)} className="size-3.5" />
                        <span className="min-w-0 flex-1 truncate">{tile.modelName}</span>
                        <IconAction
                          label={gt`Listen to this one`}
                          size="icon-xs"
                          pressed={speaking === tile.key}
                          onClick={() => hear(speaking === tile.key ? "" : tile.key)}
                        >
                          {speaking === tile.key ? <Volume2Icon /> : <VolumeXIcon />}
                        </IconAction>
                        <IconAction
                          label={gt`Keep`}
                          size="icon-xs"
                          pressed={tile.kept}
                          disabled={session.busy || shot.locked}
                          onClick={() => actions.judge(tile, "keep")}
                        >
                          <CheckIcon />
                        </IconAction>
                        <IconAction
                          label={gt`Skip`}
                          size="icon-xs"
                          pressed={tile.cut}
                          disabled={session.busy || shot.locked}
                          onClick={() => actions.judge(tile, "cut")}
                        >
                          <XIcon />
                        </IconAction>
                      </span>
                    </figcaption>
                  )}
                </figure>
              ))}
            </div>
            <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
              {single ? (
                <IconAction label={gt`Previous`} onClick={() => step(-1)}>
                  <ChevronLeftIcon />
                </IconAction>
              ) : null}
              {movies.length ? (
                <>
                  <IconAction label={playing ? gt`Pause` : gt`Play`} onClick={toggle}>
                    {playing ? <PauseIcon /> : <PlayIcon />}
                  </IconAction>
                  <span>{clock(at.time)}</span>
                  <input
                    type="range"
                    min={0}
                    max={at.length || 1}
                    step={frame}
                    value={at.time}
                    aria-label={gt`Position`}
                    className="h-1 min-w-0 flex-1 cursor-pointer accent-foreground"
                    onChange={(event) => seek(Number(event.target.value))}
                  />
                  <span>{clock(at.length)}</span>
                  {single ? (
                    <IconAction
                      label={speaking ? gt`Mute` : gt`Unmute`}
                      onClick={() => hear(speaking ? "" : one.key)}
                    >
                      {speaking ? <Volume2Icon /> : <VolumeXIcon />}
                    </IconAction>
                  ) : null}
                </>
              ) : (
                <span className="flex-1" />
              )}
              {single ? (
                <IconAction label={gt`Next`} onClick={() => step(1)}>
                  <ChevronRightIcon />
                </IconAction>
              ) : null}
            </div>
          </div>
          {single ? (
            <aside className="shrink-0 overflow-y-auto pt-8 max-lg:max-h-48 lg:w-72">
              <TileDetails
                session={session}
                shot={shot}
                tile={one}
                act={actions}
                result={one.asset ? results.get(one.asset.id) : undefined}
                leave={close}
              />
            </aside>
          ) : null}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
