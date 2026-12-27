import * as Effect from "effect/Effect";
import * as ByteSize from "effect/ByteSize";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";

import * as Studio from "../Studio.ts";
import { STOREFRONT_ROUTE_PREFIX } from "./siteTheme.ts";

const KEEP = "private, max-age=86400, immutable";
const HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  // A theme is code an agent wrote. It runs with an origin of its own, away from Fieldwork's.
  "content-security-policy": "sandbox allow-scripts allow-forms allow-popups",
};

const answer = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const [, key = "", path = ""] =
    /^\/([0-9a-f-]{36})(\/.*)?$/u.exec(request.url.slice(STOREFRONT_ROUTE_PREFIX.length)) ?? [];
  if (!key) return HttpServerResponse.text("Not Found", { status: 404, headers: HEADERS });
  const post =
    request.method === "POST"
      ? yield* request.text.pipe(
          Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(64 * 1024)),
          Effect.orElseSucceed(() => ""),
        )
      : null;
  const studio = yield* Studio.Studio;
  return yield* studio.storefront(key, path || "/", post).pipe(
    Effect.map(({ status, type, body, lasting }) => {
      const headers = lasting ? { ...HEADERS, "cache-control": KEEP } : HEADERS;
      return typeof body === "string"
        ? HttpServerResponse.text(body, { status, headers, contentType: type })
        : HttpServerResponse.uint8Array(body, { status, headers, contentType: type });
    }),
    Effect.catchTags({
      StudioError: ({ code, message }) =>
        Effect.succeed(
          HttpServerResponse.text(message, {
            status: code === "not_found" ? 404 : code === "invalid" ? 400 : 500,
            headers: HEADERS,
          }),
        ),
    }),
  );
});

/** The live preview of a store's theme, at an address nobody can guess. */
export const layer = Layer.mergeAll(
  HttpRouter.add("GET", `${STOREFRONT_ROUTE_PREFIX}/*`, answer, { redactedParams: ["*"] }),
  HttpRouter.add("POST", `${STOREFRONT_ROUTE_PREFIX}/*`, answer, { redactedParams: ["*"] }),
);
