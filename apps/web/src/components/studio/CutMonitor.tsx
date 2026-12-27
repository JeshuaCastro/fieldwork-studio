import type { EnvironmentId, StudioTimelineClip } from "@t3tools/contracts";
import { cropRoom, dragFocus } from "@t3tools/client-runtime/studio-edit";
import { timecode } from "@t3tools/shared/studio/interchange";
import { UNDER_VOICE } from "@t3tools/shared/studio/timeline";
import { captionArt, titleArt } from "@t3tools/shared/studio/titles";
import { useGT } from "gt-react";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PauseIcon,
  PlayIcon,
  ScanIcon,
  UploadIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { Button } from "../ui/button";
import { IconAction } from "./IconAction";
import { MediaPending } from "./StudioMedia";
import type { CutEditor } from "./useCutEditor";

interface Playback {
  environmentId: EnvironmentId;
  id: string;
  seconds: number;
  playing: boolean;
  volume: number;
  muted: boolean;
  fallback?: ReactNode;
}

function Player({
  url,
  seconds,
  playing,
  volume,
  muted,
  video,
  clip,
  fallback,
}: Omit<Playback, "id" | "environmentId"> & {
  url: string;
  video: boolean;
  clip?: StudioTimelineClip | undefined;
}) {
  const gt = useGT();
  const ref = useRef<HTMLVideoElement>(null);
  const [failed, fail] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Seek the decoder when scrubbing or jumping across a cut.
  useEffect(() => {
    const movie = ref.current;
    if (!movie) return;
    const sync = () => {
      // Browsers can report success for a ProRes MOV by decoding only its audio.
      if (video && movie.readyState >= 2 && !movie.videoWidth) return fail(true);
      movie.volume = Math.min(1, volume);
      const target = Number.isFinite(movie.duration) ? Math.min(seconds, movie.duration) : seconds;
      if (Math.abs(movie.currentTime - target) > (playing ? 0.09 : 0.001))
        movie.currentTime = target;
      if (playing && seconds < movie.duration) {
        if (movie.paused) void movie.play().catch(() => undefined);
      } else movie.pause();
    };
    if (movie.readyState >= 1) sync();
    else movie.addEventListener("loadedmetadata", sync, { once: true });
    return () => movie.removeEventListener("loadedmetadata", sync);
  }, [playing, seconds, volume, video]);
  if (failed && fallback) return fallback;
  if (failed)
    return (
      <p
        role="alert"
        className="absolute inset-x-4 top-1/3 text-center text-xs text-white"
      >{gt`Preview unavailable. Check the file or render the cut to review it.`}</p>
    );
  return (
    <video
      ref={ref}
      src={url}
      playsInline
      muted={muted || volume === 0}
      preload="auto"
      aria-label={clip?.name ?? gt`Audio`}
      onError={() => fail(true)}
      onLoadedData={(event) => {
        if (video && !event.currentTarget.videoWidth) fail(true);
      }}
      className={video ? "size-full object-contain" : "hidden"}
      style={
        clip?.crop
          ? { objectFit: "cover", objectPosition: `${clip.crop.x * 100}% ${clip.crop.y * 100}%` }
          : undefined
      }
    />
  );
}

export function CutSource({
  kind,
  clip,
  proxy,
  ...playback
}: Playback & {
  kind: "image" | "audio" | "video";
  clip?: StudioTimelineClip;
  proxy?: string | undefined;
}) {
  const state = useAssetUrlState(playback.environmentId, {
    _tag: "studio-media",
    assetId: playback.id,
    ...(proxy ? { playback: proxy } : {}),
  });
  if (state._tag === "Failure" && playback.fallback) return playback.fallback;
  if (state._tag !== "Success")
    return kind === "audio" ? null : <MediaPending failed={state._tag === "Failure"} />;
  if (kind === "image")
    return (
      <img
        src={state.url}
        alt={clip?.name ?? ""}
        className="size-full object-contain"
        style={
          clip?.crop
            ? { objectFit: "cover", objectPosition: `${clip.crop.x * 100}% ${clip.crop.y * 100}%` }
            : undefined
        }
      />
    );
  return (
    <Player key={state.url} {...playback} url={state.url} video={kind === "video"} clip={clip} />
  );
}

