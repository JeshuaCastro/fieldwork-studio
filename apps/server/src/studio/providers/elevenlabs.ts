import { asObject, toolSchema, type ToolObject } from "@t3tools/shared/studio/toolCatalog";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpBody, HttpClient, HttpClientRequest } from "effect/http";
import { openZipArchive } from "../../zipArchive.ts";
import type { UploadFile } from "./adapter.ts";
import { ProviderError, type ProviderSession, type ProviderTool } from "./mcp.ts";

type Media = { readonly mimeType: string; readonly data: string };
type JobKind = "image" | "video" | "lipsync" | "dub";

/** One published request, offered as a tool. Its inputs come from the service's own description. */
interface Operation {
  readonly name: string;
  readonly title: string;
  readonly about: string;
  readonly method: "get" | "post";
  readonly path: string;
  readonly reads?: true;
  readonly needs?: ReadonlyArray<string>;
  readonly drop?: ReadonlyArray<string>;
  /** Published name to the one shown, where the published one does not say what goes in. */
  readonly rename?: Readonly<Record<string, string>>;
  /** Where a file input goes when it is a link instead. */
  readonly links?: Readonly<Record<string, string>>;
  readonly defaults?: Readonly<Record<string, string>>;
  readonly offers?: Readonly<Record<string, ReadonlyArray<string>>>;
  readonly firstModel?: string;
  readonly priced?: true;
  readonly job?: JobKind;
}

