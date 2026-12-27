import type {
  StudioCampaignView,
  StudioClientReview,
  StudioReviewChange,
  StudioReviewDecision,
  StudioReviewItem,
  StudioReviewPage,
  StudioVersion,
} from "@t3tools/contracts";

import { timelineOf, versionChanges } from "./versions.ts";

type Reviews = Pick<StudioCampaignView, "clientReviews">;

/** The file people watch: a finished movie from an editor stands in for the rough cut. */
export const fileIdOf = (version: Pick<StudioVersion, "masterAssetId" | "renderAssetId">) =>
  version.masterAssetId ?? version.renderAssetId;

/** Only restore the exact posted file and an opening whose source take is still present. */
export function postedOpening(
  c: Pick<StudioCampaignView, "assets" | "takes">,
  post: StudioCampaignView["releases"][number] | undefined,
  version: StudioVersion | undefined,
) {
  const clip = version?.clips[0];
  if (
    !version ||
    !post?.liveAt ||
    post.simulated ||
    post.versionId !== version.id ||
    !post.frozen ||
    post.frozen.assetId !== fileIdOf(version) ||
    version.shotMapping === "unverified" ||
    !clip?.assetId ||
    !clip.takeId ||
    !c.assets.some((a) => a.id === clip.assetId && a.kind === "video") ||
    !c.takes.some(
      (t) =>
        t.id === clip.takeId &&
        t.shotId === clip.shotId &&
        t.assetIds.some((id) => id === clip.assetId),
    )
  )
    return null;
  return clip;
}

/** Another video has taken its place. */
export const isReplaced = (version: StudioVersion, versions: ReadonlyArray<StudioVersion>) =>
  versions.some((other) => other.replacesId === version.id);

export const linkIsOpen = ({ link }: StudioClientReview, now: number) =>
  link.closedAt === null && Date.parse(link.expiresAt) > now;

/** What the client is being shown now: the newest of each video, without the ones taken back. */
export const currentItems = (review: StudioClientReview): ReadonlyArray<StudioReviewItem> => {
  const shown = review.items.filter((item) => item.withdrawnAt === null);
  const replaced = new Set(shown.map((item) => item.previousItemId));
  return shown.filter((item) => !replaced.has(item.id));
};

/** Each person's latest answer counts, whoever else has answered. */
const latestAnswers = (decisions: ReadonlyArray<StudioReviewDecision>) => {
  const latest = new Map<string, StudioReviewDecision>();
  for (const decision of decisions) {
    const { browserId, name } = decision.person;
    const said = `name:${name.toLowerCase()}`;
    // The team can write down a change of mind for someone who first answered on the page.
    if (browserId === null)
      for (const [key, earlier] of latest)
        if (earlier.person.name.toLowerCase() === name.toLowerCase()) latest.delete(key);
    latest.delete(said);
    latest.set(browserId ?? said, decision);
  }
  return [...latest.values()].filter((decision) => decision.decision !== "withdrawn");
};

export type SignOff =
  | {
      readonly status: "approved" | "changes";
      readonly answer: StudioReviewDecision;
      readonly reviewId: string;
    }
  | { readonly status: "waiting" };

export const itemSignOff = (review: StudioClientReview, itemId: string): SignOff => {
  const answers = latestAnswers(review.decisions.filter((d) => d.itemId === itemId));
  const answer =
    answers.findLast((d) => d.decision === "changes") ??
    answers.findLast((d) => d.decision === "approved");
  return answer === undefined || answer.decision === "withdrawn"
    ? { status: "waiting" }
    : { status: answer.decision, answer, reviewId: review.id };
};

export interface PostContent {
  readonly sha256: string;
  readonly caption: string;
  readonly landingUrl: string;
}
const sameContent = (item: StudioReviewItem, post: PostContent) =>
  item.sha256 === post.sha256 &&
  item.caption.trim() === post.caption.trim() &&
  item.landingUrl.trim() === post.landingUrl.trim();

/**
 * Whether the client approved exactly this file, caption and link. Nothing marks an approval as
 * out of date: a different file or a different word simply has no approval of its own.
 */
export const clientSignOff = (campaign: Reviews, post: PostContent): SignOff => {
  let latest: SignOff = { status: "waiting" };
  for (const review of campaign.clientReviews ?? [])
    for (const item of review.items) {
      if (item.withdrawnAt !== null || !sameContent(item, post)) continue;
      const signOff = itemSignOff(review, item.id);
      if (
        signOff.status !== "waiting" &&
        (latest.status === "waiting" || signOff.answer.at >= latest.answer.at)
      )
        latest = signOff;
    }
  return latest;
};

/** Only reuse review text for the same cut and file, while it is still approved. */
export function postCopy(
  c: Pick<StudioCampaignView, "clientReviews" | "assets" | "releases" | "draft">,
  version: StudioVersion,
) {
  const hash = c.assets.find((a) => a.id === fileIdOf(version))?.sha256;
  if (hash) {
    for (const review of (c.clientReviews ?? []).toReversed()) {
      const approved = currentItems(review).findLast(
        (item) =>
          item.versionId === version.id &&
          item.sha256 === hash &&
          clientSignOff(c, item).status === "approved",
      );
      if (approved) return { caption: approved.caption, landingUrl: approved.landingUrl };
    }
  }
  for (const review of (c.clientReviews ?? []).toReversed()) {
    const existing = currentItems(review).findLast(
      (item) => item.versionId === version.id && item.sha256 === hash,
    );
    if (existing) return { caption: existing.caption, landingUrl: existing.landingUrl };
  }
  const prior =
    c.releases.findLast((r) => r.versionId === version.id) ??
    c.releases.find((r) => r.id === version.test?.controlReleaseId);
  return { caption: prior?.caption ?? "", landingUrl: prior?.landingUrl ?? c.draft.landingUrl };
}

