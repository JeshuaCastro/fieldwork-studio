import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { UploadFile } from "./adapter.ts";
import { FetchHttpClient, HttpBody, HttpClient, HttpClientRequest } from "effect/http";

/**
 * `lost` means the request may have been carried out but its answer never arrived. A call that
 * spends credits must never be sent again after it unless the provider honors an idempotency key.
 */
export class ProviderError extends Schema.TaggedError<ProviderError>()("ProviderError", {
  reason: Schema.Literals(["signed_out", "unreachable", "refused", "lost"]),
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export interface ProviderTool {
  readonly name: string;
  /** The provider's own name for it, for people. */
  readonly title?: string | undefined;
  readonly description: string;
  readonly inputSchema: unknown;
  readonly readOnly: boolean;
  readonly destructive: boolean;
}

export interface ProviderSession {
  readonly tools: Effect.Effect<ReadonlyArray<ProviderTool>, ProviderError>;
  /** The tool's structured answer, or its text read as JSON when it is JSON. */
  readonly call: (
    name: string,
    args: Readonly<Record<string, unknown>>,
    timeoutSeconds?: number,
    receiveMedia?: (media: { mimeType: string; data: string }) => void,
  ) => Effect.Effect<unknown, ProviderError>;
  /** Names a file for the next calls, where files travel inside each request and nothing is kept. */
  readonly attach?: (file: UploadFile) => string;
}

const MAX_ANSWER_BYTES = 32 * 1024 * 1024;
const PROTOCOL_VERSION = "2025-06-18";
const Json = Schema.fromJsonString(Schema.Unknown);
const decodeJson = Schema.decodeUnknownOption(Json);
const encodeJson = Schema.encodeEffect(Json);
const Answer = Schema.Struct({
  id: Schema.optional(Schema.Unknown),
  result: Schema.optional(Schema.Unknown),
  error: Schema.optional(Schema.Struct({ message: Schema.optional(Schema.String) })),
});
const decodeAnswer = Schema.decodeUnknownOption(Answer);
const ToolPage = Schema.Struct({
  tools: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      title: Schema.optional(Schema.String),
      description: Schema.optional(Schema.String),
      inputSchema: Schema.optional(Schema.Unknown),
      annotations: Schema.optional(
        Schema.Struct({
          title: Schema.optional(Schema.String),
          readOnlyHint: Schema.optional(Schema.Boolean),
          destructiveHint: Schema.optional(Schema.Boolean),
        }),
      ),
    }),
  ),
  nextCursor: Schema.optional(Schema.String),
});
const decodeToolPage = Schema.decodeUnknownOption(ToolPage);
const ToolAnswer = Schema.Struct({
  isError: Schema.optional(Schema.Boolean),
  structuredContent: Schema.optional(Schema.Unknown),
  content: Schema.optional(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        text: Schema.optional(Schema.String),
        uri: Schema.optional(Schema.String),
        data: Schema.optional(Schema.String),
        mimeType: Schema.optional(Schema.String),
        resource: Schema.optional(
          Schema.Struct({
            uri: Schema.optional(Schema.String),
            text: Schema.optional(Schema.String),
            blob: Schema.optional(Schema.String),
            mimeType: Schema.optional(Schema.String),
          }),
        ),
      }),
    ),
  ),
});
const decodeToolAnswer = Schema.decodeUnknownOption(ToolAnswer);

/** Messages in a streamable HTTP answer, which is either one JSON body or server-sent events. */
const messagesOf = (contentType: string, body: string): ReadonlyArray<unknown> => {
  const parsed = contentType.includes("text/event-stream")
    ? body.split(/\r?\n\r?\n/u).flatMap((event) => {
        const data = event
          .split(/\r?\n/u)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        return data === "" ? [] : [data];
      })
    : [body];
  return parsed.flatMap((text) => {
    const value = Option.getOrUndefined(decodeJson(text));
    return Array.isArray(value) ? value : value === undefined ? [] : [value];
  });
};

/**
 * One provider account over MCP. `token` is asked for on every request, so a refresh in between is
 * picked up; a refused token is refreshed once.
 */
