import { scanKey } from "@t3tools/client-runtime/studio-edit";
import { assetFrames } from "@t3tools/shared/studio/timeline";
import { timecode } from "@t3tools/shared/studio/interchange";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CopyPlusIcon,
  ScissorsIcon,
  Trash2Icon,
  ZoomInIcon,
  ZoomOutIcon,
  CaptionsIcon,
  FilmIcon,
  TypeIcon,
  AudioLinesIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { IconAction } from "./IconAction";
import { MediaThumb } from "./StudioMedia";
import type { CutEditor } from "./useCutEditor";

function Wave({ samples }: { samples: readonly number[] }) {
  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${samples.length} 2`}
      preserveAspectRatio="none"
      className="absolute inset-x-0 bottom-0 h-3 w-full opacity-50"
    >
      <path
        d={samples.map((n, i) => `M${i + 0.5} ${1 - n}v${n * 2}`).join("")}
        stroke="currentColor"
        strokeWidth={0.8}
      />
    </svg>
  );
}

function Edge({
  edit,
  left,
  trackWidth,
}: {
  edit: CutEditor;
  left: boolean;
  trackWidth: () => number;
}) {
  const [drag, setDrag] = useState<{ x: number; delta: number } | null>(null);
  const { clip, fps, asset, length } = edit;
  if (!clip || !asset || edit.locked || (left && asset.kind === "image")) return null;
  const first = clip.sourceInFrame;
  const last = first + clip.durationFrames;
  const shift = (x: number) => {
    if (!drag) return 0;
    const requested = Math.round(((x - drag.x) * length) / Math.max(1, trackWidth()));
    return left
      ? Math.min(clip.durationFrames - 1, Math.max(-first, requested))
      : Math.min(assetFrames(asset, fps) - last, Math.max(1 - clip.durationFrames, requested));
  };
  return (
    <div
      aria-hidden
      className={`absolute inset-y-0 z-20 flex w-2 cursor-ew-resize touch-none items-center justify-center rounded-sm bg-foreground/10 hover:bg-foreground/25 ${left ? "left-0" : "right-0"}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        edit.play(false);
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag({ x: e.clientX, delta: 0 });
      }}
      onPointerMove={(e) => {
        if (drag) setDrag({ ...drag, delta: shift(e.clientX) });
      }}
      onPointerCancel={() => setDrag(null)}
      onPointerUp={(e) => {
        const delta = shift(e.clientX);
        setDrag(null);
        if (delta) edit.trim(left ? first + delta : first, left ? last : last + delta);
      }}
    >
      <span className="h-4 w-px bg-current" />
      {drag ? (
        <span
          className={`pointer-events-none absolute -top-5 rounded-sm bg-foreground px-1 font-mono text-2xs whitespace-nowrap text-background ${left ? "left-0" : "right-0"}`}
        >
          {timecode(clip.durationFrames + (left ? -drag.delta : drag.delta), fps)}
        </span>
      ) : null}
    </div>
  );
}

