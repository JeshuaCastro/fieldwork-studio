import type { StudioChannel, StudioPostingChannel, StudioPostSettings } from "@t3tools/contracts";

const POSTING: ReadonlySet<string> = new Set(["instagram", "facebook", "tiktok", "youtube"]);
export const postsItself = (channel: StudioChannel): channel is StudioPostingChannel =>
  POSTING.has(channel);

const CAPTION_LIMIT = { instagram: 2200, facebook: 63206, tiktok: 2200, youtube: 5000 } as const;

export type PostProblem =
  | "caption"
  | "title"
  | "privacy"
  | "kids"
  | "commercial_private"
  | { readonly tooLong: number };

/** The first thing the platform would refuse, checked before anything is uploaded. */
export function postProblem(
  channel: StudioPostingChannel,
  post: {
    readonly caption: string;
    readonly settings: StudioPostSettings;
    readonly seconds: number | null;
    readonly maxSeconds?: number | null;
    /** What the account allows now, when that is known. */
    readonly privacy?: ReadonlyArray<string>;
  },
): PostProblem | null {
  const { settings, seconds, maxSeconds } = post;
  if (post.caption.length > CAPTION_LIMIT[channel]) return "caption";
  if (maxSeconds && seconds !== null && seconds > maxSeconds) return { tooLong: maxSeconds };
  if (channel === "instagram" || channel === "facebook") return null;
  if (!settings.privacy || (post.privacy && !post.privacy.includes(settings.privacy)))
    return "privacy";
  if (channel === "youtube") {
    if (!settings.title?.trim() || /[<>]/u.test(settings.title)) return "title";
    return settings.madeForKids === undefined ? "kids" : null;
  }
  return settings.paidPartnership && settings.privacy === "SELF_ONLY" ? "commercial_private" : null;
}

/** People paste a link more often than an id. Instagram's links carry a short code instead of one. */
export function postIdOf(channel: StudioChannel, text: string): string {
  const value = text.trim();
  const url = URL.parse(value);
  if (!url || !/^https?:$/u.test(url.protocol)) return value;
  const host = url.hostname.replace(/^(?:www|m)\./u, "");
  const found =
    channel === "tiktok" && host === "tiktok.com"
      ? /\/video\/(\d+)/u.exec(url.pathname)?.[1]
      : channel === "instagram" && host === "instagram.com"
        ? /\/(?:reels?|p|tv)\/([\w-]+)/u.exec(url.pathname)?.[1]
        : channel === "facebook" && host === "facebook.com"
          ? (url.searchParams.get("v") ??
            /\/(?:reel|videos)\/(?:[^/]+\/)?(\d+)/u.exec(url.pathname)?.[1])
          : channel === "youtube" && host === "youtu.be"
            ? url.pathname.split("/")[1]
            : channel === "youtube" && host === "youtube.com"
              ? (url.searchParams.get("v") ??
                /\/(?:shorts|live)\/([\w-]+)/u.exec(url.pathname)?.[1])
              : undefined;
  return found || value;
}
