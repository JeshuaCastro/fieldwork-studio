import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { readPart, refused, unreadable, type ChannelApi } from "./channelApi.ts";
import { askMeta, getMeta } from "./metaAds.ts";
import { sendApi } from "./remoteApi.ts";

export const INSTAGRAM_UPLOADS = "https://rupload.facebook.com/ig-api-upload/v26.0";
const MAX_BYTES = 1024 ** 3;

const Profiles = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      instagram_business_account: Schema.optional(
        Schema.Struct({ id: Schema.String, username: Schema.optional(Schema.String) }),
      ),
    }),
  ),
});
const Created = Schema.Struct({ id: Schema.String });
const State = Schema.Struct({ status_code: Schema.String, status: Schema.optional(Schema.String) });

/** The professional profiles a Meta token reaches through its Facebook pages. */
export const instagramProfiles = (api: string, token: string) =>
  askMeta(
    { token },
    getMeta({ api }, "me/accounts", {
      fields: "instagram_business_account{id,username}",
      limit: "100",
    }),
    Profiles,
  ).pipe(
    Effect.map(({ data }) =>
      data.flatMap(({ instagram_business_account: profile }) =>
        profile ? [{ id: profile.id, name: profile.username ?? profile.id }] : [],
      ),
    ),
  );

export const instagram = (api: string, uploads: string, fs: FileSystem.FileSystem): ChannelApi => {
  const post = (token: string, path: string, params: Readonly<Record<string, string>>) =>
    askMeta(
      { token },
      HttpClientRequest.post(`${api}/${path}`, {
        body: HttpBody.text(
          new URLSearchParams(params).toString(),
          "application/x-www-form-urlencoded",
        ),
      }),
      Created,
    );
  return {
    label: "Instagram",
    profile: (token) =>
      instagramProfiles(api, token).pipe(
        Effect.flatMap(([first]) =>
          first
            ? Effect.succeed(first)
            : Effect.fail(refused("This token reaches no professional Instagram profile.")),
        ),
      ),
    options: ({ accountId, token }) =>
      askMeta(
        { token },
        getMeta({ api }, accountId, { fields: "username" }),
        Schema.Struct({ username: Schema.String }),
      ).pipe(
        Effect.map(({ username }) => ({
          name: username,
          privacy: [],
          comments: true,
          duet: false,
          stitch: false,
          maxSeconds: 900,
        })),
      ),
    post: Effect.fn("Studio.instagramPost")(function* (
      { token, accountId },
      { file, caption, settings },
    ) {
      const size = Number((yield* fs.stat(file).pipe(Effect.mapError(unreadable))).size);
      if (size > MAX_BYTES) return yield* refused("Instagram does not take movies over 1 GB.");
      const { id } = yield* post(token, `${accountId}/media`, {
        media_type: "REELS",
        upload_type: "resumable",
        caption,
        ...(settings.aiMade ? { is_ai_generated: "true" } : {}),
      });
      const { status } = yield* sendApi(
        "Instagram",
        HttpClientRequest.post(`${uploads}/${id}`, {
          headers: { authorization: `OAuth ${token}`, offset: "0", file_size: String(size) },
          body: HttpBody.uint8Array(yield* readPart(fs, file, 0, size), "application/octet-stream"),
        }),
        1800,
      );
      if (status !== 200)
        return yield* refused(`Instagram did not take the movie (${status}). Nothing was posted.`);
      const ready = yield* askMeta(
        { token },
        getMeta({ api }, id, { fields: "status_code,status" }),
        State,
      ).pipe(
        Effect.repeat({
          schedule: Schedule.spaced("5 seconds"),
          times: 120,
          until: ({ status_code }) => status_code !== "IN_PROGRESS",
        }),
      );
      if (ready.status_code !== "FINISHED")
        return yield* refused(
          `Instagram could not use this movie${ready.status ? `: ${ready.status.slice(0, 200)}` : ""}. Nothing was posted.`,
        );
      const media = yield* post(token, `${accountId}/media_publish`, { creation_id: id }).pipe(
        // Up to here nothing was public. An unclear answer to this one request may mean it is.
        Effect.mapError((error) =>
          error.cause === undefined
            ? error
            : new ProviderError({ reason: "lost", message: error.message, cause: error.cause }),
        ),
      );
      return { externalId: media.id, held: null };
    }),
    views: Effect.fn("Studio.instagramViews")(function* ({ token, accountId }, ids) {
      const found = new Map<string, number>();
      // A post linked by hand is known by the short code in its address.
      const codes = new Set(ids.filter((id) => !/^\d{10,}$/u.test(id)));
      const mediaOf = new Map(ids.filter((id) => !codes.has(id)).map((id) => [id, id]));
      let after: string | undefined;
      for (let page = 0; codes.size && page < 10; page += 1) {
        const listed = yield* askMeta(
          { token },
          getMeta({ api }, `${accountId}/media`, {
            fields: "id,shortcode",
            limit: "100",
            ...(after ? { after } : {}),
          }),
          Schema.Struct({
            data: Schema.Array(
              Schema.Struct({ id: Schema.String, shortcode: Schema.optional(Schema.String) }),
            ),
            paging: Schema.optional(
              Schema.Struct({
                cursors: Schema.optional(Schema.Struct({ after: Schema.optional(Schema.String) })),
                next: Schema.optional(Schema.String),
              }),
            ),
          }),
        );
        for (const { id, shortcode } of listed.data)
          if (shortcode && codes.delete(shortcode)) mediaOf.set(shortcode, id);
        after = listed.paging?.cursors?.after;
        if (!listed.paging?.next || !after) break;
      }
      for (const [id, media] of mediaOf) {
        const views = yield* askMeta(
          { token },
          getMeta({ api }, `${media}/insights`, { metric: "views" }),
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
