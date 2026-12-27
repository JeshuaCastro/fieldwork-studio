import type {
  StudioAsset,
  StudioCampaignView,
  StudioCaption,
  StudioClip,
  StudioCutVariants,
  StudioVersion,
  StudioSelection,
  StudioTimeline,
  StudioTimelineClip,
} from "@t3tools/contracts";
import { timelineOf, totalFrames } from "./versions.ts";

type Library = Pick<StudioCampaignView, "assets" | "versions">;

/** The source sound and default soundtrack level while a voiceover plays. */
export const UNDER_VOICE = 0.3;

export const outputShapes = {
  "9:16": [1080, 1920],
  "4:5": [1080, 1350],
  "1:1": [1080, 1080],
  "16:9": [1920, 1080],
} as const satisfies Record<StudioCutVariants["sizes"][number], readonly [number, number]>;

export const assetFrames = (asset: StudioAsset, fps: number) =>
  asset.kind === "image" ? fps * 600 : Math.max(0, Math.round((asset.durationSeconds ?? 0) * fps));

export const openingOptions = (timeline: StudioTimeline, library: Pick<Library, "assets">) => {
  const first = timeline.clips[0];
  const source = library.assets.find((item) => item.id === first?.assetId);
  if (!source || !first || (source.hasAudio && first.gain !== 0)) return null;
  return library.assets.filter(
    (item) =>
      !item.simulated &&
      item.sha256 !== source.sha256 &&
      (item.kind === "image" || item.kind === "video") &&
      assetFrames(item, timeline.format.fps) >= first.durationFrames,
  );
};

export function planCutVariants(
  source: StudioTimeline,
  variants: StudioCutVariants,
  library: Pick<Library, "assets">,
) {
  const { sizes, openingAssetIds, fill } = variants;
  const outputs: Array<{ label: string; timeline: StudioTimeline }> = [];
  if (new Set(sizes).size !== sizes.length) return null;
  for (const size of sizes) {
    const [width, height] = outputShapes[size];
    if (width === source.format.width && height === source.format.height) return null;
    outputs.push({
      label: size,
      timeline: {
        ...source,
        format: { width, height, fps: source.format.fps },
        clips: source.clips.map(({ crop, ...item }) =>
          fill ? { ...item, crop: crop ?? { x: 0.5, y: 0.5 } } : item,
        ),
      },
    });
  }
  if (openingAssetIds.length) {
    const first = source.clips[0];
    const available = openingOptions(source, library);
    const seen = new Set<string>();
    for (const [i, id] of openingAssetIds.entries()) {
      const asset = available?.find((item) => item.id === id);
      if (!asset || !first || seen.has(asset.sha256)) return null;
      seen.add(asset.sha256);
      outputs.push({
        label: String.fromCharCode(66 + i),
        timeline: {
          ...source,
          clips: [
            {
              ...first,
              assetId: id,
              name: asset.name.trim().slice(0, 256) || first.name,
              sourceInFrame: 0,
              ...(asset.hasAudio ? { gain: 0 } : {}),
            },
            ...source.clips.slice(1),
          ],
        },
      });
    }
  }
  return outputs;
}

export const invalidCaptions = (cues: readonly StudioCaption[], end: number) =>
  cues.length > 1000 ||
  cues.some(
    (cue, i) =>
      !Number.isSafeInteger(cue.startFrame) ||
      !Number.isSafeInteger(cue.endFrame) ||
      cue.startFrame < (cues[i - 1]?.endFrame ?? 0) ||
      cue.startFrame >= cue.endFrame ||
      cue.endFrame > end ||
      !cue.text.trim() ||
      cue.text.length > 1000 ||
      cue.text.includes("\0"),
  );