export const openProvider = Effect.fn("Studio.openProvider")(function* (input: {
  readonly label: string;
  readonly endpoint: string;
  readonly token: (refused?: string) => Effect.Effect<string | undefined>;
}) {
  const http = yield* HttpClient.HttpClient;
  let sessionId: string | undefined;
  let nextId = 1;

  const post = Effect.fn("Studio.provider.post")(function* (
    message: Readonly<Record<string, unknown>>,
    timeoutSeconds: number,
    refused?: string,
  ): Effect.fn.Return<unknown, ProviderError> {
    const token = yield* input.token(refused);
    if (token === undefined) {
      return yield* new ProviderError({
        reason: "signed_out",
        message: `Sign in to ${input.label} again.`,
      });
    }
    const body = yield* encodeJson({ jsonrpc: "2.0", ...message }).pipe(Effect.orDie);
    const request = HttpClientRequest.post(input.endpoint, {
      headers: {
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${token}`,
        "mcp-protocol-version": PROTOCOL_VERSION,
        ...(sessionId === undefined ? {} : { "mcp-session-id": sessionId }),
      },
      body: HttpBody.text(body, "application/json"),
    });
    const lost = new ProviderError({
      reason: "lost",
      message: `${input.label} did not answer. The request may still have gone through.`,
    });
    const response = yield* http.execute(request).pipe(
      // A redirect would carry the token somewhere the person never signed in to.
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
      Effect.flatMap((answer) => {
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
      Effect.mapError(() => lost),
    );
    if (response.status === 401) {
      if (refused === undefined) return yield* post(message, timeoutSeconds, token);
      return yield* new ProviderError({
        reason: "signed_out",
        message: `${input.label} no longer accepts this sign-in.`,
      });
    }
    if (response.status >= 400 && response.status < 500) {
      return yield* new ProviderError({
        reason: "refused",
        message: `${input.label} refused the request (${response.status}).`,
      });
    }
    if (response.status >= 300) return yield* lost;
    sessionId = response.headers["mcp-session-id"] ?? sessionId;
    if (message.id === undefined) return undefined;
    const answers = messagesOf(response.headers["content-type"] ?? "", response.text).flatMap(
      (entry) => Option.toArray(decodeAnswer(entry)),
    );
    const answer = answers.find((entry) => entry.id === message.id);
    if (answer === undefined) return yield* lost;
    if (answer.error !== undefined) {
      return yield* new ProviderError({
        reason: "refused",
        message: `${input.label}: ${(answer.error.message ?? "The request was refused.").slice(0, 300)}`,
      });
    }
    return answer.result;
  });

  const request = (
    method: string,
    params: Readonly<Record<string, unknown>>,
    timeoutSeconds = 45,
  ) => Effect.suspend(() => post({ id: nextId++, method, params }, timeoutSeconds));

  yield* request("initialize", {
    protocolVersion: PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "fieldwork", version: "1.0.0" },
  }).pipe(
    // Nothing has been asked for yet, so a missing answer here is only a bad connection.
    Effect.mapError((error) =>
      error.reason === "lost"
        ? new ProviderError({
            reason: "unreachable",
            message: `${input.label} could not be reached.`,
          })
        : error,
    ),
  );
  yield* post({ method: "notifications/initialized" }, 15).pipe(Effect.ignore);

  const tools = Effect.gen(function* () {
    const found: Array<ProviderTool> = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page += 1) {
      const result = yield* request("tools/list", cursor === undefined ? {} : { cursor });
      const read = Option.getOrUndefined(decodeToolPage(result));
      if (read === undefined) {
        return yield* new ProviderError({
          reason: "refused",
          message: `${input.label} did not list its tools.`,
        });
      }
      for (const tool of read.tools) {
        found.push({
          name: tool.name,
          title: tool.title ?? tool.annotations?.title,
          description: tool.description ?? "",
          inputSchema: tool.inputSchema ?? {},
          readOnly:
            tool.annotations?.readOnlyHint === true && tool.annotations.destructiveHint !== true,
          destructive: tool.annotations?.destructiveHint === true,
        });
      }
      if (read.nextCursor !== undefined && page === 19)
        return yield* new ProviderError({
          reason: "refused",
          message: "The account returned too many tool pages.",
        });
      cursor = read.nextCursor;
      if (cursor === undefined) break;
    }
    return found;
  });

  const call: ProviderSession["call"] = (name, args, timeoutSeconds, receiveMedia) =>
    request("tools/call", { name, arguments: args }, timeoutSeconds).pipe(
      Effect.flatMap((result) => {
        const answer = Option.getOrUndefined(decodeToolAnswer(result));
        if (answer === undefined) {
          return Effect.fail(
            new ProviderError({
              reason: "lost",
              message: `${input.label} sent an answer Fieldwork cannot read.`,
            }),
          );
        }
        const parts = (answer.content ?? [])
          .map((part) => part.text ?? part.uri ?? part.resource?.text ?? part.resource?.uri ?? "")
          .filter(Boolean);
        const text = parts.join("\n");
        if (answer.isError === true) {
          return Effect.fail(
            new ProviderError({
              reason: "refused",
              message: `${input.label}: ${text.slice(0, 300) || "The tool failed."}`,
            }),
          );
        }
        for (const part of answer.content ?? []) {
          const mimeType = part.mimeType ?? part.resource?.mimeType;
          const data = part.data ?? part.resource?.blob;
          if (mimeType && data) receiveMedia?.({ mimeType, data });
        }
        if (answer.structuredContent !== undefined) return Effect.succeed(answer.structuredContent);
        if (receiveMedia && parts.length > 1)
          return Effect.succeed(parts.map((p) => Option.getOrElse(decodeJson(p), () => p)));
        return Effect.succeed(Option.getOrElse(decodeJson(text), () => text));
      }),
    );
  return { tools, call } satisfies ProviderSession;
});
