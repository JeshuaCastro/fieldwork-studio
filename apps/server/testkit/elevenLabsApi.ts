/**
 * A stand-in for the ElevenLabs REST API. Paths, inputs and answers follow its published
 * description, cut down to what the studio reads. It is not evidence about the live service.
 */
const string = (description = "") => ({ type: "string", description });
const file = (description = "") => ({ type: "string", format: "binary", description });
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const optional = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const object = (properties: object, required: ReadonlyArray<string> = []) => ({
  type: "object",
  properties,
  required,
});
const operation = (
  schema: object | null,
  type: "application/json" | "multipart/form-data" = "application/json",
  parameters: ReadonlyArray<object> = [],
) => ({
  parameters,
  ...(schema ? { requestBody: { content: { [type]: { schema } } } } : {}),
});
const voiceInPath = { name: "voice_id", in: "path", required: true, schema: string() };
const format = {
  name: "output_format",
  in: "query",
  schema: { type: "string", enum: ["mp3_44100_128", "wav_44100", "ulaw_8000"] },
};

export const ELEVENLABS_SPEC = {
  paths: {
    "/v1/text-to-speech/{voice_id}": {
      post: operation(
        object(
          {
            text: string("What is said."),
            model_id: { type: "string", default: "eleven_multilingual_v2" },
            voice_settings: optional(ref("VoiceSettingsResponseModel")),
            previous_request_ids: optional({ type: "array", items: { type: "string" } }),
          },
          ["text"],
        ),
        "application/json",
        [voiceInPath, format, { name: "enable_logging", in: "query", schema: { type: "boolean" } }],
      ),
    },
    "/v1/text-to-dialogue": {
      post: operation(
        object({ inputs: { type: "array", items: ref("DialogueInput") } }, ["inputs"]),
      ),
    },
    "/v1/sound-generation": {
      post: operation(
        object(
          {
            text: string("The sound."),
            loop: { type: "boolean", default: false },
            duration_seconds: optional({ type: "number" }),
          },
          ["text"],
        ),
      ),
    },
    "/v1/music": {
      post: operation(
        object({
          prompt: optional({ type: "string", maxLength: 4100 }),
          music_length_ms: optional({ type: "integer", minimum: 3000, maximum: 600000 }),
          force_instrumental: { type: "boolean", default: false },
        }),
      ),
    },
    "/v1/voice-changer/{voice_id}": {
      post: operation(
        object({ audio: file("The performance."), voice_settings: optional(string()) }, ["audio"]),
        "multipart/form-data",
        [voiceInPath],
      ),
    },
    "/v1/lipsync": {
      post: operation(
        object({
          video_file: optional(file("The video.")),
          video_url: optional(string()),
          audio_file: optional(file("The voice.")),
          audio_url: optional(string()),
        }),
        "multipart/form-data",
      ),
    },
    "/v1/dubbing": {
      post: operation(
        object({
          file: optional(file()),
          source_url: optional(string()),
          target_lang: optional(string("The language to speak.")),
        }),
        "multipart/form-data",
      ),
    },
    "/v1/flows/image": {
      post: operation({ oneOf: [ref("SmallImage"), ref("LargeImage")] }),
    },
    "/v1/flows/video": { post: operation({ oneOf: [ref("Video")] }) },
    "/v1/text-to-voice/design": {
      post: operation(
        object({ voice_description: { ...string("The voice."), minLength: 20 } }, [
          "voice_description",
        ]),
      ),
    },
    "/v1/text-to-voice": {
      post: operation(
        object(
          {
            voice_name: string(),
            voice_description: string(),
            generated_voice_id: string(),
          },
          ["voice_name", "voice_description", "generated_voice_id"],
        ),
      ),
    },
    "/v2/voices": {
      get: operation(null, "application/json", [
        { name: "search", in: "query", schema: optional(string()) },
        { name: "next_page_token", in: "query", schema: optional(string()) },
        { name: "page_size", in: "query", schema: { type: "integer" } },
      ]),
    },
    "/v1/models": { get: operation(null) },
  },
  components: {
    schemas: {
      VoiceSettingsResponseModel: object({
        stability: { ...optional({ type: "number", minimum: 0, maximum: 1 }), default: 0.5 },
        speed: { ...optional({ type: "number" }), default: 1 },
      }),
      DialogueInput: object({ text: string(), voice_id: string() }, ["text", "voice_id"]),
      ImageReference: { oneOf: [object({ type: { const: "inline_base64" } })] },
      SmallImage: object(
        {
          model_id: { type: "string", const: "small-image" },
          prompt: string("The picture."),
          background: { type: "string", enum: ["auto", "transparent"], default: "auto" },
        },
        ["model_id", "prompt"],
      ),
      LargeImage: object(
        {
          model_id: { type: "string", const: "gpt-image-2" },
          prompt: string("The picture."),
          images: { type: "array", maxItems: 10, items: ref("ImageReference") },
          resolution: { type: "string", enum: ["1K", "2K"], default: "1K" },
        },
        ["model_id", "prompt"],
      ),
      Video: object(
        {
          model_id: { type: "string", const: "veo-3.1-generate-001" },
          prompt: string("The video."),
          start_frame: optional(ref("ImageReference")),
          duration_secs: { type: "integer", enum: [4, 6, 8], default: 8 },
        },
        ["model_id", "prompt"],
      ),
    },
  },
};

