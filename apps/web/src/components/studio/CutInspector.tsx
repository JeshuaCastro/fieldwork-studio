import { cropRoom, sceneRanges } from "@t3tools/client-runtime/studio-edit";
import { speechRanges } from "@t3tools/shared/studio/timeline";
import { useGT } from "gt-react";
import {
  AudioLinesIcon,
  FileArchiveIcon,
  UploadIcon,
  ScanLineIcon,
  PlusIcon,
  VolumeXIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Choice } from "./Choice";
import { MediaThumb } from "./StudioMedia";
import { IconAction } from "./IconAction";
import type { CutEditor } from "./useCutEditor";
import { FindMedia } from "./RemoteMedia";
import { VideoTools } from "./VideoTools";

export function CutMedia({ edit, importFiles }: { edit: CutEditor; importFiles: () => void }) {
  const gt = useGT();
  const [query, search] = useState("");
  const [limit, more] = useState(24);
  const picker = useRef<HTMLInputElement>(null);
  const {
    session: { campaign, environmentId },
    locked,
  } = edit;
  const assets = campaign.assets.filter(
    (a) => a.kind !== "file" && !a.simulated && a.name.toLowerCase().includes(query.toLowerCase()),
  );
  return (
    <div className="grid gap-3">
      {edit.length ? (
        <Button size="sm" variant="outline" disabled={locked} onClick={importFiles}>
          <UploadIcon />
          {gt`Import media`}
        </Button>
      ) : null}
      <FindMedia session={edit.session} edit={edit} />
      {edit.session.importEdit ? (
        <div className="grid gap-1">
          <input
            type="file"
            hidden
            ref={picker}
            accept=".zip"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              void edit.upload(files);
            }}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={locked}
            onClick={() => picker.current?.click()}
          >
            <FileArchiveIcon />
            {gt`Open Editor.zip`}
          </Button>
          <p className="text-xs text-muted-foreground">{gt`Adds a separate cut with prepared clips, sound and editable text.`}</p>
        </div>
      ) : null}
      <VideoTools session={edit.session} disabled={locked} />
      {assets.length > 8 || query ? (
        <Input
          type="search"
          aria-label={gt`Search media`}
          placeholder={gt`Search media`}
          size="sm"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      ) : null}
      {!assets.length ? (
        <p className="text-muted-foreground">
          {query
            ? gt`No matches`
            : gt`Add footage, photos or audio from your device. You can also use takes you make in this project.`}
        </p>
      ) : null}
      <div className="grid gap-0.5">
        {assets
          .toReversed()
          .slice(0, limit)
          .map((asset) => (
            <Button
              key={asset.id}
              size="sm-multiline"
              variant="ghost"
              disabled={locked}
              className="min-w-0 justify-start"
              aria-label={
                asset.kind === "audio"
                  ? gt`Use ${{ name: asset.name }} as soundtrack`
                  : gt`Add ${{ name: asset.name }} to timeline`
              }
              onClick={() => edit.append([asset])}
            >
              <span className="pointer-events-none grid h-10 w-12 shrink-0 place-items-center overflow-hidden rounded-md bg-muted text-icon-muted">
                {asset.kind === "video" || asset.kind === "image" ? (
                  <MediaThumb
                    environmentId={environmentId}
                    kind={asset.posterAssetId ? "image" : asset.kind}
                    resource={{ _tag: "studio-media", assetId: asset.posterAssetId ?? asset.id }}
                  />
                ) : (
                  <AudioLinesIcon />
                )}
              </span>
              <span className="min-w-0 flex-1 text-start text-xs">
                <span className="block truncate" dir="auto">
                  {asset.name}
                </span>
                <span className="block truncate text-2xs font-normal text-muted-foreground">
                  {asset.kind === "audio"
                    ? gt`Soundtrack`
                    : asset.width && asset.height
                      ? `${asset.width} × ${asset.height}`
                      : asset.mimeType}
                  {asset.durationSeconds != null
                    ? ` · ${Number(asset.durationSeconds.toFixed(2))}s`
                    : ""}
                </span>
              </span>
              <PlusIcon className="text-icon-muted" />
            </Button>
          ))}
      </div>
      {assets.length > limit ? (
        <Button
          variant="ghost-muted"
          size="sm"
          onClick={() => more(limit + 24)}
        >{gt`Show more`}</Button>
      ) : null}
    </div>
  );
}

export function TimeField({
  label,
  frame,
  fps,
  set,
}: {
  label: string;
  frame: number;
  fps: number;
  set: (value: number) => void;
}) {
  const value = Number((frame / fps).toFixed(3));
  return (
    <label className="grid min-w-0 gap-1 text-2xs text-muted-foreground">
      {label}
      <Input
        key={frame}
        aria-label={label}
        font="mono"
        type="number"
        size="compact"
        min={0}
        step="any"

        defaultValue={value}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
        onBlur={(e) => {
          const next = Math.round(e.currentTarget.valueAsNumber * fps);
          e.currentTarget.value = String(value);
          if (Number.isSafeInteger(next) && next !== frame) set(next);
        }}
      />
    </label>
  );
}