export function CutTracks({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const {
    current,
    length,
    placed,
    fps,
    frame,
    sequence,
    clip,
    locked,
    session: { campaign: c, environmentId },
  } = edit;
  const [zoom, setZoom] = useState(1);
  const [over, hover] = useState(-1);
  const scroll = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const trackWidth = () => track.current?.clientWidth ?? 0;
  const percent = (at: number) => `${(100 * at) / Math.max(length, 1)}%`;
  const step = [1, 2, 5, 10, 15, 30, 60, 120].find((n) => length / (fps * n * zoom) <= 10) ?? 120;
  const music = c.assets.find((a) => a.id === sequence.audioAssetId);
  const ratio = frame / Math.max(length, 1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the playhead visible when following playback or stepping outside the zoomed viewport.
  useEffect(() => {
    const viewport = scroll.current;
    if (!viewport || !track.current || zoom === 1) return;
    const x = ratio * track.current.clientWidth;
    const start = viewport.scrollLeft;
    if (x < start || x > start + viewport.clientWidth - 3)
      viewport.scrollLeft = Math.max(0, x - viewport.clientWidth * 0.2);
  }, [ratio, zoom]);
  const scrub = (e: { clientX: number }) => {
    const rect = track.current?.getBoundingClientRect();
    if (rect) edit.seek(Math.floor(((e.clientX - rect.left) * length) / rect.width));
  };
  return (
    <div className="shrink-0 border-t text-xs select-none" data-cut-tracks="">
      <div className="flex items-center gap-0.5 overflow-x-auto px-2 py-1.5">
        <IconAction
          label={gt`Split at playhead (S)`}
          disabled={locked || !clip || clip.startFrame === frame}
          onClick={edit.split}
        >
          <ScissorsIcon />
        </IconAction>
        <IconAction
          label={gt`Move clip earlier`}
          disabled={locked || current < 1}
          onClick={() => edit.move(current, current - 1)}
        >
          <ArrowLeftIcon />
        </IconAction>
        <IconAction
          label={gt`Move clip later`}
          disabled={locked || !clip || current === placed.length - 1}
          onClick={() => edit.move(current, current + 1)}
        >
          <ArrowRightIcon />
        </IconAction>
        <IconAction
          label={gt`Duplicate clip`}
          disabled={locked || !clip || placed.length >= 100}
          onClick={edit.duplicate}
        >
          <CopyPlusIcon />
        </IconAction>
        <IconAction label={gt`Remove clip`} disabled={locked || !clip} onClick={edit.remove}>
          <Trash2Icon />
        </IconAction>
        <div className="ms-auto flex shrink-0 items-center gap-1 font-mono text-2xs text-muted-foreground tabular-nums">
          <span>{timecode(length, fps)}</span>
          <IconAction label={gt`Zoom out`} disabled={zoom === 1} onClick={() => setZoom(zoom / 2)}>
            <ZoomOutIcon />
          </IconAction>
          <IconAction
            label={gt`Zoom in`}
            disabled={!length || zoom >= 16}
            onClick={() => setZoom(zoom * 2)}
          >
            <ZoomInIcon />
          </IconAction>
        </div>
      </div>
      <div className="flex items-start pb-2" dir="ltr">
        <div className="grid w-9 shrink-0 justify-items-center gap-1 pt-6 text-icon-muted">
          <div className="grid h-14 place-items-center">
            <FilmIcon className="size-3.5" />
          </div>
          <IconAction
            label={gt`Edit captions`}
            size="icon-xs"
            onClick={() => edit.inspect("captions")}
          >
            <CaptionsIcon />
          </IconAction>
          <IconAction label={gt`Edit audio`} size="icon-xs" onClick={() => edit.inspect("clip")}>
            <AudioLinesIcon />
          </IconAction>
        </div>
        <div ref={scroll} className="me-3 min-w-0 flex-1 overflow-x-auto overscroll-x-contain">
          <div
            ref={track}
            className="relative grid grid-cols-1 gap-1 pb-1"
            style={{ width: `${zoom * 100}%` }}
          >
            <div
              className="relative h-5 cursor-crosshair touch-none overflow-hidden font-mono text-3xs text-muted-foreground"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.currentTarget.setPointerCapture(e.pointerId);
                scrub(e);
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) scrub(e);
              }}
            >
              {Array.from({ length: Math.ceil(length / (step * fps)) }, (_, i) => (
                <span
                  key={i}
                  className="absolute bottom-0 h-4 border-l ps-1"
                  style={{ left: percent(i * step * fps) }}
                >
                  {i * step}s
                </span>
              ))}
            </div>
            <div className="relative flex h-14 rounded bg-muted/60">
              {placed.map((item, index) => {
                const source = c.assets.find((a) => a.id === item.assetId);
                const selected = index === current;
                const wave = edit.scans[scanKey(item, fps)]?.waveform;
                const preview = edit.playback(item);
                return (
                  <div
                    className="relative min-w-0 shrink-0 pe-px"
                    key={item.id}
                    style={{ width: percent(item.durationFrames) }}
                  >
                    <button
                      type="button"
                      data-cut-clip={index}
                      aria-pressed={selected}
                      className={`relative flex size-full cursor-pointer items-center gap-1.5 overflow-hidden rounded-md border px-2 text-left focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${over === index ? "border-primary bg-primary/20" : selected ? "border-foreground/55 bg-foreground/10" : "border-foreground/5 bg-foreground/5 hover:bg-foreground/10"}`}
                      onClick={(e) => {
                        if (!e.detail) edit.seek(item.startFrame);
                        else scrub(e);
                        if (edit.panel === "media") edit.inspect("clip");
                      }}
                      draggable={!locked}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("application/x-fieldwork-clip", String(index));
                        edit.play(false);
                      }}
                      onDragOver={(e) => {
                        if (
                          !locked &&
                          e.dataTransfer.types.includes("application/x-fieldwork-clip")
                        ) {
                          e.preventDefault();
                          hover(index);
                        }
                      }}
                      onDragEnd={() => hover(-1)}
                      onDrop={(e) => {
                        hover(-1);
                        const from = e.dataTransfer.getData("application/x-fieldwork-clip");
                        if (!from) return;
                        e.preventDefault();
                        edit.move(Number(from), index);
                      }}
                    >
                      {source &&
                      (source.kind === "video" || source.kind === "image") &&
                      item.durationFrames * zoom * 8 > length ? (
                        <span className="pointer-events-none block h-10 w-8 shrink-0 overflow-hidden rounded bg-muted">
                          <MediaThumb
                            kind={source.posterAssetId ? "image" : source.kind}
                            seek={preview.start / fps}
                            environmentId={environmentId}
                            resource={{
                              _tag: "studio-media",
                              assetId: source.posterAssetId ?? source.id,
                              ...(preview.key && !source.posterAssetId
                                ? { playback: preview.key }
                                : {}),
                            }}
                          />
                        </span>
                      ) : null}
                      <span className="min-w-0 text-2xs">
                        <span className="block truncate font-medium" dir="auto">
                          {item.name}
                        </span>
                        <span className="block truncate font-mono text-muted-foreground">
                          {Number((item.durationFrames / fps).toFixed(2))}s
                          {item.overlay ? (
                            <>
                              <TypeIcon className="mx-1 inline size-2.5" />
                              {item.overlay.text}
                            </>
                          ) : null}
                        </span>
                      </span>
                      {wave?.length ? <Wave samples={wave} /> : null}
                    </button>
                    {selected && item.durationFrames * zoom * 30 > length ? (
                      <>
                        <Edge edit={edit} left trackWidth={trackWidth} />
                        <Edge edit={edit} left={false} trackWidth={trackWidth} />
                      </>
                    ) : null}
                  </div>
                );
              })}
              {!placed.length ? (
                <Button
                  size="xs"
                  className="m-auto"
                  variant="ghost-muted"
                  onClick={() => edit.inspect("media")}
                >{gt`Add your first clip`}</Button>
              ) : null}
            </div>
            <div className="relative h-6 overflow-hidden rounded bg-muted/50">
              {sequence.captions.map((cue) => (
                <button
                  key={cue.startFrame}
                  type="button"
                  dir="auto"
                  onClick={() => {
                    edit.seek(cue.startFrame);
                    edit.inspect("captions");
                  }}
                  className="absolute inset-y-0 cursor-pointer truncate rounded border-e border-background bg-warning/15 px-1.5 text-start text-2xs hover:bg-warning/25"
                  style={{
                    left: percent(cue.startFrame),
                    width: percent(cue.endFrame - cue.startFrame),
                  }}
                >
                  {cue.text}
                </button>
              ))}
            </div>
            <div className="relative h-6 overflow-hidden rounded bg-muted/50">
              {music ? (
                <button
                  type="button"
                  className="absolute inset-y-0 left-0 cursor-pointer truncate rounded bg-success/15 px-1.5 text-start text-2xs"
                  style={{ width: percent(Math.min(length, (music.durationSeconds ?? 0) * fps)) }}
                  onClick={() => edit.inspect("clip")}
                >
                  {music.name}
                </button>
              ) : null}
              {!music
                ? placed.map((item) =>
                    item.voiceAssetId ? (
                      <span
                        key={item.id}
                        className="absolute inset-y-0 truncate rounded bg-success/15 px-1.5 text-2xs leading-6"
                        style={{
                          left: percent(item.startFrame),
                          width: percent(item.durationFrames),
                        }}
                      >
                        {c.assets.find((a) => a.id === item.voiceAssetId)?.name}
                      </span>
                    ) : null,
                  )
                : null}
            </div>
            {length ? (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 z-10 w-px bg-warning"
                style={{ left: percent(frame) }}
              >
                <div className="absolute -left-1 top-0 size-[9px] rounded-b-full bg-warning" />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
