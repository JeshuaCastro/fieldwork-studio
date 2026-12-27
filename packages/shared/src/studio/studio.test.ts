import type {
  StudioAsset,
  StudioCharacter,
  StudioConnection,
  StudioDraft,
  StudioModel,
  StudioRelease,
  StudioTake,
} from "@t3tools/contracts";
import { standingsOf } from "./standings.ts";
import { describe, expect, it } from "vite-plus/test";

import { fieldsOfCatalogEntry, providerArguments, readModel } from "./capabilities.ts";
import { billingKey, creditUsage } from "./credits.ts";
import { adExample, inspectAdReport, parseResults, readAdReport } from "./csv.ts";
import { reopened } from "./directions.ts";
import { applyEdits, makeDraft, type StudioEditContext } from "./draft.ts";
import { promptWithCharacters, staleReason } from "./graph.ts";
import { readInstruction } from "./instructions.ts";
import { parseTimecode, timecode, toEdl, toCsv } from "./interchange.ts";
import {
  buildReport,
  deriveFinding,
  matchedWindow,
  comparisonWindow,
  describePair,
} from "./metrics.ts";
import { profileDirection } from "./profile.ts";
import { planReview, snapshotKey } from "./review.ts";
import { recipeEdits, splitLine, withLine } from "./rounds.ts";
import { changesBetween, clipsOf } from "./versions.ts";
import {
  paceSelections,
  selectRanges,
  speechRanges,
  validSelection,
  wholeClip,
} from "./timeline.ts";
import { workflowShot, workflowSlots } from "./workflows.ts";

const model = (
  id: string,
  name: string,
  connectionId: string,
  task: "image" | "video",
  durations: ReadonlyArray<number>,
  rest: Partial<StudioModel> = {},
): StudioModel => ({
  id,
  name,
  connectionId,
  task,
  hint: "",
  maxReferences: task === "image" ? 2 : 0,
  startFrame: task === "video",
  endFrame: false,
  params:
    task === "video"
      ? [
          {
            id: "duration",
            label: "Duration",
            kind: "choice",
            choices: durations.map((value) => ({ value, label: `${value}s` })),
            default: durations[0] ?? 5,
          },
        ]
      : [
          {
            id: "count",
            label: "Images",
            kind: "choice",
            choices: [1, 2].map((value) => ({ value, label: String(value) })),
            default: 2,
          },
        ],
  fromCredits: 4,
  capabilityRevision: "r1",
  ...rest,
});

const connection = (id: "higgsfield" | "fuser"): StudioConnection => ({
  id,
  provider: id,
  mode: "live",
  label: id,
  endpoint: "",
  account: "a",
  payer: `${id} payer`,
  workspaceId: null,
  workspaces: [],
  status: "connected",
  statusDetail: null,
  credits: 100,
  tools: [],
  capabilityRevision: "r1",
  checkedAt: null,
});

const asset = (id: string, provider: StudioAsset["origin"]["provider"] = null): StudioAsset => ({
  id,
  clientId: "c",
  kind: "image",
  name: `${id}.jpg`,
  mimeType: "image/jpeg",
  sizeBytes: 1,
  sha256: `sha-${id}`,
  width: 1,
  height: 1,
  durationSeconds: null,
  frameRate: null,
  hasAudio: false,
  startTimecode: null,
  variableFrameRate: false,
  posterAssetId: null,
  origin: { type: "import", detail: "", provider },
  simulated: false,
  rights: { status: "cleared", note: "", expiresAt: null },
  createdAt: "2026-12-20T00:00:00.000Z",
});

describe("a cut keeps its sources, voice and captions together", () => {
  const assets: StudioAsset[] = [
    { ...asset("movie"), kind: "video", durationSeconds: 12 },
    asset("pack"),
  ];
  const source = {
    format: { fps: 30, width: 1080, height: 1920 },
    parentVersionId: null,
    audioAssetId: null,
    clips: [
      {
        id: "a",
        name: "Talking",
        assetId: "movie",
        sourceInFrame: 120,
        durationFrames: 90,
        voiceAssetId: "voice",
        voiceInFrame: 12,
      },
      { id: "b", name: "Product", assetId: "pack", sourceInFrame: 0, durationFrames: 60 },
    ],
    captions: [
      { startFrame: 15, endFrame: 63, text: "One thought" },
      { startFrame: 95, endFrame: 115, text: "Product name" },
    ],
  };
  it("splits without duplicating subtitles and carries source offsets through a later reorder", () => {
    const split = selectRanges(
      source,
      [
        { clip: 1, startFrame: 0, endFrame: 30 },
        { clip: 1, startFrame: 30, endFrame: 90 },
        wholeClip(source.clips[1]!, 1),
      ],
      assets,
      () => "part2",
    );
    expect(split.captions).toEqual(source.captions);
    const pauseCut = selectRanges(
      source,
      speechRanges(0, 90, 30, [{ startFrame: 25, endFrame: 55 }]),
      assets,
      () => "after-pause",
    );
    expect(pauseCut.captions).toEqual([{ startFrame: 15, endFrame: 41, text: "One thought" }]);
    expect(split.clips[1]).toMatchObject({ id: "part2", sourceInFrame: 150, voiceInFrame: 42 });
    const reorder = selectRanges(
      split,
      [
        { clip: 3, startFrame: 10, endFrame: 60 },
        { clip: 2, startFrame: 5, endFrame: 45 },
      ],
      assets,
      () => "unused",
    );
    expect(reorder.clips[0]).toMatchObject({ id: "b", sourceInFrame: 0, durationFrames: 50 });
    expect(reorder.clips[1]).toMatchObject({ sourceInFrame: 155, voiceInFrame: 47 });
    expect(reorder.captions).toEqual([
      { startFrame: 0, endFrame: 15, text: "Product name" },
      { startFrame: 50, endFrame: 78, text: "One thought" },
    ]);
  });
  it("reserves speech, shares the remaining frames and refuses edits that cannot fit", () => {
    const shots = {
      ...source,
      captions: source.captions.slice(0, 1),
      clips: [...source.clips, { ...source.clips[1]!, id: "c" }],
    };
    const ranges = shots.clips.map(wholeClip);
    expect(paceSelections(shots, ranges, 5)?.map((r) => r.endFrame)).toEqual([90, 30, 30]);
    expect(paceSelections(shots, ranges, 3)).toBeNull();
    expect(paceSelections(shots, ranges, 5, "whole")).toBeNull();
    expect(validSelection(shots, [{ clip: 1, startFrame: 0, endFrame: 91 }], 200)).toBe(false);
    expect(speechRanges(0, 90, 30, [{ startFrame: 0, endFrame: 90 }])).toEqual([ranges[0]]);
    expect(speechRanges(0, 90, 30, [{ startFrame: 25, endFrame: 55 }])).toEqual([
      { clip: 1, startFrame: 0, endFrame: 29 },
      { clip: 1, startFrame: 51, endFrame: 90 },
    ]);
  });
});

