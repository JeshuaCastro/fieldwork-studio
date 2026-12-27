import {
  mediaArguments,
  providerArguments,
  readModel,
  type ProviderField,
} from "@t3tools/shared/studio/capabilities";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { HttpBody, HttpClient, HttpClientRequest } from "effect/http";

import { parseCredentialDestination } from "../../mcp/mcpUpstreamDestination.ts";
import {
  heldMedia,
  type JobState,
  type LiveModel,
  type ProviderAdapter,
  type ProviderDraft,
  type Quoted,
} from "./adapter.ts";
import { ProviderError } from "./mcp.ts";

/** The published contract: https://docs.fuser.studio/docs/api/tools. Extra keys are ignored. */
const Account = Schema.Struct({
  name: Schema.optional(Schema.NullOr(Schema.String)),
  email: Schema.optional(Schema.NullOr(Schema.String)),
  personalCredits: Schema.optional(Schema.NullOr(Schema.Number)),
  workspaces: Schema.optional(
    Schema.Array(
      Schema.Struct({
        workspaceId: Schema.String,
        name: Schema.String,
        credits: Schema.optional(Schema.NullOr(Schema.Number)),
        canSpend: Schema.optional(Schema.Boolean),
      }),
    ),
  ),
});
const CatalogInput = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  description: Schema.optional(Schema.String),
  required: Schema.optional(Schema.Boolean),
  multiple: Schema.optional(Schema.Boolean),
  values: Schema.optional(Schema.Array(Schema.String)),
  min: Schema.optional(Schema.Number),
  max: Schema.optional(Schema.Number),
  defaultValue: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
});
const Catalog = Schema.Struct({
  nodeTypes: Schema.optional(
    Schema.Array(
      Schema.Struct({
        type: Schema.String,
        category: Schema.String,
        purpose: Schema.optional(Schema.String),
        inputs: Schema.Array(CatalogInput),
        prices: Schema.optional(Schema.Array(Schema.Struct({ credits: Schema.Number }))),
      }),
    ),
  ),
  available: Schema.optional(
    Schema.Array(Schema.Struct({ type: Schema.String, category: Schema.String })),
  ),
});
const Edited = Schema.Struct({
  canvasId: Schema.String,
  url: Schema.optional(Schema.NullOr(Schema.String)),
  createdNodeIds: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});
const Quote = Schema.Struct({
  nodeIds: Schema.Array(Schema.String),
  credits: Schema.Number,
  guessedNodeIds: Schema.optional(Schema.Array(Schema.String)),
  unpricedNodeIds: Schema.optional(Schema.Array(Schema.String)),
  blockers: Schema.optional(
    Schema.Array(Schema.Struct({ code: Schema.String, message: Schema.String })),
  ),
});
const Run = Schema.Struct({
  runId: Schema.optional(Schema.String),
  status: Schema.String,
  chargeAttribution: Schema.optional(Schema.String),
  chargedCredits: Schema.optional(Schema.Number),
  refundedCredits: Schema.optional(Schema.Number),
  nodes: Schema.optional(
    Schema.Array(
      Schema.Struct({
        nodeId: Schema.String,
        error: Schema.optional(Schema.String),
        outputs: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
  ),
});
const Started = Schema.Struct({
  status: Schema.String,
  reason: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  runId: Schema.optional(Schema.String),
  quote: Schema.optional(Quote),
  run: Schema.optional(Run),
});
const UploadStarted = Schema.Struct({
  uploadId: Schema.String,
  files: Schema.Array(
    Schema.Struct({
      fileName: Schema.String,
      status: Schema.String,
      url: Schema.optional(Schema.String),
      headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      asset: Schema.optional(Schema.Struct({ url: Schema.String })),
    }),
  ),
});
const UploadFinished = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      fileName: Schema.String,
      status: Schema.String,
      url: Schema.optional(Schema.String),
      error: Schema.optional(Schema.String),
    }),
  ),
});

const read = <S extends Schema.ConstraintDecoder<unknown>>(schema: S) => {
  const decode = Schema.decodeUnknownOption(schema);
  return (value: unknown): Effect.Effect<S["Type"], ProviderError> =>
    Effect.fromOption(decode(value)).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderError({
            cause,
            reason: "lost",
            message: "Fuser answered in a form Fieldwork does not know. Update Fieldwork.",
          }),
      ),
    );
};
const readAccount = read(Account);
const readCatalog = read(Catalog);
const readEdited = read(Edited);
const readStarted = read(Started);
const readRun = read(Run);
const readUploadStarted = read(UploadStarted);
const readUploadFinished = read(UploadFinished);