const OPERATIONS: ReadonlyArray<Operation> = [
  {
    name: "text_to_speech",
    title: "Speech",
    about: "Says your words in any voice.",
    method: "post",
    path: "/v1/text-to-speech/{voice_id}",
    drop: ["previous_text", "next_text"],
    priced: true,
  },
  {
    name: "text_to_dialogue",
    title: "Dialogue",
    about: "Several voices talking to each other.",
    method: "post",
    path: "/v1/text-to-dialogue",
    drop: ["previous_text", "future_text"],
    priced: true,
  },
  {
    name: "create_sound_effect",
    title: "Sound effect",
    about: "Any sound, from a description.",
    method: "post",
    path: "/v1/sound-generation",
  },
  {
    name: "create_music",
    title: "Music",
    about: "A song or a score, from a description.",
    method: "post",
    path: "/v1/music",
    needs: ["prompt"],
    drop: [
      "composition_plan",
      "respect_sections_durations",
      "store_for_inpainting",
      "finetune_id",
      "finetune_strength",
    ],
  },
  {
    name: "music_for_footage",
    title: "Music for a video",
    about: "Scores a video to match what happens in it.",
    method: "post",
    path: "/v1/music/video-to-music",
    drop: ["separate_tracks", "finetune_id", "finetune_strength"],
  },
  {
    name: "voice_changer",
    title: "Voice changer",
    about: "Keeps the performance and changes the voice.",
    method: "post",
    path: "/v1/voice-changer/{voice_id}",
  },
  {
    name: "isolate_voice",
    title: "Clean up a voice",
    about: "Takes out everything but the voice.",
    method: "post",
    path: "/v1/audio-isolation",
  },
  {
    name: "separate_stems",
    title: "Split a song",
    about: "Vocals, drums, bass and the rest as separate files.",
    method: "post",
    path: "/v1/music/stem-separation",
    rename: { file: "audio" },
  },
  {
    name: "lipsync_video",
    title: "Lip sync",
    about: "Matches the lips in a video to a voice.",
    method: "post",
    path: "/v1/lipsync",
    needs: ["video_file"],
    drop: ["video_url", "audio_url", "reference", "model_id"],
    links: { video_file: "video_url", audio_file: "audio_url" },
    job: "lipsync",
  },
  {
    name: "dub_video",
    title: "Dub",
    about: "Speaks a video in another language, in the same voices.",
    method: "post",
    path: "/v1/dubbing",
    needs: ["file", "target_lang"],
    drop: [
      "source_url",
      "csv_file",
      "csv_fps",
      "foreground_audio_file",
      "background_audio_file",
      "mode",
      "dubbing_studio",
    ],
    rename: { file: "video_or_audio", target_lang: "language", source_lang: "spoken_language" },
    links: { file: "source_url" },
    job: "dub",
  },
  {
    name: "transcribe",
    title: "Transcribe speech",
    about: "Writes down what is said.",
    method: "post",
    path: "/v1/speech-to-text",
    needs: ["file"],
    drop: [
      "token",
      "source_url",
      "cloud_storage_url",
      "additional_formats",
      "timestamps_granularity",
      "transcript_edit",
      "entity_detection",
      "entity_redaction",
      "entity_redaction_mode",
      "use_multi_channel",
      "multichannel_output_style",
    ],
    rename: { file: "video_or_audio" },
    links: { file: "source_url" },
    defaults: { model_id: "scribe_v2" },
    offers: { model_id: ["scribe_v2", "scribe_v3"] },
  },
  {
    name: "generate_image",
    title: "Image",
    about: "Pictures from words and references.",
    method: "post",
    path: "/v1/flows/image",
    rename: { mask: "mask_image" },
    firstModel: "gpt-image-2",
    job: "image",
  },
  {
    name: "generate_video",
    title: "Video",
    about: "Video from words, frames and references.",
    method: "post",
    path: "/v1/flows/video",
    firstModel: "veo-3.1-generate-001",
    job: "video",
  },
  {
    name: "design_voice",
    title: "Design a voice",
    about: "New voices from a description.",
    method: "post",
    path: "/v1/text-to-voice/design",
    drop: [
      "stream_previews",
      "remixing_session_id",
      "remixing_session_iteration_id",
      "reference_audio_base64",
      "prompt_strength",
    ],
  },
  {
    name: "save_generated_voice",
    title: "Keep a designed voice",
    about: "Adds a voice you designed to your voices.",
    method: "post",
    path: "/v1/text-to-voice",
    drop: ["played_not_selected_voice_ids", "labels"],
  },
  {
    name: "clone_voice",
    title: "Clone a voice",
    about: "Makes a voice from recordings of someone who agreed to it.",
    method: "post",
    path: "/v1/voices/add",
    drop: ["labels"],
    rename: { files: "audio_samples" },
  },
  {
    name: "add_library_voice",
    title: "Add a voice",
    about: "Adds a voice from the shared library to yours.",
    method: "post",
    path: "/v1/voices/add/{public_user_id}/{voice_id}",
    drop: ["bookmarked"],
    rename: { public_user_id: "public_owner_id", voice_id: "library_voice_id", new_name: "name" },
  },
  {
    name: "search_voices",
    title: "Voices",
    about: "The voices in this account.",
    method: "get",
    path: "/v2/voices",
    reads: true,
    drop: [
      "voice_ids",
      "collection_id",
      "fine_tuning_state",
      "min_notice_period_days",
      "include_custom_rates",
      "include_live_moderated",
      "include_total_count",
      "sort_direction",
      "sort",
      "page_size",
    ],
    rename: { next_page_token: "after" },
    defaults: { page_size: "50" },
  },
  {
    name: "search_library_voices",
    title: "Voice library",
    about: "Thousands of shared voices.",
    method: "get",
    path: "/v1/shared-voices",
    reads: true,
    drop: [
      "descriptives",
      "use_cases",
      "min_notice_period_days",
      "include_custom_rates",
      "include_live_moderated",
      "reader_app_enabled",
      "owner_id",
      "page_size",
      "locale",
    ],
    defaults: { page_size: "50" },
  },
  {
    name: "list_models",
    title: "Speech models",
    about: "The models that speak.",
    method: "get",
    path: "/v1/models",
    reads: true,
  },
];

const input = (properties: object, required: ReadonlyArray<string> = []) => ({
  type: "object",
  properties,
  required,
});
/** Tools with no request of their own: what the ones above need to be followed and picked from. */
const OWN_TOOLS: ReadonlyArray<ProviderTool> = [
  {
    name: "balance",
    title: "Credits",
    description: "Credits left in this period.",
    inputSchema: input({}),
    readOnly: true,
    destructive: false,
  },
  {
    name: "job_status",
    title: "Job status",
    description: "How a job is going.",
    inputSchema: input({ job_id: { type: "string" } }, ["job_id"]),
    readOnly: true,
    destructive: false,
  },
  {
    name: "list_generated_voices",
    title: "Designed voices",
    description: "Voices designed since Fieldwork started.",
    inputSchema: input({}),
    readOnly: true,
    destructive: false,
  },
];

