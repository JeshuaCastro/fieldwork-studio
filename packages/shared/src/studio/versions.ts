import type {
  StudioChange,
  StudioClip,
  StudioDraft,
  StudioFormat,
  StudioRelease,
  StudioShot,
  StudioTake,
  StudioVersion,
} from "@t3tools/contracts";

import { sceneOf } from "./performance.ts";
import { referencedCharacterIds, outputOf, resolveInput, type StudioLibrary } from "./graph.ts";

export interface DraftClip extends StudioClip {
  /** A still standing in for a shot whose motion has not been made. */
  readonly placeholder: boolean;
}

/** What a shot shows now: its chosen take, or the still it starts from. */
export const clipOf = (shot: StudioShot, library: StudioLibrary): DraftClip => {
  const output =
    shot.nodes.find((node) => node.id === shot.outputNodeId) ??
    shot.nodes.findLast((node) => node.kind === "video") ??
    shot.nodes.at(-1);
  const direction = sceneOf(output);
  const start = output?.startFrame;
  const source = start?.type === "follow" ? shot.nodes.find((n) => n.id === start.nodeId) : output;
  const cast =
    direction && source
      ? [...referencedCharacterIds(source, shot)].map((id) =>
          library.characters.find((p) => p.id === id),
        )
      : [];
  const creator = cast.find((p) => p?.kind === "actor" || p?.kind === "character");
  const product = cast.find((p) => p?.kind === "product");
  const base = {
    ...(direction && output
      ? {
          scene: {
            direction,
            creator: creator?.name ?? "",
            creatorId: creator?.id ?? null,
            product: product?.name ?? "",
            productId: product?.id ?? null,
            option: output.name,
          },
        }
      : {}),
    shotId: shot.id,
    name: shot.name,
    sourceInFrame: shot.sourceInFrame,
    durationFrames: shot.durationFrames,
    ...(shot.crop ? { crop: shot.crop } : {}),
    ...(shot.overlay ? { overlay: shot.overlay } : {}),
    ...(shot.gain !== undefined ? { gain: shot.gain } : {}),
    ...(shot.voiceInFrame !== undefined ? { voiceInFrame: shot.voiceInFrame } : {}),
    ...(shot.voiceAssetId ? { voiceAssetId: shot.voiceAssetId } : {}),
  };
  const describe = (assetId: string, takeId: string | null, placeholder: boolean): DraftClip => ({
    ...base,
    assetId,
    takeId,
    sha256: library.assets.find((asset) => asset.id === assetId)?.sha256 ?? null,
    placeholder,
  });
  if (output !== undefined) {
    const own = outputOf(shot, output.id, library);
    if (own.ok) return describe(own.assetId, output.selected?.takeId ?? null, false);
    if (output.startFrame !== null) {
      const still = resolveInput(shot, output.startFrame, library);
      if (still.ok) return describe(still.assetId, null, true);
    }
  }
  return { ...base, assetId: null, takeId: null, sha256: null, placeholder: true };
};

export const clipsOf = (draft: StudioDraft, library: StudioLibrary): ReadonlyArray<DraftClip> =>
  draft.shots.map((shot) => clipOf(shot, library));

export const timelineOf = <Clip extends Pick<StudioClip, "durationFrames">>(
  clips: ReadonlyArray<Clip>,
): ReadonlyArray<Clip & { readonly startFrame: number }> => {
  let startFrame = 0;
  return clips.map((clip) => {
    const placed = { ...clip, startFrame };
    startFrame += clip.durationFrames;
    return placed;
  });
};

export const totalFrames = (clips: ReadonlyArray<Pick<StudioClip, "durationFrames">>) =>
  clips.reduce((sum, clip) => sum + clip.durationFrames, 0);

const seconds = (frames: number, fps: number) => `${Number((frames / fps).toFixed(2)).toString()}s`;

