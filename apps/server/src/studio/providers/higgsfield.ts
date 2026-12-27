import type { StudioParamValue, StudioQuote, StudioTask } from "@t3tools/contracts";
import {
  fieldsOfCatalogEntry,
  providerArguments,
  readBalance,
  readJobReport,
  readModel,
  readModelList,
  readPrice,
} from "@t3tools/shared/studio/capabilities";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import { FetchHttpClient, HttpBody, HttpClient, HttpClientRequest } from "effect/http";

import { parseCredentialDestination } from "../../mcp/mcpUpstreamDestination.ts";
import {
  heldMedia,
  type JobState,
  type LiveModel,
  type ProviderAdapter,
  type RunRequest,
  type UploadFile,
} from "./adapter.ts";
import { ProviderError, type ProviderSession } from "./mcp.ts";

/**
 * Higgsfield's hosted tools. Their names and inputs are published; their answers are not, so
 * answers are read by the words they use and anything unclear counts as unknown, never as done.
 */
const NEEDED = [
  "balance",
  "models_explore",
  "generate_image",
  "generate_video",
  "job_status",
  "media_upload",
  "media_confirm",
];
const TASKS: ReadonlyArray<StudioTask> = ["image", "video"];
/** Models a trained Soul character can be used with, and the kind of training each one takes. */
const SOUL_TYPES: Readonly<Record<string, string>> = {
  soul_2: "soul_2",
  soul_cinematic: "soul_cinematic",
};

const record = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};

/** The first object in an answer that has every one of these text fields. */
const findRecord = (
  value: unknown,
  keys: ReadonlyArray<string>,
  depth = 0,
): Readonly<Record<string, unknown>> | undefined => {
  if (depth > 6 || typeof value !== "object" || value === null) return undefined;
  const node = record(value);
  if (keys.every((key) => typeof node[key] === "string")) return node;
  for (const child of Object.values(value)) {
    const found = findRecord(child, keys, depth + 1);
    if (found !== undefined) return found;
  }
  return undefined;
};
const mentions = (value: unknown, key: RegExp, depth = 0): boolean =>
  depth <= 6 &&
  typeof value === "object" &&
  value !== null &&
  Object.entries(value).some(([name, child]) => key.test(name) || mentions(child, key, depth + 1));

const paramsOf = ({ live, snapshot, known }: RunRequest) => {
  const { source, startFrame, endFrame, references } = heldMedia(snapshot, known);
  const { binding } = live;
  const medias = [
    { role: binding.sourceVideo ?? null, values: source === undefined ? [] : [source] },
    { role: binding.startFrame, values: startFrame === undefined ? [] : [startFrame] },
    { role: binding.endFrame, values: endFrame === undefined ? [] : [endFrame] },
    { role: binding.references, values: references },
  ].flatMap(({ role, values }) => (role === null ? [] : values.map((value) => ({ role, value }))));
  const settings = providerArguments(binding, {
    prompt: snapshot.prompt,
    params: snapshot.params,
    references: [],
  }).filter(({ value }) => value !== "");
  return {
    ...live.fixed,
    ...Object.fromEntries(settings.map(({ id, value }) => [id, value])),
    // Seedance and Cinema Studio refuse pictures in their text mode.
    ...(live.fixed.mode === "t2v" && medias.length > 0
      ? { mode: (source !== undefined && live.sourceMode) || "omni_reference" }
      : {}),
    ...(medias.length > 0 ? { medias } : {}),
  };
};

const jobOf = (value: unknown, jobId: string | null): JobState => {
  const report = readJobReport(value);
  if (report.state === "failed") {
    return {
      type: "failed",
      detail: report.detail ?? "Higgsfield could not make this.",
      charged: report.credits,
    };
  }
  if (report.state === "cancelled") return { type: "cancelled", charged: report.credits };
  return report.urls.length > 0 && report.state !== "running"
    ? {
        type: "succeeded",
        urls: report.urls,
        // Later steps refer to a result by its job, which names one file only when it made one.
        held: jobId !== null && report.urls.length === 1 ? [jobId] : [],
        charged: report.credits,
      }
    : { type: "running" };
};