/** Logging, webhooks and stitching hints: nothing a person decides while making something. */
const PLUMBING =
  /^(?:enable_logging|optimize_streaming_latency|webhook|webhook_id|webhook_metadata|xi-api-key|file_format|sign_with_c2pa|preview_b64|use_pvc_as_ivc|pronunciation_dictionary_locators|(?:previous|next)_request_ids|audio_effects)$/u;
const LABELS: Readonly<Record<string, string>> = {
  inputs: "Lines",
  output_format: "Format",
  duration_seconds: "Seconds",
  duration_secs: "Seconds",
  music_length_ms: "Length in ms",
};
const KEPT = [
  "type",
  "title",
  "description",
  "enum",
  "const",
  "default",
  "minimum",
  "maximum",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "required",
  "additionalProperties",
] as const;

const MAX_SPEC_BYTES = 32 * 1024 * 1024;
const MAX_ANSWER_BYTES = 512 * 1024 * 1024;
const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** The published limit for a file inside a JSON request. */
const MAX_INLINE_BYTES = 25 * 1024 * 1024;
const HOUR = 3_600_000;

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const list = (value: unknown): ReadonlyArray<unknown> => (Array.isArray(value) ? value : []);
const said = (value: unknown) => (typeof value === "string" ? value : "");
const refused = (message: string) => new ProviderError({ reason: "refused", message });

/** A published schema with its references filled in and every file as a plain value. */
const flatten = (spec: ToolObject) => {
  const { resolve } = toolSchema(spec);
  const visit = (source: unknown, depth: number): ToolObject => {
    const own = asObject(source);
    const name = said(own.$ref).split("/").at(-1) ?? "";
    const node = resolve(own);
    const about = own.description ?? node.description;
    if (/^(?:Image|Video|Audio)Reference$/u.test(name) || node.format === "binary")
      return { type: "string", ...(about ? { description: about } : {}) };
    if (depth > 8) return {};
    const properties = Object.entries(asObject(node.properties)).filter(
      ([key, child]) =>
        !PLUMBING.test(key) &&
        asObject(child).deprecated !== true &&
        asObject(child)["x-fern-ignore"] !== true,
    );
    const shape: Record<string, unknown> = Object.fromEntries(
      KEPT.flatMap((key) => (node[key] === undefined ? [] : [[key, node[key]]])),
    );
    if (node.items !== undefined) shape.items = visit(node.items, depth + 1);
    for (const key of ["anyOf", "oneOf", "allOf"] as const)
      if (Array.isArray(node[key])) shape[key] = node[key].map((part) => visit(part, depth + 1));
    if (properties.length > 0)
      shape.properties = Object.fromEntries(
        properties.map(([key, child]) => [key, visit(child, depth + 1)]),
      );
    const parts = asObject(shape.properties);
    // A picture with a role reads like every other list of files with roles.
    if (parts.role !== undefined && parts.image !== undefined)
      return input({ role: parts.role, value: parts.image }, ["role", "value"]);
    return shape;
  };
  return visit;
};

/** The formats that can be played and edited here, out of raw samples and phone codecs. */
const playable = ({ enum: own, anyOf, description, default: initial }: ToolObject) => ({
  type: "string",
  description,
  ...(initial === undefined ? {} : { default: initial }),
  enum: [own, ...list(anyOf).map((part) => asObject(part).enum)]
    .flatMap(list)
    .filter((id) => /^(?:auto|mp3|wav)/u.test(String(id))),
});

interface Request {
  readonly schema: ToolObject;
  readonly places: ReadonlyMap<string, "path" | "query">;
  readonly form: boolean;
}

