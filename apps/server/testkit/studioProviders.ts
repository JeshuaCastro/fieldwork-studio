// oxlint-disable effecttsgo/node-builtin-import -- a plain node:http server the studio reaches over a real socket, also run by hand for browser checks
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import { answerElevenLabs, ELEVENLABS_SPEC } from "./elevenLabsApi.ts";

/**
 * Stand-ins for the creative services on one local port. Fuser follows its published tool contract.
 * Higgsfield's tool names and inputs are the published ones; the shape of its answers is assumed.
 * Nothing here is evidence about either live service.
 */
export interface StudioProviders {
  readonly base: string;
  readonly calls: Array<{ readonly provider: string; readonly tool: string; readonly args: Args }>;
  readonly uploads: Map<string, Buffer>;
  /** Runs that were really started, by idempotency key. */
  readonly fuserRuns: Map<
    string,
    { readonly id: string; readonly nodeId: string; polls: number; cancelled: boolean }
  >;
  readonly higgsfieldJobs: Map<string, { polls: number; type: string }>;
  /** Change how the next answers behave. */
  readonly behavior: {
    fuserCredits: number;
    removeTeam?: boolean;
    higgsfieldCredits: number;
    /** Ask which allowance pays before starting anything. */
    asksWhoPays: boolean;
    /** Added once files are attached, as a longer reference can cost more. */
    creditsAfterFiles: number;
    pollsBeforeDone: number;
    /** Carry out these tools, then drop the connection instead of answering. */
    loseAnswerTo: Set<string>;
    signedOut: boolean;
    results: number;
    /** What the ElevenLabs API says about itself. Its published description fits here too. */
    elevenLabsSpec: unknown;
  };
  readonly media: { image: Buffer; video: Buffer };
  /** Requests to the ElevenLabs API, with whatever body each one carried. */
  readonly api: Array<{ readonly path: string; readonly body: string }>;

  readonly close: () => void;
}
type Args = Readonly<Record<string, any>>;

export const PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

