import { describe, expect, it } from "vite-plus/test";
import { readNextPage, readToolAnswer, readToolItems, statusToolOf } from "./toolAnswer.ts";
import { checkToolInput, classifyTool, isLook, withoutLeftovers } from "./toolCatalog.ts";
import {
  mediaFieldFor,
  missingFields,
  promptOf,
  toolFields,
  valueAt,
  withFileFacts,
  withFirstChoices,
  withMedia,
} from "./toolForm.ts";

const write = (name: string) => ({ name, readOnly: false, destructive: false });
const sound = {
  name: "generate_audio",
  inputSchema: {
    type: "object",
    required: ["params"],
    properties: {
      context: { type: "string" },
      params: {
        type: "object",
        required: ["prompt"],
        properties: {
          prompt: { type: "string" },
          voice_id: { type: "string", description: "From list_voices." },
          voice_type: { enum: ["preset", "element"] },
          speech_rate: { type: "number", minimum: 0.5, maximum: 2 },
          get_cost: { type: "boolean" },
        },
      },
    },
  },
};

describe("account tools", () => {
  it("keeps money and secrets away, and asks before anything that spends or deletes", () => {
    const kind = (name: string) => classifyTool(write(name), "higgsfield");
    for (const name of ["confirm_billing_purchase", "gpu_rent", "website_secrets", "sandbox_exec"])
      expect(kind(name)).toBeNull();
    expect(kind("upscale_video")).toMatchObject({ group: "edit", spends: true, effect: "none" });
    expect(kind("create_folder")).toMatchObject({ group: "projects", spends: false });
    expect(kind("share_project")).toMatchObject({ effect: "publishes" });
    expect(kind("generate_video")).toMatchObject({ editor: "video" });
    expect(
      classifyTool({ ...write("canvas_update"), destructive: true }, "higgsfield"),
    ).toMatchObject({ effect: "deletes", spends: false });
  });

  it("lets a listing run by itself only while it is listing", () => {
    const characters = write("show_characters");
    expect(isLook(characters, { action: "list", size: 20 })).toBe(true);
    expect(isLook(characters, { action: "train", name: "Maya" })).toBe(false);
    expect(isLook(characters, { images: ["a", "b"] })).toBe(false);
    expect(isLook({ ...write("show_everything"), destructive: true })).toBe(false);
  });

  it("turns a nested schema into controls and leaves out what nobody should fill in", () => {
    const fields = toolFields(sound, {}, ["list_voices", "delete_voice", "generate_audio"]);
    expect(fields.map((field) => [field.path.join("."), field.kind])).toEqual([
      ["params.prompt", "text"],
      ["params.voice_id", "pick"],
      ["params.voice_type", "choice"],
      ["params.speech_rate", "number"],
    ]);
    expect(fields[1]).toMatchObject({ from: "list_voices" });
    expect(promptOf(fields)).toBe(fields[0]);
    expect(missingFields(fields, {}).map((field) => field.label)).toEqual(["Prompt"]);
  });

  it("puts a file where the tool wants it, with the facts it asks for", () => {
    const upscale = {
      name: "upscale_image",
      inputSchema: {
        properties: {
          params: {
            properties: {
              image_id: { type: "string" },
              width: { type: "integer" },
              height: { type: "integer" },
            },
            required: ["image_id", "width", "height"],
          },
        },
        required: ["params"],
      },
    };
    const picture = {
      id: "a1",
      kind: "image",
      width: 1080,
      height: 1920,
      durationSeconds: null,
    } as const;
    const fields = toolFields(upscale, {});
    const field = mediaFieldFor(fields, "image");
    expect(
      field && withFileFacts(withMedia({}, field, picture, fields), fields, [picture]),
    ).toEqual({
      params: { image_id: "fieldwork:asset:a1", width: 1080, height: 1920 },
    });
    expect(mediaFieldFor(fields, "audio")).toBeUndefined();

    const reframe = toolFields(
      {
        name: "reframe",
        inputSchema: {
          properties: {
            medias: {
              type: "array",
              items: {
                properties: { role: { enum: ["video", "start_image", "end_image"] }, value: {} },
              },
            },
          },
        },
      },
      {},
    );
    const slots = mediaFieldFor(reframe, "image");
    if (!slots) throw new Error("No place for a picture.");
    const once = withMedia({}, slots, picture, reframe);
    expect(valueAt(withMedia(once, slots, { ...picture, id: "b2" }, reframe), ["medias"])).toEqual([
      { role: "start_image", value: "fieldwork:asset:a1" },
      { role: "end_image", value: "fieldwork:asset:b2" },
    ]);
  });

  it("follows the chosen variant of a tool that works in more than one way", () => {
    const upscale = {
      name: "upscale_video",
      inputSchema: {
        properties: {
          params: {
            anyOf: [
              {
                type: "object",
                properties: { provider: { const: "bytedance" }, fps: { enum: [24, 30] } },
                required: ["provider"],
              },
              {
                type: "object",
                properties: { provider: { const: "topaz" }, ratio: { enum: ["9:16", "16:9"] } },
                required: ["provider"],
              },
            ],
          },
        },
      },
    };
    const names = (provider?: string) =>
      toolFields(upscale, provider ? { params: { provider } } : {}).map((field) => field.label);
    expect(names()).toEqual(["Provider", "Fps"]);
    expect(names("topaz")).toEqual(["Provider", "Ratio"]);
    expect(checkToolInput(upscale, { params: { provider: "topaz", ratio: "9:16" } })).toBeNull();
    expect(checkToolInput(upscale, { params: { provider: "other" } })).not.toBeNull();
  });

  it("reads jobs, results, pages and scores out of any answer", () => {
    expect(
      readToolAnswer({
        results: [
          { id: "j1", status: "queued" },
          { id: "j2", status: "queued" },
        ],
      }),
    ).toMatchObject({ jobs: ["j1", "j2"], phase: "running", media: [] });
    const done = readToolAnswer({
      id: "j1",
      status: "completed",
      params: { image_url: "https://cdn.example/input.png" },
      results: { rawUrl: "https://cdn.example/out.mp4", minUrl: "https://cdn.example/small.mp4" },
    });
    expect(done).toMatchObject({ phase: "succeeded", media: ["https://cdn.example/out.mp4"] });
    expect(readToolAnswer("Open [your Flow](https://elevenlabs.io/app/flow/1).").links).toEqual([
      "https://elevenlabs.io/app/flow/1",
    ]);
    expect(readToolAnswer({ project_id: "p", name: "Altitude" })).toMatchObject({
      jobs: [],
      phase: null,
    });
    expect(readToolAnswer({ virality_score: 82, job_id: "x" }).facts).toEqual([
      { label: "Virality score", value: "82" },
    ]);
  });

  it("reads a list people can choose from, and where the next page starts", () => {
    const voices = {
      voices: [
        {
          voice_id: "v1",
          voice_type: "preset",
          name: "Juniper",
          preview_url: "https://cdn.example/v1.mp3",
        },
      ],
      next_cursor: "2",
    };
    expect(readToolItems(voices)).toMatchObject([
      {
        id: "v1",
        title: "Juniper",
        media: "https://cdn.example/v1.mp3",
        kind: "audio",
        fields: { voice_type: "preset" },
      },
    ]);
    expect(readNextPage(voices)).toEqual({ cursor: "2" });
    const job = { required: ["jobId"], properties: { jobId: {} } };
    expect(
      statusToolOf([
        { name: "generate_video", readOnly: false, inputSchema: job },
        { name: "get_generation", readOnly: true, inputSchema: { properties: { id: {} } } },
        { name: "job_status", readOnly: true, inputSchema: job },
      ]),
    ).toMatchObject({ name: "job_status", field: "jobId" });
  });

  it("writes lines one by one and forgets what only the last model could do", () => {
    const line = {
      type: "object",
      properties: { text: { type: "string" }, voice_id: { type: "string" } },
      required: ["text", "voice_id"],
    };
    const [lines] = toolFields(
      {
        name: "text_to_dialogue",
        inputSchema: {
          properties: { inputs: { type: "array", items: line, maxItems: 10 } },
          required: ["inputs"],
        },
      },
      {},
      ["search_voices"],
    );
    if (lines?.kind !== "rows") throw new Error("Expected lines.");
    expect(lines.fieldsOf({}).map(({ kind, label }) => [kind, label])).toEqual([
      ["text", "Text"],
      ["pick", "Voice"],
    ]);

    const model = (id: string, setting: object) => ({
      type: "object",
      properties: { model_id: { const: id }, prompt: { type: "string" }, ...setting },
      required: ["model_id", "prompt"],
    });
    const inputSchema = {
      anyOf: [
        model("draw", { quality: { enum: ["low", "high"] } }),
        model("paint", { seed: { type: "integer" } }),
      ],
    };
    const started = withFirstChoices(toolFields({ name: "generate_image", inputSchema }, {}), {
      prompt: "A tent",
    });
    expect(started).toEqual({ prompt: "A tent", model_id: "draw" });
    expect(
      withoutLeftovers(inputSchema, { ...started, model_id: "paint", quality: "high" }),
    ).toEqual({ prompt: "A tent", model_id: "paint" });
  });
});