const requestOf = (spec: ToolObject, operation: Operation): Request | null => {
  const published = asObject(asObject(asObject(spec.paths)[operation.path])[operation.method]);
  if (Object.keys(published).length === 0) return null;
  const visit = flatten(spec);
  const { content: contents } = asObject(published.requestBody);
  const content = asObject(contents);
  const json = asObject(content["application/json"]).schema;
  const form = asObject(content["multipart/form-data"]).schema;
  const body = visit(json ?? form ?? {}, 0);
  const places = new Map<string, "path" | "query">();
  const properties: Record<string, unknown> = {};
  const required = new Set([...list(body.required).map(String), ...(operation.needs ?? [])]);
  for (const entry of list(published.parameters)) {
    const parameter = asObject(entry);
    const name = said(parameter.name);
    if (PLUMBING.test(name) || (parameter.in !== "path" && parameter.in !== "query")) continue;
    places.set(name, parameter.in);
    properties[name] = {
      ...visit(parameter.schema, 1),
      ...(parameter.description ? { description: parameter.description } : {}),
    };
    if (parameter.in === "path") required.add(name);
  }
  Object.assign(properties, asObject(body.properties));
  const kept = (fields: ToolObject, needed: ReadonlyArray<unknown>) => ({
    ...input(
      Object.fromEntries(
        Object.entries(fields)
          .filter(([name]) => !operation.drop?.includes(name))
          .map(([name, child]) => {
            const { title: _, ...field }: ToolObject =
              name === "output_format" ? playable(asObject(child)) : asObject(child);
            const offered = operation.offers?.[name];
            const initial = operation.defaults?.[name];
            return [
              operation.rename?.[name] ?? name,
              {
                ...field,
                ...(LABELS[name] ? { title: LABELS[name] } : {}),
                ...(offered ? { enum: offered } : {}),
                ...(initial ? { default: initial } : {}),
                // The published form takes JSON text here. People get the settings themselves.
                ...(name === "voice_settings" && form !== undefined
                  ? visit({ $ref: "#/components/schemas/VoiceSettingsResponseModel" }, 1)
                  : {}),
              },
            ];
          }),
      ),
      needed
        .map(String)
        .filter((name) => !operation.drop?.includes(name))
        .map((name) => operation.rename?.[name] ?? name),
    ),
  });
  const variants = list(body.oneOf ?? body.anyOf).map(asObject);
  const modelOf = (variant: ToolObject) => asObject(asObject(variant.properties).model_id).const;
  const rank = (variant: ToolObject) =>
    modelOf(variant) === operation.firstModel
      ? 0
      : asObject(variant.properties).prompt === undefined
        ? 2
        : 1;
  return {
    form: form !== undefined && json === undefined,
    places,
    schema:
      variants.length > 0
        ? {
            type: "object",
            oneOf: variants
              .toSorted((a, b) => rank(a) - rank(b))
              .map((variant) => ({
                ...kept(asObject(variant.properties), list(variant.required)),
                additionalProperties: false,
              })),
          }
        : kept(operation.priced ? { ...properties, get_cost: { type: "boolean" } } : properties, [
            ...required,
          ]),
  };
};

/** The voices in an answer, with the facts people choose by and the id a request needs first. */
const voicesOf = (answer: unknown) =>
  list(asObject(answer).voices).map((entry) => {
    const voice = asObject(entry);
    const { gender, accent, age, language } = { ...voice, ...asObject(voice.labels) };
    return {
      voice_id: voice.voice_id,
      name: voice.name,
      gender,
      accent,
      age,
      language,
      description: voice.description,
      preview_url: voice.preview_url,
      ...(voice.public_owner_id ? { public_owner_id: voice.public_owner_id } : {}),
    };
  });

export interface KeyedService {
  readonly endpoint: string;
  readonly open: (key: string) => Effect.Effect<ProviderSession, never, HttpClient.HttpClient>;
}

