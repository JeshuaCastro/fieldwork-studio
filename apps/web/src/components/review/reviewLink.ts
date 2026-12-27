import {
  REVIEW_LINK_PARAM,
  REVIEW_ROUTE_PREFIX,
  StudioReviewPage,
  type StudioReviewAnswer,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const decodePage = Schema.decodeUnknownOption(StudioReviewPage);
const decodeProblem = Schema.decodeUnknownOption(Schema.Struct({ code: Schema.String }));

/** `closed` is final for this link. The others are worth another try. */
export type ReviewProblem = "closed" | "stale" | "full" | "failed";
export type ReviewAnswered =
  | { readonly page: StudioReviewPage }
  | { readonly problem: ReviewProblem };

const address = (route: string, linkId: string) =>
  `${REVIEW_ROUTE_PREFIX}/${route}?${REVIEW_LINK_PARAM}=${encodeURIComponent(linkId)}`;

export const reviewVideoUrl = (linkId: string, itemId: string) =>
  `${address("video", linkId)}&item=${encodeURIComponent(itemId)}`;

const readPage = async (response: Response): Promise<ReviewAnswered> => {
  const json: unknown = await response.json().catch(() => null);
  if (response.ok)
    return Option.match(decodePage(json), {
      onNone: () => ({ problem: "failed" as const }),
      onSome: (page) => ({ page }),
    });
  const code = Option.getOrNull(decodeProblem(json))?.code;
  return { problem: code === "blocked" ? "closed" : code === "stale" ? "stale" : "failed" };
};

const jsonBody = (body: unknown) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export const loadReview = (linkId: string): Promise<ReviewAnswered> =>
  fetch(address("page", linkId)).then(readPage, () => ({ problem: "failed" }));

export const answerReview = (linkId: string, answer: StudioReviewAnswer): Promise<ReviewAnswered> =>
  fetch(address("answer", linkId), jsonBody(answer)).then(readPage, () => ({ problem: "failed" }));

export const openReview = (credential: string): Promise<ReviewProblem | null> =>
  fetch(`${REVIEW_ROUTE_PREFIX}/open`, jsonBody({ credential })).then(
    (response) => (response.ok ? null : response.status === 403 ? "closed" : "failed"),
    () => "failed" as const,
  );

export interface ReviewEntry {
  readonly credential: string | null;
  readonly linkId: string | null;
}
let captured: ReviewEntry | null = null;

/**
 * The credential travels in the URL hash, so no server log sees it, and leaves the address bar at
 * once. The link's id stays, so a reload finds the session this browser already has.
 */
export const takeReviewEntry = (): ReviewEntry => {
  if (captured === null || window.location.hash !== "") {
    const credential = window.location.hash.slice(1).trim();
    const linkId = credential
      ? (credential.split(".")[0] ?? null)
      : new URLSearchParams(window.location.search).get(REVIEW_LINK_PARAM);
    window.history.replaceState(
      window.history.state,
      "",
      linkId
        ? `${window.location.pathname}?${REVIEW_LINK_PARAM}=${encodeURIComponent(linkId)}`
        : window.location.pathname,
    );
    captured = { credential: credential || null, linkId };
  }
  return captured;
};
