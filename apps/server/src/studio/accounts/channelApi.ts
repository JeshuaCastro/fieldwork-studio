import type { StudioChannelOptions, StudioPostSettings } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpBody, HttpClientRequest, type HttpClient } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { askApi } from "./remoteApi.ts";

export interface ChannelAccess {
  readonly token: string;
  readonly accountId: string;
}
/** The approved movie and words, with the choices the person posting made. */
export interface ChannelPost {
  readonly file: string;
  readonly mimeType: string;
  readonly caption: string;
  readonly settings: StudioPostSettings;
}
export interface PostedVideo {
  /** Null when the platform has not given the post an id anyone can use. */
  readonly externalId: string | null;
  /** Why people cannot see it yet. Null once it is public. */
  readonly held: string | null;
}
type Ask<A> = Effect.Effect<A, ProviderError, HttpClient.HttpClient>;
export interface ChannelApi {
  readonly label: string;
  readonly profile: (token: string) => Ask<{ readonly id: string; readonly name: string }>;
  readonly options: (access: ChannelAccess) => Ask<StudioChannelOptions>;
  readonly post: (access: ChannelAccess, post: ChannelPost) => Ask<PostedVideo>;
  /** Views since each post went up. Posts it does not know are left out. */
  readonly views: (
    access: ChannelAccess,
    ids: ReadonlyArray<string>,
  ) => Ask<ReadonlyMap<string, number>>;
}
export interface SignIn {
  readonly token: string;
  readonly refresh: string | null;
  readonly seconds: number;
}

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const jsonBody = (value: unknown) =>
  encodeJson(value).pipe(
    Effect.orDie,
    Effect.map((text) => HttpBody.text(text, "application/json; charset=UTF-8")),
  );

export const refused = (message: string) => new ProviderError({ reason: "refused", message });

export const decodeAnswer =
  <A>(label: string, schema: Schema.Codec<A, unknown>) =>
  (body: unknown) =>
    Schema.decodeUnknownEffect(schema)(body).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderError({ reason: "refused", message: `${label} changed its answer.`, cause }),
      ),
    );

const Token = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.Number,
  refresh_token: Schema.optional(Schema.String),
});
const isToken = Schema.is(Token);

/** A sign-in code or an earlier refresh token, traded for a token that works now. */
export const tradeToken = Effect.fn("Studio.channelToken")(function* (
  label: string,
  url: string,
  form: Readonly<Record<string, string>>,
) {
  const { status, body } = yield* askApi(
    label,
    HttpClientRequest.post(url, {
      body: HttpBody.text(
        new URLSearchParams(form).toString(),
        "application/x-www-form-urlencoded",
      ),
    }),
  );
  if (status >= 500)
    return yield* new ProviderError({ reason: "lost", message: `${label} did not answer.` });
  // TikTok reports a refused sign-in with status 200.
  if (status !== 200 || !isToken(body))
    return yield* new ProviderError({
      reason: "signed_out",
      message: `${label} did not accept the sign-in. Connect it again.`,
    });
  return {
    token: body.access_token,
    refresh: body.refresh_token ?? null,
    seconds: body.expires_in,
  } satisfies SignIn;
});

export const unreadable = () => refused("The approved movie could not be read.");
/** Holding one part at a time keeps a long movie out of memory. */
export const readPart = (fs: FileSystem.FileSystem, file: string, from: number, bytes: number) =>
  fs.stream(file, { offset: from, bytesToRead: bytes }).pipe(
    Stream.runCollect,
    Effect.map((chunks) => new Uint8Array(Buffer.concat([...chunks]))),
    Effect.mapError(unreadable),
  );
