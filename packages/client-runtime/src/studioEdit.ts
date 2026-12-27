import type {
  StudioAsset,
  StudioCampaignView,
  StudioCaption,
  StudioFormat,
  StudioSelection,
  StudioTimeline,
  StudioTimelineClip,
} from "@t3tools/contracts";
import {
  assetFrames,
  editableClip,
  versionTimeline,
  invalidCaptions,
  selectRanges,
  wholeClip,
  outputShapes,
} from "@t3tools/shared/studio/timeline";
import { clipsOf, timelineOf, totalFrames } from "@t3tools/shared/studio/versions";
import { captionLines } from "@t3tools/shared/studio/titles";

export function clipFor(asset: StudioAsset, id: string, fps: number): StudioTimelineClip {
  return {
    id,
    name: (
      asset.name
        .replace(/\.[a-z0-9]{2,6}$/iu, "")
        .replaceAll("_", " ")
        .trim() ||
      asset.name.trim() ||
      "Clip"
    ).slice(0, 256),
    assetId: asset.id,
    sourceInFrame: 0,
    durationFrames:
      asset.kind === "image" ? fps * 3 : Math.max(1, Math.min(fps * 600, assetFrames(asset, fps))),
  };
}

export function startTimeline(c: StudioCampaignView, reference: string | null): StudioTimeline {
  const version = c.versions.find((v) => v.id === reference);
  const parent =
    version ??
    (reference
      ? c.versions.findLast(
          (v) =>
            v.masterAssetId === reference ||
            v.renderAssetId === reference ||
            v.exports.some((item) => item.motionAssetId === reference),
        )
      : undefined);
  const format = parent?.format ?? c.draft.format;
  const blank: StudioTimeline = {
    format,
    clips: [],
    captions: [],
    parentVersionId: parent?.id ?? null,
    audioAssetId: null,
  };
  // A returned master lives alongside the original edit. Opening a timeline
  // must never flatten the edit to that file.
  if (version) {
    const saved = versionTimeline(version);
    if (
      saved &&
      !saved.clips.some((clip) => c.assets.find((a) => a.id === clip.assetId)?.simulated)
    )
      return saved;
  }
  const file = c.assets.find(
    (a) =>
      a.id === (version?.masterAssetId ?? reference) &&
      !a.simulated &&
      (a.kind === "video" || a.kind === "image"),
  );
  if (file) return { ...blank, clips: [clipFor(file, file.id, format.fps)] };
  if (reference) return blank;
  const row = clipsOf(c.draft, c);
  const clips = row.flatMap(editableClip);
  if (
    clips.length !== row.length ||
    !clips.length ||
    clips.some((clip) => c.assets.find((a) => a.id === clip.assetId)?.simulated)
  )
    return blank;
  const gain = c.draft.audioGain;
  return {
    ...blank,
    clips,
    captions: c.draft.captions,
    audioAssetId: c.draft.audioAssetId,
    ...(gain !== undefined ? { audioGain: gain } : {}),
  };
}

export function resizeOutput(format: StudioFormat, shape: string, initial: StudioFormat) {
  const size = Object.entries(outputShapes).find(([name]) => name === shape)?.[1];
  return size ? { width: size[0], height: size[1], fps: format.fps } : initial;
}

/** How far a filled picture extends past the frame, in fractions of the monitor. */
export function cropRoom(format: StudioFormat, asset: Pick<StudioAsset, "width" | "height">) {
  if (!asset.width || !asset.height) return { x: 0, y: 0 };
  const ratio = (asset.width * format.height) / (asset.height * format.width);
  return { x: Math.max(0, ratio - 1), y: Math.max(0, 1 / ratio - 1) };
}

export function dragFocus(anchor: number, pixels: number, overflow: number) {
  return overflow < 1 ? anchor : Math.max(0, Math.min(1, anchor - pixels / overflow));
}

export function trimClip(
  source: StudioTimeline,
  index: number,
  from: number,
  until: number,
  assets: readonly StudioAsset[],
) {
  const clip = source.clips[index];
  const file = assets.find((a) => a.id === clip?.assetId);
  if (
    !clip ||
    !file ||
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(until) ||
    from < 0 ||
    from >= until ||
    until > assetFrames(file, source.format.fps)
  )
    return source;
  const ranges = source.clips.map(wholeClip);
  ranges[index] = {
    clip: index + 1,
    startFrame: from - clip.sourceInFrame,
    endFrame: until - clip.sourceInFrame,
  };
  return selectRanges(source, ranges, assets, () => clip.id);
}

