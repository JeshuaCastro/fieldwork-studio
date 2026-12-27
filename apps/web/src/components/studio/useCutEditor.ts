import {
  StudioTimeline,
  type StudioAsset,
  type StudioCutInput,
  type StudioCutVariants,
  type StudioFootage,
  type StudioSelection,
  type StudioTimelineClip,
} from "@t3tools/contracts";
import {
  clipFor,
  playbackFor,
  sceneRanges,
  scanKey,
  startTimeline,
  trimClip,
} from "@t3tools/client-runtime/studio-edit";
import { selectRanges, timelineIssue, wholeClip } from "@t3tools/shared/studio/timeline";
import { timelineOf, totalFrames } from "@t3tools/shared/studio/versions";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useRef, useState } from "react";
import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { randomUUID } from "../../lib/utils";
import type { Session } from "./useStudio";
import { useWriteGuard } from "./useWriter";

const Recovery = Schema.NullOr(
  Schema.Struct({
    timeline: StudioTimeline,
    name: Schema.String,
    frame: Schema.optionalKey(Schema.Int),
  }),
);
const LastEdit = Schema.NullOr(Schema.Struct({ reference: Schema.NullOr(Schema.String) }));
type Snapshot = { timeline: StudioTimeline; frame: number };
type Proposal = { timeline: StudioTimeline; reason: string; before: number; preview: number };
export type EditPanel = "media" | "clip" | "text" | "captions" | "assist";