export function timelineIssue(sequence: StudioTimeline, library: Library) {
  const {
    format: { width, height, fps },
    clips,
    parentVersionId,
    captions,
  } = sequence;
  if (
    !Number.isInteger(fps) ||
    fps < 1 ||
    fps > 60 ||
    [width, height].some((n) => n < 16 || n > 4096 || n % 2 !== 0)
  )
    return "Use even dimensions between 16 and 4096 pixels and a whole rate of 1–60 fps.";
  if (parentVersionId && !library.versions.some((v) => v.id === parentVersionId))
    return "The original version is missing. Start from a video in this project.";
  if (!clips.length || clips.length > 100) return "Choose between 1 and 100 clips.";
  if (new Set(clips.map((c) => c.id)).size !== clips.length)
    return "Each clip needs its own ID, even when two clips share a file.";
  const assets = new Map(library.assets.map((asset) => [asset.id, asset]));
  const sound = (id: string) => {
    const file = assets.get(id);
    return file && !file.simulated && file.kind === "audio" && file.hasAudio;
  };
  if (sequence.audioAssetId && !sound(sequence.audioAssetId))
    return "Choose a soundtrack from this company's audio files.";
  for (const clip of clips) {
    const asset = assets.get(clip.assetId);
    if (!asset || asset.simulated || (asset.kind !== "video" && asset.kind !== "image"))
      return "Choose a picture or movie from this company's files for each clip.";
    if (!clip.name.trim() || clip.name.length > 256)
      return "Give each clip a name of 1–256 characters.";
    if (
      !Number.isSafeInteger(clip.durationFrames) ||
      !Number.isSafeInteger(clip.sourceInFrame) ||
      clip.durationFrames < 1 ||
      clip.sourceInFrame < 0 ||
      (asset.kind === "image" && clip.sourceInFrame !== 0) ||
      clip.sourceInFrame + clip.durationFrames > assetFrames(asset, fps)
    )
      return clip.name + " has an edit outside the source. Check its in and out points.";
    if (clip.voiceAssetId && !sound(clip.voiceAssetId))
      return "Choose a voice track from this company's audio files.";
    if ((clip.voiceInFrame ?? 0) > 86400 * fps) return "Check where the voice track starts.";
  }
  const end = totalFrames(clips);
  if (end > fps * 600) return "Trim the cut to ten minutes or less.";
  if (invalidCaptions(captions, end))
    return "Keep captions inside the cut and in order, with text and no overlaps.";
  return null;
}

export const wholeClip = (clip: StudioTimelineClip, index: number): StudioSelection => ({
  clip: index + 1,
  startFrame: 0,
  endFrame: clip.durationFrames,
});

/** Suggestions may only select existing material. They cannot submit files, text overlays or commands. */
export function validSelection(
  source: StudioTimeline,
  ranges: readonly StudioSelection[],
  maxFrames: number,
) {
  let total = 0;
  if (ranges.length === 0 || ranges.length > 100) return false;
  for (const range of ranges) {
    const clip = source.clips[range.clip - 1];
    if (
      !clip ||
      !Number.isSafeInteger(range.startFrame) ||
      !Number.isSafeInteger(range.endFrame) ||
      range.startFrame < 0 ||
      range.endFrame > clip.durationFrames ||
      range.endFrame <= range.startFrame
    )
      return false;
    total += range.endFrame - range.startFrame;
  }
  return total <= maxFrames;
}

/** Ripple the chosen portions and their captions together. Only manual trims may extend a source. */
export function selectRanges(
  source: StudioTimeline,
  ranges: readonly StudioSelection[],
  assets: readonly StudioAsset[],
  freshId: () => string,
): StudioTimeline {
  const original = timelineOf(source.clips);
  const images = new Set(assets.filter((a) => a.kind === "image").map((a) => a.id));
  const clips: StudioTimelineClip[] = [];
  const captions: StudioCaption[] = [];
  const seen = new Set<string>();
  let cursor = 0;
  let previousEnd = -1;
  let lastCue: StudioCaption | undefined;
  for (const { clip: number, startFrame, endFrame } of ranges) {
    const segment = original[number - 1];
    const clip = source.clips[number - 1];
    if (!clip || !segment || startFrame >= endFrame) continue;
    const durationFrames = endFrame - startFrame;
    clips.push({
      ...clip,
      id: seen.has(clip.id) ? freshId() : clip.id,
      durationFrames,
      sourceInFrame: images.has(clip.assetId) ? 0 : clip.sourceInFrame + startFrame,
      ...(clip.voiceAssetId
        ? { voiceInFrame: Math.max(0, (clip.voiceInFrame ?? 0) + startFrame) }
        : {}),
    });
    seen.add(clip.id);
    const from = segment.startFrame + startFrame;
    const to = segment.startFrame + endFrame;
    for (const cue of source.captions) {
      const start = Math.max(cue.startFrame, from, segment.startFrame);
      const end = Math.min(cue.endFrame, to, segment.startFrame + segment.durationFrames);
      if (end <= start) continue;
      const previous = captions.at(-1);
      // A pause cut can remove the middle of a single subtitle. Keep it as one
      // continuous cue, except when the editor actually repeats source time.
      const join =
        previous &&
        previousEnd <= from &&
        cue === lastCue &&
        previous.endFrame === cursor &&
        start === from;
      if (join) captions.pop();
      captions.push({
        ...cue,
        startFrame: join ? previous.startFrame : cursor + start - from,
        endFrame: cursor + end - from,
      });
      lastCue = cue;
    }
    cursor += durationFrames;
    previousEnd = to;
  }
  return { ...source, clips, captions };
}