export function sceneRanges(index: number, frames: number, points: readonly number[]) {
  const cuts = [0, ...points.filter((point) => point > 0 && point < frames)];
  return cuts.map((startFrame, i) => ({
    clip: index + 1,
    startFrame,
    endFrame: cuts[i + 1] ?? frames,
  }));
}

export function insertCaptions(
  source: StudioTimeline,
  startFrame: number,
  endFrame: number,
  additions: readonly StudioCaption[],
) {
  const other = source.captions.flatMap((cue) => {
    if (cue.startFrame >= endFrame || cue.endFrame <= startFrame) return [cue];
    return [
      ...(cue.startFrame < startFrame ? [{ ...cue, endFrame: startFrame }] : []),
      ...(cue.endFrame > endFrame ? [{ ...cue, startFrame: endFrame }] : []),
    ];
  });
  return [
    ...other,
    ...additions.map((cue) => ({
      ...cue,
      startFrame: startFrame + cue.startFrame,
      endFrame: startFrame + cue.endFrame,
    })),
  ].sort((a, b) => a.startFrame - b.startFrame);
}

/** Shorter, readable caption groups. Never fabricate word timestamps or change the picture.
 * Estimate the inner boundaries within the existing cue and require a review in the editor. */
export function reflowCaptions({ captions, format }: Pick<StudioTimeline, "captions" | "format">) {
  const result: StudioCaption[] = [];
  const min = Math.max(1, Math.ceil(format.fps * 0.7));
  for (const cue of captions) {
    const lines = captionLines(format, cue.text);
    const duration = cue.endFrame - cue.startFrame;
    const groups = Math.min(Math.ceil(lines.length / 2), Math.floor(duration / min));
    if (groups < 2) {
      result.push(cue);
      continue;
    }
    // Layout normalizes whitespace. Map breaks back to the original text so punctuation,
    // decomposed characters and languages without word spaces stay intact.
    const letters = Array.from(cue.text.matchAll(/\S/gu));
    let consumed = 0;
    let offset = 0;
    let startFrame = cue.startFrame;
    for (let i = 0; i < groups; i++) {
      const from = Math.round((i * lines.length) / groups);
      const to = Math.round(((i + 1) * lines.length) / groups);
      for (const line of lines.slice(from, to)) consumed += line.match(/\S/gu)?.length ?? 0;
      const endFrame =
        cue.startFrame +
        (i + 1) * min +
        Math.round(((duration - groups * min) * consumed) / letters.length);
      const end = letters[consumed]?.index ?? cue.text.length;
      result.push({ ...cue, text: cue.text.slice(offset, end).trim(), startFrame, endFrame });
      startFrame = endFrame;
      offset = end;
    }
    if (result.length > 1000) return null;
  }
  return result.length > 1000 ? null : result;
}

export const availableCaption = (timeline: StudioTimeline, at: number) => {
  const next = timeline.captions.find((cue) => cue.endFrame > at);
  const endFrame = Math.min(
    at + timeline.format.fps * 2,
    next?.startFrame ?? totalFrames(timeline.clips),
  );
  return at < endFrame ? { startFrame: at, endFrame } : null;
};

/** WebVTT position and style data belongs to the source player. Retain spoken words and
 * line breaks only, without creating DOM from untrusted markup or fetching a stylesheet. */
function readWebVtt(groups: readonly string[], fps: number, end: number): StudioCaption[] | null {
  const header = groups[0] ?? "";
  if (
    !/^WEBVTT(?:[ \t][^\n]*)?(?:\n[^\n]*)*$/u.test(header) ||
    header.includes("-->") ||
    header.includes("X-TIMESTAMP-MAP")
  )
    return null;
  const cues: StudioCaption[] = [];
  for (const block of groups.slice(1)) {
    if (!block.trim()) continue;
    if (/^(?:NOTE(?:[ \t]|\n|$)|(?:STYLE|REGION)(?:\n|$))/u.test(block) && !block.includes("-->"))
      continue;
    const lines = block.split("\n");
    if (!lines[0]?.includes("-->")) lines.shift();
    const timing = lines.shift() ?? "";
    const match =
      /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})[ \t]+-->[ \t]+(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})(?:[ \t]+[^\s:]+:[^ \t]+)*[ \t]*$/u.exec(
        timing,
      );
    if (!match || cues.length >= 1000 || lines.some((line) => line.includes("-->"))) return null;
    const frame = (i: number) =>
      Math.round(
        fps *
          (Number(match[i] ?? 0) * 3600 +
            Number(match[i + 1]) * 60 +
            Number(match[i + 2]) +
            Number(match[i + 3]) / 1000),
      );
    const text = lines
      .join("\n")
      .replace(
        /<\/?(?:[biuc]|ruby|rt|v|lang)(?:\.[^<>\s.]+)*(?:[ \t][^<>\n]*)?>|<(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}>/gu,
        "",
      )
      .replaceAll("&lt;", "<")
      .replaceAll("&gt;", ">")
      .replaceAll("&nbsp;", "\u00A0")
      .replaceAll("&lrm;", "\u200E")
      .replaceAll("&rlm;", "\u200F")
      .replaceAll("&amp;", "&")
      .trim();
    cues.push({ startFrame: frame(1), endFrame: frame(5), text });
  }
  return !cues.length || invalidCaptions(cues, end) ? null : cues;
}

