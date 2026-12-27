import type { DailyFact } from "@t3tools/shared/studio/metrics";
import type { StudioWindow } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Schedule from "effect/Schedule";
import { HttpBody, HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { askApi } from "./remoteApi.ts";

export const META_API = "https://graph.facebook.com/v26.0";
/** A larger file needs Meta's resumable upload. */
const MAX_UPLOAD_BYTES = 1024 ** 3;
const TOKEN_ERRORS = new Set([102, 190]);

const Refusal = Schema.Struct({
  error: Schema.Struct({
    message: Schema.optional(Schema.String),
    error_user_msg: Schema.optional(Schema.String),
    code: Schema.optional(Schema.Number),
  }),
});
const isRefusal = Schema.is(Refusal);
const Action = Schema.Struct({
  action_type: Schema.String,
  value: Schema.optional(Schema.String),
  "1d_click": Schema.optional(Schema.String),
});
type Action = typeof Action.Type;
const InsightPage = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      ad_id: Schema.String,
      date_start: Schema.String,
      spend: Schema.optional(Schema.String),
      impressions: Schema.optional(Schema.String),
      reach: Schema.optional(Schema.String),
      outbound_clicks: Schema.optional(Schema.Array(Action)),
      actions: Schema.optional(Schema.Array(Action)),
    }),
  ),
  paging: Schema.optional(
    Schema.Struct({
      cursors: Schema.optional(Schema.Struct({ after: Schema.optional(Schema.String) })),
      next: Schema.optional(Schema.String),
    }),
  ),
});
const Account = Schema.Struct({
  name: Schema.optional(Schema.String),
  currency: Schema.String,
  timezone_name: Schema.String,
});
const Created = Schema.Struct({ id: Schema.String });
const VideoStatus = Schema.Struct({
  status: Schema.optional(Schema.Struct({ video_status: Schema.optional(Schema.String) })),
});
const Thumbnails = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({ uri: Schema.String, is_preferred: Schema.optional(Schema.Boolean) }),
  ),
});
const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export interface MetaAccess {
  readonly api: string;
  readonly token: string;
  readonly accountId: string;
}

export const askMeta = Effect.fn("Studio.meta")(function* <A>(
  access: Pick<MetaAccess, "token">,
  request: HttpClientRequest.HttpClientRequest,
  schema: Schema.Codec<A, unknown>,
  timeoutSeconds?: number,
) {
  // The token stays out of every address, where logs and error reports would keep it.
  const { status, body } = yield* askApi(
    "Meta",
    request.pipe(HttpClientRequest.bearerToken(access.token)),
    timeoutSeconds,
  );
  if (isRefusal(body)) {
    const { code, error_user_msg, message } = body.error;
    return yield* new ProviderError({
      reason: code !== undefined && TOKEN_ERRORS.has(code) ? "signed_out" : "refused",
      message: `Meta: ${(error_user_msg ?? message ?? "The request was refused.").slice(0, 300)}`,
    });
  }
  if (status !== 200)
    return yield* new ProviderError({
      reason: "lost",
      message: `Meta did not answer (${status}).`,
    });
  return yield* Schema.decodeUnknownEffect(schema)(body).pipe(
    Effect.mapError(
      (cause) =>
        new ProviderError({ reason: "refused", message: "Meta changed its answer.", cause }),
    ),
  );
});
export const getMeta = (
  access: Pick<MetaAccess, "api">,
  path: string,
  params: Readonly<Record<string, string>>,
): HttpClientRequest.HttpClientRequest =>
  HttpClientRequest.get(`${access.api}/${path}`).pipe(HttpClientRequest.setUrlParams(params));

export const readMetaAccount = (access: MetaAccess) =>
  askMeta(
    access,
    getMeta(access, `act_${access.accountId}`, { fields: "name,currency,timezone_name" }),
    Account,
  );

const Listed = Schema.Struct({
  data: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.optional(Schema.String) })),
});
/** What a token reaches: ad accounts, pages and, for one account, its ad sets. */
export const readMetaChoices = Effect.fn("Studio.metaChoices")(function* (
  access: Pick<MetaAccess, "api" | "token">,
  accountId: string | undefined,
) {
  const list = (path: string) =>
    askMeta(access, getMeta(access, path, { fields: "id,name", limit: "100" }), Listed).pipe(
      Effect.map(({ data }) =>
        data.map(({ id, name }) => ({ id: id.replace(/^act_/u, ""), name: name ?? id })),
      ),
    );
  // Results need only the ad account. A page and an ad set matter once ads are made from here.
  const optional = (path: string) => list(path).pipe(Effect.orElseSucceed(() => []));
  const [accounts, pages, adSets] = yield* Effect.all(
    [
      list("me/adaccounts"),
      optional("me/accounts"),
      accountId ? optional(`act_${accountId}/adsets`) : Effect.succeed([]),
    ],
    { concurrency: 3 },
  );
  return { accounts, pages, adSets };
});

const numeric = (value: string | undefined) => {
  const parsed = Number(value);
  return value === undefined || !Number.isFinite(parsed) ? null : parsed;
};
/** Meta leaves out an action nobody took, so an absent one is zero. */
const countOf = (actions: ReadonlyArray<Action> | undefined, type: string, clicksOnly: boolean) => {
  const found = actions?.find((action) => action.action_type === type);
  return found === undefined ? 0 : (numeric(clicksOnly ? found["1d_click"] : found.value) ?? 0);
};