/** Preserve breathing room, ignore silent B-roll and avoid producing tiny fragments. */
export function speechRanges(
  index: number,
  frames: number,
  fps: number,
  pauses: readonly Pick<StudioCaption, "startFrame" | "endFrame">[],
) {
  const keep = Math.max(1, Math.round(fps * 0.13));
  const min = Math.max(1, Math.round(fps * 0.3));
  const result: StudioSelection[] = [];
  let startFrame = 0;
  for (const pause of pauses) {
    if (pause.endFrame - pause.startFrame < Math.round(0.55 * fps)) continue;
    const endFrame = Math.min(frames, pause.startFrame + keep);
    if (endFrame - startFrame >= min) result.push({ clip: index + 1, startFrame, endFrame });
    else if (pause.startFrame > startFrame + keep) continue;
    startFrame = Math.max(startFrame, pause.endFrame - keep);
  }
  if (frames - startFrame >= min) result.push({ clip: index + 1, startFrame, endFrame: frames });
  return result.length ? result : [{ clip: index + 1, startFrame: 0, endFrame: frames }];
}

/**
 * Allocate whole frames locally. Reserve speech and captions first, then share the remaining
 * budget among picture edits, returning spare frames when a short source hits its limit.
 */
export function paceSelections(
  timeline: StudioTimeline,
  selections: readonly StudioSelection[],
  seconds: number,
  pacing: "even" | "hook" | "whole" = "even",
) {
  const fps = timeline.format.fps;
  const budget = Math.min(totalFrames(timeline.clips), Math.floor(seconds * fps));
  if (
    !Number.isSafeInteger(budget) ||
    budget < 1 ||
    !validSelection(timeline, selections, Number.MAX_SAFE_INTEGER)
  )
    return null;
  if (validSelection(timeline, selections, budget)) return selections;
  if (pacing === "whole") return null;
  const placed = timelineOf(timeline.clips);
  const plan = selections.map((item, i) => {
    const clip = placed[item.clip - 1]!;
    const full = item.endFrame - item.startFrame;
    const protectedRange =
      !!clip.voiceAssetId ||
      timeline.captions.some(
        (cue) =>
          cue.startFrame < clip.startFrame + item.endFrame &&
          cue.endFrame > clip.startFrame + item.startFrame,
      );
    const min = protectedRange ? full : Math.min(full, Math.max(1, Math.round(fps * 0.35)));
    const weight = pacing === "hook" ? (i === 0 ? 2 : i === selections.length - 1 ? 4 : 3) : 1;
    return { item, full, duration: min, weight };
  });
  let free = budget - plan.reduce((sum, entry) => sum + entry.duration, 0);
  if (free < 0) return null;
  while (free > 0) {
    const available = plan.filter((entry) => entry.duration < entry.full);
    if (!available.length) break;
    const unit = free / available.reduce((sum, entry) => sum + entry.weight, 0);
    for (const entry of available) {
      const add = Math.min(
        free,
        entry.full - entry.duration,
        Math.max(1, Math.floor(unit * entry.weight)),
      );
      entry.duration += add;
      free -= add;
    }
  }
  return plan.map(({ item, duration }) => ({ ...item, endFrame: item.startFrame + duration }));
}

export const editableClip = (clip: StudioClip): StudioTimelineClip[] => {
  if (!clip.assetId) return [];
  return [
    {
      id: clip.shotId,
      name: clip.name.trim().slice(0, 256) || clip.shotId,
      assetId: clip.assetId,
      sourceInFrame: clip.sourceInFrame,
      durationFrames: clip.durationFrames,
      ...(clip.voiceAssetId
        ? { voiceAssetId: clip.voiceAssetId, voiceInFrame: clip.voiceInFrame ?? 0 }
        : {}),
      ...(clip.crop ? { crop: clip.crop } : {}),
      ...(clip.overlay ? { overlay: clip.overlay } : {}),
      ...(clip.gain !== undefined ? { gain: clip.gain } : {}),
    },
  ];
};

/** A saved version keeps the Studio sequence even after a separate master is attached. */
export function versionTimeline(version: StudioVersion): StudioTimeline | null {
  const clips = version.clips.flatMap(editableClip);
  if (clips.length !== version.clips.length || !clips.length) return null;
  return {
    format: version.format,
    parentVersionId: version.id,
    clips,
    captions: version.captions ?? [],
    audioAssetId: version.audioAssetId ?? null,
    ...(version.audioGain !== undefined ? { audioGain: version.audioGain } : {}),
  };
}
