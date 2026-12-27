import {
  StudioError,
  type StudioCampaignView,
  type StudioClientReview,
  type StudioReviewAnswer,
  type StudioReviewCommand,
  type StudioReviewDecision,
  type StudioReviewItem,
  type StudioReviewNote,
} from "@t3tools/contracts";
import {
  currentItems,
  fileIdOf,
  linkIsOpen,
  previousItemFor,
  reviewChanges,
} from "@t3tools/shared/studio/clientReview";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as PayloadSigner from "../auth/PayloadSigner.ts";
import { base64UrlEncode, timingSafeEqualBase64Url } from "../auth/utils.ts";
import { StudioActor } from "./actor.ts";
import type { Change } from "./campaign.ts";

const MAX_ITEMS = 100;
/** Anyone with the link can write, so one review cannot grow the campaign without end. */
const MAX_ANSWERS = 500;

export const linkClosed = new StudioError({
  code: "blocked",
  message: "This link is closed or has expired.",
});

/** 128 bits, which keeps the link short and is still far beyond guessing. */
const INVITE_SIGNATURE_BYTES = 16;

export type ReviewLinks = Effect.Success<typeof makeReviewLinks>;
/**
 * Both tokens are derived from the link's id, so nothing secret is stored, and closing or renewing
 * a link ends every token made for it.
 */
export const makeReviewLinks = Effect.gen(function* () {
  const signer = yield* PayloadSigner.make("studio-review-signing-key");
  const inviteSignature = (linkId: string) =>
    signer
      .sign(`review-link:${linkId}`)
      .pipe(
        Effect.map((signature) =>
          base64UrlEncode(Buffer.from(signature, "base64url").subarray(0, INVITE_SIGNATURE_BYTES)),
        ),
      );
  const sessionPayload = (linkId: string, browserId: string) =>
    `review-session:${linkId}.${browserId}`;
  return {
    invite: (linkId: string) =>
      inviteSignature(linkId).pipe(
        Effect.map((signature) => `${linkId}.${signature}`),
        Effect.orDie,
      ),
    readInvite: Effect.fnUntraced(function* (credential: string) {
      const [linkId, signature, extra] = credential.split(".");
      if (!linkId || !signature || extra !== undefined) return yield* linkClosed;
      const expected = yield* inviteSignature(linkId).pipe(Effect.orDie);
      if (!timingSafeEqualBase64Url(signature, expected)) return yield* linkClosed;
      return linkId;
    }),
    session: (linkId: string, browserId: string) =>
      signer.sign(sessionPayload(linkId, browserId)).pipe(
        Effect.map((signature) => `${linkId}.${browserId}.${signature}`),
        Effect.orDie,
      ),
    readSession: Effect.fnUntraced(function* (token: string) {
      const [linkId, browserId, signature, extra] = token.split(".");
      if (!linkId || !browserId || !signature || extra !== undefined) return yield* linkClosed;
      if (!(yield* signer.verify(sessionPayload(linkId, browserId), signature).pipe(Effect.orDie)))
        return yield* linkClosed;
      return { linkId, browserId };
    }),
  };
});

/** The review a link opens right now, or the same refusal for every reason it does not. */
export const openReview = Effect.fnUntraced(function* (
  c: StudioCampaignView | null,
  linkId: string,
) {
  const review = c?.clientReviews?.find((item) => item.link.id === linkId);
  const now = DateTime.toEpochMillis(yield* DateTime.now);
  if (!c || !review || !linkIsOpen(review, now)) return yield* linkClosed;
  return { c, review };
});

const withReview = (c: StudioCampaignView, review: StudioClientReview): StudioCampaignView => ({
  ...c,
  clientReviews: c.clientReviews?.some((item) => item.id === review.id)
    ? c.clientReviews.map((item) => (item.id === review.id ? review : item))
    : [...(c.clientReviews ?? []), review],
});

const invalid = (message: string) => new StudioError({ code: "invalid", message });
const missing = (message: string) => new StudioError({ code: "not_found", message });
const full = new StudioError({
  code: "blocked",
  message: "This review is full. Start a new one.",
});
const hasRoom = (review: StudioClientReview) =>
  review.notes.length + review.decisions.length < MAX_ANSWERS;