export interface ApiAnswer {
  readonly status: number;
  readonly type: string;
  readonly body: Buffer;
  readonly headers?: Readonly<Record<string, string>>;
}

/** Answers one request. `sound` and `media` are what finished work contains. */
export const answerElevenLabs = (
  request: {
    readonly method: string;
    readonly path: string;
    readonly key: string | undefined;
    readonly spec: unknown;
  },
  files: { readonly base: string; readonly sound: Buffer },
): ApiAnswer => {
  const json = (value: unknown, status = 200): ApiAnswer => ({
    status,
    type: "application/json",
    body: Buffer.from(JSON.stringify(value)),
  });
  const sound = { status: 200, type: "audio/wav", body: files.sound };
  const { method, path } = request;
  if (path === "/openapi.json") return json(request.spec);
  if (request.key !== "test-key")
    return json({ detail: { status: "invalid_api_key", message: "Invalid API key" } }, 401);
  if (method === "GET") {
    const id = path.split("/").at(-1);
    if (path === "/v1/user/subscription")
      return json({ character_count: 1_000, character_limit: 10_000 });
    if (path === "/v1/models")
      return json([
        {
          model_id: "eleven_multilingual_v2",
          name: "Multilingual v2",
          model_rates: { character_cost_multiplier: 1 },
        },
        { model_id: "eleven_v3", name: "v3", model_rates: { character_cost_multiplier: 0.5 } },
      ]);
    if (path === "/v2/voices")
      return json({
        voices: [
          {
            voice_id: "main",
            name: "Rachel",
            labels: { gender: "female", accent: "american" },
            preview_url: `${files.base}/media/voice.wav`,
          },
          {
            voice_id: "bright",
            name: "Theo",
            labels: { gender: "male", accent: "british" },
            preview_url: `${files.base}/media/voice.wav`,
          },
        ],
        has_more: false,
      });
    if (path.startsWith("/v1/voices/")) return json({ voice_id: id, sharing: { rate: 2 } });
    if (path.startsWith("/v1/flows/"))
      return json({
        id,
        status: "completed",
        content_url: `${files.base}/media/made.${path.includes("/video/") ? "mp4" : "png"}`,
      });
    if (path.startsWith("/v1/lipsync/"))
      return json({
        lipsync_id: id,
        status: "completed",
        outputs: { synced_video: `${files.base}/media/made.mp4` },
      });
    if (path.includes("/audio/")) return sound;
    if (path.startsWith("/v1/dubbing/")) return json({ dubbing_id: id, status: "dubbed" });
    return json({ detail: "Not found" }, 404);
  }
  if (path.startsWith("/v1/flows/")) return json({ id: "made", status: "pending" });
  if (path === "/v1/lipsync") return json({ lipsync_id: "made", status: "preparing" });
  if (path === "/v1/dubbing") return json({ dubbing_id: "made" });
  if (path === "/v1/text-to-voice") return json({ voice_id: "designed" });
  if (path === "/v1/text-to-voice/design")
    return json({
      previews: ["one", "two"].map((name) => ({
        generated_voice_id: name,
        media_type: "audio/wav",
        audio_base_64: files.sound.toString("base64"),
      })),
    });
  return { ...sound, headers: { "character-cost": "34" } };
};