/** One second of silence. */
const tone = () => {
  const audio = Buffer.alloc(16044);
  audio.write("RIFF");
  audio.writeUInt32LE(audio.length - 8, 4);
  audio.write("WAVEfmt ", 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(16000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write("data", 36);
  audio.writeUInt32LE(16000, 40);
  return audio;
};

const object = (properties: object, required: ReadonlyArray<string> = []) => ({
  type: "object",
  properties,
  required,
});

const text = (description = "") => ({ type: "string", description });
const oneOf = (...values: ReadonlyArray<string>) => ({ type: "string", enum: values });
const wrapped = (properties: object, required: ReadonlyArray<string>) =>
  object({ params: object(properties, required) }, ["params"]);
const tool = (
  name: string,
  description: string,
  inputSchema: object = object({}),
  hints: { readonly readOnlyHint?: boolean; readonly destructiveHint?: boolean } = {},
) => ({ name, description, inputSchema, annotations: hints });
const look = { readOnlyHint: true };

const ELEVENLABS_TOOLS = [
  tool(
    "text_to_speech",
    "Narrate a scene.",
    object(
      {
        text: { type: "string", minLength: 1 },
        voice_id: text("The voice that speaks."),
        speed: { type: "number", minimum: 0.7, maximum: 1.2, default: 1 },
      },
      ["text", "voice_id"],
    ),
  ),
  tool("list_voices", "Voices in this account.", object({ search: text() }), look),
  tool(
    "generate_sound_effect",
    "Make a sound effect.",
    object({ prompt: text(), duration_seconds: { type: "number", minimum: 0.5, maximum: 30 } }, [
      "prompt",
    ]),
  ),
  tool(
    "create_lipsync_flow",
    "Match a face to a voice in Flows.",
    object({ video_url: text("A link to the video."), audio_url: text("A link to the voice.") }, [
      "video_url",
      "audio_url",
    ]),
  ),
  tool("delete_voice", "Delete a voice.", object({ voice_id: text() }, ["voice_id"]), {
    destructiveHint: true,
  }),
  tool("create_agent", "Create a phone agent."),
];
const ARTLIST_TOOLS = [
  tool("search_music", "Find licensed music.", object({ query: text() }, ["query"]), look),
  tool(
    "generate_voiceover",
    "Make a voice-over.",
    object({ prompt: text(), language: oneOf("en", "es", "fr") }, ["prompt"]),
  ),
];

const HIGGSFIELD_TOOLS = [
  tool("balance", "Credits left.", undefined, look),
  tool("models_explore", "Find models.", undefined, look),
  tool("get_preset_instructions", "How to follow a preset.", undefined, look),
  tool(
    "show_characters",
    "Trained characters.",
    object({ action: text(), size: { type: "integer" } }),
  ),
  tool("estimate_audio_cost", "Price a sound."),
  tool(
    "generate_audio",
    "Generate speech or music.",
    wrapped(
      {
        prompt: text("What is said or played."),
        model: { ...oneOf("seed_audio", "suno_music"), default: "seed_audio" },
        voice_id: text("From list_voices."),
        voice_type: oneOf("preset", "element"),
        speech_rate: { type: "number", minimum: 0.5, maximum: 2, default: 1 },
      },
      ["prompt"],
    ),
  ),
  tool("estimate_image_cost", "Price a picture."),
  tool("estimate_video_cost", "Price a video."),
  tool("generate_image", "Generate a picture."),
  tool("generate_video", "Generate a video."),
  tool("job_status", "How a job is going.", object({ jobId: text() }, ["jobId"]), look),
  tool("media_upload", "Start an upload."),
  tool("media_confirm", "Finish an upload."),
  tool(
    "upscale_image",
    "Upscale an image to 2K or 4K.",
    wrapped(
      {
        image_id: text("The image to upscale."),
        width: { type: "integer" },
        height: { type: "integer" },
        resolution: { ...oneOf("2k", "4k"), default: "2k" },
        get_cost: { type: "boolean" },
      },
      ["image_id", "width", "height"],
    ),
  ),
  tool(
    "reframe",
    "Give a video a new shape.",
    wrapped(
      {
        medias: {
          type: "array",
          maxItems: 4,
          items: object({ role: oneOf("video", "image", "start_image"), value: text() }, [
            "role",
            "value",
          ]),
        },
        aspect_ratio: oneOf("9:16", "16:9", "1:1"),
        get_cost: { type: "boolean" },
      },
      ["medias", "aspect_ratio"],
    ),
  ),
  tool(
    "remove_background",
    "Cut out the subject.",
    wrapped({ media_id: text(), media_type: oneOf("image", "video") }, ["media_id", "media_type"]),
  ),
  tool(
    "motion_control",
    "Move a character like a reference video.",
    wrapped(
      {
        image_id: text(),
        motion_video_id: text(),
        resolution: { ...oneOf("720p", "1080p"), default: "720p" },
        scene_control: oneOf("image", "video"),
      },
      ["image_id", "motion_video_id"],
    ),
  ),
  tool(
    "voice_change",
    "Give a video another voice.",
    wrapped({ video_id: text(), voice_id: text(), voice_type: oneOf("preset", "element") }, [
      "video_id",
      "voice_id",
      "voice_type",
    ]),
  ),
  tool("list_voices", "Voices to speak with.", object({ size: { type: "integer" } }), look),
  tool("get_presets", "Browse looks and formats.", object({ query: text() }), look),
  tool("show_generations", "Everything made so far.", object({ cursor: text() }), look),
  tool("list_projects", "Projects in this account.", undefined, look),
  tool("create_project", "Create a project.", object({ name: text() }, ["name"])),
  tool("delete_project", "Delete a project.", object({ project_id: text() }, ["project_id"]), {
    destructiveHint: true,
  }),
  tool(
    "virality_predictor",
    "Predict how a video will hold attention.",
    object(
      {
        action: oneOf("create", "preview"),
        params: object({
          medias: {
            type: "array",
            maxItems: 1,
            items: object({ role: oneOf("video"), value: text() }, ["value"]),
          },
        }),
      },
      ["action", "params"],
    ),
  ),
  tool("confirm_billing_purchase", "Buy credits."),
];

const HIGGSFIELD_MODELS = [
  {
    id: "soul_2",
    name: "Soul 2.0",
    type: "image",
    description: "Characters and fashion",
    aspect_ratios: ["9:16", "16:9", "1:1"],
    parameters: [{ name: "soul_id", type: "string" }],
    medias: [{ roles: ["image"], max: 1 }],
  },
  {
    id: "gpt_image_2_6",
    name: "GPT Image 2.6",
    type: "image",
    description: "Text and product pictures",
    aspect_ratios: ["9:16", "16:9", "1:1"],
    parameters: [{ name: "quality", type: "enum", enum: ["low", "high"], default: "high" }],
    medias: [{ roles: ["image_references"], max: 16 }],
  },
  {
    id: "seedance_2_5",
    name: "Seedance 2.5",
    type: "video",
    description: "Motion with references",
    aspect_ratios: ["9:16", "16:9"],
    durations: { min: 4, max: 30, default: 5 },
    parameters: [
      { name: "mode", type: "enum", enum: ["t2v", "omni_reference", "video_edit"] },
      { name: "generate_audio", type: "boolean", default: true },
    ],
    medias: [{ roles: ["start_image", "end_image", "image_references", "video_references"] }],
  },
  {
    id: "video_background_remover",
    name: "Video Background Remover",
    type: "video",
    medias: [{ role: "video", required: true }],
  },
];

const FUSER_TOOLS = [
  "account_get",
  "catalog_search",
  "canvas_edit",
  "run_start",
  "run_get",
  "run_cancel",
  "upload_start",
  "upload_finish",
].map((name) => ({ name, inputSchema: object({}) }));

const FUSER_NODES = [
  {
    type: "NanoBanana2Node",
    category: "image",
    purpose: "Fast edits that keep a subject consistent.",
    inputs: [
      { id: "prompt", kind: "text", required: true },
      { id: "images", kind: "image", multiple: true },
      { id: "aspectRatio", kind: "enum", values: ["9:16", "16:9", "1:1"], defaultValue: "9:16" },
      { id: "numImages", kind: "number", min: 1, max: 4, defaultValue: 1 },
    ],
    output: "image",
    prices: [{ variant: "standard", credits: 4, settings: "1K" }],
  },
  {
    type: "Kling3Node",
    category: "video",
    purpose: "Motion between a start and an end frame.",
    inputs: [
      { id: "prompt", kind: "text", required: true },
      { id: "startImage", kind: "image", required: true },
      { id: "endImage", kind: "image" },
      { id: "duration", kind: "enum", values: ["5", "10"], defaultValue: "5" },
      { id: "generateAudio", kind: "boolean", defaultValue: false },
    ],
    output: "video",
    prices: [{ variant: "standard", credits: 16, settings: "5s" }],
  },
];

export const startStudioProviders = (port = 0) =>
  new Promise<StudioProviders>((resolve) => {
    let base = "";
    let count = 0;
    const nodes = new Map<string, { type: string; inputs: Map<string, unknown> }>();
    const slots = new Map<string, Array<{ fileName: string; id: string }>>();
    const providers: Omit<StudioProviders, "base"> = {
      calls: [],
      uploads: new Map(),
      fuserRuns: new Map(),
      higgsfieldJobs: new Map(),
      behavior: {
        fuserCredits: 16,
        higgsfieldCredits: 9,
        asksWhoPays: false,
        creditsAfterFiles: 0,
        pollsBeforeDone: 1,
        loseAnswerTo: new Set(),
        signedOut: false,
        results: 1,
        elevenLabsSpec: ELEVENLABS_SPEC,
      },
      media: { image: PIXEL, video: PIXEL },
      api: [],
      close: () => {
        server.closeAllConnections();
        server.close();
      },
    };
    const { behavior } = providers;
    const outputs = (type: string) =>
      Array.from(
        { length: behavior.results },
        (_, index) => `${base}/media/${type}-${index + 1}.${type === "video" ? "mp4" : "png"}`,
      );
    const kindOf = (type = "") =>
      FUSER_NODES.find((node) => node.type === type)?.category ?? "image";
    const quote = (nodeId: string) => {
      const node = nodes.get(nodeId);
      const known = FUSER_NODES.find((entry) => entry.type === node?.type);
      const files = [...(node?.inputs.keys() ?? [])].some((id) => /image/iu.test(id));
      const missing = known?.inputs.find((input) => input.required && !node?.inputs.has(input.id));
      return {
        nodeIds: [nodeId],
        credits: behavior.fuserCredits + (files ? behavior.creditsAfterFiles : 0),
        guessedNodeIds: [],
        unpricedNodeIds: [],
        blockers: missing
          ? [{ code: "missing_required_input", nodeId, message: `${missing.id} is missing.` }]
          : [],
      };
    };

    const fuser: Record<string, (args: Args) => unknown> = {
      account_get: () => ({
        email: "studio@example.org",
        personalCredits: 240,
        workspaces: behavior.removeTeam
          ? []
          : [{ workspaceId: "team", name: "Altitude", credits: 900, canSpend: true }],
      }),
      catalog_search: ({ category, types }) =>
        types === undefined
          ? {
              matched: true,
              nodeTypes: [],
              available: FUSER_NODES.filter((node) => node.category === category),
            }
          : { matched: true, nodeTypes: FUSER_NODES.filter((node) => types.includes(node.type)) },
      canvas_edit: ({ canvasId, diff }) => {
        const createdNodeIds: Record<string, string> = {};
        for (const node of diff.nodes ?? []) {
          const id = `node-${++count}`;
          createdNodeIds[node.ref] = id;
          nodes.set(id, {
            type: node.type,
            inputs: new Map(node.inputs.map((input: any) => [input.id, input.value])),
          });
        }
        for (const input of diff.setInputs ?? [])
          nodes.get(input.nodeId)?.inputs.set(input.inputId, input.value);
        const id = canvasId ?? "canvas-1";
        return { canvasId: id, url: `${base}/canvas/${id}`, revision: count, createdNodeIds };
      },
      run_start: ({ nodeIds, dryRun, idempotencyKey, maxCredits }) => {
        const [nodeId] = nodeIds;
        const priced = quote(nodeId);
        if (dryRun) return { status: "quoted", quote: priced };
        const earlier = providers.fuserRuns.get(idempotencyKey);
        if (earlier) return { status: "started", runId: earlier.id, replayed: true, quote: priced };
        if (priced.credits > maxCredits) {
          return {
            status: "refused",
            reason: "over_budget",
            error: "The quote is above maxCredits.",
            quote: priced,
          };
        }
        const run = { id: `run-${++count}`, nodeId, polls: 0, cancelled: false };
        providers.fuserRuns.set(idempotencyKey, run);
        return { status: "started", runId: run.id, replayed: false, quote: priced };
      },
      run_get: ({ runId }) => {
        const run = [...providers.fuserRuns.values()].find((entry) => entry.id === runId);
        if (!run) return { runId, status: "failed", nodes: [] };
        const base = {
          runId,
          quotedCredits: behavior.fuserCredits,
          startedAt: "2026-01-01T00:00:00Z",
        };
        if (run.cancelled) return { ...base, status: "cancelled", chargedCredits: 0, nodes: [] };
        if (run.polls++ < behavior.pollsBeforeDone)
          return { ...base, status: "running", nodes: [] };
        return {
          ...base,
          status: "completed",
          chargedCredits: behavior.fuserCredits,
          nodes: [
            {
              nodeId: run.nodeId,
              status: "succeeded",
              outputs: outputs(kindOf(nodes.get(run.nodeId)?.type)),
            },
          ],
        };
      },
      run_cancel: ({ runId }) => {
        for (const run of providers.fuserRuns.values()) if (run.id === runId) run.cancelled = true;
        return { runId, status: "cancelled" };
      },
      upload_start: ({ files }) => {
        const uploadId = `upload-${++count}`;
        const made = files.map((file: any) => ({ fileName: file.fileName, id: `${++count}` }));
        slots.set(uploadId, made);
        return {
          uploadId,
          uploadPage: `${base}/upload`,
          expiresAt: "2030-01-01T00:00:00Z",
          files: made.map((slot: any) => ({
            fileName: slot.fileName,
            status: "upload",
            method: "PUT",
            url: `${base}/put/${slot.id}`,
            headers: { "x-upload": slot.id },
          })),
        };
      },
      upload_finish: ({ uploadId }) => ({
        files: (slots.get(uploadId) ?? []).map((slot) =>
          providers.uploads.has(slot.id)
            ? {
                fileName: slot.fileName,
                status: "done",
                mimeType: "image/png",
                url: `${base}/held/${slot.id}.png`,
              }
            : { fileName: slot.fileName, status: "failed", error: "Nothing arrived." },
        ),
      }),
    };
    const higgsfieldPrice = ({ params }: Args) => ({
      credits: behavior.higgsfieldCredits + (params.medias ? behavior.creditsAfterFiles : 0),
      quote_ref: "quote-1",
    });
    const startJob = (type: string) => {
      const id = `job-${++count}`;
      providers.higgsfieldJobs.set(id, { polls: 0, type });
      return { results: [{ id, type, status: "queued" }] };
    };
    const higgsfieldRun =
      (type: "image" | "video") =>
      ({ params }: Args) => {
        if (behavior.asksWhoPays && params.use_unlim === undefined)
          return { unlim_choice: { options: ["unlimited", "credits"] } };
        return startJob(type);
      };
    const higgsfield: Record<string, (args: Args) => unknown> = {
      balance: () => ({ credits: 512, subscription_plan_type: "plus" }),
      models_explore: ({ type }) => ({
        items: HIGGSFIELD_MODELS.filter((model) => model.type === type),
        next_page_token: null,
      }),
      get_preset_instructions: ({ preset }) => ({
        preset,
        instructions_markdown: "Open on the problem, then show the product in use.",
      }),
      show_characters: () => ({ items: [{ id: "soul-maya", name: "Maya", status: "ready" }] }),
      estimate_audio_cost: () => ({ credits: behavior.higgsfieldCredits }),
      generate_audio: () => startJob("audio"),
      upscale_image: ({ params }) =>
        params.get_cost ? { credits: behavior.higgsfieldCredits } : startJob("image"),
      reframe: ({ params }) =>
        params.get_cost ? { credits: behavior.higgsfieldCredits } : startJob("video"),
      remove_background: ({ params }) => startJob(params.media_type),
      motion_control: () => startJob("video"),
      voice_change: () => startJob("video"),
      list_voices: () => ({
        voices: ["Juniper", "Marcus", "Sol", "Wren"].map((name, index) => ({
          voice_id: `voice-${index + 1}`,
          voice_type: "preset",
          name,
          gender: index % 2 ? "male" : "female",
          preview_url: `${base}/media/voice.wav`,
        })),
        next_cursor: null,
      }),
      get_presets: () => ({
        presets: ["Bullet time", "Unboxing", "Crash zoom", "Street interview"].map(
          (name, index) => ({
            preset_id: `preset-${index + 1}`,
            name,
            category: "Viral",
            thumbnail_url: `${base}/media/preset-${index + 1}.png`,
          }),
        ),
      }),
      show_generations: ({ cursor }) => ({
        items: Array.from({ length: 6 }, (_, index) => ({
          id: `past-${cursor ?? "0"}-${index}`,
          type: index % 3 === 2 ? "video" : "image",
          status: "completed",
          prompt: ["Runner at dawn", "Shoe on wet rock", "Trail from above"][index % 3],
          results: {
            rawUrl: `${base}/media/past-${index}.${index % 3 === 2 ? "mp4" : "png"}`,
          },
        })),
        next_cursor: cursor ? null : "2",
      }),
      list_projects: () => ({ projects: [{ project_id: "p1", name: "Altitude" }] }),
      create_project: ({ name }) => ({ project_id: "p2", name }),
      delete_project: () => ({ deleted: true }),
      virality_predictor: () => startJob("report"),
      estimate_image_cost: higgsfieldPrice,
      estimate_video_cost: higgsfieldPrice,
      generate_image: higgsfieldRun("image"),
      generate_video: higgsfieldRun("video"),
      job_status: ({ jobId }) => {
        const job = providers.higgsfieldJobs.get(jobId);
        if (!job) return { id: jobId, status: "failed", error: "Unknown job" };
        if (job.polls++ < behavior.pollsBeforeDone)
          return { id: jobId, status: "in_progress", poll_after_seconds: 5 };
        if (job.type === "report")
          return { id: jobId, status: "completed", virality_score: 82, hook_strength: "Strong" };
        const [rawUrl] = job.type === "audio" ? [`${base}/media/voice.wav`] : outputs(job.type);
        return { id: jobId, status: "completed", results: { rawUrl, minUrl: rawUrl + "?min" } };
      },
      media_upload: ({ filename }) => {
        const id = `media-${++count}`;
        return { uploads: [{ filename, media_id: id, upload_url: `${base}/put/${id}` }] };
      },
      media_confirm: ({ media_id }) => ({
        media_id,
        status: providers.uploads.has(media_id) ? "uploaded" : "missing",
      }),
    };

    const server = NodeHttp.createServer((request, response) => {
      const chunks: Array<Buffer> = [];
      request.on("data", (chunk) => chunks.push(chunk));
      request.on("end", () => {
        const body = Buffer.concat(chunks);
        const url = new URL(request.url ?? "/", base);
        const json = (status: number, value: unknown, headers = {}) => {
          response.writeHead(status, { "content-type": "application/json", ...headers });
          response.end(JSON.stringify(value));
        };
        const service = "/elevenlabs-api";
        if (url.pathname.startsWith(service + "/")) {
          const path = url.pathname.slice(service.length);
          if (request.method === "POST")
            providers.api.push({ path, body: body.toString("latin1") });
          const answer = answerElevenLabs(
            {
              method: request.method ?? "GET",
              path,
              key: request.headers["xi-api-key"]?.toString(),
              spec: behavior.elevenLabsSpec,
            },
            { base, sound: tone() },
          );
          response.writeHead(answer.status, { "content-type": answer.type, ...answer.headers });
          return response.end(answer.body);
        }
        const resource = /\/(fuser|higgsfield|elevenlabs|artlist)\/mcp$/u.exec(url.pathname)?.[1];
        if (url.pathname.startsWith("/.well-known/oauth-protected-resource")) {
          return json(200, {
            resource: `${base}/${resource}/mcp`,
            authorization_servers: [base],
            ...(resource === "elevenlabs"
              ? {
                  scopes_supported: [
                    "voice_generation",
                    "flows",
                    "group_members_manage",
                    "webhooks_write",
                  ],
                }
              : {}),
          });
        }
        if (url.pathname === "/.well-known/oauth-authorization-server") {
          return json(200, {
            issuer: base,
            authorization_endpoint: `${base}/authorize`,
            token_endpoint: `${base}/token`,
            registration_endpoint: `${base}/register`,
          });
        }
        if (url.pathname === "/register") return json(201, { client_id: "fieldwork-test" });
        if (url.pathname === "/authorize") {
          const back = new URL(url.searchParams.get("redirect_uri") ?? base);
          back.searchParams.set("code", "approved");
          back.searchParams.set("state", url.searchParams.get("state") ?? "");
          response.writeHead(302, { location: back.toString() });
          return response.end();
        }
        if (url.pathname === "/token") {
          return json(200, {
            access_token: NodeCrypto.randomUUID(),
            refresh_token: "again",
            expires_in: 3600,
          });
        }
        if (url.pathname.startsWith("/put/")) {
          providers.uploads.set(url.pathname.slice(5), body);
          return json(200, {});
        }
        if (url.pathname.startsWith("/media/")) {
          if (url.pathname.endsWith(".wav")) {
            response.writeHead(200, { "content-type": "audio/wav" });
            return response.end(tone());
          }
          const video = url.pathname.endsWith(".mp4");
          response.writeHead(200, { "content-type": video ? "video/mp4" : "image/png" });
          return response.end(video ? providers.media.video : providers.media.image);
        }
        if (resource === undefined || request.method !== "POST") return json(404, {});
        if (!request.headers.authorization || behavior.signedOut) return json(401, {});
        const message = JSON.parse(body.toString()) as {
          id?: number;
          method: string;
          params: Args;
        };
        if (message.id === undefined) {
          response.writeHead(202);
          return response.end();
        }
        const reply = (result: unknown) => json(200, { jsonrpc: "2.0", id: message.id, result });
        if (message.method === "initialize") {
          return json(
            200,
            {
              jsonrpc: "2.0",
              id: message.id,
              result: {
                protocolVersion: "2025-06-18",
                capabilities: { tools: {} },
                serverInfo: { name: resource },
              },
            },
            { "mcp-session-id": "local" },
          );
        }
        if (message.method === "tools/list") {
          return reply({
            tools:
              resource === "fuser"
                ? FUSER_TOOLS
                : resource === "artlist"
                  ? ARTLIST_TOOLS
                  : resource === "elevenlabs"
                    ? ELEVENLABS_TOOLS
                    : HIGGSFIELD_TOOLS,
          });
        }
        const { name, arguments: args } = message.params as { name: string; arguments: Args };
        providers.calls.push({ provider: resource, tool: name, args });
        const elevenlabs: Record<string, (args: Args) => unknown> = {
          list_voices: () => ({
            voices: [
              { voice_id: "main", name: "Rachel", category: "Calm narration" },
              { voice_id: "bright", name: "Theo", category: "Bright and quick" },
            ].map((voice) => ({ ...voice, preview_url: `${base}/media/voice.wav` })),
          }),
          text_to_speech: () => ({
            url: `${base}/media/voice.wav`,
            message: "[Open Flow](https://elevenlabs.io/app/flow/123)",
          }),
          generate_sound_effect: () => ({ url: `${base}/media/voice.wav` }),
          create_lipsync_flow: () => ({ flow_url: "https://elevenlabs.io/app/flow/456" }),
        };
        const artlist: Record<string, (args: Args) => unknown> = {
          search_music: ({ query }) => ({
            tracks: ["First light", "Long way up", "Ridgeline"].map((title, index) => ({
              id: `track-${index + 1}`,
              title,
              artist: `${query} artist`,
              audio_url: `${base}/media/voice.wav`,
            })),
          }),
          generate_voiceover: () => ({}),
        };
        const run = { elevenlabs, artlist, fuser, higgsfield }[
          resource as "elevenlabs" | "artlist" | "fuser" | "higgsfield"
        ][name];
        if (!run)
          return reply({ isError: true, content: [{ type: "text", text: `No tool ${name}` }] });
        const result = run(args);
        const lost = name === "run_start" && args.dryRun ? "run_start:quote" : name;
        if (behavior.loseAnswerTo.delete(lost)) return void request.socket.destroy();
        if (resource === "artlist")
          return reply({
            structuredContent: result,
            content:
              name === "generate_voiceover"
                ? [{ type: "audio", mimeType: "audio/wav", data: tone().toString("base64") }]
                : [],
          });
        if (resource === "fuser") return reply({ structuredContent: result, content: [] });
        // Higgsfield answers as an event stream here, so both transports are covered.
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.end(
          `event: message\ndata: ${JSON.stringify({
            jsonrpc: "2.0",
            id: message.id,
            result: { content: [{ type: "text", text: JSON.stringify(result) }] },
          })}\n\n`,
        );
      });
    });
    server.listen(port, "127.0.0.1", () => {
      base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      resolve({ ...providers, base });
    });
  });
