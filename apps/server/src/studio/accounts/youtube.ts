import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import {
  decodeAnswer,
  jsonBody,
  readPart,
  refused,
  tradeToken,
  unreadable,
  type ChannelApi,
} from "./channelApi.ts";
import { askApi, sendApi } from "./remoteApi.ts";

export const YOUTUBE_API = "https://www.googleapis.com";
export const GOOGLE_TOKEN = "https://oauth2.googleapis.com";
export const YOUTUBE_SIGN_IN = "https://accounts.google.com/o/oauth2/v2/auth";
export const YOUTUBE_SCOPES =
  "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly";
/** Every part but the last has to be a multiple of 256 KiB. */
const PART = 32 * 1024 ** 2;

const Failure = Schema.Struct({
  error: Schema.Struct({
    message: Schema.optional(Schema.String),
    errors: Schema.optional(
      Schema.Array(Schema.Struct({ reason: Schema.optional(Schema.String) })),
    ),
  }),
});
const isFailure = Schema.is(Failure);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const PLAIN: Readonly<Record<string, string>> = {
  quotaExceeded: "Your Google project used up today’s YouTube quota. Try tomorrow.",
  uploadLimitExceeded: "This channel reached YouTube’s daily upload limit. Try tomorrow.",
  youtubeSignupRequired: "This Google account has no YouTube channel yet.",
};
const Uploaded = Schema.Struct({
  id: Schema.String,
  status: Schema.Struct({ privacyStatus: Schema.String }),
});

export const youtube = (api: string, fs: FileSystem.FileSystem): ChannelApi => {
  const check = Effect.fnUntraced(function* (status: number, body: unknown) {
    if (status >= 200 && status < 300) return;
    const failure = isFailure(body) ? body.error : null;
    const plain = failure?.errors?.map((e) => PLAIN[e.reason ?? ""]).find(Boolean);
    return yield* new ProviderError({
      reason: status === 401 ? "signed_out" : status >= 500 ? "lost" : "refused",
      message:
        status === 401
          ? "YouTube signed Fieldwork out. Connect it again."
          : (plain ?? `YouTube: ${(failure?.message ?? `refused (${status})`).slice(0, 300)}`),
    });
  });
  const get = Effect.fn("Studio.youtube")(function* <A>(
    token: string,
    path: string,
    schema: Schema.Codec<A, unknown>,
  ) {
    const { status, body } = yield* askApi(
      "YouTube",
      HttpClientRequest.get(api + "/youtube/v3/" + path).pipe(HttpClientRequest.bearerToken(token)),
    );
    yield* check(status, body);
    return yield* decodeAnswer("YouTube", schema)(body);
  });
  const parsed = (text: string) => decodeJson(text).pipe(Effect.orElseSucceed(() => null));
  const profile: ChannelApi["profile"] = Effect.fn("Studio.youtubeProfile")(function* (token) {
    const { items } = yield* get(
      token,
      "channels?part=snippet&mine=true",
      Schema.Struct({
        items: Schema.optional(
          Schema.Array(
            Schema.Struct({ id: Schema.String, snippet: Schema.Struct({ title: Schema.String }) }),
          ),
        ),
      }),
    );
    const [channel] = items ?? [];
    if (!channel) return yield* refused("This Google account has no YouTube channel yet.");
    return { id: channel.id, name: channel.snippet.title };
  });
  return {
    label: "YouTube",
    profile,
    options: ({ token }) =>
      profile(token).pipe(
        Effect.map(({ name }) => ({
          name,
          privacy: ["public", "unlisted", "private"],
          comments: true,
          duet: false,
          stitch: false,
          maxSeconds: null,
        })),
      ),
    post: Effect.fn("Studio.youtubePost")(function* (
      { token },
      { file, mimeType, caption, settings },
    ) {
      const size = Number((yield* fs.stat(file).pipe(Effect.mapError(unreadable))).size);
      const started = yield* sendApi(
        "YouTube",
        HttpClientRequest.post(
          api + "/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status",
          {
            headers: {
              "x-upload-content-length": String(size),
              "x-upload-content-type": mimeType,
            },
            body: yield* jsonBody({
              snippet: {
                title: settings.title?.trim(),
                description: caption.replace(/[<>]/gu, ""),
              },
              status: {
                privacyStatus: settings.privacy,
                selfDeclaredMadeForKids: settings.madeForKids === true,
                containsSyntheticMedia: settings.aiMade === true,
              },
            }),
          },
        ).pipe(HttpClientRequest.bearerToken(token)),
      );
      yield* check(started.status, yield* parsed(started.text));
      const session = started.headers.location;
      if (!session) return yield* refused("YouTube did not open an upload.");
      for (let from = 0; ;) {
        const to = Math.min(size, from + PART);
        const answer = yield* sendApi(
          "YouTube",
          HttpClientRequest.put(session, {
            headers: { "content-range": `bytes ${from}-${to - 1}/${size}` },
            body: HttpBody.uint8Array(yield* readPart(fs, file, from, to - from), mimeType),
          }).pipe(HttpClientRequest.bearerToken(token)),
          1800,
        );
        if (answer.status === 308) {
          const kept = /-(\d+)$/u.exec(answer.headers.range ?? "")?.[1];
          const next = kept === undefined ? 0 : Number(kept) + 1;
          if (next <= from || next >= size)
            return yield* new ProviderError({
              reason: "lost",
              message: "YouTube stopped taking the movie.",
            });
          from = next;
          continue;
        }
        const body = yield* parsed(answer.text);
        yield* check(answer.status, body);
        const video = yield* decodeAnswer("YouTube", Uploaded)(body);
        // YouTube can keep a video private whatever was asked, so believe only what it says back.
        const hidden = video.status.privacyStatus === "private";
        return {
          externalId: video.id,
          held: !hidden
            ? null
            : settings.privacy === "private"
              ? "This video is private on YouTube. Change its visibility there, then confirm."
              : "YouTube kept this video private, as it does until Google has reviewed your app. Change its visibility in YouTube Studio, then confirm.",
        };
      }
    }),
    views: Effect.fn("Studio.youtubeViews")(function* ({ token }, ids) {
      const found = new Map<string, number>();
      for (let i = 0; i < ids.length; i += 50) {
        const { items } = yield* get(
          token,
          "videos?part=statistics&maxResults=50&id=" +
            encodeURIComponent(ids.slice(i, i + 50).join(",")),
          Schema.Struct({
            items: Schema.Array(
              Schema.Struct({
                id: Schema.String,
                statistics: Schema.Struct({ viewCount: Schema.optional(Schema.String) }),
              }),
            ),
          }),
        );
        for (const { id, statistics } of items) {
          const views = Number(statistics.viewCount);
          if (statistics.viewCount !== undefined && Number.isFinite(views)) found.set(id, views);
        }
      }
      return found;
    }),
  };
};

export const youtubeToken = (
  api: string,
  app: { readonly id: string; readonly secret: string },
  grant: Readonly<Record<string, string>>,
) =>
  tradeToken("YouTube", api + "/token", { client_id: app.id, client_secret: app.secret, ...grant });
