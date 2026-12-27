import "~/index.css";
import { EnvironmentId, type StudioCommand, type StudioWorkflowSummary } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import type { useNewProject, WorkflowProject } from "./newProject";
import { WorkflowGallery } from "./WorkflowGallery";

type Projects = ReturnType<typeof useNewProject>;
const saved: StudioWorkflowSummary = {
  id: "kitchen-v2",
  clientId: "brand",
  name: "Kitchen demo",
  number: 2,
  campaignName: "Spring",
  createdAt: "2026-12-21T00:00:00Z",
  posterAssetId: null,
  ready: true,
  steps: [
    { id: "image", kind: "image", name: "Still", done: true },
    { id: "video", kind: "video", name: "Clip", done: false },
  ],
  inputs: [
    { key: "0.prompt", label: "Product", kind: "text", value: "The blue mug", assetId: null },
    { key: "1.prompt", label: "Action", kind: "text", value: "She pours", assetId: null },
  ],
};
const projects = (workflows: ReadonlyArray<StudioWorkflowSummary>) => {
  const run = vi.fn((_: StudioCommand) => Promise.resolve({ id: "made" }));
  const startWith = vi.fn(async (input: WorkflowProject) => {
    const id = input.campaignId ?? "campaign";
    return (await input.work(id, new Map())) ? id : null;
  });
  return {
    run,
    startWith,
    value: {
      environmentId: EnvironmentId.make("local"),
      brands: [{ id: "brand", name: "Strata", currency: "USD", timezone: "UTC", demo: false }],
      data: {
        workflows,
        campaigns: [],
        connections: [],
        clients: [],
        priorities: [],
        schedule: [],
        renderer: { available: true, detail: "" },
      },
      opening: false,
      error: null,
      preferred: undefined,
      run,
      startWith,
    } as unknown as Projects,
  };
};

it("starts a saved workflow with only what was changed", async () => {
  const { value, run } = projects([saved]);
  await using _screen = await render(<WorkflowGallery projects={value} />);
  await page.getByRole("button", { name: "Workflows" }).click();
  await page.getByRole("button", { name: /Kitchen demo/u }).click();
  await page.getByRole("button", { name: "Back to workflows" }).click();
  await page.getByRole("button", { name: /Kitchen demo/u }).click();
  await page.getByRole("textbox", { name: "Product" }).fill("The green mug");
  await page.getByRole("button", { name: "Create project" }).click();
  await expect.poll(() => run.mock.calls.length).toBe(1);
  expect(run).toHaveBeenCalledWith({
    type: "workflow.use",
    campaignId: "campaign",
    workflowId: "kitchen-v2",
    values: [{ key: "0.prompt", value: "The green mug" }],
  });
});

it("keeps Studio clear until a creator saves a workflow", async () => {
  const { value } = projects([]);
  await using _screen = await render(<WorkflowGallery projects={value} />);
  expect(page.getByRole("button").elements()).toHaveLength(0);
});
