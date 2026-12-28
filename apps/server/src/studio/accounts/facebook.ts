import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { readPart, refused, unreadable, type ChannelApi } from "./channelApi.ts";
import { askMeta, getMeta } from "./metaAds.ts";
import { sendApi } from "./remoteApi.ts";

/** The first version whose reels carry an AI label. */
export const FACEBOOK_API = "https://graph.facebook.com/v27.0";
export const FACEBOOK_UPLOADS = "https://rupload.facebook.com/video-upload/v27.0";
const MAX_BYTES = 1024 ** 3;

const Pages = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.String,
      access_token: Schema.optional(Schema.String),
      tasks: Schema.optional(Schema.Array(Schema.String)),
    }),
  ),
});
const Started = Schema.Struct({ video_id: Schema.String });
const Accepted = Schema.Struct({ success: Schema.Boolean });
const Problem = Schema.Struct({ message: Schema.optional(Schema.String) });
const State = Schema.Struct({
  status: Schema.Struct({
    video_status: Schema.optional(Schema.String),
    uploading_phase: Schema.optional(
      Schema.Struct({ errors: Schema.optional(Schema.Array(Problem)) }),
    ),
    processing_phase: Schema.optional(
      Schema.Struct({
        status: Schema.optional(Schema.String),
        error: Schema.optional(Problem),
        errors: Schema.optional(Schema.Array(Problem)),
      }),
    ),
    publishing_phase: Schema.optional(
      Schema.Struct({
        status: Schema.optional(Schema.String),
        publish_status: Schema.optional(Schema.String),
      }),
    ),
  }),
});

/** Whether a movie is public, or why it will never be. Null while Facebook is still at it. */
const outcomeOf = ({ status }: typeof State.Type) => {
  const { video_status, uploading_phase, processing_phase, publishing_phase } = status;
  if (publishing_phase?.publish_status?.toLowerCase() === "published") return { live: true };
  const problem =
    processing_phase?.error ?? processing_phase?.errors?.[0] ?? uploading_phase?.errors?.[0];
  const failed =
    problem !== undefined ||
    processing_phase?.status === "error" ||
    publishing_phase?.status === "error" ||
    publishing_phase?.publish_status === "error" ||
    ["error", "expired", "upload_failed"].includes(video_status ?? "");
  return failed ? { live: false, why: problem?.message } : null;
};

/** The Pages a Meta token may post to. Each Page hands out its own token. */
export const facebookPages = (api: string, token: string) =>
  askMeta(
    { token },
    getMeta({ api }, "me/accounts", { fields: "id,name,access_token,tasks", limit: "100" }),
    Pages,
  ).pipe(
    Effect.map(({ data }) =>
      data.flatMap(({ id, name, access_token, tasks }) =>
        access_token && (!tasks || tasks.includes("CREATE_CONTENT"))
          ? [{ id, name, token: access_token }]
          : [],
      ),
    ),
  );

export const facebook = (api: string, uploads: string, fs: FileSystem.FileSystem): ChannelApi => {
  const reels = <A>(
    token: string,
    pageId: string,
    params: Readonly<Record<string, string>>,
    schema: Schema.Codec<A, unknown>,
  ) =>
    askMeta(
      { token },
      HttpClientRequest.post(`${api}/${pageId}/video_reels`, {
        body: HttpBody.text(
          new URLSearchParams(params).toString(),
          "application/x-www-form-urlencoded",
        ),
      }),
      schema,
    );
  const page = (token: string, id: string) =>
    askMeta(
      { token },
      getMeta({ api }, id, { fields: "id,name" }),
      Schema.Struct({ id: Schema.String, name: Schema.String }),
    );
  return {
    label: "Facebook",
    profile: (token) => page(token, "me"),
    options: ({ accountId, token }) =>
      page(token, accountId).pipe(
        Effect.map(({ name }) => ({
          name,
          privacy: [],
          comments: true,
          duet: false,
          stitch: false,
          maxSeconds: 90,
        })),
      ),
    post: Effect.fn("Studio.facebookPost")(function* (
      { token, accountId },
      { file, caption, settings },
    ) {
      const size = Number((yield* fs.stat(file).pipe(Effect.mapError(unreadable))).size);
      if (size > MAX_BYTES) return yield* refused("Facebook does not take movies over 1 GB.");
      const { video_id: id } = yield* reels(token, accountId, { upload_phase: "start" }, Started);
      const { status } = yield* sendApi(
        "Facebook",
        HttpClientRequest.post(`${uploads}/${id}`, {
          headers: { authorization: `OAuth ${token}`, offset: "0", file_size: String(size) },
          body: HttpBody.uint8Array(yield* readPart(fs, file, 0, size), "application/octet-stream"),
        }),
        1800,
      );
      if (status !== 200)
        return yield* refused(`Facebook did not take the movie (${status}). Nothing was posted.`);
      // From here an unclear answer may mean the reel is public.
      const lost = (cause: ProviderError) =>
        new ProviderError({ reason: "lost", message: cause.message, cause });
      const { success } = yield* reels(
        token,
        accountId,
        {
          upload_phase: "finish",
          video_id: id,
          video_state: "PUBLISHED",
          description: caption,
          ...(settings.aiMade ? { is_ai_generated: "true" } : {}),
        },
        Accepted,
      ).pipe(Effect.mapError((error) => (error.reason === "lost" ? lost(error) : error)));
      if (!success) return yield* refused("Facebook did not publish the movie.");
      const outcome = yield* askMeta(
        { token },
        getMeta({ api }, id, { fields: "status" }),
        State,
      ).pipe(
        Effect.map(outcomeOf),
        Effect.repeat({
          schedule: Schedule.spaced("5 seconds"),
          times: 120,
          until: (found) => found !== null,
        }),
        Effect.mapError(lost),
      );
      if (outcome?.live === false)
        return yield* refused(
          `Facebook could not use this movie${outcome.why ? `: ${outcome.why.slice(0, 200).replace(/\.$/u, "")}` : ""}. Nothing was posted.`,
        );
      return {
        externalId: id,
        held: outcome
          ? null
          : "Facebook is still preparing this reel. Look at the Page, then confirm.",
      };
    }),
    views: Effect.fn("Studio.facebookViews")(function* ({ token }, ids) {
      const found = new Map<string, number>();
      // A post linked by hand can carry any text. Only a number names a video.
      for (const id of ids.filter((item) => /^\d+$/u.test(item))) {
        const views = yield* askMeta(
          { token },
          getMeta({ api }, `${id}/video_insights`, {
            metric: "fb_reels_total_plays",
            period: "lifetime",
          }),
          Schema.Struct({
            data: Schema.Array(
              Schema.Struct({ values: Schema.Array(Schema.Struct({ value: Schema.Number })) }),
            ),
          }),
        ).pipe(
          Effect.map(({ data }) => data[0]?.values[0]?.value),
          // One deleted post must not hide the numbers of the others.
          Effect.catchIf(
            (error) => error.reason === "refused",
            () => Effect.undefined,
          ),
        );
        if (views !== undefined) found.set(id, views);
      }
      return found;
    }),
  };
};