const imageTake: StudioTake = {
  id: "take1",
  campaignId: "camp",
  shotId: "s1",
  nodeId: "s1-image",
  runId: null,
  assetIds: ["a", "b"],
  snapshot: null,
  component: null,
  approval: "none",
  simulated: false,
  createdAt: "2026-12-20T00:00:00.000Z",
};

const context: StudioEditContext = {
  assets: [asset("ref"), asset("a", "higgsfield"), asset("b", "higgsfield")],
  characters: [],
  takes: [imageTake],
  components: [],
  models: [
    model("nano", "Nano Banana Pro", "higgsfield", "image", []),
    model("kling", "Kling 3.0", "higgsfield", "video", [5, 10], { endFrame: true }),
    model("kling-f", "Kling 3.0", "fuser", "video", [5, 10], { endFrame: true }),
    model("veo", "Veo 3.1", "fuser", "video", [4, 8]),
  ],
};

const edit = (draft: StudioDraft, ...edits: Parameters<typeof applyEdits>[1]): StudioDraft => {
  const outcome = applyEdits(draft, edits, context);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.draft;
};

const at = { shotId: "s1", nodeId: "s1-video" };
const start = edit(
  makeDraft("Altitude 01", ""),
  { type: "shot.add", shotId: "s1", name: "Opening", durationFrames: 90 },
  { type: "shot.add", shotId: "s2", name: "Ridgeline", durationFrames: 180 },
  { type: "node.add", shotId: "s1", nodeId: "s1-ref", kind: "reference" },
  {
    type: "node.input",
    shotId: "s1",
    nodeId: "s1-ref",
    port: "source",
    inputs: [{ type: "asset", assetId: "ref" }],
  },
  {
    type: "node.model",
    shotId: "s1",
    nodeId: "s1-image",
    connectionId: "higgsfield",
    modelId: "nano",
  },
  { type: "node.model", ...at, connectionId: "higgsfield", modelId: "kling" },
  { type: "node.update", ...at, patch: { prompt: "Track the shoe" } },
  { type: "node.select", shotId: "s1", nodeId: "s1-image", takeId: "take1", assetId: "a" },
);
const video = (draft: StudioDraft) => draft.shots[0]!.nodes.find((node) => node.id === "s1-video")!;
const review = (draft: StudioDraft) =>
  planReview({
    shot: draft.shots[0]!,
    node: video(draft),
    library: context,
    takes: context.takes,
    models: context.models,
    connections: [connection("higgsfield"), connection("fuser")],
    today: "2026-12-21",
  });

const instruct = (text: string, draft = start) =>
  readInstruction(text, {
    draft,
    view: { shotId: "s1", nodeId: "s1-video", task: "video", positions: {} },
    models: context.models,
    connections: [connection("higgsfield"), connection("fuser")],
    takes: context.takes,
  });

describe("chat and manual edits share one draft", () => {
  it("cuts an imported product clip at its real length without accepting a video as a model picture", () => {
    const library: StudioEditContext = {
      ...context,
      assets: [
        ...context.assets,
        { ...asset("video"), kind: "video", name: "0002.mp4", durationSeconds: 2 },
        { ...asset("sound"), kind: "audio", name: "music.wav", durationSeconds: 5 },
      ],
    };
    const source = {
      type: "node.input",
      shotId: "s1",
      nodeId: "s1-ref",
      port: "source",
      inputs: [{ type: "asset", assetId: "video" }],
    } as const;
    const show = { type: "shot.update", shotId: "s1", patch: { outputNodeId: "s1-ref" } } as const;
    const outcome = applyEdits(start, [source, show], library);
    if (!outcome.ok) throw new Error(outcome.message);
    expect(clipsOf(outcome.draft, library)[0]).toMatchObject({
      assetId: "video",
      durationFrames: 2 * start.format.fps,
      placeholder: false,
    });
    const trimmed = applyEdits(
      start,
      [source, { ...show, patch: { ...show.patch, durationFrames: 15 } }],
      library,
    );
    expect(trimmed.ok && trimmed.draft.shots[0]?.durationFrames).toBe(15);
    expect(
      applyEdits(start, [{ ...source, inputs: [{ type: "asset", assetId: "sound" }] }], library).ok,
    ).toBe(false);
    expect(
      applyEdits(start, [{ ...source, nodeId: "s1-image", port: "references" }], library).ok,
    ).toBe(false);
    expect(
      applyEdits(start, [{ ...source, nodeId: "s1-video", port: "startFrame" }], library).ok,
    ).toBe(false);
  });

  it("keeps a renamed shot approved but requires another look after a trim", () => {
    const cleared = edit(start, {
      type: "shot.update",
      shotId: "s1",
      patch: { approval: "approved" },
    });
    const renamed = edit(cleared, {
      type: "shot.update",
      shotId: "s1",
      patch: { name: "Host first" },
    });
    expect(renamed.shots[0]?.approval).toBe("approved");
    const cut = edit(renamed, {
      type: "shot.update",
      shotId: "s1",
      patch: { durationFrames: 60, approval: "approved" },
    });
    expect(cut.shots[0]?.approval).toBe("none");
  });

  it("animates B at 10 seconds from chat, then takes a manual 5 second override", () => {
    const animate = instruct("Animate B");
    const longer = instruct("Set the video to 10 seconds");
    if (animate?.type !== "edits" || longer?.type !== "edits") throw new Error("not understood");
    expect(animate.task).toBe("video");
    const chatted = edit(start, ...animate.edits, ...longer.edits);
    expect(video(chatted).params["duration"]).toBe(10);
    const manual = edit(chatted, {
      type: "node.update",
      ...at,
      patch: { params: { duration: 5 } },
    });
    const plan = review(manual);
    expect(plan.blockers).toEqual([]);
    expect(plan.snapshot).toMatchObject({
      payer: "higgsfield payer",
      modelId: "kling",
      prompt: "Track the shoe",
      params: { duration: 5 },
      inputs: [{ port: "startFrame", assetId: "b" }],
    });
  });

  it("keeps the paying account when a model name is offered by two", () => {
    const plan = instruct("Use Kling 3.0 at 10 seconds");
    if (plan?.type !== "edits") throw new Error("not understood");
    expect(plan.edits).toEqual([
      { type: "node.update", ...at, patch: { params: { duration: 10 } } },
    ]);
    const moved = instruct("Use Kling 3.0 on Fuser at 10 seconds");
    if (moved?.type !== "edits") throw new Error("not understood");
    expect(video(edit(start, ...moved.edits)).connectionId).toBe("fuser");
  });

  it("leaves open-ended requests to the agent and explains impossible ones", () => {
    expect(instruct("Use Kling 3.0 and make it feel colder")).toBeNull();
    expect(instruct("What should we run on Thursday?")).toBeNull();
    expect(instruct("Set the video to 7 seconds")).toEqual({
      type: "problem",
      message: "Kling 3.0 offers 5s, 10s for duration.",
    });
  });

  it("asks before a model switch resets a setting, unless the instruction replaces it", () => {
    const ten = edit(start, { type: "node.update", ...at, patch: { params: { duration: 10 } } });
    const switchToVeo = {
      type: "node.model",
      ...at,
      connectionId: "fuser",
      modelId: "veo",
    } as const;
    expect(applyEdits(ten, [switchToVeo], context)).toMatchObject({ code: "needs_confirmation" });
    const said = instruct("Use Veo 3.1 at 8 seconds", ten);
    if (said?.type !== "edits") throw new Error("not understood");
    expect(video(edit(ten, ...said.edits)).params).toEqual({ duration: 8 });
  });

  it("refuses loops, locked shots and partial batches", () => {
    const loop = applyEdits(
      start,
      [
        {
          type: "node.input",
          shotId: "s1",
          nodeId: "s1-image",
          port: "references",
          inputs: [{ type: "follow", nodeId: "s1-image" }],
        },
      ],
      context,
    );
    expect(loop.ok).toBe(false);
    const locked = edit(start, { type: "shot.lock", shotId: "s2", locked: true });
    expect(
      applyEdits(
        locked,
        [
          { type: "shot.update", shotId: "s1", patch: { durationFrames: 60 } },
          { type: "shot.update", shotId: "s2", patch: { durationFrames: 60 } },
        ],
        context,
      ),
    ).toMatchObject({ code: "locked" });
  });
});