/** Reject malformed files as a unit. Never leave a user wondering which subtitles went missing. */
export function parseSubtitles(text: string, fps: number, end: number): StudioCaption[] | null {
  if (text.length > 1_000_000) return null;
  const groups = text
    .trim()
    .replace(/\r\n?/gu, "\n")
    .split(/\n(?:[ \t]*\n)+/u);
  if (groups[0]?.startsWith("WEBVTT")) return readWebVtt(groups, fps, end);
  const cues: StudioCaption[] = [];
  for (const group of groups) {
    const first = group.replace(/^\d+[ \t]*\n/u, "");
    const match =
      /^(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{3})[ \t]+-->[ \t]+(\d{1,3}):([0-5]\d):([0-5]\d)[,.](\d{3})[ \t]*\n([\s\S]+)$/u.exec(
        first,
      );
    if (!match) return null;
    const frame = (i: number) =>
      Math.round(
        fps *
          (Number(match[i]) * 3600 +
            Number(match[i + 1]) * 60 +
            Number(match[i + 2]) +
            Number(match[i + 3]) / 1000),
      );
    cues.push({ startFrame: frame(1), endFrame: frame(5), text: match[9]?.trim() ?? "" });
  }
  return invalidCaptions(cues, end) ? null : cues;
}

export const scanKey = (clip: StudioTimelineClip, fps: number) =>
  JSON.stringify([clip.assetId, clip.sourceInFrame, clip.durationFrames, fps]);

export type PlaybackCopy = Pick<
  StudioTimelineClip,
  "assetId" | "sourceInFrame" | "durationFrames"
> & {
  fps: number;
  key: string;
};

/** A split or inward trim can reuse a proxy. Never seek outside its exact range. */
export function playbackFor(
  copies: readonly PlaybackCopy[],
  clip: StudioTimelineClip,
  fps: number,
) {
  const copy = copies.findLast(
    (item) =>
      item.assetId === clip.assetId &&
      item.fps === fps &&
      item.sourceInFrame <= clip.sourceInFrame &&
      item.sourceInFrame + item.durationFrames >= clip.sourceInFrame + clip.durationFrames,
  );
  return { start: clip.sourceInFrame - (copy?.sourceInFrame ?? 0), key: copy?.key };
}

/** Convert selected transcript lines to clip-relative ranges. Subtitle boundaries
 * may fall inside shots or span several shots. Never change the spoken order. */
export function transcriptRanges(
  source: StudioTimeline,
  selected: ReadonlySet<number>,
  action: "keep" | "remove",
) {
  const spans: Array<{ start: number; end: number }> = [];
  const duration = totalFrames(source.clips);
  let previous = -1;
  for (const [index, cue] of source.captions.entries()) {
    if (!selected.has(index)) continue;
    const last = spans.at(-1);
    // Preserve natural short gaps between selected adjacent lines.
    if (last && previous === index - 1 && cue.startFrame - last.end <= source.format.fps * 0.4)
      last.end = cue.endFrame;
    else spans.push({ start: cue.startFrame, end: cue.endFrame });
    previous = index;
  }
  if (!spans.length) return [];
  const pieces =
    action === "keep"
      ? spans
      : [
          ...spans.map(({ start }, i) => ({ start: spans[i - 1]?.end ?? 0, end: start })),
          { start: spans.at(-1)!.end, end: duration },
        ];
  const ranges: StudioSelection[] = [];
  for (const [i, clip] of timelineOf(source.clips).entries()) {
    for (const part of pieces) {
      const startFrame = Math.max(0, part.start - clip.startFrame);
      const endFrame = Math.min(clip.durationFrames, part.end - clip.startFrame);
      if (startFrame < endFrame) ranges.push({ clip: i + 1, startFrame, endFrame });
    }
  }
  return ranges;
}