function Level({
  label,
  value,
  set,
  max = 100,
}: {
  label: string;
  value: number;
  set: (next: number) => void;
  max?: number;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const current = drag ?? Math.round(value * 100);
  return (
    <label className="grid min-w-0 flex-1 gap-0.5">
      <span className="flex justify-between gap-2 text-muted-foreground">
        {label}
        <span className="font-mono text-2xs">{current}%</span>
      </span>
      <input
        type="range"
        aria-label={label}
        min={0}
        max={max}
        value={current}
        className="h-4 w-full cursor-pointer accent-foreground"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          setDrag(current);
        }}
        onChange={(e) => {
          if (drag === null) set(e.currentTarget.valueAsNumber / 100);
          else setDrag(e.currentTarget.valueAsNumber);
        }}
        onPointerCancel={() => setDrag(null)}
        onPointerUp={(e) => {
          setDrag(null);
          const next = e.currentTarget.valueAsNumber / 100;
          if (next !== value) set(next);
        }}
      />
    </label>
  );
}

function AudioControls({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const {
    clip,
    asset,
    session: { campaign: c },
    timeline,
    updateClip,
  } = edit;
  const options = [
    { id: "", name: gt`None` },
    ...c.assets
      .filter((a) => a.kind === "audio" && a.hasAudio && !a.simulated)
      .map((a) => ({ id: a.id, name: a.name })),
  ];
  return (
    <div className="grid gap-3 border-t pt-3">
      {clip && asset?.hasAudio ? (
        <div className="flex items-end gap-2">
          <Level
            label={gt`Clip volume`}
            max={200}
            value={clip.gain ?? 1}
            set={(gain) => updateClip({ gain })}
          />
          <IconAction
            label={clip.gain === 0 ? gt`Restore clip audio` : gt`Mute clip`}
            pressed={clip.gain === 0}
            onClick={() => updateClip({ gain: clip.gain === 0 ? 1 : 0 })}
          >
            <VolumeXIcon />
          </IconAction>
        </div>
      ) : null}
      {options.length > 1 || clip?.voiceAssetId || timeline.audioAssetId ? (
        <div className="grid gap-2">
          {clip ? (
            <div className="flex min-w-0 items-center justify-between gap-2">
              <span className="shrink-0 text-muted-foreground">{gt`Voiceover`}</span>
              <Choice
                label={gt`Voiceover`}
                value={clip.voiceAssetId ?? ""}
                options={options}
                onChange={(id) => updateClip({ voiceAssetId: id || null, voiceInFrame: 0 })}
              />
            </div>
          ) : null}
          {clip?.voiceAssetId ? (
            <TimeField
              label={gt`Voiceover in (s)`}
              frame={clip.voiceInFrame ?? 0}
              fps={edit.fps}
              set={(at) => {
                if (
                  at >= 0 &&
                  at <
                    Math.round(
                      (c.assets.find((a) => a.id === clip.voiceAssetId)?.durationSeconds ?? 0) *
                        edit.fps,
                    )
                )
                  updateClip({ voiceInFrame: at });
                else edit.inform(gt`Start inside the voice recording.`);
              }}
            />
          ) : null}
          <div className="flex min-w-0 items-center justify-between gap-2">
            <span className="shrink-0 text-muted-foreground">{gt`Soundtrack`}</span>
            <Choice
              label={gt`Soundtrack`}
              value={timeline.audioAssetId ?? ""}
              options={options}
              onChange={(id) =>
                edit.change({
                  ...timeline,
                  audioAssetId: id || null,
                  audioGain: timeline.audioGain ?? 0.25,
                })
              }
            />
          </div>
          {timeline.audioAssetId ? (
            <Level
              label={gt`Soundtrack volume`}
              max={200}
              value={timeline.audioGain ?? (timeline.clips.some((i) => i.voiceAssetId) ? 0.3 : 1)}
              set={(audioGain) => edit.change({ ...timeline, audioGain })}
            />
          ) : null}
        </div>
      ) : (
        <Button size="xs" variant="ghost-muted" onClick={() => edit.inspect("media")}>
          <AudioLinesIcon />
          {gt`Add audio from Media`}
        </Button>
      )}
    </div>
  );
}

function Detect({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const { clip, current, scanResult: data, fps } = edit;
  if (!clip || edit.asset?.kind !== "video") return null;
  const scenes = sceneRanges(current, clip.durationFrames, data?.scenes ?? []);
  const keep = speechRanges(current, clip.durationFrames, fps, data?.pauses ?? []);
  const removed =
    clip.durationFrames - keep.reduce((sum, range) => sum + range.endFrame - range.startFrame, 0);
  return (
    <div className="grid gap-2 border-t pt-3">
      {!data ? (
        <Button size="sm" variant="outline" onClick={() => void edit.scan(false)}>
          <ScanLineIcon />
          {gt`Find scenes and pauses`}
        </Button>
      ) : (
        <>
          <p className="text-muted-foreground">
            {gt`Scene changes · ${{ cuts: data.scenes.length }}`}　
            {gt`Pauses · ${{ pauses: data.pauses.length }}`}
          </p>
          {scenes.length > 1 ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                edit.propose(
                  edit.replace(scenes),
                  gt`Split the selected clip where the scene changes. Check the joins before you keep it.`,
                  clip.startFrame,
                )
              }
            >{gt`Split into scenes`}</Button>
          ) : null}
          {removed > 0 && !clip.voiceAssetId && clip.gain !== 0 ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                edit.propose(
                  edit.replace(keep),
                  gt`Shortened quiet sections in the selected clip. Listen for missing words or breaths.`,
                  clip.startFrame,
                )
              }
            >
              {gt`Tighten pauses · −${{ seconds: Number((removed / fps).toFixed(2)) }}s`}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}

export function CutInspector({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const { clip, asset, fps, updateClip, trim, locked } = edit;
  if (!clip || !asset)
    return (
      <div className="grid gap-3">
        <Button
          variant="outline"
          size="sm"
          onClick={() => edit.inspect("media")}
        >{gt`Choose media`}</Button>
        <AudioControls edit={edit} />
      </div>
    );
  const start = clip.sourceInFrame;
  const end = start + clip.durationFrames;
  const position = clip.crop;
  const room = cropRoom(edit.timeline.format, asset);
  const still = asset.kind === "image";
  return (
    <fieldset disabled={locked} key={clip.id} className="grid min-w-0 gap-3">
      <label className="grid gap-1.5 text-muted-foreground">
        {gt`Clip ${{ number: edit.current + 1 }}`}
        <Input
          key={clip.name}
          size="sm"
          maxLength={256}
          aria-label={gt`Clip name`}
          defaultValue={clip.name}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onBlur={(e) => {
            const name = e.currentTarget.value.trim() || clip.name;
            e.currentTarget.value = name;
            if (name !== clip.name) updateClip({ name });
          }}
        />
      </label>
      <div className="grid grid-cols-2 gap-2">
        {!still ? (
          <TimeField label={gt`Source in (s)`} frame={start} fps={fps} set={(n) => trim(n, end)} />
        ) : null}
        <TimeField
          label={still ? gt`Duration (s)` : gt`Source out (s)`}
          frame={end}
          fps={fps}
          set={(n) => trim(start, n)}
        />
      </div>
      {!still && (asset.durationSeconds ?? 0) > 600 ? (
        <p className="text-2xs leading-relaxed text-muted-foreground">
          {gt`This file is ${{ seconds: Number(asset.durationSeconds?.toFixed(2)) }}s long. To reach later footage, change Source out first. Each cut can be up to ten minutes.`}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-1">
        <span className="text-muted-foreground">{gt`Framing`}</span>
        <div className="flex rounded-lg bg-muted p-0.5">
          <Button
            size="xs"
            variant={position ? "ghost-muted" : "outline"}
            aria-pressed={!position}
            onClick={() => {
              if (position) updateClip(({ crop: _crop, ...rest }) => rest);
            }}
          >{gt`Fit`}</Button>
          <Button
            size="xs"
            variant={position ? "outline" : "ghost-muted"}
            aria-pressed={!!position}
            onClick={() => {
              if (!position) updateClip({ crop: { x: 0.5, y: 0.5 } });
            }}
          >{gt`Fill`}</Button>
        </div>
      </div>
      {edit.timeline.clips.some((item) => !!item.crop !== !!position) ? (
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            edit.change({
              ...edit.timeline,
              clips: edit.timeline.clips.map(({ crop, ...item }) =>
                position ? { ...item, crop: crop ?? { x: 0.5, y: 0.5 } } : item,
              ),
            })
          }
        >
          {position ? gt`Fill frame on all clips` : gt`Fit all clips inside frame`}
        </Button>
      ) : null}
      {position && (room.x > 0.005 || room.y > 0.005) ? (
        <div className="grid gap-2">
          <span className="text-2xs text-muted-foreground">{gt`Drag the picture in the preview to reframe.`}</span>
          {room.x > 0.005 ? (
            <Level
              label={gt`Horizontal focus`}
              value={position.x}
              set={(x) => updateClip({ crop: { ...position, x } })}
            />
          ) : null}
          {room.y > 0.005 ? (
            <Level
              label={gt`Vertical focus`}
              value={position.y}
              set={(y) => updateClip({ crop: { ...position, y } })}
            />
          ) : null}
        </div>
      ) : null}
      <Detect edit={edit} />
      {!still ? (
        <div className="grid gap-1.5">
          <Button
            size="sm"
            variant="outline"
            disabled={!edit.preview.key && clip.durationFrames > fps * 600}
            onClick={() => void edit.switchPlayback()}
          >
            {edit.preview.key ? gt`Play original` : gt`Use playback copy`}
          </Button>
          <span className="text-2xs leading-relaxed text-muted-foreground">
            {edit.preview.key
              ? gt`Previewing a smaller copy. Exports use the original.`
              : gt`If playback stutters or fails, make a temporary copy on the host.`}
          </span>
        </div>
      ) : null}
      <AudioControls edit={edit} />
    </fieldset>
  );
}