/** The actual differences from the parent cut, by shot. */
export const changesBetween = (
  parent: Pick<StudioVersion, "clips" | "format"> | null,
  clips: ReadonlyArray<StudioClip>,
  fps: number,
): ReadonlyArray<StudioChange> => {
  if (parent === null) return [];
  const changes: Array<StudioChange> = [];
  for (const [index, clip] of clips.entries()) {
    const previous = parent.clips.find((candidate) => candidate.shotId === clip.shotId);
    if (previous === undefined) {
      changes.push({ shotId: clip.shotId, field: "shot", from: "", to: `Added ${clip.name}` });
      continue;
    }
    if (previous.sha256 !== clip.sha256) {
      changes.push({
        shotId: clip.shotId,
        field: "footage",
        from: previous.takeId ?? previous.assetId ?? "",
        to: clip.takeId ?? clip.assetId ?? "",
      });
    }
    if ((previous.voiceAssetId ?? null) !== (clip.voiceAssetId ?? null)) {
      changes.push({
        shotId: clip.shotId,
        field: "voice",
        from: previous.voiceAssetId ?? "",
        to: clip.voiceAssetId ?? "",
      });
    }
    const framing = (item: StudioClip) =>
      item.crop ? `Fill ${item.crop.x}, ${item.crop.y}` : "Fit";
    if (framing(previous) !== framing(clip))
      changes.push({
        shotId: clip.shotId,
        field: "framing",
        from: framing(previous),
        to: framing(clip),
      });
    const title = (item: StudioClip) =>
      [item.overlay?.text, item.overlay?.detail].filter(Boolean).join(" · ");
    const layout = ({ overlay }: StudioClip) =>
      overlay
        ? [
            overlay.style,
            overlay.position,
            overlay.color,
            Math.round((overlay.scale ?? 1) * 100) + "%",
          ].join(" · ")
        : "";
    if (title(previous) !== title(clip))
      changes.push({
        shotId: clip.shotId,
        field: "on-screen text",
        from: title(previous),
        to: title(clip),
      });
    if (previous.overlay && clip.overlay && layout(previous) !== layout(clip))
      changes.push({
        shotId: clip.shotId,
        field: "text style",
        from: layout(previous),
        to: layout(clip),
      });
    if ((previous.gain ?? 1) !== (clip.gain ?? 1))
      changes.push({
        shotId: clip.shotId,
        field: "sound level",
        from: String(previous.gain ?? 1),
        to: String(clip.gain ?? 1),
      });
    if ((previous.voiceInFrame ?? 0) !== (clip.voiceInFrame ?? 0))
      changes.push({
        shotId: clip.shotId,
        field: "voice timing",
        from: String(previous.voiceInFrame ?? 0),
        to: String(clip.voiceInFrame ?? 0),
      });
    if (previous.durationFrames !== clip.durationFrames) {
      changes.push({
        shotId: clip.shotId,
        field: "length",
        from: seconds(previous.durationFrames, parent.format.fps),
        to: seconds(clip.durationFrames, fps),
      });
    }
    if (previous.sourceInFrame !== clip.sourceInFrame) {
      changes.push({
        shotId: clip.shotId,
        field: "in point",
        from: seconds(previous.sourceInFrame, parent.format.fps),
        to: seconds(clip.sourceInFrame, fps),
      });
    }
    const was = parent.clips.indexOf(previous);
    if (was !== index) {
      changes.push({
        shotId: clip.shotId,
        field: "position",
        from: String(was + 1),
        to: String(index + 1),
      });
    }
  }
  for (const previous of parent.clips) {
    if (!clips.some((clip) => clip.shotId === previous.shotId)) {
      changes.push({
        shotId: previous.shotId,
        field: "shot",
        from: `Had ${previous.name}`,
        to: "Removed",
      });
    }
  }
  return changes;
};

type VersionContent = Pick<
  StudioVersion,
  "clips" | "format" | "captions" | "audioAssetId" | "audioGain" | "masterAssetId"
>;

/** The finished file, unless the one clip here is that same file and so already describes it. */
const opaqueFile = ({ masterAssetId, clips }: VersionContent) =>
  clips.length === 1 && clips[0]?.assetId === masterAssetId ? null : masterAssetId;

const sizeOf = ({ width, height }: StudioFormat) => `${width}×${height}`;
const linesOf = (captions: StudioDraft["captions"] | undefined) =>
  captions === undefined ? "Not recorded" : captions.map((cue) => cue.text.trim()).join(" / ");

/** What a drawn clip says differently, or null when either side is not the same kind of graphic. */
const graphicChanges = (
  was: StudioClip,
  now: StudioClip,
  takes: ReadonlyArray<StudioTake>,
): ReadonlyArray<StudioChange> | null => {
  const [before, after] = [was, now].map(
    (clip) => takes.find((take) => take.id === clip.takeId)?.component,
  );
  if (!before || !after || before.id !== after.id) return null;
  const changes: Array<StudioChange> = [];
  for (const id of new Set([...Object.keys(before.fields), ...Object.keys(after.fields)])) {
    const [from, to] = [String(before.fields[id] ?? ""), String(after.fields[id] ?? "")];
    if (from !== to)
      changes.push({
        shotId: now.shotId,
        field: /^#|^\d*$/u.test(from + to) ? "style" : "text",
        from,
        to,
      });
  }
  if (before.version !== after.version)
    changes.push({
      shotId: now.shotId,
      field: "template",
      from: before.version,
      to: after.version,
    });
  return changes;
};

/**
 * Everything different about a video, not only its shots: words on screen, captions, music, shape
 * and whether it left for another editor. A test can only claim one change when this lists one.
 */
