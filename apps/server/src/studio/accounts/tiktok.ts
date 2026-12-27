import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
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
import { sendApi } from "./remoteApi.ts";

export const TIKTOK_API = "https://open.tiktokapis.com";
export const TIKTOK_SIGN_IN = "https://www.tiktok.com/v2/auth/authorize/";
export const TIKTOK_SCOPES = "user.info.basic,video.publish,video.list";
const MIB = 1024 ** 2;
/** Up to this size a movie goes in one part. */
const WHOLE = 64 * MIB;
const PART = 32 * MIB;

const Failure = Schema.Struct({
  error: Schema.Struct({ code: Schema.String, message: Schema.optional(Schema.String) }),
});
const isFailure = Schema.is(Failure);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
/** TikTok writes post ids as numbers too long for one, so quote them before they lose digits. */
const quoteIds = (text: string) => text.replace(/([[:,]\s*)(\d{16,})(?=\s*[,\]}])/gu, '$1"$2"');
const PLAIN: Readonly<Record<string, string>> = {
  unaudited_client_can_only_post_to_private_accounts:
    "TikTok has not reviewed your app yet, so it can only post with “Only me” to a private account.",
  spam_risk_too_many_posts: "TikTok’s daily limit for posting this way is reached. Try tomorrow.",
  reached_active_user_cap: "TikTok’s daily limit for your app is reached. Try tomorrow.",
  privacy_level_option_mismatch:
    "Choose again who can see this post. The account’s options changed.",
  scope_not_authorized: "TikTok was connected without a permission this needs. Connect it again.",
};

