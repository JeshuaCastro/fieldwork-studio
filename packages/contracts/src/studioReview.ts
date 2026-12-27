import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString, TrimmedString } from "./baseSchemas.ts";
import { GuestRedeemRequest } from "./guestShare.ts";

/**
 * A client review shows chosen finished videos to people outside, through one link that can be
 * closed. Its page and routes are apart from a guest link to a thread: neither opens the other.
 */
export const REVIEW_PAGE_PATH = "/review";
export const REVIEW_ROUTE_PREFIX = "/api/client-review";
/** The page and its routes name the link they mean with this query parameter. */
export const REVIEW_LINK_PARAM = "link";
export const REVIEW_NOTE_MAX_LENGTH = 2_000;
export const REVIEW_MAX_DAYS = 90;
export const reviewSessionCookieName = (linkId: string) => `fieldwork_review_${linkId}`;

const Id = TrimmedNonEmptyString;
const NullableId = Schema.NullOr(Id);

/** One plain line: it is shown to the team as who approved, so it cannot disguise itself. */
export const StudioReviewerName = GuestRedeemRequest.fields.name;
const NoteText = TrimmedNonEmptyString.check(Schema.isMaxLength(REVIEW_NOTE_MAX_LENGTH));
const Seconds = Schema.Number.check(Schema.isFinite(), Schema.isGreaterThanOrEqualTo(0));

/** One difference from the video this reviewer saw before, in words that carry no internal ids. */
export const StudioReviewChange = Schema.Struct({
  field: Schema.String,
  shot: Schema.String,
  from: Schema.String,
  to: Schema.String,
  /** Where to look for it, when it has a place in the video. */
  atSeconds: Schema.NullOr(Schema.Number),
  /** The file was finished in another editor, so nobody here could check this. */
  reported: Schema.Boolean,
});
export type StudioReviewChange = typeof StudioReviewChange.Type;

/** Never edited: an approval of this record is an approval of exactly this file and these words. */
export const StudioReviewItem = Schema.Struct({
  id: Id,
  versionId: Id,
  name: Schema.String,
  assetId: Id,
  sha256: Schema.String,
  width: Schema.NullOr(Schema.Number),
  height: Schema.NullOr(Schema.Number),
  caption: Schema.String,
  landingUrl: Schema.String,
  /** What this one takes the place of in the same review. */
  previousItemId: NullableId,
  changes: Schema.Array(StudioReviewChange),
  addedAt: IsoDateTime,
  withdrawnAt: Schema.NullOr(IsoDateTime),
});
export type StudioReviewItem = typeof StudioReviewItem.Type;

/** People type their own name on the page, so it is what they said and not a verified identity. */
export const StudioReviewPerson = Schema.Struct({
  name: StudioReviewerName,
  /** The browser it came from, or null when the team wrote it down for them. */
  browserId: NullableId,
});
export type StudioReviewPerson = typeof StudioReviewPerson.Type;

export const StudioReviewNote = Schema.Struct({
  id: Id,
  itemId: Id,
  person: StudioReviewPerson,
  atSeconds: Schema.NullOr(Schema.Number),
  text: Schema.String,
  at: IsoDateTime,
  state: Schema.Literals(["open", "done", "declined"]),
  /** The team's answer. The client reads it. */
  reply: Schema.String,
});
export type StudioReviewNote = typeof StudioReviewNote.Type;

export const StudioReviewDecision = Schema.Struct({
  id: Id,
  itemId: Id,
  person: StudioReviewPerson,
  /** `withdrawn` takes back that person's earlier answer. */
  decision: Schema.Literals(["approved", "changes", "withdrawn"]),
  at: IsoDateTime,
});
export type StudioReviewDecision = typeof StudioReviewDecision.Type;

export const StudioClientReview = Schema.Struct({
  id: Id,
  title: TrimmedNonEmptyString,
  /** Whether people with the link can approve, or only comment. */
  canApprove: Schema.Boolean,
  createdAt: IsoDateTime,
  /** A new link gets a new id, which ends every browser the old one let in. */
  link: Schema.Struct({
    id: Id,
    expiresAt: IsoDateTime,
    closedAt: Schema.NullOr(IsoDateTime),
    openedAt: Schema.NullOr(IsoDateTime),
  }),
  items: Schema.Array(StudioReviewItem),
  notes: Schema.Array(StudioReviewNote),
  decisions: Schema.Array(StudioReviewDecision),
});
export type StudioClientReview = typeof StudioClientReview.Type;