export function useCutEditor(
  session: Session,
  requested: string | null,
  openVideo: (id: string) => void,
  openEdit: (id: string) => void,
) {
  const gt = useGT();
  const { campaign: c, environmentId } = session;
  const project = `fieldwork:cut:${environmentId}:${c.id}`;
  const [reference] = useState(() => {
    if (requested) return requested;
    const last = readLocalStorageValue(project, null, LastEdit);
    if (
      last &&
      (!last.reference ||
        c.versions.some((v) => v.id === last.reference) ||
        c.assets.some((a) => a.id === last.reference))
    )
      return last.reference;
    return c.draft.shots.length ? null : (c.versions.at(-1)?.id ?? null);
  });
  const key = project + ":" + (reference ?? "board");
  const [initial] = useState(() => startTimeline(c, reference));
  const [resume] = useState(() => readLocalStorageValue(key, null, Recovery));
  const [name, setName] = useState(resume?.name ?? gt`Cut ${{ number: c.versions.length + 1 }}`);
  const [timeline, show] = useState(resume?.timeline ?? initial);
  const [past, back] = useState<Snapshot[]>([]);
  const [future, ahead] = useState<Snapshot[]>([]);
  const typing = useRef<symbol | undefined>(undefined);
  const [proposal, review] = useState<Proposal | null>(null);
  const [comparing, compare] = useState(false);
  const sequence = !comparing && proposal ? proposal.timeline : timeline;
  const {
    clips,
    format: { fps },
  } = sequence;
  const placed = timelineOf(clips);
  const length = totalFrames(clips);
  const [panel, inspect] = useState<EditPanel>(clips.length ? "clip" : "media");
  const [words, mark] = useState<{ source: StudioTimeline; selected: ReadonlySet<number> } | null>(
    null,
  );
  const [direction, direct] = useState<{
    idea: string;
    time: string;
    goal: StudioCutInput["goal"];
    pacing: NonNullable<StudioCutInput["pacing"]>;
    keepOrder: boolean;
  }>({ goal: "demo", idea: "", time: "", pacing: "even", keepOrder: false });
  const [position, setPosition] = useState(() => Math.max(0, resume?.frame ?? 0));
  const frame = Math.min(position, Math.max(0, length - 1));
  const [playing, play] = useState(false);
  const [work, working] = useState("");
  const [notice, inform] = useState(resume ? gt`Resumed an unsaved cut on this device.` : "");
  const [scans, record] = useState<Record<string, StudioFootage>>({});
  const copies = session.playback?.copies ?? [];
  const [muted, mute] = useState(false);
  const [guides, guide] = useState(false);
  const current = placed.findIndex((clip) => clip.startFrame + clip.durationFrames > frame);
  const clip = placed[current];
  const asset = c.assets.find((a) => a.id === clip?.assetId);
  const issue = length ? timelineIssue(sequence, c) : null;
  const busy = session.busy || !!work;
  const locked = busy || !!proposal;
  const capture = useWriteGuard(timeline);
  const playback = (item: StudioTimelineClip) => playbackFor(copies, item, fps);
  const preview = clip ? playback(clip) : { start: 0, key: undefined };
  const switchPlayback = async () => {
    if (!clip || asset?.kind !== "video" || locked) return;
    play(false);
    if (preview.key) {
      session.playback?.update(copies.filter((copy) => copy.assetId !== clip.assetId));
      return;
    }
    const currentRequest = capture();
    working(gt`Preparing playback copy…`);
    const { assetId, sourceInFrame, durationFrames } = clip;
    const range = { assetId, sourceInFrame, durationFrames, fps };
    const result = await session.run({ type: "footage.playback", campaignId: c.id, ...range });
    if (!currentRequest()) return;
    working("");
    const key = result?.playback;
    if (key) session.playback?.update([...copies, { ...range, key }]);
  };
  const seek = (at: number) => {
    play(false);
    setPosition(Math.max(0, Math.min(length - 1, at)));
  };
  const toggle = () => {
    if (!length) return;
    if (!playing && frame >= length - 1) setPosition(0);
    play(!playing);
  };
  const remember = (id: string | null) =>
    writeLocalStorageValue(project, { reference: id }, null, LastEdit, { keepRejected: true });
  const persist = (value: typeof Recovery.Type) => {
    writeLocalStorageValue(key, value, null, Recovery, { keepRejected: true });
    if (value) remember(reference);
  };
  const rename = (text: string) => {
    setName(text);
    persist({ timeline, name: text, frame });
  };
  const restore = (snapshot: Snapshot) => {
    inform("");
    play(false);
    setPosition(Math.max(0, snapshot.frame));
    show(snapshot.timeline);
    persist({ ...snapshot, name });
  };
  const step = (redo: boolean) => {
    const next = (redo ? future : past).at(-1);
    if (!next || locked) return;
    typing.current = undefined;
    const now = { timeline, frame };
    back(redo ? [...past, now] : past.slice(0, -1));
    ahead(redo ? future.slice(0, -1) : [...future, now]);
    restore(next);
  };
  const change = (next: StudioTimeline, at = frame, before = frame, group?: symbol) => {
    if (timeline === next || busy) return;
    if (next.clips.length > 100 || next.captions.length > 1000) {
      inform(gt`Keep at most 100 clips and 1,000 captions in each cut.`);
      return;
    }
    if (!group || group !== typing.current) back([...past.slice(-59), { timeline, frame: before }]);
    typing.current = group;
    ahead([]);
    restore({ timeline: next, frame: at });
  };
  const updateClip = (
    patch: Partial<StudioTimelineClip> | ((item: StudioTimelineClip) => StudioTimelineClip),
    group?: symbol,
  ) =>
    change(
      {
        ...timeline,
        clips: timeline.clips.map((item, index) =>
          index === current
            ? typeof patch === "function"
              ? patch(item)
              : { ...item, ...patch }
            : item,
        ),
      },
      frame,
      frame,
      group,
    );
  const trim = (from: number, until: number) => {
    const next = trimClip(timeline, current, from, until, c.assets);
    if (next === timeline || !clip) return inform(gt`Keep the in and out points inside this clip.`);
    change(
      next,
      Math.max(
        clip.startFrame,
        Math.min(clip.startFrame + until - from - 1, frame + clip.sourceInFrame - from),
      ),
    );
  };
  const select = (ranges: readonly StudioSelection[]) =>
    selectRanges(timeline, ranges, c.assets, randomUUID);
  const replace = (parts: readonly StudioSelection[]) => {
    const ranges = timeline.clips.map(wholeClip);
    ranges.splice(current, 1, ...parts);
    return select(ranges);
  };
  const split = () => {
    if (!clip || frame === clip.startFrame || locked) return;
    change(replace(sceneRanges(current, clip.durationFrames, [frame - clip.startFrame])));
  };
  const remove = () => {
    if (!clip || locked) return;
    change(replace([]), clip.startFrame);
    if (clips.length === 1) inspect("media");
  };
  const move = (index: number, to: number) => {
    if (locked || index === to || to < 0 || to >= clips.length) return;
    const ranges = clips.map(wholeClip);
    const [moved] = ranges.splice(index, 1);
    if (!moved) return;
    ranges.splice(to, 0, moved);
    const next = select(ranges);
    change(next, totalFrames(next.clips.slice(0, to)));
  };
  const duplicate = () => {
    if (!clip || locked) return;
    const range = wholeClip(clip, current);
    change(replace([range, range]), clip.startFrame + clip.durationFrames);
  };
  const append = (files: readonly StudioAsset[]) => {
    const extras = files
      .filter((a) => a.kind === "video" || a.kind === "image")
      .map((a) => clipFor(a, randomUUID(), fps));
    const track = files.find((a) => a.kind === "audio");
    if (!extras.length && !track) return;
    change(
      {
        ...timeline,
        clips: [...timeline.clips, ...extras],
        ...(track ? { audioAssetId: track.id, audioGain: 0.25 } : {}),
      },
      extras.length ? length : frame,
    );
    inspect("clip");
  };
  const openPackage = (id: string) => {
    remember(id);
    openEdit(id);
  };
  const upload = async (files: File[]) => {
    if (!files.length || locked) return;
    if (files.some((file) => /\.zip$/iu.test(file.name))) {
      const [file] = files;
      if (files.length !== 1 || !file || !session.importEdit)
        return inform(gt`Import one Editor.zip at a time, separately from other media.`);
      play(false);
      const currentRequest = capture();
      working(gt`Opening editor package…`);
      const restored = await session.importEdit(file);
      if (!currentRequest()) return;
      working("");
      if (restored?.id) openPackage(restored.id);
      return;
    }
    if (files.filter((f) => !f.type.startsWith("audio/")).length > 100 - clips.length)
      return inform(gt`Import fewer files at once.`);
    play(false);
    const currentRequest = capture();
    const imported: StudioAsset[] = [];
    for (const [index, file] of files.entries()) {
      working(gt`Importing ${{ number: index + 1 }} of ${{ count: files.length }}`);
      const result = await session.upload(file);
      if (!currentRequest()) return;
      if (!result?.imported) break;
      imported.push(result.imported);
    }
    working("");
    append(imported);
  };
  const propose = (next: StudioTimeline, reason: string, preview = 0) => {
    const problem = timelineIssue(next, c);
    if (problem) return inform(problem);
    play(false);
    setPosition(preview);
    inform("");
    compare(false);
    review({ timeline: next, reason, before: frame, preview });
  };
  const decide = (keep: boolean) => {
    if (!proposal) return;
    if (keep) change(proposal.timeline, proposal.preview, proposal.before);
    else {
      play(false);
      setPosition(proposal.before);
    }
    compare(false);
    review(null);
  };
  const scan = async (transcribe: boolean, useVoice = false, target = clip) => {
    if (!target || locked) return;
    const source = c.assets.find((a) => a.id === (useVoice ? target.voiceAssetId : target.assetId));
    if (!source) return;
    const sourceInFrame = useVoice ? (target.voiceInFrame ?? 0) : target.sourceInFrame;
    const durationFrames = Math.min(
      target.durationFrames,
      Math.round((source.durationSeconds ?? 0) * fps) - sourceInFrame,
    );
    if (durationFrames < 1) return inform(gt`No audio in this range.`);
    const currentRequest = capture();
    play(false);
    working(transcribe ? gt`Transcribing locally…` : gt`Finding cuts and pauses…`);
    inform("");
    const result = await session.run({
      type: "footage.scan",
      campaignId: c.id,
      assetId: source.id,
      fps,
      sourceInFrame,
      durationFrames,
      transcribe,
    });
    if (!currentRequest()) return;
    working("");
    if (!result?.footage) return;
    const data = result.footage;
    if (!useVoice) record((previous) => ({ ...previous, [scanKey(target, fps)]: data }));
    return data;
  };
  const save = async (render: boolean, variants?: StudioCutVariants) => {
    if (issue || locked || !name.trim() || !clips.length) return;
    play(false);
    const currentRequest = capture();
    const count = 1 + (variants?.sizes.length ?? 0) + (variants?.openingAssetIds.length ?? 0);
    working(
      render ? (count > 1 ? gt`Making ${{ count }} videos…` : gt`Making video…`) : gt`Saving cut…`,
    );
    const made = await session.run({
      type: "version.assemble",
      campaignId: c.id,
      name: name.trim(),
      timeline,
      ...(variants ? { variants } : {}),
      render,
    });
    if (!currentRequest()) return;
    working("");
    if (made?.id) {
      persist(null);
      remember(made.id);
      openVideo(made.id);
    }
  };
  return {
    session,
    sequence,
    timeline,
    initial,
    reference,
    proposal,
    frame,
    playing,
    playback,
    preview,
    switchPlayback,
    muted,
    guides,
    placed,
    clip,
    asset,
    current,
    length,
    fps,
    panel,
    direction,
    direct,
    busy,
    locked,
    work,
    issue,
    notice,
    name,
    scans,
    scanResult: clip ? scans[scanKey(clip, fps)] : undefined,
    canUndo: !!past.length && !locked,
    canRedo: !!future.length && !locked,
    comparing,
    compare,
    seek,
    toggle,
    play,
    setPosition,
    mute,
    guide,
    inspect,
    marked: words?.source === timeline ? words.selected : null,
    mark: (selected: ReadonlySet<number> | null) =>
      mark(selected ? { source: timeline, selected } : null),
    rename,
    step,
    change,
    trim,
    updateClip,
    remove,
    move,
    duplicate,
    split,
    append,
    openPackage,
    upload,
    save,
    replace,
    select,
    propose,
    decide,
    scan,
    working,
    inform,
    capture,
  };
}
export type CutEditor = ReturnType<typeof useCutEditor>;
