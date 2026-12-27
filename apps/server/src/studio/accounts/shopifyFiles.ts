import type { StudioWindow } from "@t3tools/contracts";
import { daysIn } from "@t3tools/shared/studio/metrics";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClientRequest } from "effect/http";
import { ProviderError } from "../providers/mcp.ts";
import { sendApi } from "./remoteApi.ts";
import { askShop, type ShopifyAccess } from "./shopify.ts";

const Problems = Schema.Array(Schema.Struct({ message: Schema.String }));
const check = (problems: typeof Problems.Type) =>
  problems[0]
    ? Effect.fail(
        new ProviderError({ reason: "refused", message: `Shopify: ${problems[0].message}` }),
      )
    : Effect.void;

interface Upload {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
  readonly alt: string;
}

/** Hands one file to the store and answers with its id. The store still has to prepare it. */
const uploadFile = Effect.fn("Studio.uploadShopFile")(function* (
  access: ShopifyAccess,
  contentType: "IMAGE" | "VIDEO",
  file: Upload,
) {
  const { stagedUploadsCreate: staged } = yield* askShop(
    access,
    `mutation StageFile($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { message } } }`,
    {
      input: [
        {
          resource: contentType,
          filename: file.name,
          mimeType: file.mimeType,
          httpMethod: "POST",
          fileSize: String(file.bytes.byteLength),
        },
      ],
    },
    Schema.Struct({
      stagedUploadsCreate: Schema.Struct({
        stagedTargets: Schema.NullOr(
          Schema.Array(
            Schema.Struct({
              url: Schema.String,
              resourceUrl: Schema.String,
              parameters: Schema.Array(
                Schema.Struct({ name: Schema.String, value: Schema.String }),
              ),
            }),
          ),
        ),
        userErrors: Problems,
      }),
    }),
    "write_files",
  );
  yield* check(staged.userErrors);
  const target = staged.stagedTargets?.[0];
  if (!target)
    return yield* new ProviderError({
      reason: "refused",
      message: "Shopify did not open an upload.",
    });
  const form = new FormData();
  for (const { name, value } of target.parameters) form.set(name, value);
  // The storage service ignores every field after the file.
  form.set("file", new Blob([new Uint8Array(file.bytes)], { type: file.mimeType }), file.name);
  const { status } = yield* sendApi(
    "Shopify",
    HttpClientRequest.post(target.url, { body: HttpBody.formData(form) }),
    300,
  );
  if (status < 200 || status >= 300)
    return yield* new ProviderError({
      reason: "refused",
      message: `Shopify did not take the file (${status}).`,
    });
  const { fileCreate: created } = yield* askShop(
    access,
    `mutation SaveFile($files: [FileCreateInput!]!) { fileCreate(files: $files) { files { id } userErrors { message } } }`,
    { files: [{ originalSource: target.resourceUrl, contentType, alt: file.alt }] },
    Schema.Struct({
      fileCreate: Schema.Struct({
        files: Schema.NullOr(Schema.Array(Schema.Struct({ id: Schema.String }))),
        userErrors: Problems,
      }),
    }),
    "write_files",
  );
  yield* check(created.userErrors);
  const id = created.files?.[0]?.id;
  if (!id)
    return yield* new ProviderError({
      reason: "refused",
      message: "Shopify did not keep the file.",
    });
  return id;
});

/** Copies one picture into the store's own files and answers with its public address. */
export const hostImage = Effect.fn("Studio.hostShopImage")(function* (
  access: ShopifyAccess,
  image: Upload,
) {
  const id = yield* uploadFile(access, "IMAGE", image);
  const { node } = yield* askShop(
    access,
    `query SavedImage($id: ID!) { node(id: $id) { ... on MediaImage { fileStatus image { url } } } }`,
    { id },
    Schema.Struct({
      node: Schema.NullOr(
        Schema.Struct({
          fileStatus: Schema.String,
          image: Schema.NullOr(Schema.Struct({ url: Schema.String })),
        }),
      ),
    }),
    "write_files",
  ).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("1 second"),
      times: 60,
      until: (answer) =>
        answer.node?.fileStatus === "FAILED" ||
        (answer.node?.fileStatus === "READY" && answer.node.image !== null),
    }),
  );
  if (node?.fileStatus !== "READY" || !node.image)
    return yield* new ProviderError({
      reason: "refused",
      message:
        node?.fileStatus === "FAILED"
          ? "Shopify could not use this picture."
          : "Shopify is still working on this picture. Try again in a minute.",
    });
  return node.image.url;
});