describe("review", () => {
  it("copies a step into versions that differ in one thing, and forgets the ones removed", () => {
    const add = {
      type: "round.add",
      roundId: "r1",
      ...at,
      name: "Openers",
      variable: "action",
      versions: [
        { nodeId: "a", value: "She laughs" },
        { nodeId: "b", value: "She frowns" },
      ],
    } as const;
    const base = video(start);
    const made = edit(start, add);
    const steps = made.shots[0]!.nodes.filter((node) => ["a", "b"].includes(node.id));
    expect(steps.map((node) => node.prompt)).toEqual([
      "Track the shoe\n\nShe laughs",
      "Track the shoe\n\nShe frowns",
    ]);
    for (const node of steps)
      expect({ ...node, id: base.id, name: base.name, prompt: base.prompt }).toEqual(base);

    const picked = edit(
      made,
      { type: "round.judge", roundId: "r1", nodeId: "b", verdict: "keep" },
      { type: "node.remove", shotId: "s1", nodeId: "a" },
    );
    expect(picked.rounds?.[0]?.versions).toEqual([
      { nodeId: "b", value: "She frowns", verdict: "keep" },
    ]);
    const used = edit(picked, { type: "shot.update", shotId: "s1", patch: { outputNodeId: "b" } });
    expect(
      edit(used, { type: "round.remove", roundId: "r1" }).shots[0]!.nodes.some((n) => n.id === "b"),
    ).toBe(true);
    expect(
      applyEdits(edit(start, { type: "shot.lock", shotId: "s1", locked: true }), [add], context).ok,
    ).toBe(false);
  });

  it("has each version say its own line and nothing left over from another", () => {
    const said = edit(start, {
      type: "node.update",
      ...at,
      patch: { prompt: withLine("Track the shoe", "Old line") },
    });
    const made = edit(said, {
      type: "round.add",
      roundId: "r1",
      ...at,
      name: "Lines",
      variable: "line",
      versions: [
        { nodeId: "a", value: "It costs “nothing” to try" },
        { nodeId: "b", value: "Two\nlines" },
      ],
    });
    const prompts = made.shots[0]!.nodes.filter((n) => ["a", "b"].includes(n.id));
    expect(prompts.map((n) => splitLine(n.prompt))).toEqual([
      { prompt: "Track the shoe", line: "It costs “nothing” to try" },
      { prompt: "Track the shoe", line: "Two lines" },
    ]);
    expect(prompts.some((n) => n.prompt.includes("Old line"))).toBe(false);
  });

  it("puts a version's whole recipe back on the step it came from", () => {
    const made = edit(start, {
      type: "round.add",
      roundId: "r1",
      ...at,
      name: "Lines",
      variable: "line",
      versions: [{ nodeId: "a", value: "Try it" }],
    });
    const winner = made.shots[0]!.nodes.find((n) => n.id === "a")!;
    const drifted = edit(
      made,
      { type: "node.update", ...at, patch: { prompt: "Something else" } },
      { type: "node.input", ...at, port: "startFrame", inputs: [] },
    );
    const base = video(drifted);
    expect(video(edit(drifted, ...recipeEdits("s1", base, winner)))).toEqual(video(start));
  });

  it("sends the chosen look as words, once, and takes it off again with another recipe", () => {
    const looked = edit(start, {
      type: "node.update",
      ...at,
      patch: { fields: { lookCamera: "low", lookLight: "Candles only." } },
    });
    const sent = promptWithCharacters(video(looked), looked.shots[0]!, context);
    expect(sent).toContain("Camera: 24 mm just above the ground");
    expect(sent).toContain("Light: Candles only.");
    expect(sent).not.toContain("Style:");
    const plain = edit(looked, ...recipeEdits("s1", video(looked), video(start)));
    expect(promptWithCharacters(video(plain), plain.shots[0]!, context)).not.toContain("Light:");
  });

  it("checks actor consent through a linked reference node", () => {
    const shot = start.shots[0]!;
    const linked = {
      ...shot,
      nodes: shot.nodes.map((n) =>
        n.kind === "reference"
          ? { ...n, source: { type: "character" as const, characterId: "person" } }
          : n,
      ),
    };
    const node = {
      ...shot.nodes.find((n) => n.kind === "image")!,
      prompt: "Use the approved pose",
      references: [{ type: "follow" as const, nodeId: "s1-ref" }],
    };
    const result = planReview({
      shot: linked,
      node,
      library: {
        ...context,
        characters: [
          {
            id: "person",
            clientId: "brand",
            name: "Alex",
            kind: "actor",
            description: "White jacket",
            references: [{ assetId: "ref", role: "Pose", approval: "approved" }],
            primaryAssetId: "ref",
            rights: { status: "pending", note: "", expiresAt: null },
            updatedAt: "2026-12-20T00:00:00Z",
          },
        ],
      },
      takes: context.takes,
      models: context.models,
      connections: [connection("higgsfield")],
      today: "2026-12-21",
    });
    expect(result.blockers).toContain("Alex needs a cleared release before a model can use them.");
  });

  it("warns when a person and a product they never approved meet, without stopping the run", () => {
    const profiled = (
      id: string,
      kind: StudioCharacter["kind"],
      profile?: StudioCharacter["profile"],
    ): StudioCharacter => ({
      id,
      clientId: "brand",
      name: id,
      kind,
      description: "",
      references: [{ assetId: "ref", role: "Reference", approval: "approved" }],
      primaryAssetId: "ref",
      rights: { status: "cleared", note: "Release 24", expiresAt: null },
      ...(profile ? { profile } : {}),
      updatedAt: "2026-12-20T00:00:00Z",
    });
    const shot = start.shots[0]!;
    const plan = (profile?: StudioCharacter["profile"]) =>
      planReview({
        shot,
        node: {
          ...shot.nodes.find((n) => n.kind === "image")!,
          prompt: "Hold the bottle",
          references: ["Maya", "Serum"].map((characterId) => ({ type: "character", characterId })),
        },
        library: {
          ...context,
          characters: [profiled("Maya", "actor", profile), profiled("Serum", "product")],
        },
        takes: context.takes,
        models: context.models,
        connections: [connection("higgsfield")],
        today: "2026-12-21",
      });
    const before = plan();
    expect(before.warnings).toEqual([]);
    expect(plan({ approvedProductIds: ["Serum"] }).warnings).toEqual([]);
    const outside = plan({ approvedProductIds: [], terms: "No paid ads" });
    expect(outside.warnings).toEqual([
      "Serum is not one of Maya’s approved products.",
      "Maya’s permission has terms: No paid ads",
    ]);
    expect(outside.blockers).toEqual(before.blockers);
  });

  it("directs a person and a product from what is recorded, and keeps permission terms out", () => {
    const base = {
      id: "one",
      clientId: "brand",
      references: [],
      primaryAssetId: null,
      rights: { status: "unknown" as const, note: "", expiresAt: null },
      updatedAt: "2026-12-20T00:00:00Z",
    };
    const profile = {
      accent: "Glasgow",
      pace: "fast" as const,
      wardrobe: "Big knits,\n gold hoops",
      terms: "No paid ads",
      claims: ["Absorbs in 60 seconds", "Fragrance free"],
    };
    const maya = { ...base, name: "Maya", kind: "actor" as const, description: "Curly dark hair" };
    expect(profileDirection(maya)).toBe("Maya: Curly dark hair");
    expect(profileDirection({ ...maya, profile })).toBe(
      [
        "Maya: Curly dark hair",
        "Voice: Glasgow accent; fast, energetic pace",
        "Wears: Big knits, gold hoops",
      ].join("\n"),
    );
    expect(
      profileDirection({ ...base, name: "Serum", kind: "product", description: "", profile }),
    ).toBe("Serum\nMake only these claims: Absorbs in 60 seconds; Fragrance free");
  });

  it("changes its fingerprint with the input, payer or settings, and names cross-provider files", () => {
    const first = review(start);
    const onFuser = review(
      edit(start, { type: "node.model", ...at, connectionId: "fuser", modelId: "kling-f" }),
    );
    const other = review(
      edit(start, {
        type: "node.select",
        shotId: "s1",
        nodeId: "s1-image",
        takeId: "take1",
        assetId: "b",
      }),
    );
    const keys = [first, onFuser, other].map((plan) => snapshotKey(plan.snapshot!));
    expect(new Set(keys).size).toBe(3);
    expect(onFuser.snapshot?.inputs[0]?.crossesFrom).toBe("Higgsfield");
    expect(first.snapshot?.inputs[0]?.crossesFrom).toBeNull();
  });

  it("marks a take stale when its input changes", () => {
    const { snapshot } = review(start);
    const take = { ...imageTake, id: "v", nodeId: "s1-video", snapshot };
    const shot = start.shots[0]!;
    expect(staleReason(shot, video(start), take, context)).toBeNull();
    const changed = edit(start, {
      type: "node.select",
      shotId: "s1",
      nodeId: "s1-image",
      takeId: "take1",
      assetId: "b",
    });
    expect(staleReason(changed.shots[0]!, video(changed), take, context)).toBe(
      "Input changed since this take",
    );
  });
});

