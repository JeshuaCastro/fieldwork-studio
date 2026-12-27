import type {
  AssetResource,
  StudioAsset,
  StudioCampaignView,
  StudioChatGroup,
  StudioShot,
  ThreadId,
} from "@t3tools/contracts";
import { selectedScene } from "@t3tools/shared/studio/ugc";
import { clipOf } from "@t3tools/shared/studio/versions";

/** One frame of a row, from a shot or straight from a file in the chat. */
export interface BoardClip {
  readonly id: string;
  readonly name: string;
  /** The words over it. */
  readonly line: string;
  /** What it should show, for a frame that has no picture yet. */
  readonly text: string;
  readonly seconds: number;
  readonly from: number;
  readonly media: {
    readonly kind: "image" | "video";
    readonly resource: AssetResource;
    readonly asset: StudioAsset | undefined;
  } | null;
  readonly voice: string | null;
  readonly shot: StudioShot | null;
  readonly path: string | null;
}

export interface BoardRow {
  readonly id: string;
  readonly name: string;
  readonly angle: string;
  readonly from: "direction" | "chat";
  readonly current: boolean;
  readonly clips: ReadonlyArray<BoardClip>;
}

/** Sound on, a still for three seconds: how a file from the chat plays before anyone times it. */
const STILL_SECONDS = 3;

const promptOf = (shot: StudioShot) =>
  shot.nodes.find((n) => n.kind === "image")?.prompt.trim() ||
  shot.nodes.find((n) => n.kind === "video")?.prompt.trim() ||
  "";

export function shotClip(c: StudioCampaignView, shot: StudioShot): BoardClip {
  const { fps } = c.draft.format;
  const clip = clipOf(shot, c);
  const asset = c.assets.find((item) => item.id === clip.assetId);
  return {
    id: shot.id,
    name: shot.name,
    line: shot.line?.trim() || selectedScene(shot)?.line.trim() || "",
    text: shot.description.trim() || promptOf(shot),
    seconds: shot.durationFrames / fps,
    from: shot.sourceInFrame / fps,
    media:
      asset && (asset.kind === "image" || asset.kind === "video")
        ? { kind: asset.kind, resource: { _tag: "studio-media", assetId: asset.id }, asset }
        : null,
    voice: shot.voiceAssetId ?? null,
    shot,
    path: null,
  };
}

export const chatClips = (group: StudioChatGroup, threadId: ThreadId): ReadonlyArray<BoardClip> =>
  group.items.map(({ path, name, kind }, index) => ({
    id: path,
    name: group.drawn || /^\d+$/u.test(name) ? String(index + 1) : name,
    line: "",
    text: "",
    seconds: STILL_SECONDS,
    from: 0,
    media: { kind, resource: { _tag: "media-file", threadId, path }, asset: undefined },
    voice: null,
    shot: null,
    path,
  }));

export const lengthOf = (clips: ReadonlyArray<BoardClip>) =>
  clips.reduce((sum, clip) => sum + clip.seconds, 0);

export const startOf = (clips: ReadonlyArray<BoardClip>, id: string) => {
  let at = 0;
  for (const clip of clips) {
    if (clip.id === id) return at;
    at += clip.seconds;
  }
  return 0;
};

/** The frame on screen at a moment, and how far into it that is. The last one stays up. */
export function frameAt(clips: ReadonlyArray<BoardClip>, at: number) {
  let start = 0;
  for (const [index, clip] of clips.entries()) {
    if (at < start + clip.seconds - 0.0005) return { index, offset: at - start };
    start += clip.seconds;
  }
  return { index: clips.length - 1, offset: clips.at(-1)?.seconds ?? 0 };
}

export const clock = (seconds: number) => {
  const whole = Math.floor(seconds + 0.05);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};
