import type { StudioCampaignView, StudioEdit, StudioModel } from "@t3tools/contracts";
import { applyEdits, makeDraft } from "@t3tools/shared/studio/draft";
import { expect, it } from "vite-plus/test";
import { currentStep, unusedStep, variationsOf, varyStep } from "./openings";

const model = {
  id: "model",
  connectionId: "account",
  name: "Model",
  task: "video",
  params: [],
  maxReferences: 2,
  startFrame: true,
  endFrame: true,
} as unknown as StudioModel;
const context = {
  assets: ["first", "last", "shoe"].map((id) => ({ id, kind: "image", name: id })),
  characters: [],
  components: [],
  models: [model],
  takes: [],
} as unknown as Pick<
  StudioCampaignView,
  "assets" | "characters" | "components" | "models" | "takes"
>;
const viewOf = (draft: StudioCampaignView["draft"]) =>
  ({ ...context, runs: [], draft }) as unknown as StudioCampaignView;
const change = (c: StudioCampaignView, ...edits: StudioEdit[]) => {
  const outcome = applyEdits(c.draft, edits, context);
  if (!outcome.ok) throw new Error(outcome.message);
  return viewOf(outcome.draft);
};
const at = (c: StudioCampaignView, nodeId: string) => {
  const shot = c.draft.shots.find((s) => s.nodes.some((n) => n.id === nodeId));
  const step = shot?.nodes.find((n) => n.id === nodeId);
  const variations = shot && step && variationsOf(c, shot, step);
  if (!shot || !step || !variations) throw new Error("No variations");
  const { active, steps, use } = variations;
  return { shot, step, use, active: active?.id ?? null, ids: steps.map((n) => n.id) };
};
const start = () =>
  change(
    viewOf(makeDraft("Launch", "")),
    { type: "shot.add", shotId: "zero", name: "Zero" },
    { type: "shot.add", shotId: "one", name: "One" },
  );
const on = { shotId: "one", nodeId: "one-video" };
const asset = (assetId: string) => ({ type: "asset" as const, assetId });

it("copies unsaved words and everything live in any shot, and the original stays in use", () => {
  let c = change(
    start(),
    { type: "node.model", ...on, connectionId: "account", modelId: "model" },
    {
      type: "node.update",
      ...on,
      patch: { prompt: "She runs", fields: { lookLight: "golden", line: "Go" } },
    },
    { type: "node.input", ...on, port: "startFrame", inputs: [asset("first")] },
    { type: "node.input", ...on, port: "endFrame", inputs: [asset("last")] },
    { type: "node.input", ...on, port: "references", inputs: [asset("shoe")] },
  );
  const { shot, step } = at(c, "one-video");
  c = change(c, ...varyStep(c, shot, step, "She walks", "two", "Variation 2"));
  expect(at(c, "two")).toMatchObject({ active: "one-video", ids: ["one-video", "two"] });
  expect(at(c, "two").step).toEqual({
    ...step,
    id: "two",
    name: "Variation 2",
    prompt: "She walks",
  });
  expect(at(c, "one-video").step).toEqual(step);

  // A batch plays through one of its versions, which still counts as the step it came from.
  c = change(
    c,
    {
      type: "round.add",
      roundId: "round",
      shotId: "one",
      nodeId: "two",
      name: "Batch 1",
      variable: "action",
      versions: [{ nodeId: "made", value: "Slower" }],
    },
    { type: "shot.update", shotId: "one", patch: { outputNodeId: "made" } },
  );
  const now = at(c, "one-video");
  expect(now.active).toBe("two");
  expect(currentStep(c, now.shot, "video")?.id).toBe("two");
  expect(unusedStep(c, now.shot, "two")).toBe(false);
  if (!now.use) throw new Error("Nothing to use it for");
  c = change(c, now.use(now.step));
  expect(at(c, "two").active).toBe("one-video");
});

it("leaves out a model and a file that are gone", () => {
  const c = change(start(), { type: "node.update", ...on, patch: { prompt: "She runs" } });
  const { shot, step } = at(c, "one-video");
  const from = { ...step, connectionId: "gone", modelId: "gone", startFrame: asset("gone") };
  const next = change(c, ...varyStep(c, shot, from, "She runs", "two", "Variation 2"));
  expect(at(next, "two").step).toMatchObject({ modelId: null, startFrame: null });
});

it("uses a picture where its shot uses pictures", () => {
  const still = { shotId: "one", nodeId: "one-image" };
  let c = change(start(), { type: "node.update", ...still, patch: { prompt: "A shoe" } });
  const { shot, step } = at(c, "one-image");
  c = change(c, ...varyStep(c, shot, step, "Two shoes", "two", "Variation 2"));

  // The clip starts from the picture, so the clip keeps playing and starts from the other one.
  let now = at(c, "two");
  expect(now.active).toBe("one-image");
  if (!now.use) throw new Error("Nothing to use it for");
  const switched = change(c, now.use(now.step));
  expect(at(switched, "two").active).toBe("two");
  expect(at(switched, "two").shot.outputNodeId).toBe("one-video");

  // An image project has a clip nobody touched, so the picture becomes the shot.
  c = change(c, { type: "node.input", ...on, port: "startFrame", inputs: [] });
  now = at(c, "two");
  expect(now.active).toBeNull();
  if (!now.use) throw new Error("Nothing to use it for");
  expect(at(change(c, now.use(now.step)), "two").shot.outputNodeId).toBe("two");

  // A clip written on its own is not replaced by a picture beside it.
  c = change(c, { type: "node.update", ...on, patch: { prompt: "She runs" } });
  expect(at(c, "two").use).toBeNull();
});