describe("casting", () => {
  const cast = (
    id: string,
    kind: StudioCharacter["kind"],
    views: ReadonlyArray<readonly [string, string]>,
    height: number,
  ): StudioCharacter => ({
    id,
    clientId: "brand",
    name: id,
    kind,
    description: "",
    references: views.map(([assetId, role]) => ({ assetId, role, approval: "approved" })),
    primaryAssetId: views[0]?.[0] ?? null,
    rights: { status: "cleared", note: "Release 24", expiresAt: null },
    profile: { size: kind === "product" ? { height, width: 4 } : { height } },
    updatedAt: "2026-12-20T00:00:00Z",
  });
  const wide = model("wide", "Wide", "higgsfield", "image", [], { maxReferences: 5 });
  const follow = model("follow", "Follow", "higgsfield", "video", [5, 10], {
    maxReferences: 4,
    startFrame: false,
    sourceVideo: true,
    requiresSourceVideo: true,
  });
  const views = ["m1", "m2", "m3", "m4", "s1", "s2", "n1"];
  const library = {
    assets: [...views.map((id) => asset(id)), { ...asset("walk"), kind: "video" as const }],
    characters: [
      cast(
        "Maya",
        "character",
        [
          ["m1", "Front"],
          ["m2", "Smiling"],
          ["m3", "Side"],
          ["m4", "Full body"],
        ],
        170,
      ),
      cast(
        "Serum",
        "product",
        [
          ["s1", "Front"],
          ["s2", "Back"],
        ],
        14,
      ),
      cast("Noor", "character", [["n1", "Front"]], 160),
    ],
  };
  const scene = {
    ...context,
    ...library,
    models: [...context.models, wide, follow],
  };
  const change = (draft: StudioDraft, ...edits: Parameters<typeof applyEdits>[1]) => {
    const outcome = applyEdits(draft, edits, scene);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.draft;
  };
  const image = { shotId: "s1", nodeId: "s1-image" };
  const together = change(
    start,
    { type: "node.model", ...image, connectionId: "higgsfield", modelId: "wide" },
    { type: "node.update", ...image, patch: { prompt: "Hold it up" } },
    {
      type: "node.input",
      ...image,
      port: "references",
      inputs: ["Maya", "Serum"].map((characterId) => ({ type: "character", characterId })),
    },
  );
  const plan = (draft: StudioDraft, nodeId: string) => {
    const shot = draft.shots[0]!;
    return planReview({
      shot,
      node: shot.nodes.find((n) => n.id === nodeId)!,
      library: scene,
      takes: [],
      models: scene.models,
      connections: [connection("higgsfield")],
      today: "2026-12-21",
    });
  };

  it("fills a model’s places with more views of the cast and says what is what", () => {
    const { snapshot, blockers } = plan(together, "s1-image");
    expect(blockers).toEqual([]);
    expect(snapshot?.inputs.map((x) => x.assetId)).toEqual(["m1", "s1", "m3", "s2", "m4"]);
    expect(snapshot?.prompt).toContain("Serum is 14 cm tall, 4 cm wide: it is 0.8 times");
    expect(snapshot?.prompt).toContain("3. Maya, side\n4. Serum, back");
    const shot = together.shots[0]!;
    const node = shot.nodes.find((n) => n.id === "s1-image")!;
    const fewer = {
      ...scene,
      characters: scene.characters.map((x) => ({ ...x, references: x.references.slice(0, 1) })),
    };
    expect(staleReason(shot, node, { ...imageTake, snapshot }, fewer)).toBeNull();
  });

  it("makes one version for each person without touching the rest of the request", () => {
    const made = change(together, {
      type: "round.add",
      roundId: "r",
      ...image,
      name: "People",
      variable: "model",
      versions: [
        { nodeId: "v1", value: "Wide" },
        { nodeId: "v2", value: "Wide", swaps: [{ from: "Maya", to: "Noor" }] },
      ].map((version) => ({ ...version, model: { connectionId: "higgsfield", modelId: "wide" } })),
    });
    expect(made.shots[0]?.nodes.find((n) => n.id === "v2")?.references).toEqual(
      ["Noor", "Serum"].map((characterId) => ({ type: "character", characterId })),
    );
  });

  it("follows a clip on a model that takes one, and lets go of it on one that does not", () => {
    const at = { shotId: "s1", nodeId: "s1-video" };
    const empty = change(start, {
      type: "node.model",
      ...at,
      connectionId: "higgsfield",
      modelId: "follow",
      acceptReset: true,
    });
    expect(plan(empty, "s1-video").blockers).toEqual([
      "Add the clip Follow should follow, or choose another model.",
    ]);
    const given = change(empty, {
      type: "node.input",
      ...at,
      port: "source",
      inputs: [{ type: "asset", assetId: "walk" }],
    });
    expect(plan(given, "s1-video")).toMatchObject({
      blockers: [],
      snapshot: { inputs: [{ port: "source", assetId: "walk" }] },
    });
    const back = change(given, {
      type: "node.model",
      ...at,
      connectionId: "higgsfield",
      modelId: "kling",
      acceptReset: true,
    });
    expect(video(back).source).toBeNull();
  });
});