export const versionChanges = (
  from: VersionContent | null,
  next: VersionContent,
  takes: ReadonlyArray<StudioTake>,
): ReadonlyArray<StudioChange> => {
  if (from === null) return [];
  const [first, ending] = next.clips;
  // Work on a finished file starts from that file, whatever shots it was once cut from. A cover
  // over part of it splits it in two, which moves nothing people see.
  const covered =
    !!from.masterAssetId &&
    first !== undefined &&
    first.assetId === from.masterAssetId &&
    from.clips[0]?.assetId !== from.masterAssetId;
  const parent = covered ? { ...from, clips: [first] } : from;
  const coverOnImport =
    !!from.masterAssetId &&
    from.clips.length === 1 &&
    first?.assetId === from.masterAssetId &&
    first.shotId === from.clips[0]?.shotId &&
    next.clips.length === 2 &&
    ending?.shotId === first.shotId + "-ending" &&
    ending.sourceInFrame === first.durationFrames &&
    first.durationFrames + ending.durationFrames === from.clips[0].durationFrames &&
    takes.some((take) => take.id === ending.takeId && take.component);
  const resized = sizeOf(parent.format) !== sizeOf(next.format);
  const changes = changesBetween(parent, next.clips, next.format.fps).flatMap((change) => {
    // The original continues underneath the card. Only the added card changed.
    if (coverOnImport && change.shotId === first?.shotId && change.field === "length") return [];
    if (change.field !== "footage") return [change];
    const was = parent.clips.find((clip) => clip.shotId === change.shotId);
    const now = next.clips.find((clip) => clip.shotId === change.shotId);
    const drawn = was && now ? graphicChanges(was, now, takes) : null;
    // The same graphic drawn in another shape is not new footage.
    return drawn === null || (drawn.length === 0 && !resized) ? [change] : drawn;
  });
  const add = (field: string, from: string, to: string) =>
    changes.push({ shotId: null, field, from, to });
  if (resized) add("size", sizeOf(parent.format), sizeOf(next.format));
  if (parent.format.fps !== next.format.fps)
    add("frame rate", String(parent.format.fps), String(next.format.fps));
  if ((parent.audioAssetId ?? null) !== (next.audioAssetId ?? null))
    add("music", parent.audioAssetId ?? "", next.audioAssetId ?? "");
  if (next.audioAssetId && parent.audioGain !== next.audioGain)
    add("music level", String(parent.audioGain ?? "auto"), String(next.audioGain ?? "auto"));
  const [was, now] = [parent.captions, next.captions];
  if (was && now && was.length === now.length) {
    for (const [index, cue] of now.entries())
      if (was[index]?.text !== cue.text) add("captions", was[index]?.text ?? "", cue.text);
    if (
      now.some(
        (cue, index) =>
          cue.startFrame !== was[index]?.startFrame || cue.endFrame !== was[index]?.endFrame,
      )
    )
      add("caption timing", "", "");
    if (
      now.some(
        (cue, index) =>
          cue.appearance?.style !== was[index]?.appearance?.style ||
          cue.appearance?.position !== was[index]?.appearance?.position,
      )
    )
      add("caption style", "", "");
  } else if ((was?.length ?? 0) + (now?.length ?? 0) > 0)
    add("captions", linesOf(was), linesOf(now));
  const [wasFile, isFile] = [opaqueFile(parent), opaqueFile(next)];
  if (wasFile !== isFile)
    changes.push({
      shotId: null,
      field: "finished file",
      from: wasFile ?? "",
      to: isFile ?? "",
    });
  // The shots describe a file only until somebody finishes it elsewhere.
  return wasFile !== null || isFile !== null
    ? changes.map((change) => ({ ...change, reported: true }))
    : changes;
};

/** Two posts compared as people saw them: the video, its words, and where it was and led. */
export const postChanges = (
  control: StudioRelease,
  compared: StudioRelease,
  campaign: {
    readonly versions: ReadonlyArray<StudioVersion>;
    readonly takes: ReadonlyArray<StudioTake>;
  },
): ReadonlyArray<StudioChange> => {
  const [from, to] = [control, compared].map((release) =>
    campaign.versions.find((version) => version.id === release.versionId),
  );
  const post = (
    field: "caption" | "offer" | "landingUrl" | "channel" | "accountId",
    label: string,
  ) =>
    control[field] === compared[field]
      ? []
      : [{ shotId: null, field: label, from: control[field], to: compared[field] }];
  return [
    ...(from && to ? versionChanges(from, to, campaign.takes) : []),
    ...post("caption", "caption"),
    ...post("offer", "offer"),
    ...post("landingUrl", "link"),
    ...post("channel", "channel"),
    ...post("accountId", "account"),
  ];
};

/** `utm_content` carries the release tag, which is the only join to store orders. */
export const trackedUrl = (landingUrl: string, tag: string, channel: string, campaign: string) => {
  if (!URL.canParse(landingUrl)) return landingUrl;
  const url = new URL(landingUrl);
  const source =
    channel === "meta_ads"
      ? "meta"
      : channel === "tiktok_ads"
        ? "tiktok"
        : channel === "google_ads"
          ? "google"
          : channel;
  url.searchParams.set("utm_source", source);
  url.searchParams.set(
    "utm_medium",
    channel === "google_ads"
      ? "cpc"
      : channel === "meta_ads" || channel === "tiktok_ads"
        ? "paid_social"
        : "social",
  );
  url.searchParams.set(
    "utm_campaign",
    campaign.toLowerCase().replace(/[^a-z0-9]+/gu, "") || "campaign",
  );
  url.searchParams.set("utm_content", tag);
  return url.toString();
};