/** The approval a client gave this video's current file with any caption, for lists of videos. */
export const versionSignOff = (campaign: Reviews, sha256: string | undefined): SignOff => {
  for (const review of (campaign.clientReviews ?? []).toReversed()) {
    const item = review.items.findLast((i) => i.withdrawnAt === null && i.sha256 === sha256);
    if (item) return itemSignOff(review, item.id);
  }
  return { status: "waiting" };
};

const lineageOf = (version: StudioVersion, versions: ReadonlyArray<StudioVersion>) => {
  const line: Array<StudioVersion> = [];
  for (
    let current: StudioVersion | undefined = version;
    current !== undefined && !line.includes(current);
  ) {
    line.push(current);
    const from: string | null = current.replacesId ?? current.parentId;
    current = versions.find((candidate) => candidate.id === from);
  }
  return line;
};

/** A client who is asked to approve one cut expects to approve what is made from it too. */
export const needsClient = (
  campaign: Reviews & Pick<StudioCampaignView, "versions">,
  version: StudioVersion,
) => {
  const line = new Set(lineageOf(version, campaign.versions).map((v) => v.id));
  return (campaign.clientReviews ?? []).some(
    (review) =>
      review.canApprove &&
      review.items.some((item) => item.withdrawnAt === null && line.has(item.versionId)),
  );
};

/** The item in this review that a video follows, so the client sees what changed since. */
export const previousItemFor = (
  review: StudioClientReview | undefined,
  version: StudioVersion,
  versions: ReadonlyArray<StudioVersion>,
): StudioReviewItem | null => {
  const shown = review ? currentItems(review) : [];
  for (const ancestor of lineageOf(version, versions)) {
    const item = shown.find((candidate) => candidate.versionId === ancestor.id);
    if (item) return item;
    // Made to stand beside its original, so the client keeps both.
    if (ancestor.replacesId === null) break;
  }
  return null;
};

/** The one place that decides what leaves for the review page. */
export const reviewPage = (
  campaign: Pick<StudioCampaignView, "client">,
  review: StudioClientReview,
  browserId: string,
): StudioReviewPage => {
  const notesOn = (itemId: string) =>
    review.notes
      .filter((note) => note.itemId === itemId)
      .map(({ id, person, atSeconds, text, at, state, reply }) => ({
        id,
        name: person.name,
        mine: person.browserId === browserId,
        atSeconds,
        text,
        at,
        state,
        reply,
      }));
  return {
    title: review.title,
    clientName: campaign.client.name,
    canApprove: review.canApprove,
    expiresAt: review.link.expiresAt,
    items: currentItems(review).map((item) => {
      const before = review.items.find(
        (other) => other.id === item.previousItemId && other.withdrawnAt === null,
      );
      return {
        id: item.id,
        name: item.name,
        width: item.width,
        height: item.height,
        caption: item.caption,
        landingUrl: item.landingUrl,
        changes: item.changes,
        notes: notesOn(item.id),
        answers: latestAnswers(review.decisions.filter((d) => d.itemId === item.id)).flatMap(
          ({ decision, person, at }) =>
            decision === "withdrawn"
              ? []
              : [{ name: person.name, mine: person.browserId === browserId, decision, at }],
        ),
        before: before === undefined ? null : { id: before.id, notes: notesOn(before.id) },
      };
    }),
  };
};

/** The file behind something the page shows, or null for anything else in the review. */
export const reviewFile = (review: StudioClientReview, itemId: string): string | null => {
  const shown = currentItems(review);
  const item = review.items.find((i) => i.id === itemId && i.withdrawnAt === null);
  return item && (shown.includes(item) || shown.some((i) => i.previousItemId === item.id))
    ? item.assetId
    : null;
};

/** Changes whose before and after are our own record ids, which mean nothing to a client. */
const UNREADABLE = new Set(["footage", "voice", "music", "finished file", "template"]);

/** What is different from the item the client saw before, in words that carry no internal ids. */
export const reviewChanges = (
  previous: StudioReviewItem,
  before: StudioVersion | undefined,
  version: StudioVersion,
  post: Pick<PostContent, "caption" | "landingUrl">,
  takes: StudioCampaignView["takes"],
): ReadonlyArray<StudioReviewChange> => {
  const placed = timelineOf(version.clips);
  const video = (before ? versionChanges(before, version, takes) : []).map((change) => {
    const clip = placed.find((item) => item.shotId === change.shotId);
    const hidden = UNREADABLE.has(change.field);
    return {
      field: change.field,
      shot: clip?.name ?? "",
      from: hidden ? "" : change.from,
      to: hidden ? "" : change.to,
      atSeconds: clip ? clip.startFrame / version.format.fps : null,
      reported: change.reported ?? false,
    };
  });
  const words = (field: string, from: string, to: string) =>
    from.trim() === to.trim()
      ? []
      : [{ field, shot: "", from, to, atSeconds: null, reported: false }];
  return [
    ...video,
    ...words("caption", previous.caption, post.caption),
    ...words("link", previous.landingUrl, post.landingUrl),
  ];
};