describe("cuts", () => {
  it("records only what changed from the parent", () => {
    const clips = clipsOf(start, context);
    const next = clipsOf(
      edit(start, { type: "shot.update", shotId: "s1", patch: { durationFrames: 60 } }),
      context,
    );
    expect(changesBetween({ clips, format: start.format }, next, 30)).toEqual([
      { shotId: "s1", field: "length", from: "3s", to: "2s" },
    ]);
  });

  it("writes exclusive out points and continuous record timecode", () => {
    const edl = toEdl(
      "Impact",
      [
        {
          name: "Opening",
          fileName: "a.mov",
          reel: "FW001",
          sourceStartFrame: 108_000,
          sourceInFrame: 12,
          durationFrames: 90,
        },
        {
          name: "One frame",
          fileName: "b.mov",
          reel: "FW002",
          sourceStartFrame: 216_000,
          sourceInFrame: 0,
          durationFrames: 1,
        },
      ],
      30,
      108_000,
    );
    expect(edl).toContain(
      "001  FW001    V     C        01:00:00:12 01:00:03:12 01:00:00:00 01:00:03:00",
    );
    expect(edl).toContain(
      "002  FW002    V     C        02:00:00:00 02:00:00:01 01:00:03:00 01:00:03:01",
    );
    for (const code of ["00:61:00:00", "00:00:60:00", "25:00:00:00", "00:00:01:24", "00:00:10;03"])
      expect(parseTimecode(code, 24)).toBeNull();
    expect(toCsv(["name", "offset"], [["=A1", -1]])).toContain("'=A1,-1");
    expect(parseTimecode(timecode(98_765, 24), 24)).toBe(98_765);
  });
});

const release = (id: string, ad: string, name: string): StudioRelease => ({
  id,
  clientId: "c",
  campaignId: "camp",
  versionId: `v-${id}`,
  tag: id,
  name,
  channel: "meta_ads",
  accountId: "US01",
  caption: "",
  offer: "",
  landingUrl: "",
  trackedUrl: "",
  scheduledAt: null,
  checkpointDays: 7,
  publisher: "manual",
  status: "live",
  statusDetail: null,
  frozen: null,
  bindings: [
    {
      id: `b-${id}`,
      accountId: "US01",
      externalId: ad,
      creativeId: null,
      effectiveFrom: "2026-12-07",
      effectiveTo: null,
      method: "person",
      verifiedAt: "",
    },
  ],
  controlReleaseId: null,
  hypothesis: "",
  liveAt: null,
  simulated: false,
  createdAt: "",
});