export const uploadVideo = (access: ShopifyAccess, video: Upload) =>
  uploadFile(access, "VIDEO", video);

const SavedVideo = Schema.Struct({
  node: Schema.NullOr(
    Schema.Struct({
      fileStatus: Schema.String,
      preview: Schema.NullOr(
        Schema.Struct({ image: Schema.NullOr(Schema.Struct({ url: Schema.String })) }),
      ),
      sources: Schema.Array(
        Schema.Struct({
          url: Schema.String,
          mimeType: Schema.String,
          width: Schema.Number,
          height: Schema.Number,
        }),
      ),
    }),
  ),
});
const readVideo = ({ node }: typeof SavedVideo.Type) => {
  const files = (node?.sources ?? [])
    .filter((source) => source.mimeType === "video/mp4")
    .toSorted((a, b) => Math.min(b.width, b.height) - Math.min(a.width, a.height));
  // Shoppers watch it small and often on a phone, so 720p is sharp enough and much lighter.
  const file = files.find((source) => Math.min(source.width, source.height) <= 720) ?? files.at(-1);
  const poster = node?.preview?.image?.url;
  return node?.fileStatus === "READY" && file && poster ? { url: file.url, poster } : null;
};

/** Waits for the store to prepare an uploaded video, for as long as anyone should wait here. */
export const preparedVideo = Effect.fn("Studio.preparedShopVideo")(function* (
  access: ShopifyAccess,
  id: string,
) {
  const answer = yield* askShop(
    access,
    `query SavedVideo($id: ID!) { node(id: $id) { ... on Video { fileStatus preview { image { url } } sources { url mimeType width height } } } }`,
    { id },
    SavedVideo,
    "write_files",
  ).pipe(
    Effect.repeat({
      schedule: Schedule.spaced("2 seconds"),
      times: 60,
      until: (found) =>
        found.node === null || found.node.fileStatus === "FAILED" || readVideo(found) !== null,
    }),
  );
  const file = readVideo(answer);
  return {
    file,
    /** The store no longer has it, or could not use it. Without this and a file it needs longer. */
    missing: file === null && (answer.node === null || answer.node.fileStatus === "FAILED"),
  };
});

const ROWS = 1000;
export interface StoreVisits {
  readonly day: string;
  readonly tag: string;
  readonly visits: number;
}
/** Visits the store counted for links from Fieldwork, by the store's own calendar day. */
export const readShopVisits = Effect.fn("Studio.shopifyVisits")(function* (
  access: ShopifyAccess,
  window: StudioWindow,
) {
  const { shopifyqlQuery: answer } = yield* askShop(
    access,
    `query StoreVisits($query: String!) { shopifyqlQuery(query: $query) { tableData { columns { name } rows } parseErrors } }`,
    {
      query: `FROM sessions SHOW sessions WHERE utm_content STARTS WITH 'fw-' GROUP BY day, utm_content SINCE ${window.from} UNTIL ${window.to} ORDER BY day LIMIT ${ROWS}`,
    },
    Schema.Struct({
      shopifyqlQuery: Schema.NullOr(
        Schema.Struct({
          tableData: Schema.NullOr(
            Schema.Struct({ rows: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)) }),
          ),
          parseErrors: Schema.Unknown,
        }),
      ),
    }),
    "read_reports",
  );
  const rows = answer?.tableData?.rows;
  // A full table may have been cut off, and a partial count would read as a real one.
  if (!rows || rows.length >= ROWS)
    return yield* new ProviderError({
      reason: "refused",
      message: "Shopify did not give a complete visit report.",
    });
  const known = new Set(daysIn(window));
  return rows.flatMap((row): StoreVisits[] => {
    const day = String(row.day ?? "").slice(0, 10);
    const tag = String(row.utm_content ?? "").trim();
    const visits = Number(row.sessions);
    return known.has(day) && tag && Number.isFinite(visits) ? [{ day, tag, visits }] : [];
  });
});