/** Every ad in the account by day, in the one attribution window the reports use. */
export const readMetaDays = Effect.fn("Studio.metaInsights")(function* (
  access: MetaAccess,
  window: StudioWindow,
  purchaseAction: string,
) {
  const facts: Array<DailyFact> = [];
  let after: string | undefined;
  for (let page = 0; ; page += 1) {
    if (page === 200)
      return yield* new ProviderError({
        reason: "refused",
        message: "That period holds too many ads. Sync a shorter one.",
      });
    const answer = yield* askMeta(
      access,
      getMeta(access, `act_${access.accountId}/insights`, {
        level: "ad",
        time_increment: "1",
        time_range: yield* encodeJson({ since: window.from, until: window.to }).pipe(Effect.orDie),
        fields: "ad_id,spend,impressions,reach,outbound_clicks,actions",
        action_attribution_windows: '["1d_click"]',
        action_report_time: "conversion",
        limit: "500",
        ...(after === undefined ? {} : { after }),
      }),
      InsightPage,
      120,
    );
    for (const row of answer.data) {
      const spend = numeric(row.spend);
      facts.push({
        accountId: access.accountId,
        externalId: row.ad_id,
        day: row.date_start,
        spendCents: spend === null ? null : Math.round(spend * 100),
        impressions: numeric(row.impressions),
        threeSecondPlays: countOf(row.actions, "video_view", false),
        outboundClicks: countOf(row.outbound_clicks, "outbound_click", false),
        purchases: countOf(row.actions, purchaseAction, true),
        reach: numeric(row.reach),
        views: null,
      });
    }
    after = answer.paging?.cursors?.after;
    if (answer.paging?.next === undefined || after === undefined) return facts;
  }
});

export interface MetaAdInput {
  readonly name: string;
  readonly file: string;
  readonly fileName: string;
  readonly message: string;
  readonly link: string;
  readonly pageId: string;
  readonly adSetId: string;
}

/**
 * Leaves an ad in Ads Manager, switched off. Nothing here can turn it on. `lost` after the video is
 * up means the ad may exist, so the person looks before trying again.
 */
export const createPausedAd = Effect.fn("Studio.metaPausedAd")(function* (
  access: MetaAccess,
  ad: MetaAdInput,
  fs: FileSystem.FileSystem,
) {
  const unreadable = () =>
    new ProviderError({ reason: "refused", message: "The approved movie could not be read." });
  const { size } = yield* fs.stat(ad.file).pipe(Effect.mapError(unreadable));
  if (Number(size) > MAX_UPLOAD_BYTES)
    return yield* new ProviderError({
      reason: "refused",
      message: "Meta takes files up to 1 GB this way. Upload this one in Ads Manager.",
    });
  const account = `${access.api}/act_${access.accountId}`;
  const form = new FormData();
  form.set("name", ad.name);
  form.set(
    "source",
    new Blob([new Uint8Array(yield* fs.readFile(ad.file).pipe(Effect.mapError(unreadable)))]),
    ad.fileName,
  );
  const video = yield* askMeta(
    access,
    HttpClientRequest.post(`${account}/advideos`, { body: HttpBody.formData(form) }),
    Created,
    1800,
  );
  const status = yield* askMeta(
    access,
    getMeta(access, video.id, { fields: "status" }),
    VideoStatus,
  ).pipe(
    Effect.map((answer) => answer.status?.video_status),
    Effect.repeat({
      schedule: Schedule.spaced("5 seconds"),
      times: 240,
      until: (state) => state === "ready" || state === "error",
    }),
  );
  if (status !== "ready")
    return yield* new ProviderError({
      reason: "refused",
      message: "Meta could not process the movie. No ad was created.",
    });
  const { data } = yield* askMeta(
    access,
    getMeta(access, `${video.id}/thumbnails`, {}),
    Thumbnails,
  );
  const thumbnail = data.find((item) => item.is_preferred === true) ?? data[0];
  if (thumbnail === undefined)
    return yield* new ProviderError({
      reason: "refused",
      message: "Meta made no thumbnail for the movie. No ad was created.",
    });
  const post = Effect.fnUntraced(function* (path: string, body: unknown) {
    const text = yield* encodeJson(body).pipe(Effect.orDie);
    return yield* askMeta(
      access,
      HttpClientRequest.post(`${account}/${path}`, {
        body: HttpBody.text(text, "application/json"),
      }),
      Created,
    );
  });
  const creative = yield* post("adcreatives", {
    name: ad.name,
    object_story_spec: {
      page_id: ad.pageId,
      video_data: {
        video_id: video.id,
        image_url: thumbnail.uri,
        message: ad.message,
        call_to_action: { type: "LEARN_MORE", value: { link: ad.link } },
      },
    },
  });
  const created = yield* post("ads", {
    name: ad.name,
    adset_id: ad.adSetId,
    creative: { creative_id: creative.id },
    status: "PAUSED",
  });
  return { adId: created.id, creativeId: creative.id };
});
