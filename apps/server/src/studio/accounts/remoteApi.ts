import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, type HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";

const MAX_ANSWER_BYTES = 32 * 1024 * 1024;
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

export interface Answer {
  readonly status: number;
  readonly body: unknown;
}

export interface RawAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly text: string;
}

/** Uploads answer with an empty body or only a header, so nothing here expects JSON. */
export const sendApi = Effect.fn("Studio.sendApi")(function* (
  label: string,
  request: HttpClientRequest.HttpClientRequest,
  timeoutSeconds = 60,
): Effect.fn.Return<RawAnswer, ProviderError, HttpClient.HttpClient> {
  const http = yield* HttpClient.HttpClient;
  return yield* http.execute(request).pipe(
    // A redirect would carry the token somewhere nobody chose.
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.flatMap((answer) => {
      // An answer without a body has no stream to read.
      if (answer.status === 204)
        return Effect.succeed({ status: 204, headers: answer.headers, text: "" });
      const chunks: Array<Uint8Array> = [];
      let size = 0;
      return answer.stream.pipe(
        Stream.takeWhile((chunk) => (size += chunk.byteLength) <= MAX_ANSWER_BYTES),
        Stream.runForEach((chunk) => Effect.sync(() => void chunks.push(chunk))),
        Effect.map(() => ({
          status: answer.status,
          headers: answer.headers,
          text: Buffer.concat(chunks).toString("utf8"),
        })),
      );
    }),
    Effect.timeout(`${timeoutSeconds} seconds`),
    Effect.mapError(
      (cause) => new ProviderError({ reason: "lost", message: `${label} did not answer.`, cause }),
    ),
  );
});

/** One request to an account's own API, answered in JSON. The caller reads what a refusal means. */
export const askApi = Effect.fn("Studio.askApi")(function* (
  label: string,
  request: HttpClientRequest.HttpClientRequest,
  timeoutSeconds = 60,
): Effect.fn.Return<Answer, ProviderError, HttpClient.HttpClient> {
  const { status, text } = yield* sendApi(label, request, timeoutSeconds);
  const body = yield* decodeJson(text).pipe(Effect.orElseSucceed(() => null));
  if (body === null)
    return yield* new ProviderError({
      reason: status >= 400 && status < 500 ? "refused" : "lost",
      message: `${label} sent an answer Fieldwork cannot read (${status}).`,
    });
  return { status, body };
});