export const tiktok = (api: string, fs: FileSystem.FileSystem): ChannelApi => {
  const ask = Effect.fn("Studio.tiktok")(function* <A>(
    token: string,
    request: HttpClientRequest.HttpClientRequest,
    schema: Schema.Codec<A, unknown>,
  ) {
    const { status, text } = yield* sendApi(
      "TikTok",
      request.pipe(HttpClientRequest.bearerToken(token)),
    );
    const body = yield* decodeJson(quoteIds(text)).pipe(Effect.orElseSucceed(() => null));
    if (isFailure(body) && body.error.code !== "ok") {
      const { code, message } = body.error;
      return yield* new ProviderError({
        reason:
          code === "access_token_invalid" || code === "scope_not_authorized"
            ? "signed_out"
            : status >= 500
              ? "lost"
              : "refused",
        message: PLAIN[code] ?? `TikTok: ${(message || code).slice(0, 300)}`,
      });
    }
    if (status !== 200)
      return yield* new ProviderError({
        reason: "lost",
        message: `TikTok did not answer (${status}).`,
      });
    return yield* decodeAnswer("TikTok", schema)(body);
  });
  const post = <A>(token: string, path: string, body: unknown, schema: Schema.Codec<A, unknown>) =>
    jsonBody(body).pipe(
      Effect.flatMap((json) =>
        ask(token, HttpClientRequest.post(api + path, { body: json }), schema),
      ),
    );
  const creator = (token: string) =>
    post(
      token,
      "/v2/post/publish/creator_info/query/",
      {},
      Schema.Struct({
        data: Schema.Struct({
          creator_nickname: Schema.String,
          creator_username: Schema.optional(Schema.String),
          privacy_level_options: Schema.Array(Schema.String),
          comment_disabled: Schema.Boolean,
          duet_disabled: Schema.Boolean,
          stitch_disabled: Schema.Boolean,
          max_video_post_duration_sec: Schema.Number,
        }),
      }),
    );
  return {
    label: "TikTok",
    profile: Effect.fn("Studio.tiktokProfile")(function* (token) {
      const { data } = yield* ask(
        token,
        HttpClientRequest.get(api + "/v2/user/info/?fields=open_id,display_name"),
        Schema.Struct({
          data: Schema.Struct({
            user: Schema.Struct({ open_id: Schema.String, display_name: Schema.String }),
          }),
        }),
      );
      return { id: data.user.open_id, name: data.user.display_name };
    }),
    options: ({ token }) =>
      creator(token).pipe(
        Effect.map(({ data }) => ({
          name: data.creator_nickname,
          privacy: data.privacy_level_options,
          comments: !data.comment_disabled,
          duet: !data.duet_disabled,
          stitch: !data.stitch_disabled,
          maxSeconds: data.max_video_post_duration_sec,
        })),
      ),
    post: Effect.fn("Studio.tiktokPost")(function* (
      { token },
      { file, mimeType, caption, settings },
    ) {
      const size = Number((yield* fs.stat(file).pipe(Effect.mapError(unreadable))).size);
      const part = size <= WHOLE ? size : PART;
      // The rest that does not fill a part travels with the last one.
      const count = Math.max(1, Math.floor(size / part));
      const { data } = yield* post(
        token,
        "/v2/post/publish/video/init/",
        {
          post_info: {
            title: caption,
            privacy_level: settings.privacy,
            disable_comment: !settings.comments,
            disable_duet: !settings.duet,
            disable_stitch: !settings.stitch,
            brand_content_toggle: settings.paidPartnership === true,
            brand_organic_toggle: settings.ownBrand === true,
            is_aigc: settings.aiMade === true,
          },
          source_info: {
            source: "FILE_UPLOAD",
            video_size: size,
            chunk_size: part,
            total_chunk_count: count,
          },
        },
        Schema.Struct({
          data: Schema.Struct({ publish_id: Schema.String, upload_url: Schema.String }),
        }),
      );
      for (let index = 0; index < count; index += 1) {
        const from = index * part;
        const to = index === count - 1 ? size : from + part;
        const { status } = yield* sendApi(
          "TikTok",
          HttpClientRequest.put(data.upload_url, {
            headers: { "content-range": `bytes ${from}-${to - 1}/${size}` },
            body: HttpBody.uint8Array(yield* readPart(fs, file, from, to - from), mimeType),
          }),
          1800,
        );
        if (status !== 201 && status !== 206)
          return yield* status >= 500
            ? new ProviderError({ reason: "lost", message: "TikTok stopped answering." })
            : refused(`TikTok did not take the movie (${status}).`);
      }
      const Status = Schema.Struct({
        data: Schema.Struct({
          status: Schema.String,
          fail_reason: Schema.optional(Schema.String),
          // TikTok's own spelling.
          publicaly_available_post_id: Schema.optional(
            Schema.Array(Schema.Union([Schema.String, Schema.Number])),
          ),
        }),
      });
      const done = yield* post(
        token,
        "/v2/post/publish/status/fetch/",
        { publish_id: data.publish_id },
        Status,
      ).pipe(
        Effect.map((answer) => answer.data),
        Effect.repeat({
          schedule: Schedule.spaced("5 seconds"),
          times: 120,
          until: ({ status }) => status === "PUBLISH_COMPLETE" || status === "FAILED",
        }),
      );
      if (done.status === "FAILED")
        return yield* refused(
          `TikTok could not post this: ${done.fail_reason ?? "no reason given"}.`,
        );
      const [id] = done.publicaly_available_post_id ?? [];
      const externalId = id === undefined ? null : String(id);
      if (externalId !== null) return { externalId, held: null };
      return {
        externalId,
        held:
          done.status !== "PUBLISH_COMPLETE"
            ? "TikTok has the video and is still working on it. Add its link here once it shows on the profile."
            : settings.privacy === "SELF_ONLY"
              ? "TikTok posted this where only you can see it. Make it public in TikTok, then add its link here."
              : "TikTok posted this and is still checking it. Add its link here to count its views.",
      };
    }),
    views: Effect.fn("Studio.tiktokViews")(function* ({ token }, ids) {
      const found = new Map<string, number>();
      for (let i = 0; i < ids.length; i += 20) {
        const { data } = yield* post(
          token,
          "/v2/video/query/?fields=id,view_count",
          { filters: { video_ids: ids.slice(i, i + 20) } },
          Schema.Struct({
            data: Schema.Struct({
              videos: Schema.Array(
                Schema.Struct({ id: Schema.String, view_count: Schema.optional(Schema.Number) }),
              ),
            }),
          }),
        );
        for (const video of data.videos)
          if (video.view_count !== undefined) found.set(video.id, video.view_count);
      }
      return found;
    }),
  };
};

export const tiktokToken = (
  api: string,
  app: { readonly id: string; readonly secret: string },
  grant: Readonly<Record<string, string>>,
) =>
  tradeToken("TikTok", api + "/v2/oauth/token/", {
    client_key: app.id,
    client_secret: app.secret,
    ...grant,
  });