describe("daily ad exports", () => {
  it("keeps general Google conversions out of purchases until confirmed", () => {
    const text = [
      "Ads report",
      "Customer ID\tAd ID\tDay\tCost\tClicks\tConversions\tConv. value",
      "123-456-7890\t8801\t21/12/2026\t10,075\t9\t1,25\t42,00",
      "Total: Ads\t--\t--\t10,075\t9\t1,25\t42,00",
    ].join("\r\n");
    expect(inspectAdReport(text)).toMatchObject({ network: "google_ads", generic: true });
    const read = (purchaseConversions: boolean) =>
      readAdReport(
        text,
        "1234567890",
        { network: "google_ads", decimalComma: true, dayFirst: true, purchaseConversions },
        "USD",
      );
    expect(read(false).rows).toHaveLength(1);
    expect(read(false).rows[0]).toMatchObject({
      accountId: "@google_ads:1234567890",
      day: "2026-12-21",
      spendCents: 1008,
      purchases: null,
      purchaseValueCents: null,
      nativeClicks: 9,
      outboundClicks: null,
    });
    expect(read(true).rows[0]).toMatchObject({ purchases: 1.25, purchaseValueCents: 4200 });
  });

  it("rejects an entire report when the next ad day would corrupt attribution or spend", () => {
    const example = adExample("tiktok_ads", "USD");
    const read = (text: string) =>
      readAdReport(text, "7000012345678901234", { network: "tiktok_ads" }, "USD");
    const next = example.split("\r\n")[1]!.replace("2026-12-01", "2026-12-02");
    expect(read(example + next).rows).toHaveLength(2);
    for (const text of [
      example + next.replace("2026-12-02", "2026-12-01"),
      example + next.replace("2026-12-02", "2026-02-29"),
      example + next.replace("7100012345678901234", "7.100012E+18"),
      example + next.replace("258.00", '"258.00'),
      example + next.replace("USD", "EUR"),
      example.replace("Purchase value", "Purchase value (EUR)"),
    ]) {
      const parsed = read(text);
      expect(parsed.blocked).toBeTruthy();
      expect(parsed.rows).toHaveLength(0);
    }
  });
});