const listModels = Effect.fn("Higgsfield.listModels")(function* (
  session: ProviderSession,
  type: StudioTask,
) {
  const found = new Map<string, ReturnType<typeof readModelList>[number]>();
  let after: unknown;
  for (let page = 0; page < 10; page += 1) {
    const answer = yield* session.call("models_explore", {
      action: "list",
      type,
      limit: 50,
      ...(typeof after === "string" ? { after } : {}),
    });
    for (const model of readModelList(answer)) found.set(model.id, model);
    after = findRecord(answer, ["next_page_token"])?.next_page_token;
    if (typeof after !== "string" || after === "") break;
  }
  return [...found.values()];
});

const listCharacters = (session: ProviderSession, type: string) =>
  session.call("show_characters", { type, status: "ready", size: 50 }).pipe(
    Effect.map(readModelList),
    Effect.orElseSucceed((): ReturnType<typeof readModelList> => []),
  );

const uploadHiggsfield = Effect.fn("Higgsfield.upload")(function* (
  fs: FileSystem.FileSystem,
  session: ProviderSession,
  files: readonly UploadFile[],
) {
  const http = yield* HttpClient.HttpClient;
  const held = new Map<string, string>();
  for (const file of files) {
    const failed = new ProviderError({
      reason: "unreachable",
      message: `${file.name} could not be uploaded to Higgsfield.`,
    });
    const slot = findRecord(
      yield* session.call("media_upload", {
        filename: file.name,
        content_type: file.mimeType,
      }),
      ["upload_url", "media_id"],
    );
    const url = String(slot?.upload_url);
    const mediaId = String(slot?.media_id);
    if (slot === undefined || parseCredentialDestination(url) === undefined) return yield* failed;
    const body = yield* fs.readFile(file.path).pipe(Effect.mapError(() => failed));
    const response = yield* http
      .execute(HttpClientRequest.put(url, { body: HttpBody.uint8Array(body, file.mimeType) }))
      .pipe(
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.timeout("10 minutes"),
        Effect.mapError(() => failed),
      );
    if (response.status >= 300) return yield* failed;
    yield* session.call(
      "media_confirm",
      { type: file.mimeType.split("/")[0], media_id: mediaId },
      120,
    );
    held.set(file.sha256, mediaId);
  }
  return held;
});

