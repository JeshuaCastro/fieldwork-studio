import {
  REVIEW_LINK_PARAM,
  REVIEW_MAX_DAYS,
  REVIEW_ROUTE_PREFIX,
  reviewSessionCookieName,
  StudioReviewAnswer,
  StudioReviewOpenRequest,
  StudioReviewPage,
  type StudioError,
} from "@t3tools/contracts";
import * as ByteSize from "effect/ByteSize";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import { openMediaFile } from "../assets/MediaFile.ts";
import { assetFileResponse } from "../http.ts";
import { requestUrl } from "../requestUrl.ts";
import { findStudioMedia } from "./mediaFiles.ts";
import * as Studio from "./Studio.ts";

const PRIVATE = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};
// A name and one note. Anyone who can reach the server can post here.
const MAX_BODY_BYTES = 16 * 1024;

const decodeOpen = Schema.decodeUnknownEffect(StudioReviewOpenRequest);
const decodeAnswer = Schema.decodeUnknownEffect(StudioReviewAnswer);
const encodePage = Schema.encodeEffect(StudioReviewPage);

const failure = (code: StudioError["code"], status: number) =>
  HttpServerResponse.jsonUnsafe({ code }, { status, headers: PRIVATE });
// Only the code: our own messages can name files and shots the client was never shown.
const refused = ({ code }: StudioError) =>
  code === "blocked"
    ? failure(code, 403)
    : code === "not_found"
      ? failure(code, 404)
      : code === "stale"
        ? failure(code, 409)
        : failure("unavailable", 500);

const param = (request: HttpServerRequest.HttpServerRequest, name: string) =>
  new URLSearchParams(request.url.split("?", 2)[1] ?? "").get(name) ?? "";

const sessionOf = (request: HttpServerRequest.HttpServerRequest) =>
  request.cookies[reviewSessionCookieName(param(request, REVIEW_LINK_PARAM))] ?? "";

const readJson = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  if (Number(request.headers["content-length"] ?? "0") > MAX_BODY_BYTES) return null;
  return yield* request.json.pipe(
    Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
    Effect.orElseSucceed(() => null),
  );
});

const pageResponse = (page: StudioReviewPage) =>
  encodePage(page).pipe(
    Effect.map((body) => HttpServerResponse.jsonUnsafe(body, { headers: PRIVATE })),
    Effect.orElseSucceed(() => failure("unavailable", 500)),
  );

const openRoute = HttpRouter.add(
  "POST",
  `${REVIEW_ROUTE_PREFIX}/open`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* readJson(request).pipe(Effect.flatMap(decodeOpen), Effect.option);
    if (Option.isNone(body)) return failure("invalid", 400);
    const studio = yield* Studio.Studio;
    return yield* studio.review
      .open(body.value.credential, (linkId) => request.cookies[reviewSessionCookieName(linkId)])
      .pipe(
        Effect.flatMap(({ linkId, session }) =>
          HttpServerResponse.empty({ status: 204, headers: PRIVATE }).pipe(
            HttpServerResponse.setCookie(reviewSessionCookieName(linkId), session, {
              httpOnly: true,
              // On a home network the page is plain http, where a browser drops a secure cookie.
              secure: Option.exists(requestUrl(request), (url) => url.protocol === "https:"),
              sameSite: "strict",
              path: REVIEW_ROUTE_PREFIX,
              maxAge: Duration.days(REVIEW_MAX_DAYS),
            }),
            Effect.orElseSucceed(() => failure("unavailable", 500)),
          ),
        ),
        Effect.catchTags({ StudioError: (error) => Effect.succeed(refused(error)) }),
      );
  }),
);

const pageRoute = HttpRouter.add(
  "GET",
  `${REVIEW_ROUTE_PREFIX}/page`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const studio = yield* Studio.Studio;
    return yield* studio.review
      .page(sessionOf(request))
      .pipe(
        Effect.flatMap(pageResponse),
        Effect.catchTags({ StudioError: (error) => Effect.succeed(refused(error)) }),
      );
  }),
);

const answerRoute = HttpRouter.add(
  "POST",
  `${REVIEW_ROUTE_PREFIX}/answer`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    // A form on another site can post text, never JSON, without asking this server first.
    if (!request.headers["content-type"]?.startsWith("application/json"))
      return failure("invalid", 400);
    const body = yield* readJson(request).pipe(Effect.flatMap(decodeAnswer), Effect.option);
    if (Option.isNone(body)) return failure("invalid", 400);
    const studio = yield* Studio.Studio;
    return yield* studio.review
      .answer(sessionOf(request), body.value)
      .pipe(
        Effect.flatMap(pageResponse),
        Effect.catchTags({ StudioError: (error) => Effect.succeed(refused(error)) }),
      );
  }),
);

// Each request checks the link again, so a closed one stops a video that is already playing.
const videoRoute = HttpRouter.add(
  "GET",
  `${REVIEW_ROUTE_PREFIX}/video`,
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const studio = yield* Studio.Studio;
    const asset = yield* studio.review.file(sessionOf(request), param(request, "item"));
    const found = yield* findStudioMedia(asset.id);
    const file = found ? yield* openMediaFile(found.path) : null;
    if (!found || !file) return failure("not_found", 404);
    const response = yield* assetFileResponse(
      { path: found.path, file, fileName: "video.mp4", mimeType: asset.mimeType },
      request.headers.range,
      request.headers["if-range"],
    );
    return HttpServerResponse.setHeaders(response, {
      ...PRIVATE,
      "content-security-policy": "default-src 'none'; sandbox",
    });
  }).pipe(
    Effect.catchTags({ StudioError: (error) => Effect.succeed(refused(error)) }),
    Effect.orElseSucceed(() => failure("unavailable", 500)),
  ),
);

export const layer = Layer.mergeAll(openRoute, pageRoute, answerRoute, videoRoute);