const Ref = { campaignId: Id, expectedRevision: Schema.optional(Schema.Int) };
const Days = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: REVIEW_MAX_DAYS }));

export const StudioReviewCommand = Schema.Union([
  /** Starts a review, or adds newer videos to one so the client keeps the same link. */
  Schema.Struct({
    type: Schema.Literal("review.send"),
    ...Ref,
    reviewId: Schema.optionalKey(Id),
    title: TrimmedNonEmptyString,
    canApprove: Schema.Boolean,
    days: Days,
    items: Schema.Array(
      Schema.Struct({ versionId: Id, caption: Schema.String, landingUrl: Schema.String }),
    ),
  }),
  /** Answers with the link again. `renew` ends the old one first. */
  Schema.Struct({
    type: Schema.Literal("review.link"),
    ...Ref,
    reviewId: Id,
    renew: Schema.Boolean,
    days: Days,
  }),
  Schema.Struct({ type: Schema.Literal("review.close"), ...Ref, reviewId: Id }),
  Schema.Struct({ type: Schema.Literal("review.withdraw"), ...Ref, reviewId: Id, itemId: Id }),
  /** Writes down what a client said somewhere else, under their name. */
  Schema.Struct({
    type: Schema.Literal("review.record"),
    ...Ref,
    reviewId: Id,
    itemId: Id,
    name: StudioReviewerName,
    atSeconds: Schema.NullOr(Seconds),
    text: TrimmedString.check(Schema.isMaxLength(REVIEW_NOTE_MAX_LENGTH)),
    decision: Schema.NullOr(StudioReviewDecision.fields.decision),
  }),
  Schema.Struct({
    type: Schema.Literal("review.answer"),
    ...Ref,
    reviewId: Id,
    noteId: Id,
    state: StudioReviewNote.fields.state,
    reply: TrimmedString.check(Schema.isMaxLength(REVIEW_NOTE_MAX_LENGTH)),
  }),
]);
export type StudioReviewCommand = typeof StudioReviewCommand.Type;

const PageNote = Schema.Struct({
  id: Id,
  name: Schema.String,
  /** Whether this browser wrote it. */
  mine: Schema.Boolean,
  atSeconds: Schema.NullOr(Schema.Number),
  text: Schema.String,
  at: IsoDateTime,
  state: StudioReviewNote.fields.state,
  reply: Schema.String,
});
export type StudioReviewPageNote = typeof PageNote.Type;

/** Everything the review page is told. Anything not listed here never leaves the server. */
export const StudioReviewPage = Schema.Struct({
  title: Schema.String,
  clientName: Schema.String,
  canApprove: Schema.Boolean,
  expiresAt: IsoDateTime,
  items: Schema.Array(
    Schema.Struct({
      id: Id,
      name: Schema.String,
      width: Schema.NullOr(Schema.Number),
      height: Schema.NullOr(Schema.Number),
      caption: Schema.String,
      landingUrl: Schema.String,
      changes: Schema.Array(StudioReviewChange),
      notes: Schema.Array(PageNote),
      answers: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          mine: Schema.Boolean,
          decision: Schema.Literals(["approved", "changes"]),
          at: IsoDateTime,
        }),
      ),
      /** The one it replaces, to watch side by side, with what was asked about it. */
      before: Schema.NullOr(Schema.Struct({ id: Id, notes: Schema.Array(PageNote) })),
    }),
  ),
});
export type StudioReviewPage = typeof StudioReviewPage.Type;

export const StudioReviewOpenRequest = Schema.Struct({ credential: TrimmedNonEmptyString });

/** What someone with the link can send. It is never a studio command. */
export const StudioReviewAnswer = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("note"),
    itemId: Id,
    name: StudioReviewerName,
    atSeconds: Schema.NullOr(Seconds),
    text: NoteText,
  }),
  Schema.Struct({
    type: Schema.Literal("decision"),
    itemId: Id,
    name: StudioReviewerName,
    decision: StudioReviewDecision.fields.decision,
  }),
]);
export type StudioReviewAnswer = typeof StudioReviewAnswer.Type;