export function CutMonitor({ edit, importFiles }: { edit: CutEditor; importFiles: () => void }) {
  const gt = useGT();
  const {
    sequence,
    clip,
    asset,
    length,
    frame,
    playing,
    muted,
    guides,
    session: { environmentId },
    fps,
    setPosition,
    play,
  } = edit;
  const { width, height } = sequence.format;
  const room = asset && clip?.crop && !edit.locked ? cropRoom(sequence.format, asset) : null;
  const canDrag = !!room && (room.x > 0.005 || room.y > 0.005);
  const anchor = useRef<{ x: number; y: number; id: string } | null>(null);
  const moved = useRef(false);
  const [focus, preview] = useState<{ id: string; x: number; y: number } | null>(null);
  const offset = frame - (clip?.startFrame ?? 0);
  const getFrame = useEffectEvent(() => frame);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The browser's animation clock runs only while the preview is playing.
  useEffect(() => {
    if (!playing) return;
    const start = getFrame();
    let id = 0;
    let origin: number | undefined;
    const tick = (now: number) => {
      origin ??= now;
      const next = start + Math.floor(((now - origin) * fps) / 1000);
      if (next >= length) {
        setPosition(Math.max(0, length - 1));
        play(false);
      } else {
        setPosition(next);
        id = requestAnimationFrame(tick);
      }
    };
    id = requestAnimationFrame(tick);
    const pause = () => {
      if (document.hidden) play(false);
    };
    document.addEventListener("visibilitychange", pause);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("visibilitychange", pause);
    };
  }, [playing, length, fps, setPosition, play]);
  const cue = sequence.captions.find((item) => item.startFrame <= frame && item.endFrame > frame);
  const overlay = clip?.overlay;
  const graphic = overlay
    ? "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(titleArt({ width, height }, overlay).svg)
    : null;
  const subtitle = cue?.appearance
    ? "data:image/svg+xml;charset=utf-8," +
      encodeURIComponent(captionArt({ width, height }, cue).svg)
    : null;
  const audio = sequence.audioAssetId;
  // HTML media volume tops out at one. Preserve the mix balance even if the
  // creator boosted one track above unity.
  const peak = Math.max(
    1,
    sequence.audioGain ?? 1,
    ...sequence.clips.map((item) => item.gain ?? 1),
  );
  const base = { environmentId, playing, muted };
  return (
    <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
      <div className="relative min-h-0 flex-1 bg-muted/40 p-3">
        <div className="grid size-full place-items-center [container-type:size]">
          {clip && asset && (asset.kind === "video" || asset.kind === "image") ? (
            <div
              className="relative overflow-hidden bg-black shadow-md [container-type:size]"
              style={{
                width: `min(100cqw, ${(100 * width) / height}cqh)`,
                aspectRatio: `${width}/${height}`,
              }}
            >
              <CutSource
                key={asset.id}
                {...base}
                kind={asset.kind}
                clip={focus?.id === clip.id ? { ...clip, crop: { x: focus.x, y: focus.y } } : clip}
                id={asset.id}
                volume={((clip.gain ?? 1) * (clip.voiceAssetId ? UNDER_VOICE : 1)) / peak}
                seconds={(edit.preview.start + offset) / fps}
                proxy={edit.preview.key}
                fallback={
                  asset.kind === "video" ? (
                    <div
                      role="alert"
                      className="absolute inset-0 z-10 grid content-center justify-items-center gap-3 overflow-y-auto bg-black/90 p-3 text-center text-xs text-white"
                    >
                      {gt`Preview unavailable`}
                      <Button
                        size="sm-multiline"
                        variant="outline"
                        className="max-w-full"
                        disabled={
                          edit.locked || (!edit.preview.key && clip.durationFrames > fps * 600)
                        }
                        onClick={() => void edit.switchPlayback()}
                      >
                        {edit.preview.key ? gt`Play original` : gt`Use playback copy`}
                      </Button>
                    </div>
                  ) : null
                }
              />
              {clip.voiceAssetId ? (
                <CutSource
                  key={"voice" + clip.voiceAssetId}
                  {...base}
                  kind="audio"
                  id={clip.voiceAssetId}
                  volume={1 / peak}
                  seconds={((clip.voiceInFrame ?? 0) + offset) / fps}
                />
              ) : null}
              {audio ? (
                <CutSource
                  {...base}
                  kind="audio"
                  id={audio}
                  volume={
                    (sequence.audioGain ??
                      (sequence.clips.some((item) => item.voiceAssetId) ? UNDER_VOICE : 1)) / peak
                  }
                  seconds={frame / fps}
                />
              ) : null}
              {graphic ? (
                <img
                  src={graphic}
                  alt={overlay?.text ?? ""}
                  draggable={false}
                  className="pointer-events-none absolute inset-0 size-full"
                />
              ) : null}
              {subtitle ? (
                <img
                  src={subtitle}
                  alt={cue?.text ?? ""}
                  draggable={false}
                  className="pointer-events-none absolute inset-0 size-full"
                />
              ) : cue ? (
                <div
                  className="pointer-events-none absolute inset-x-[11%] top-[77%] -translate-y-1/2 text-center font-bold leading-tight break-words text-white"
                  style={{
                    fontSize: "6.4cqmin",
                    textShadow: "0 1px 3px #000,0 0 3px #000,0 0 5px #000",
                  }}
                  dir="auto"
                >
                  {cue.text}
                </div>
              ) : null}
              {guides ? (
                <div
                  className="pointer-events-none absolute inset-x-[8%] top-[10%] right-[16%] bottom-[20%] border border-dashed border-white/80"
                  style={{ boxShadow: "0 0 0 100vmax #0003" }}
                />
              ) : null}
              <button
                type="button"
                onClick={(event) => {
                  if (!event.detail || !moved.current) edit.toggle();
                  moved.current = false;
                }}
                onPointerDown={(event) => {
                  moved.current = false;
                  if (!canDrag || event.button !== 0 || !event.isPrimary) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  anchor.current = { id: clip.id, x: event.clientX, y: event.clientY };
                }}
                onPointerMove={(event) => {
                  const start = anchor.current;
                  if (!start || start.id !== clip.id || !room || !clip.crop || !event.isPrimary)
                    return;
                  const dx = event.clientX - start.x,
                    dy = event.clientY - start.y;
                  if (!moved.current && Math.hypot(dx, dy) < 3) return;
                  if (!moved.current) play(false);
                  moved.current = true;
                  const rect = event.currentTarget.getBoundingClientRect();
                  preview({
                    id: clip.id,
                    x: dragFocus(clip.crop.x, dx, room.x * rect.width),
                    y: dragFocus(clip.crop.y, dy, room.y * rect.height),
                  });
                }}
                onPointerUp={(event) => {
                  if (!event.isPrimary) return;
                  if (
                    focus &&
                    anchor.current?.id === clip.id &&
                    moved.current &&
                    !edit.locked &&
                    (focus.x !== clip.crop?.x || focus.y !== clip.crop.y)
                  )
                    edit.updateClip({ crop: { x: focus.x, y: focus.y } });
                  anchor.current = null;
                  preview(null);
                }}
                onLostPointerCapture={() => {
                  anchor.current = null;
                  preview(null);
                }}
                className={`absolute inset-0 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white ${canDrag ? "cursor-grab touch-none active:cursor-grabbing" : "cursor-pointer"}`}
                aria-label={playing ? gt`Pause preview` : gt`Play preview`}
              />
            </div>
          ) : (
            <div className="grid max-w-xs justify-items-center gap-3 text-center text-sm text-muted-foreground">
              <p>
                {clip
                  ? gt`This file is missing. Remove the clip to continue.`
                  : gt`Drop footage or photos here, or add a take from Media.`}
              </p>
              <Button variant="outline" size="sm" disabled={edit.locked} onClick={importFiles}>
                <UploadIcon />
                {gt`Import media`}
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-center gap-1 border-t px-2 py-1.5">
        <span className="me-auto font-mono text-2xs tabular-nums">{timecode(frame, fps)}</span>
        <IconAction
          label={gt`Step back one frame`}
          disabled={!frame}
          onClick={() => edit.seek(frame - 1)}
        >
          <ChevronLeftIcon />
        </IconAction>
        <IconAction
          variant="send"
          label={playing ? gt`Pause` : gt`Play`}
          disabled={!length}
          onClick={edit.toggle}
        >
          {playing ? <PauseIcon /> : <PlayIcon />}
        </IconAction>
        <IconAction
          label={gt`Step forward one frame`}
          disabled={frame >= length - 1}
          onClick={() => edit.seek(frame + 1)}
        >
          <ChevronRightIcon />
        </IconAction>
        <span className="ms-auto flex gap-0.5">
          <IconAction
            label={gt`Show safe area`}
            pressed={guides}
            onClick={() => edit.guide(!guides)}
          >
            <ScanIcon />
          </IconAction>
          <IconAction
            label={muted ? gt`Unmute preview` : gt`Mute preview`}
            pressed={muted}
            onClick={() => edit.mute(!muted)}
          >
            {muted ? <VolumeXIcon /> : <Volume2Icon />}
          </IconAction>
        </span>
      </div>
    </div>
  );
}