const KINDS = new Set(["text", "number", "boolean", "enum", "image", "video"]);
const NEEDED = [
  "account_get",
  "catalog_search",
  "canvas_edit",
  "run_start",
  "run_get",
  "run_cancel",
  "upload_start",
  "upload_finish",
];

/** `NanoBanana2Node` reads as "Nano Banana 2". */
const titleOf = (type: string) =>
  type
    .replace(/(?:Node|Generator)$/u, "")
    .replace(/[_-]+/gu, " ")
    .replace(/([a-z])([A-Z\d])|(\d)([A-Z][a-z])/gu, "$1$3 $2$4")
    .trim();

const chargeOf = (run: typeof Run.Type) =>
  run.chargeAttribution === "ambiguous" || run.chargedCredits === undefined
    ? null
    : run.chargedCredits - (run.refundedCredits ?? 0);

const jobOf = (run: typeof Run.Type, draft: ProviderDraft | null): JobState => {
  const charged = chargeOf(run);
  if (run.status === "completed" || run.status === "failed") {
    const nodes = (run.nodes ?? []).filter(
      (node) => draft === null || draft.nodeIds.includes(node.nodeId),
    );
    const urls = nodes.flatMap((node) => node.outputs ?? []);
    if (urls.length > 0) return { type: "succeeded", urls, held: urls, charged };
    return {
      type: "failed",
      detail: nodes.find((node) => node.error)?.error ?? "Fuser finished without a result.",
      charged,
    };
  }
  return run.status === "cancelled" ? { type: "cancelled", charged } : { type: "running" };
};

const quotedOf = (
  quote: typeof Quote.Type,
  draft: ProviderDraft,
  credits: number | null,
  waiting: number,
): Quoted => {
  const blockers = (quote.blockers ?? [])
    // A file that has not been sent yet is expected to be missing.
    .filter(({ code }) => !(waiting > 0 && code === "missing_required_input"))
    .map(({ message }) => message);
  const unpriced = (quote.unpricedNodeIds ?? []).length > 0;
  if (unpriced && waiting === 0) {
    blockers.push(
      "Fuser cannot price this model, so its cost cannot be limited. Choose another model.",
    );
  }
  return {
    draft,
    credits,
    blockers,
    warnings:
      waiting > 0
        ? ["The price is checked again once the files arrive. If it went up, you are asked first."]
        : [],
    quote: unpriced
      ? { type: "unknown", reason: "Fuser does not price this model before it runs." }
      : {
          type: "estimate",
          credits: quote.credits,
          source: "Fuser",
          guessed: (quote.guessedNodeIds ?? []).length > 0,
        },
  };
};