export const higgsfield = (endpoint: string, fs: FileSystem.FileSystem): ProviderAdapter => {
  const price = Effect.fn("Higgsfield.price")(function* (request: RunRequest) {
    const answer = yield* request.session
      .call(`estimate_${request.snapshot.task}_cost`, { params: paramsOf(request) })
      .pipe(
        Effect.catchIf(
          (error) => error.reason === "refused",
          () => Effect.succeed(null),
        ),
      );
    const credits = readPrice(answer);
    const quote: StudioQuote =
      credits === null
        ? { type: "unknown", reason: "Higgsfield did not price this run." }
        : { type: "estimate", credits, source: "Higgsfield", guessed: false };
    return quote;
  });
  const quoted = (request: RunRequest, quote: StudioQuote, waiting: number) => ({
    quote,
    draft: null,
    credits: request.connection.credits,
    blockers: [],
    warnings:
      waiting > 0
        ? ["The price is checked again once the files arrive. If it went up, you are asked first."]
        : [],
  });

  return {
    endpoint,
    label: "Higgsfield",
    idempotent: false,
    files: {
      available: (tools) => tools.includes("media_upload") && tools.includes("media_confirm"),
      hold: (session, files) => uploadHiggsfield(fs, session, files),
    },
    discover: Effect.fn("Higgsfield.discover")(function* (session) {
      const tools = (yield* session.tools).map(({ name }) => name);
      const missing = NEEDED.filter((name) => !tools.includes(name));
      if (missing.length > 0) {
        return {
          account: null,
          payer: "Higgsfield account",
          workspaceId: null,
          workspaces: [],
          credits: null,
          tools,
          models: [],
          detail: "Image and video steps are unavailable. Use Creative tools for this account.",
        };
      }
      const [balance, ...lists] = yield* Effect.all([
        session.call("balance", {}),
        ...TASKS.map((task) => listModels(session, task)),
      ]);
      const models: Array<LiveModel> = [];
      for (const [index, task] of TASKS.entries()) {
        for (const { id, name, hint, entry } of lists[index] ?? []) {
          const fields = fieldsOfCatalogEntry(entry);
          const modes = fields.find((field) => field.id === "mode")?.values ?? [];
          const byMedia = modes.includes("t2v") && modes.includes("omni_reference");
          const result = readModel(fields, task, byMedia ? ["mode"] : []);
          if (!result.ok) continue;
          const { binding, params, ...shape } = result.model;
          const soul =
            fields.some((field) => field.id === "soul_id") && tools.includes("show_characters")
              ? SOUL_TYPES[id]
              : undefined;
          const characters = soul === undefined ? [] : yield* listCharacters(session, soul);
          const withSoul = characters.length > 0;
          const fixed: Record<string, StudioParamValue> = byMedia
            ? { model: id, mode: "t2v" }
            : { model: id };
          models.push({
            target: `generate_${task}`,
            fixed,
            ...(byMedia && modes.includes("video_edit") ? { sourceMode: "video_edit" } : {}),
            binding: withSoul
              ? { ...binding, params: { ...binding.params, soul_id: "soul_id" } }
              : binding,
            model: {
              ...shape,
              id: `${task}:${id}`,
              task,
              name,
              hint,
              fromCredits: null,
              params: withSoul
                ? [
                    ...params,
                    {
                      id: "soul_id",
                      label: "Soul character",
                      kind: "choice",
                      choices: [
                        { value: "", label: "None" },
                        ...characters.map((one) => ({ value: one.id, label: one.name })),
                      ],
                      default: "",
                    },
                  ]
                : params,
            },
          });
        }
      }
      return {
        account: null,
        payer: "Higgsfield account",
        workspaceId: null,
        workspaces: [],
        credits: readBalance(balance),
        tools,
        models,
        detail: null,
      };
    }),
    quote: Effect.fn("Higgsfield.quote")(function* (request) {
      const { missing } = heldMedia(request.snapshot, request.known);
      return quoted(request, yield* price(request), missing.length);
    }),
    upload: ({ session }, _draft, files) => uploadHiggsfield(fs, session, files),
    submit: Effect.fn("Higgsfield.submit")(function* (request, { credits }) {
      const { session, live, snapshot } = request;
      // There is no spending limit to send, so the price is asked for again with the files in place.
      if (credits !== null && snapshot.inputs.length > 0) {
        const quote = yield* price(request);
        if (quote.type !== "estimate" || quote.credits > credits)
          return { type: "requote", quoted: quoted(request, quote, 0) };
      }
      const params = paramsOf(request);
      const send = (extra: { readonly use_unlim?: false }) =>
        session.call(live.target, { params: { ...params, ...extra } }, 600);
      const first = yield* send({});
      // Asked which allowance pays, Higgsfield has started nothing. Credits are what was approved.
      const answer = mentions(first, /^unlim_choice$/u) ? yield* send({ use_unlim: false }) : first;
      const { jobId, urls } = readJobReport(answer);
      if (
        urls.length === 0 &&
        mentions(answer, /preset.*(?:suggest|recommend)|(?:suggest|recommend).*preset/iu)
      ) {
        return {
          type: "finished",
          job: {
            type: "failed",
            detail: "Higgsfield suggested a preset and did not start this. Reword the prompt.",
            charged: null,
          },
        };
      }
      const job = jobOf(answer, jobId);
      if (job.type !== "running") return { type: "finished", job };
      return jobId === null
        ? {
            type: "uncertain",
            detail: "Higgsfield answered without a job ID. Check your Higgsfield history.",
          }
        : { type: "started", jobId, url: null };
    }),
    poll: ({ session }, { id }) =>
      session.call("job_status", { jobId: id }).pipe(Effect.map((answer) => jobOf(answer, id))),
    cancel: () =>
      Effect.fail(
        new ProviderError({
          reason: "refused",
          message: "Higgsfield cannot cancel a run once it has started.",
        }),
      ),
  };
};