describe("results", () => {
  const csv = [
    "\uFEFFAccount ID,Ad ID,Day,Amount spent (USD),Impressions,3-second video plays,Outbound clicks,Website purchases",
    '"US01","8101","2026-12-19","1,000.00",100000,38000,1800,40',
    "US01,8101,2026-12-20,$500.00,50000,19000,900,20",
    "US01,8102,2026-12-19,900.00,80000,41600,1120,30",
    "US01,8102,2026-12-20,600.00,40000,20800,560,20",
    "US01,9999,2026-12-20,50.00,10,1,1,0",
    ",,,2050.00,,,,",
  ].join("\r\n");
  const parsed = parseResults("ads_csv", csv, "");
  if (parsed.kind !== "facts") throw new Error("wrong kind");
  const order = (tag: string | null, age: number | null, rest = {}) => ({
    day: "2026-12-19",
    tag,
    visitAgeSeconds: age,
    paid: true,
    canceled: false,
    netCents: 3800,
    ...rest,
  });
  const report = (facts = parsed.rows) =>
    buildReport({
      campaignId: "camp",
      window: { from: "2026-12-19", to: "2026-12-20" },
      today: "2026-12-28",
      currency: "USD",
      timezone: "America/Los_Angeles",
      releases: [release("ALT-01", "8101", "Impact"), release("ALT-02", "8102", "Portrait")],
      posters: new Map(),
      facts,
      orders: [
        order("ALT-01", 86_400),
        order("ALT-01", 86_401),
        order("ALT-01", null),
        order("ALT-01", 5, { canceled: true }),
        order("ALT-02", 0),
        order(null, 5),
      ],
      orderCoverage: { from: "2026-12-19", to: "2026-12-20" },
      refreshedAt: null,
      simulated: false,
    });

  it("keeps platform and store counts apart and leaves unlinked spend out of rankings", () => {
    const result = report();
    expect(
      result.rows.map((row) => [row.name, row.spendCents, row.platformPurchases, row.storeOrders]),
    ).toEqual([
      ["Impact", 150_000, 60, 1],
      ["Portrait", 150_000, 50, 1],
    ]);
    expect(result.unboundSpendCents).toBe(5000);
    expect([result.eligibleOrders, result.matchedOrders, result.unmatchedOrders]).toEqual([
      5, 2, 3,
    ]);
    expect(result.rows[0]?.hold).toBeCloseTo(0.38);
  });

  it("does not choose a winner from a tie, an unsupported metric, or a single store result", () => {
    const data = report();
    const comparison = deriveFinding(data, "purchases");
    expect(comparison?.confidence).toBe("inconclusive");
    expect(comparison?.detail).not.toContain("point the same way");
    expect(deriveFinding(data, "leads")).toBeNull();
    expect(
      deriveFinding(
        { ...data, rows: data.rows.map((row) => ({ ...row, platformCpaCents: 100 })) },
        "purchases",
      ),
    ).toBeNull();
    const partial = { ...data, daily: data.daily.slice(1) };
    expect(deriveFinding(partial, "purchases")?.confidence).toBe("inconclusive");
    expect(deriveFinding({ ...data, settling: true }, "purchases")?.confidence).toBe(
      "inconclusive",
    );
  });

  it("keeps thin samples, marginal gaps and raw views out of production recommendations", () => {
    const data = report();
    const rows = data.rows.map((row, i) => ({
      ...row,
      spendCents: 50000,
      platformPurchases: 25 + i,
      platformCpaCents: 50000 / (25 + i),
      threeSecondPlays: 10 + i,
      impressions: 21,
      hold: (10 + i) / 21,
      outboundClicks: 1 + i,
      outboundCtr: (1 + i) / 21,
      views: 100 + i,
    }));
    for (const metric of ["purchases", "outbound_ctr", "hold"] as const)
      expect(deriveFinding({ ...data, rows }, metric)?.confidence).toBe("inconclusive");
    expect(deriveFinding({ ...data, rows }, "reach")).toBeNull();
    expect(deriveFinding(data, "hold")?.confidence).toBe("directional");
  });

  it("asks more of the best of many posts than of the best of two", () => {
    const data = report();
    const post = (id: string, purchases: number) => ({
      ...data.rows[0]!,
      releaseId: id,
      name: id,
      spendCents: 100_000,
      platformPurchases: purchases,
      platformCpaCents: 100_000 / purchases,
      storeCpaCents: null,
    });
    const days = ["2026-12-19", "2026-12-20"];
    const compare = (...rows: ReturnType<typeof post>[]) =>
      deriveFinding(
        {
          ...data,
          rows,
          daily: rows.flatMap(({ releaseId }) =>
            days.map((day) => ({ ...data.daily[0]!, day, releaseId })),
          ),
        },
        "purchases",
      )?.confidence;
    expect(compare(post("a", 150), post("b", 115))).toBe("directional");
    expect(
      compare(post("a", 150), post("b", 115), post("c", 110), post("d", 108), post("e", 107)),
    ).toBe("inconclusive");
  });

  it("calls a post good or bad only when its numbers carry it", () => {
    const data = report();
    const post = (id: string, purchases: number, days = 7) => ({
      ...data.rows[0]!,
      releaseId: id,
      name: id,
      spendCents: 100_000,
      platformPurchases: purchases,
      completeDays: days,
    });
    const say = (now: ReturnType<typeof post>[], before: ReturnType<typeof post>[] = []) =>
      standingsOf({ ...data, rows: now }, { ...data, rows: before }, "purchases").map((x) => [
        x.releaseId,
        x.verdict,
        x.against?.basis,
      ]);
    expect(
      standingsOf({ ...data, rows: [{ ...post("a", 160), views: 1000 }] }, null, "leads"),
    ).toEqual([]);
    expect(say([post("a", 160), post("b", 60), post("c", 8)])).toEqual([
      ["b", "poorly", "others"],
      ["a", "well", "others"],
      ["c", "early", "others"],
    ]);
    expect(say([post("a", 60)], [post("a", 120)])).toEqual([["a", "poorly", "before"]]);
    expect(say([post("a", 60)], [post("a", 120, 3)])).toEqual([["a", "early", undefined]]);
  });

  it("has a model say only the line it is given, however often it is swapped", () => {
    const base = 'She turns it over and says, "Look at the lid."';
    const once = withLine(base, "This is the mug.");
    expect(once).toContain("in place of any other words quoted above");
    expect(withLine(withLine(once, "Watch this."), "This is the mug.")).toBe(once);
    expect(splitLine(once)).toEqual({ line: "This is the mug.", prompt: base });
  });

  it("matches launch age, excludes the extra days and labels sequential tests as descriptive", () => {
    const arm = (id: string, start: string, end: string) => {
      const item = release(id, id, id);
      return {
        ...item,
        bindings: item.bindings.map((b) => ({ ...b, effectiveFrom: start, effectiveTo: end })),
      };
    };
    const a = arm("A", "2026-12-01", "2026-12-03");
    const b = arm("B", "2026-12-08", "2026-12-09");
    const window = matchedWindow(a, b, "2026-12-09");
    expect(comparisonWindow(a, b, "2026-12-09")).toEqual(window);
    if (!window) throw new Error("Both cuts have launched");
    const result = buildReport({
      campaignId: "camp",
      window,
      today: "2026-12-12",
      currency: "USD",
      timezone: "UTC",
      releases: [a, b],
      posters: new Map(),
      orders: [],
      orderCoverage: null,
      refreshedAt: null,
      simulated: false,
      facts: ["01", "02", "03", "08", "09"].map((d) => ({
        day: "2026-12-" + d,
        accountId: "US01",
        externalId: d < "08" ? "A" : "B",
        spendCents: 100000,
        impressions: 100000,
        purchases: d < "08" ? 50 : 100,
        reach: null,
        views: null,
        threeSecondPlays: null,
        outboundClicks: null,
      })),
    });
    expect(result.rows.map((r) => r.spendCents)).toEqual([200000, 200000]);
    expect(result.expectedDays).toBe(2);
    expect(describePair(result)?.descriptive).toBe(true);
    const long = arm("A", "2026-12-01", "2026-12-09");
    const overlap = comparisonWindow(long, b, "2026-12-09");
    if (!overlap?.concurrent) throw new Error("Two common days");
    const paid = buildReport({
      campaignId: "camp",
      window: overlap,
      today: "2026-12-12",
      currency: "USD",
      timezone: "UTC",
      releases: [long, b],
      posters: new Map(),
      orders: [],
      orderCoverage: null,
      refreshedAt: null,
      simulated: false,
      facts: ["08", "09"].flatMap((day) =>
        ["A", "B"].map((externalId) => ({
          day: "2026-12-" + day,
          externalId,
          accountId: "US01",
          spendCents: 100000,
          impressions: 100000,
          purchases: externalId === "A" ? 50 : 100,
          reach: null,
          views: null,
          threeSecondPlays: null,
          outboundClicks: null,
        })),
      ),
    });
    expect(paid.expectedDays).toBe(2);
    expect(deriveFinding(paid, "purchases")?.confidence).toBe("directional");
    expect(describePair(paid)).toBeNull();
    expect(
      describePair({
        ...paid,
        rows: paid.rows.map((row, i) => ({ ...row, views: i ? 420 : 132 })),
      }),
    ).toMatchObject({
      descriptive: true,
      confidence: "inconclusive",
      headline: expect.stringContaining("420"),
    });
    expect(deriveFinding(result, "purchases")).toMatchObject({
      confidence: "inconclusive",
      detail: expect.stringContaining("Nonconcurrent"),
    });
  });

  it("does not substitute a repeated day for a missing day", () => {
    const facts = parsed.rows.filter((row) => row.day === "2026-12-19");
    expect(report([...facts, ...facts]).total.platformPurchases).toBeNull();
  });

  it("reports a missing day as unknown, never as zero, and will not rank it", () => {
    const result = report(
      parsed.rows.filter((row) => row.externalId !== "8102" || row.day !== "2026-12-20"),
    );
    expect(result.rows[1]?.spendCents).toBeNull();
    expect(result.total.spendCents).toBeNull();
    expect(deriveFinding(result, "purchases")).toBeNull();
  });
});

describe("Studio credits", () => {
  const account = connection("fuser");
  it("counts this account's confirmed charges this month apart from pending quotes", () => {
    const today = {
      connectionId: account.id,
      day: "2026-12-25",
      charged: 20,
      estimated: 80,
      unconfirmed: 1,
      requests: 2,
    };
    const days = [
      today,
      { ...today, connectionId: "other" },
      { ...today, day: "2026-12-01" },
      { ...today, day: "2026-11-30" },
    ];
    expect(creditUsage(account, days, Date.UTC(2026, 11, 25))).toEqual({
      charged: 40,
      estimated: 160,
      unconfirmed: 2,
    });
  });
  it("keeps payers and anonymous provider sign-ins separate", () => {
    expect(billingKey(account)).not.toBe(billingKey({ ...account, workspaceId: "team" }));
    const anonymous = { ...account, account: null };
    expect(billingKey({ ...anonymous, billingSession: "A" })).not.toBe(
      billingKey({ ...anonymous, billingSession: "B" }),
    );
  });
});