/** ElevenLabs with an API key, for accounts without a registered app to sign in through. */
export const elevenLabs = (endpoint: string, fs: FileSystem.FileSystem): KeyedService => {
  let published: { readonly spec: ToolObject; readonly at: number } | undefined;
  const designed: Array<{ readonly key: string; readonly voice: ToolObject }> = [];

  const open = Effect.fn("ElevenLabs.open")(function* (key: string) {
    const http = yield* HttpClient.HttpClient;
    const attached = new Map<string, UploadFile>();
    const lost = new ProviderError({
      reason: "lost",
      message: "ElevenLabs did not answer. The request may still have gone through.",
    });

    const send = Effect.fn("ElevenLabs.send")(function* (
      request: HttpClientRequest.HttpClientRequest,
      timeoutSeconds: number,
      most = MAX_ANSWER_BYTES,
    ) {
      const response = yield* http.execute(request).pipe(
        // A redirect would carry the key somewhere else.
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
        Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
        Effect.flatMap((answer) => {
          const chunks: Array<Uint8Array> = [];
          let size = 0;
          return answer.stream.pipe(
            Stream.runForEach((chunk) =>
              (size += chunk.byteLength) > most
                ? Effect.fail(lost)
                : Effect.sync(() => void chunks.push(chunk)),
            ),
            Effect.map(() => ({
              status: answer.status,
              headers: answer.headers,
              bytes: Buffer.concat(chunks),
            })),
          );
        }),
        Effect.timeout(`${timeoutSeconds} seconds`),
        Effect.mapError(() => lost),
      );
      const type = (response.headers["content-type"] ?? "").split(";")[0]?.trim() ?? "";
      const value = /json/u.test(type)
        ? Option.getOrUndefined(decodeJson(response.bytes.toString("utf8")))
        : undefined;
      if (response.status < 300) return { ...response, type, value };
      const { detail } = asObject(value);
      const [first] = list(detail);
      const why = (
        said(detail) ||
        said(asObject(detail).message) ||
        said(asObject(first).msg)
      ).slice(0, 300);
      if (response.status === 401 && asObject(detail).status !== "missing_permissions")
        return yield* new ProviderError({
          reason: "signed_out",
          message: "ElevenLabs does not accept this key.",
        });
      if (response.status >= 400 && response.status < 500)
        return yield* refused(
          response.status === 401
            ? "This ElevenLabs key is not allowed to do that."
            : `ElevenLabs: ${why || `The request was refused (${response.status}).`}`,
        );
      return yield* lost;
    });
    const get = (path: string, timeoutSeconds = 45) =>
      send(
        HttpClientRequest.get(`${endpoint}${path}`, { headers: { "xi-api-key": key } }),
        timeoutSeconds,
      );

    const specOf = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (published !== undefined && now - published.at < HOUR) return published.spec;
      const { value } = yield* send(
        HttpClientRequest.get(`${endpoint}/openapi.json`),
        60,
        MAX_SPEC_BYTES,
      ).pipe(
        Effect.mapError(
          (cause) =>
            new ProviderError({
              reason: "unreachable",
              message: "ElevenLabs could not be reached.",
              cause,
            }),
        ),
      );
      const spec = asObject(value);
      published = { spec, at: now };
      return spec;
    });
    const tools: ProviderSession["tools"] = specOf.pipe(
      Effect.map((spec) => [
        ...OPERATIONS.flatMap((operation): ReadonlyArray<ProviderTool> => {
          const request = requestOf(spec, operation);
          return request === null
            ? []
            : [
                {
                  name: operation.name,
                  title: operation.title,
                  description: operation.about,
                  inputSchema: request.schema,
                  readOnly: operation.reads === true,
                  destructive: false,
                },
              ];
        }),
        ...OWN_TOOLS,
      ]),
    );

    /** Credits a script costs: its characters, times what the model and each voice charge. */
    const priceOf = Effect.fn("ElevenLabs.price")(function* (args: ToolObject) {
      const model = said(args.model_id) || (args.inputs ? "eleven_v3" : "eleven_multilingual_v2");
      const { value } = yield* get("/v1/models");
      const rates = asObject(
        list(value)
          .map(asObject)
          .find((entry) => entry.model_id === model)?.model_rates,
      );
      if (typeof rates.character_cost_multiplier !== "number")
        return yield* refused("ElevenLabs lists no price for this model.");
      const lines = args.inputs ? list(args.inputs).map(asObject) : [args];
      let credits = 0;
      const voices = new Map<string, number>();
      for (const line of lines) {
        const id = said(line.voice_id);
        const known =
          voices.get(id) ??
          asObject(asObject((yield* get(`/v1/voices/${encodeURIComponent(id)}`)).value).sharing)
            .rate;
        const rate = typeof known === "number" ? known : 1;
        voices.set(id, rate);
        credits += said(line.text).length * rates.character_cost_multiplier * rate;
      }
      return { credits: Math.ceil(credits) };
    });

    const unzip = Effect.fn("ElevenLabs.unzip")(
      function* (bytes: Uint8Array, receive: (media: Media) => void) {
        const folder = yield* fs.makeTempDirectoryScoped({ prefix: "fieldwork-stems-" });
        const file = `${folder}/stems.zip`;
        yield* fs.writeFile(file, bytes);
        const archive = yield* openZipArchive(file, (detail) => refused(detail));
        for (let count = 0; count < 20; count += 1) {
          const entry = yield* archive.next;
          if (entry === null) return;
          if (!/\.(?:mp3|wav)$/iu.test(entry.fileName) || entry.uncompressedSize > MAX_FILE_BYTES)
            continue;
          const part = yield* Effect.scoped(
            archive.streamEntry(entry).pipe(
              Effect.flatMap((readable) =>
                Effect.tryPromise({
                  try: async () => Buffer.concat(await readable.toArray()),
                  catch: () => lost,
                }),
              ),
            ),
          );
          receive({
            mimeType: /wav$/iu.test(entry.fileName) ? "audio/wav" : "audio/mpeg",
            data: part.toString("base64"),
          });
        }
      },
      Effect.scoped,
      // The work is done and paid for, so this is a lost answer and not a refusal.
      Effect.tapError((cause) => Effect.logWarning("Could not open the stems", { cause })),
      Effect.mapError(() => lost),
    );

    const jobStatus = Effect.fn("ElevenLabs.jobStatus")(function* (
      job: string,
      receive: (media: Media) => void,
    ) {
      const [kind, id = "", language = ""] = job.split(":").map(encodeURIComponent);
      const running = { status: "running" };
      const failed = (error: unknown) => ({
        status: "failed",
        error: said(error) || said(asObject(error).message) || "ElevenLabs could not make this.",
      });
      if (kind === "image" || kind === "video") {
        const answer = asObject((yield* get(`/v1/flows/${kind}/${id}`)).value);
        return answer.status === "completed"
          ? { status: "completed", output_url: answer.content_url }
          : answer.status === "failed"
            ? { ...failed(answer.error_message), credits_used: 0 }
            : running;
      }
      if (kind === "lipsync") {
        const answer = asObject((yield* get(`/v1/lipsync/${id}`)).value);
        return answer.status === "completed"
          ? { status: "completed", output_url: asObject(answer.outputs).synced_video }
          : answer.status === "failed" || answer.status === "rejected"
            ? failed(answer.error)
            : running;
      }
      if (kind !== "dub") return yield* refused("ElevenLabs does not know this job.");
      const answer = asObject((yield* get(`/v1/dubbing/${id}`)).value);
      if (answer.status === "failed") return failed(answer.error);
      if (answer.status !== "dubbed") return running;
      const file = yield* get(`/v1/dubbing/${id}/audio/${language}`, 600);
      receive({ mimeType: file.type, data: file.bytes.toString("base64") });
      return { status: "completed" };
    });

    const run = Effect.fn("ElevenLabs.run")(function* (
      operation: Operation,
      args: ToolObject,
      timeoutSeconds: number,
      receive: (media: Media) => void,
    ) {
      const request = requestOf(yield* specOf, operation);
      if (request === null) return yield* refused("ElevenLabs no longer offers this.");
      const names = new Map(
        Object.entries(operation.rename ?? {}).map(([name, shown]) => [shown, name]),
      );
      const given: Record<string, unknown> = { ...operation.defaults };
      for (const [shown, value] of Object.entries(args)) {
        const name = names.get(shown) ?? shown;
        const link = operation.links?.[name];
        given[link !== undefined && !attached.has(said(value)) ? link : name] = value;
      }

      const files = new Map<string, Uint8Array<ArrayBuffer>>();
      const load = (value: unknown): Effect.Effect<void, ProviderError> => {
        const file = typeof value === "string" ? attached.get(value) : undefined;
        if (typeof value === "object" && value !== null)
          return Effect.forEach(Object.values(value), load, { discard: true });
        if (typeof value !== "string" || file === undefined || files.has(value)) return Effect.void;
        if (file.sizeBytes > (request.form ? MAX_FILE_BYTES : MAX_INLINE_BYTES))
          return refused(`${file.name} is too large to send to ElevenLabs.`);
        return fs.readFile(file.path).pipe(
          Effect.map((bytes) => void files.set(value, new Uint8Array(bytes))),
          Effect.mapError(() => refused(`${file.name} could not be read.`)),
        );
      };
      yield* load(given);

      const inline = (value: unknown): unknown => {
        const bytes = typeof value === "string" ? files.get(value) : undefined;
        if (typeof value === "string" && bytes !== undefined)
          return {
            type: "inline_base64",
            content_base64: Buffer.from(bytes).toString("base64"),
            mime_type: attached.get(value)?.mimeType,
          };
        if (Array.isArray(value)) return value.map(inline);
        if (typeof value !== "object" || value === null) return value;
        const fields = asObject(value);
        return Object.fromEntries(
          Object.entries(fields).map(([name, child]) => [
            name === "value" && fields.role !== undefined ? "image" : name,
            inline(child),
          ]),
        );
      };
      const url = new URL(
        endpoint +
          operation.path.replace(/\{(\w+)\}/gu, (_, name: string) =>
            encodeURIComponent(String(given[name] ?? "")),
          ),
      );
      const body: Record<string, unknown> = {};
      for (const [name, value] of Object.entries(given)) {
        const place = request.places.get(name);
        if (place === "query") url.searchParams.set(name, String(value));
        else if (place === undefined) body[name] = value;
      }
      const form = new FormData();
      if (request.form)
        for (const [name, value] of Object.entries(body))
          for (const part of Array.isArray(value) ? value : [value]) {
            const file = typeof part === "string" ? attached.get(part) : undefined;
            const bytes = typeof part === "string" ? files.get(part) : undefined;
            if (file && bytes)
              form.append(name, new Blob([bytes], { type: file.mimeType }), file.name);
            else form.append(name, typeof part === "object" ? encodeJson(part) : String(part));
          }
      const headers = { "xi-api-key": key };
      const answer = yield* send(
        operation.method === "get"
          ? HttpClientRequest.get(url, { headers })
          : HttpClientRequest.post(url, {
              headers,
              body: request.form
                ? HttpBody.formData(form)
                : HttpBody.text(encodeJson(inline(body)), "application/json"),
            }),
        timeoutSeconds,
      );

      const { value } = answer;
      const cost = Number(answer.headers["character-cost"] ?? Number.NaN);
      const paid = Number.isFinite(cost) ? { credits_used: cost } : {};
      if (operation.job !== undefined) {
        const { id, lipsync_id, dubbing_id } = asObject(value);
        const job = said(id) || said(lipsync_id) || said(dubbing_id);
        if (job === "") return yield* lost;
        const language = operation.job === "dub" ? `:${said(given.target_lang)}` : "";
        return { job_id: `${operation.job}:${job}${language}`, status: "running" };
      }
      if (operation.name === "design_voice") {
        const words = said(given.voice_description);
        for (const [index, preview] of list(asObject(value).previews).map(asObject).entries()) {
          receive({ mimeType: said(preview.media_type), data: said(preview.audio_base_64) });
          designed.unshift({
            key,
            voice: {
              generated_voice_id: preview.generated_voice_id,
              name: `${words.slice(0, 60)} ${index + 1}`,
              voice_description: words,
            },
          });
        }
        designed.splice(60);
        return paid;
      }
      if (operation.path.endsWith("voices") && operation.reads) {
        const { next_page_token, has_more } = asObject(value);
        return {
          voices: voicesOf(value),
          ...(next_page_token ? { next_page_token } : {}),
          ...(operation.name === "search_library_voices" && has_more === true
            ? { next_page: Number(given.page ?? 0) + 1 }
            : {}),
        };
      }
      if (operation.name === "transcribe") return { text: said(asObject(value).text), ...paid };
      if (value !== undefined) return value;
      if (/zip/u.test(answer.type)) yield* unzip(answer.bytes, receive);
      else if (answer.bytes.length > 0)
        receive({ mimeType: answer.type, data: answer.bytes.toString("base64") });
      return paid;
    });

    const call: ProviderSession["call"] = (
      name,
      args,
      timeoutSeconds = 45,
      receive = () => undefined,
    ) => {
      if (name === "balance")
        return get("/v1/user/subscription").pipe(
          Effect.map(({ value }) => {
            const { character_limit: limit, character_count: used } = asObject(value);
            return { credits: Math.max(0, Number(limit) - Number(used)) };
          }),
        );
      if (name === "job_status") return jobStatus(said(args.job_id), receive);
      if (name === "list_generated_voices")
        return Effect.succeed({
          voices: designed.filter((entry) => entry.key === key).map(({ voice }) => voice),
        });
      const operation = OPERATIONS.find((item) => item.name === name);
      if (operation === undefined) return refused("ElevenLabs no longer offers this.");
      const { get_cost, ...rest } = args;
      return operation.priced && get_cost === true
        ? priceOf(rest)
        : run(operation, rest, timeoutSeconds, receive);
    };
    return {
      tools,
      call,
      attach: (file) => {
        const ref = `fieldwork:file:${file.sha256}`;
        attached.set(ref, file);
        return ref;
      },
    } satisfies ProviderSession;
  });
  return { endpoint, open };
};