export const fuser = (endpoint: string, fs: FileSystem.FileSystem): ProviderAdapter => {
  const price = Effect.fn("Fuser.price")(function* (
    session: Parameters<ProviderAdapter["poll"]>[0]["session"],
    draft: ProviderDraft,
  ) {
    const answer = yield* session
      .call("run_start", { canvasId: draft.canvasId, nodeIds: draft.nodeIds, dryRun: true })
      .pipe(Effect.flatMap(readStarted));
    if (answer.quote === undefined) {
      return yield* new ProviderError({
        reason: "refused",
        message: answer.error ?? "Fuser did not price this run.",
      });
    }
    return answer.quote;
  });
  return {
    endpoint,
    label: "Fuser",
    idempotent: true,
    balance: Effect.fn("Fuser.balance")(function* (session, current) {
      const account = yield* session.call("account_get", {}).pipe(Effect.flatMap(readAccount));
      if ((account.email ?? account.name ?? null) !== current.account) return null;
      if (current.workspaceId === null) return account.personalCredits ?? null;
      return (
        account.workspaces?.find(
          (space) => space.canSpend !== false && space.workspaceId === current.workspaceId,
        )?.credits ?? null
      );
    }),
    discover: Effect.fn("Fuser.discover")(function* (session, current) {
      const tools = (yield* session.tools).map(({ name }) => name);
      const missing = NEEDED.filter((name) => !tools.includes(name));
      if (missing.length > 0) {
        return yield* new ProviderError({
          reason: "refused",
          message: "Fuser changed its tools. Update Fieldwork.",
        });
      }
      const account = yield* session.call("account_get", {}).pipe(Effect.flatMap(readAccount));
      const workspaces = (account.workspaces ?? []).filter((space) => space.canSpend !== false);
      const workspace = workspaces.find((space) => space.workspaceId === current.workspaceId);
      const models: Array<LiveModel> = [];
      for (const category of ["image", "video"] as const) {
        const first = yield* session
          .call("catalog_search", { category })
          .pipe(Effect.flatMap(readCatalog));
        const detailed = new Map((first.nodeTypes ?? []).map((node) => [node.type, node]));
        const rest = (first.available ?? [])
          .filter((node) => node.category === category && !detailed.has(node.type))
          .map(({ type }) => type);
        for (let index = 0; index < rest.length; index += 20) {
          const more = yield* session
            .call("catalog_search", { types: rest.slice(index, index + 20) })
            .pipe(Effect.flatMap(readCatalog));
          for (const node of more.nodeTypes ?? []) detailed.set(node.type, node);
        }
        for (const node of detailed.values()) {
          if (node.category !== category) continue;
          const fields = node.inputs.map((field): ProviderField => ({
            id: field.id,
            kind: KINDS.has(field.kind) ? (field.kind as ProviderField["kind"]) : "other",
            description: field.description ?? "",
            required: field.required === true && field.defaultValue === undefined,
            multiple: field.multiple === true,
            values: field.values ?? [],
            min: field.min,
            max: field.max,
            defaultValue: field.defaultValue,
          }));
          const result = readModel(fields, category);
          if (!result.ok) continue;
          const { binding, ...shape } = result.model;
          const prices = (node.prices ?? []).map(({ credits }) => credits);
          models.push({
            binding,
            target: node.type,
            fixed: {},
            model: {
              ...shape,
              id: node.type,
              task: category,
              name: titleOf(node.type),
              hint: node.purpose ?? "",
              fromCredits: prices.length > 0 ? Math.min(...prices) : null,
            },
          });
        }
      }
      return {
        account: account.email ?? account.name ?? null,
        payer: `Fuser · ${workspace?.name ?? "Personal"}`,
        workspaceId: workspace?.workspaceId ?? null,
        workspaces: workspaces.map(({ workspaceId, name }) => ({ id: workspaceId, name })),
        credits: (workspace === undefined ? account.personalCredits : workspace.credits) ?? null,
        tools,
        models,
        detail:
          current.workspaceId !== null && workspace === undefined
            ? "The chosen workspace is no longer available, so personal credits would pay."
            : null,
      };
    }),
    quote: Effect.fn("Fuser.quote")(function* (request, space) {
      const { session, connection, live, snapshot, known, title } = request;
      const held = heldMedia(snapshot, known);
      const args = providerArguments(live.binding, {
        prompt: snapshot.prompt,
        params: snapshot.params,
        ...held,
      });
      const place = (canvas: string | null) =>
        session
          .call("canvas_edit", {
            ...(canvas === null
              ? { newCanvas: { name: title, workspaceId: connection.workspaceId ?? "personal" } }
              : { canvasId: canvas }),
            // A replacement canvas is a different edit, so it needs its own key.
            idempotencyKey: canvas === null ? `${space.key}-new` : space.key,
            diff: {
              nodes: [{ ref: "step", type: live.target, label: title.slice(0, 80), inputs: args }],
            },
          })
          .pipe(Effect.flatMap(readEdited));
      const edited =
        space.canvas === null
          ? yield* place(null)
          : yield* place(space.canvas).pipe(
              // The canvas can be deleted on Fuser's side between two reviews.
              Effect.catchIf(
                (error) => error.reason === "refused",
                () => place(null),
              ),
            );
      const nodeId = edited.createdNodeIds?.step;
      if (nodeId === undefined) {
        return yield* new ProviderError({
          reason: "refused",
          message: "Fuser did not place this step on its canvas.",
        });
      }
      const draft = { canvasId: edited.canvasId, url: edited.url ?? null, nodeIds: [nodeId] };
      const quote = yield* price(session, draft);
      return quotedOf(quote, draft, connection.credits, held.missing.length);
    }),
    upload: Effect.fn("Fuser.upload")(function* (request, draft, files) {
      const http = yield* HttpClient.HttpClient;
      if (draft === null) {
        return yield* new ProviderError({ reason: "refused", message: "Review this step again." });
      }
      // Names tell the answers apart, and two inputs can share one.
      const named = files.map((file, index) => ({
        ...file,
        fileName: `${index + 1}-${file.name}`,
      }));
      const started = yield* request.session
        .call("upload_start", {
          canvasId: draft.canvasId,
          files: named.map((file) => ({
            fileName: file.fileName,
            contentType: file.mimeType,
            size: file.sizeBytes,
            sha256: Buffer.from(file.sha256, "hex").toString("base64"),
          })),
        })
        .pipe(Effect.flatMap(readUploadStarted));
      const urls = new Map<string, string>();
      let sent = false;
      for (const slot of started.files) {
        const file = named.find((entry) => entry.fileName === slot.fileName);
        if (file === undefined) continue;
        if (slot.asset !== undefined) {
          urls.set(file.sha256, slot.asset.url);
          continue;
        }
        if (slot.url === undefined) continue;
        const failed = new ProviderError({
          reason: "unreachable",
          message: `${file.name} could not be uploaded to Fuser.`,
        });
        if (parseCredentialDestination(slot.url) === undefined) return yield* failed;
        const body = yield* fs.readFile(file.path).pipe(Effect.mapError(() => failed));
        const response = yield* http
          .execute(
            HttpClientRequest.put(slot.url, {
              headers: slot.headers ?? {},
              body: HttpBody.uint8Array(body, file.mimeType),
            }),
          )
          .pipe(
            Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
            Effect.timeout("10 minutes"),
            Effect.mapError(() => failed),
          );
        if (response.status >= 300) return yield* failed;
        sent = true;
      }
      if (sent) {
        const finished = yield* request.session
          .call("upload_finish", { uploadId: started.uploadId }, 120)
          .pipe(Effect.flatMap(readUploadFinished));
        for (const slot of finished.files) {
          const file = named.find((entry) => entry.fileName === slot.fileName);
          if (file !== undefined && slot.url !== undefined) urls.set(file.sha256, slot.url);
        }
      }
      const lost = files.find((file) => !urls.has(file.sha256));
      if (lost !== undefined) {
        return yield* new ProviderError({
          reason: "refused",
          message: `Fuser did not accept ${lost.name}.`,
        });
      }
      return urls;
    }),
    submit: Effect.fn("Fuser.submit")(function* (request, { draft, credits, key }) {
      const { session, connection, live, snapshot, known } = request;
      if (draft === null) {
        return yield* new ProviderError({ reason: "refused", message: "Review this step again." });
      }
      const media = mediaArguments(live.binding, heldMedia(snapshot, known));
      const [nodeId] = draft.nodeIds;
      if (media.length > 0 && nodeId !== undefined) {
        yield* session.call("canvas_edit", {
          canvasId: draft.canvasId,
          idempotencyKey: `${key}-inputs`,
          diff: { setInputs: media.map(({ id, value }) => ({ nodeId, inputId: id, value })) },
        });
      }
      const quote = yield* price(session, draft);
      const quoted = quotedOf(quote, draft, connection.credits, 0);
      // Checked again by Fuser through maxCredits; asking first gives the person the new price.
      if (
        quoted.blockers.length > 0 ||
        quoted.quote.type !== "estimate" ||
        credits === null ||
        quoted.quote.credits > credits
      ) {
        return { type: "requote", quoted };
      }
      const answer = yield* session
        .call("run_start", {
          canvasId: draft.canvasId,
          nodeIds: draft.nodeIds,
          quotedNodeIds: quote.nodeIds,
          requireExactNodeIds: true,
          maxCredits: credits,
          idempotencyKey: key,
        })
        .pipe(Effect.flatMap(readStarted));
      if (answer.runId === undefined) {
        if (
          answer.quote !== undefined &&
          (answer.reason === "over_budget" || answer.reason === "quote_changed")
        ) {
          return { type: "requote", quoted: quotedOf(answer.quote, draft, connection.credits, 0) };
        }
        return yield* new ProviderError({
          reason: "refused",
          message: answer.error ?? "Fuser did not start this run.",
        });
      }
      if (answer.run !== undefined && answer.run.status !== "running") {
        return { type: "finished", job: jobOf(answer.run, draft) };
      }
      return { type: "started", jobId: answer.runId, url: draft.url };
    }),
    poll: Effect.fn("Fuser.poll")(function* ({ session }, job) {
      if (job.draft === null) {
        return yield* new ProviderError({
          reason: "refused",
          message: "This run has no Fuser canvas.",
        });
      }
      const run = yield* session
        .call("run_get", { canvasId: job.draft.canvasId, runId: job.id, waitSeconds: 20 }, 60)
        .pipe(Effect.flatMap(readRun));
      return jobOf(run, job.draft);
    }),
    cancel: Effect.fn("Fuser.cancel")(function* ({ session }, job) {
      if (job.draft === null) return;
      yield* session.call("run_cancel", { canvasId: job.draft.canvasId, runId: job.id });
    }),
  };
};