it("keeps image composer settings paired with the original provider arguments", () => {
  const fields = fieldsOfCatalogEntry({
    aspect_ratios: ["3:4", "1:1"],
    medias: [{ roles: ["image_references"], max: 4 }],
    parameters: [
      { name: "quality", type: "enum", enum: ["1K", "2K"] },
      { name: "thinking", type: "enum", enum: ["medium", "high"] },
      { name: "background", type: "enum", enum: ["auto", "transparent"] },
      { name: "format", type: "enum", enum: ["png", "jpeg"] },
      { name: "batch_size", type: "integer", min: 1, max: 4, default: 1 },
    ],
  });
  const result = readModel(fields, "image");
  if (!result.ok) throw new Error(result.reason);
  const { params, binding } = result.model;
  expect(params.find((p) => p.id === "count")).toMatchObject({
    label: "Batch size",
    min: 1,
    max: 4,
    default: 1,
  });
  const args = providerArguments(binding, {
    prompt: "Window light",
    params: {
      aspect: "3:4",
      quality: "1K",
      count: 2,
      thinking: "high",
      background: "auto",
      format: "png",
      unsupported: true,
    },
    references: ["photo"],
  });
  expect(Object.fromEntries(args.map((arg) => [arg.id, arg.value]))).toEqual({
    prompt: "Window light",
    aspect_ratio: "3:4",
    quality: "1K",
    batch_size: 2,
    thinking: "high",
    background: "auto",
    format: "png",
    image_references: ["photo"],
  });
});

it("passes a video model's two frames, length, resolution, bitrate and audio separately", () => {
  const result = readModel(
    fieldsOfCatalogEntry({
      durations: { min: 4, max: 30, default: 5 },
      parameters: [
        { name: "bitrate", enum: ["medium", "high"] },
        { name: "generate_audio", type: "boolean", default: true },
        { name: "resolution", enum: ["720p", "1080p"] },
      ],
      medias: [{ roles: ["start_image", "end_image"] }],
    }),
    "video",
  );
  if (!result.ok) throw new Error(result.reason);
  const args = providerArguments(result.model.binding, {
    prompt: "Tilt up",
    params: { bitrate: "high", duration: 6, audio: false, resolution: "1080p" },
    startFrame: "a",
    endFrame: "b",
    references: [],
  });
  expect(Object.fromEntries(args.map((arg) => [arg.id, arg.value]))).toEqual({
    prompt: "Tilt up",
    bitrate: "high",
    duration: 6,
    generate_audio: false,
    resolution: "1080p",
    start_image: "a",
    end_image: "b",
  });
});

it("saves a workflow from the chosen version, without the rest of its batch", () => {
  const context: StudioEditContext = {
    assets: [],
    characters: [],
    models: [],
    components: [],
    takes: [],
  };
  const at = { shotId: "shot", nodeId: "shot-video" };
  const made = applyEdits(
    makeDraft("Launch", ""),
    [
      { type: "shot.add", shotId: "shot", name: "Opening" },
      { type: "node.update", ...at, patch: { name: "Clip", prompt: "She looks up" } },
      {
        type: "round.add",
        ...at,
        roundId: "round",
        name: "Batch 1",
        variable: "action",
        versions: ["slowly", "at once"].map((value, i) => ({ nodeId: "version-" + i, value })),
      },
      { type: "shot.update", shotId: "shot", patch: { outputNodeId: "version-1" } },
    ],
    context,
  );
  expect(made.ok).toBe(true);
  const shot = made.ok ? made.draft.shots[0] : undefined;
  if (!made.ok || !shot) return;
  const recipe = workflowShot(shot, made.draft.rounds);
  expect(recipe.nodes.map((n) => [n.id, n.name])).toEqual([
    ["shot-image", "Image"],
    ["shot-video", "Clip"],
  ]);
  expect(recipe.outputNodeId).toBe("shot-video");
  expect(recipe.nodes[1]?.prompt).toBe("She looks up\n\nat once");
  expect(recipe.nodes[1]?.startFrame).toEqual({ type: "follow", nodeId: "shot-image" });
  expect(workflowSlots(recipe, []).map((s) => s.key)).toEqual(["0.prompt", "1.prompt"]);
});

describe("directions", () => {
  const context: StudioEditContext = {
    assets: [],
    characters: [],
    models: [],
    components: [],
    takes: [],
  };
  const apply = (draft: StudioDraft, ...edits: Parameters<typeof applyEdits>[1]) => {
    const outcome = applyEdits(draft, edits, context);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.draft;
  };

  it("keeps every idea whole while one of them feeds the videos", () => {
    const first = apply(
      makeDraft("Launch", ""),
      { type: "shot.add", shotId: "a", name: "Run" },
      { type: "shot.add", shotId: "b", name: "Rest" },
      {
        type: "direction.add",
        directionId: "quiet",
        name: "Quiet",
        shots: [{ shotId: "c", copy: "b", line: "Listen." }, { shotId: "d" }],
      },
    );
    expect(first.shots.map((shot) => shot.id)).toEqual(["a", "b"]);
    const used = apply(
      first,
      // A parked shot takes the same edits as any other.
      { type: "shot.update", shotId: "d", patch: { name: "Close" } },
      { type: "direction.use", directionId: "quiet" },
    );
    expect(used.shots.map((shot) => shot.name)).toEqual(["Rest", "Close"]);
    expect(used.captions.map((caption) => caption.text)).toEqual(["Listen."]);
    expect(used.directions?.map((item) => item.shots.map((shot) => shot.id))).toEqual([["a", "b"]]);

    const mixed = apply(used, {
      type: "shot.duplicate",
      shotId: "a",
      newShotId: "e",
      directionId: "quiet",
      index: 0,
    });
    expect(mixed.shots.map((shot) => shot.name)).toEqual(["Run", "Rest", "Close"]);

    const reopening = reopened(first, mixed);
    expect(reopening.shots).toBe(first.shots);
    const everywhere = [reopening.shots, ...(reopening.directions ?? []).map((d) => d.shots)]
      .flat()
      .map((shot) => shot.id);
    expect(everywhere.toSorted()).toEqual(["a", "b", "c", "d", "e"]);

    const removed = apply(mixed, { type: "direction.remove", directionId: "quiet" });
    expect(removed.shots.map((shot) => shot.id)).toEqual(["a", "b"]);
    expect(removed.directions).toEqual([]);
  });
});