const expiry = (now: string, days: number) =>
  DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(Date.parse(now)), { days }));

interface Ids {
  readonly record: Effect.Effect<string>;
  readonly link: Effect.Effect<string>;
}

const newItems = Effect.fn("Studio.newReviewItems")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioReviewCommand, { type: "review.send" }>,
  previous: StudioClientReview | undefined,
  ids: Ids,
  now: string,
) {
  const added: Array<StudioReviewItem> = [];
  if (cmd.items.length === 0) return yield* invalid("Choose a video to send.");
  if (new Set(cmd.items.map((item) => item.versionId)).size !== cmd.items.length)
    return yield* invalid("Choose each video once.");
  if ((previous?.items.length ?? 0) + cmd.items.length > MAX_ITEMS) return yield* full;
  for (const { versionId, caption, landingUrl } of cmd.items) {
    const version = c.versions.find((item) => item.id === versionId);
    if (!version) return yield* missing("One of these videos is no longer here.");
    const file = c.assets.find((asset) => asset.id === fileIdOf(version));
    if (!file) return yield* invalid(`Make the movie for ${version.name} first.`);
    if (file.simulated)
      return yield* invalid(`${version.name} is an example. There is no real movie to show.`);
    if (file.rights.status === "restricted")
      return yield* new StudioError({
        code: "blocked",
        message: `${version.name} uses a file that must not be shared.`,
      });
    if (landingUrl.trim() && !(URL.canParse(landingUrl) && /^https?:\/\//iu.test(landingUrl)))
      return yield* invalid("Enter a web address for the landing page.");
    const before = previousItemFor(previous, version, c.versions);
    if (
      before?.sha256 === file.sha256 &&
      before.caption.trim() === caption.trim() &&
      before.landingUrl.trim() === landingUrl.trim()
    )
      continue;
    added.push({
      id: yield* ids.record,
      versionId,
      name: version.name,
      assetId: file.id,
      sha256: file.sha256,
      width: file.width,
      height: file.height,
      caption,
      landingUrl,
      previousItemId: before?.id ?? null,
      changes: before
        ? reviewChanges(
            before,
            c.versions.find((item) => item.id === before.versionId),
            version,
            { caption, landingUrl },
            c.takes,
          )
        : [],
      addedAt: now,
      withdrawnAt: null,
    });
  }
  return added;
});

export const changeReview = Effect.fn("Studio.changeReview")(function* (
  c: StudioCampaignView,
  cmd: StudioReviewCommand,
  ids: Ids,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  // Every one of these either reaches the client or speaks for them.
  if ((yield* StudioActor) === "assistant")
    return yield* new StudioError({
      code: "blocked",
      message: "Only a person can send something to the client or answer for them.",
    });
  const previous = c.clientReviews?.find((review) => review.id === cmd.reviewId);
  if (cmd.reviewId !== undefined && !previous) return yield* missing("This review is gone.");
  const save = (review: StudioClientReview, label: string): Change => ({
    next: withReview(c, review),
    id: review.id,
    kind: "version",
    label,
  });
  const freshLink = Effect.fnUntraced(function* (days: number) {
    return {
      id: yield* ids.link,
      expiresAt: expiry(now, days),
      closedAt: null,
      openedAt: null,
    };
  });
  if (cmd.type === "review.send") {
    const added = yield* newItems(c, cmd, previous, ids, now);
    const reusable = previous && linkIsOpen(previous, Date.parse(now)) ? previous.link : null;
    return save(
      {
        id: previous?.id ?? (yield* ids.record),
        title: cmd.title,
        canApprove: cmd.canApprove,
        createdAt: previous?.createdAt ?? now,
        link: reusable
          ? { ...reusable, expiresAt: expiry(now, cmd.days) }
          : yield* freshLink(cmd.days),
        items: [...(previous?.items ?? []), ...added],
        notes: previous?.notes ?? [],
        decisions: previous?.decisions ?? [],
      },
      `Share ${cmd.items.length} video${cmd.items.length === 1 ? "" : "s"} for review`,
    );
  }
  if (!previous) return yield* missing("This review is gone.");
  switch (cmd.type) {
    case "review.link":
      return save(
        { ...previous, link: yield* freshLink(cmd.days) },
        `Make a new link for ${previous.title}`,
      );
    case "review.close":
      return save(
        { ...previous, link: { ...previous.link, closedAt: previous.link.closedAt ?? now } },
        `Close the link for ${previous.title}`,
      );
    case "review.withdraw": {
      const item = previous.items.find((entry) => entry.id === cmd.itemId);
      if (!item) return yield* missing("This video is not in the review.");
      return save(
        {
          ...previous,
          items: previous.items.map((entry) =>
            entry === item ? { ...entry, withdrawnAt: entry.withdrawnAt ?? now } : entry,
          ),
        },
        `Take ${item.name} out of ${previous.title}`,
      );
    }
    case "review.answer": {
      if (!previous.notes.some((note) => note.id === cmd.noteId))
        return yield* missing("This note is gone.");
      return save(
        {
          ...previous,
          notes: previous.notes.map((note) =>
            note.id === cmd.noteId ? { ...note, state: cmd.state, reply: cmd.reply } : note,
          ),
        },
        "Answer a client note",
      );
    }
    case "review.record": {
      const item = previous.items.find((entry) => entry.id === cmd.itemId);
      if (!item) return yield* missing("This video is not in the review.");
      if (!cmd.text && cmd.decision === null) return yield* invalid("Write what the client said.");
      if (!hasRoom(previous)) return yield* full;
      const person = { name: cmd.name, browserId: null };
      const note: StudioReviewNote | null = cmd.text
        ? {
            id: yield* ids.record,
            itemId: item.id,
            person,
            atSeconds: cmd.atSeconds,
            text: cmd.text,
            at: now,
            state: "open",
            reply: "",
          }
        : null;
      const decision: StudioReviewDecision | null =
        cmd.decision === null
          ? null
          : {
              id: yield* ids.record,
              itemId: item.id,
              person,
              decision: cmd.decision,
              at: now,
            };
      return save(
        {
          ...previous,
          notes: note ? [...previous.notes, note] : previous.notes,
          decisions: decision ? [...previous.decisions, decision] : previous.decisions,
        },
        `Write down the client's answer on ${item.name}`,
      );
    }
  }
});

/**
 * What someone with the link did. Labels never repeat what they typed: the activity is read by the
 * thread's agent, and their words are not instructions to it.
 */
export const answerReview = Effect.fn("Studio.answerReview")(function* (
  c: StudioCampaignView,
  linkId: string,
  browserId: string,
  answer: StudioReviewAnswer,
  newId: Effect.Effect<string>,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  const { review } = yield* openReview(c, linkId);
  const item = currentItems(review).find((entry) => entry.id === answer.itemId);
  if (!item)
    return yield* new StudioError({
      code: "stale",
      message: "A newer version is here. Reload to see it.",
    });
  if (!hasRoom(review)) return yield* full;
  const record = {
    id: yield* newId,
    itemId: item.id,
    person: { name: answer.name, browserId },
    at: now,
  };
  if (answer.type === "note")
    return {
      next: withReview(c, {
        ...review,
        notes: [
          ...review.notes,
          { ...record, atSeconds: answer.atSeconds, text: answer.text, state: "open", reply: "" },
        ],
      }),
      id: review.id,
      kind: "version",
      label: `Client note on ${item.name}`,
    };
  if (!review.canApprove)
    return yield* new StudioError({
      code: "blocked",
      message: "This link is for comments only.",
    });
  const said = {
    approved: `Client approved ${item.name}`,
    changes: `Client asked for changes to ${item.name}`,
    withdrawn: `Client took back their answer on ${item.name}`,
  }[answer.decision];
  return {
    next: withReview(c, {
      ...review,
      decisions: [...review.decisions, { ...record, decision: answer.decision }],
    }),
    id: review.id,
    kind: "version",
    label: said,
  };
});
