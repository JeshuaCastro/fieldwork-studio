import "~/index.css";
import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  type StudioCampaignView,
  type StudioConnection,
  type StudioToolEntry,
} from "@t3tools/contracts";
import { RegistryProvider } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { makeDraft, makeShot } from "@t3tools/shared/studio/draft";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { serverEnvironment } from "../../state/server";
import { ToolActivity } from "./ToolCards";
import { ToolDeck } from "./ToolDeck";

const account: StudioConnection = {
  id: "studio",
  provider: "higgsfield",
  mode: "live",
  label: "Higgsfield",
  endpoint: "https://example.invalid",
  account: null,
  payer: "Agency",
  workspaceId: null,
  workspaces: [],
  status: "connected",
  statusDetail: null,
  credits: 31,
  tools: ["outpaint_image", "delete_project"],
  capabilityRevision: "v1",
  checkedAt: null,
};
const entry: StudioToolEntry = {
  name: "outpaint_image",
  title: "Outpaint image",
  about: "",
  group: "edit",
  rank: 1,
  looks: false,
  spends: true,
  effect: "none",
  editor: null,
  accepts: ["image"],
  makes: "image",
  picks: [],
};

const campaign: StudioCampaignView = {
  id: "altitude",
  threadId: ThreadId.make("test-studio"),
  projectId: ProjectId.make("strata"),
  client: { id: "brand", name: "Strata", currency: "USD", timezone: "UTC", demo: false },
  revision: 0,
  draft: { ...makeDraft("Altitude", ""), shots: [makeShot("shot-a", "Opening", 90)] },
  view: { shotId: "shot-a", nodeId: null, task: "chat", positions: {} },
  undo: null,
  redo: null,
  assets: [
    {
      id: "ridge",
      clientId: "brand",
      kind: "image",
      name: "Ridge",
      mimeType: "image/png",
      sizeBytes: 10,
      sha256: "a",
      width: 1080,
      height: 1920,
      durationSeconds: null,
      frameRate: null,
      startTimecode: null,
      variableFrameRate: false,
      posterAssetId: null,
      hasAudio: false,
      origin: { type: "import", provider: null, detail: "" },
      sourceAssetIds: [],
      rights: { status: "unknown", note: "", expiresAt: null },
      simulated: false,
      createdAt: "2026-12-21T00:00:00Z",
    },
  ],
  characters: [],
  connections: [account],
  models: [],
  components: [],
  takes: [],
  runs: [],
  reviews: [],
  versions: [],
  releases: [],
  findings: [],
  plan: [],
  sources: [],
  imports: [],
  activity: [],
  updatedAt: "2026-12-21T00:00:00Z",
};
const testSession = (change: Partial<StudioCampaignView> = {}) => ({
  environmentId: EnvironmentId.make("local"),
  campaign: { ...campaign, ...change },
  busy: false,
  error: null,
  edit: vi.fn().mockResolvedValue(null),
  run: vi.fn().mockResolvedValue({ id: "call" }),
  upload: vi.fn().mockResolvedValue(null),
  price: vi.fn(),
  write: vi.fn(),
});

const answered = (campaignId: string) => {
  const ask = { campaignId, accountId: account.id };
  const capabilityRevision = "v1";
  const environmentId = EnvironmentId.make("local");
  const said = { message: "", campaignId, revision: null, id: null, url: null, handled: true };
  return [
    [
      serverEnvironment.studioLook({
        environmentId,
        input: { type: "tool.catalog", ...ask, capabilityRevision },
      }),
      AsyncResult.success({
        ...said,
        catalog: {
          tools: [
            entry,
            { ...entry, name: "delete_project", title: "Delete project", accepts: [] },
          ],
          elsewhere: 0,
          takesFiles: true,
        },
      }),
    ],
    [
      serverEnvironment.studioLook({
        environmentId,
        input: { type: "tool.describe", ...ask, tool: entry.name, capabilityRevision },
      }),
      AsyncResult.success({
        ...said,
        spec: {
          name: entry.name,
          description: "",
          readOnly: false,
          inputSchema: {
            type: "object",
            required: ["image_id", "prompt"],
            properties: {
              image_id: { type: "string" },
              prompt: { type: "string" },
              aspect_ratio: { type: "string", enum: ["1:1", "16:9"] },
            },
          },
        },
      }),
    ],
  ] as const;
};

it("fills in a tool with pictures and chips, and sends only what was approved", async () => {
  const session = testSession({ id: "fill" });
  const review = { spends: true, effect: "none", sends: ["ridge"] };
  session.price
    .mockResolvedValueOnce({
      id: "r1",
      toolReview: { ...review, estimate: null, priceNeedsFiles: true },
    })
    .mockResolvedValueOnce({
      id: "r2",
      toolReview: { ...review, sends: [], estimate: 4, priceNeedsFiles: false },
    });
  await using screen = await render(
    <RegistryProvider initialValues={answered("fill")}>
      <ToolDeck session={session} />
    </RegistryProvider>,
  );
  await screen.getByRole("button", { name: "Outpaint image" }).click();
  await expect.element(page.getByRole("button", { name: /^Add image/ })).toBeDisabled();
  await page.getByRole("button", { name: "Image", exact: true }).click();
  await page.getByRole("button", { name: "Ridge" }).click();
  await page.getByRole("button", { name: "Aspect ratio" }).click();
  await page.getByRole("button", { name: "16:9" }).click();
  await page.getByRole("button", { name: /^Goes to/ }).click();
  await page.getByRole("menuitem", { name: "Opening" }).click();
  await page.getByRole("textbox", { name: "Prompt" }).fill("More sky");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  // The first answer has no price, and says what getting one would send.
  await expect.element(page.getByText("Unknown cost")).toBeVisible();
  await page.getByRole("button", { name: "Send files and get a price" }).click();
  await expect.element(page.getByText("4", { exact: true })).toBeVisible();
  expect(session.price).toHaveBeenLastCalledWith({
    type: "tool.review",
    campaignId: "fill",
    accountId: account.id,
    tool: entry.name,
    args: { image_id: "fieldwork:asset:ridge", prompt: "More sky", aspect_ratio: "16:9" },
    shotId: "shot-a",
    nodeId: "shot-a-image",
    sendFiles: true,
  });
  expect(session.run).not.toHaveBeenCalled();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  expect(session.run).toHaveBeenCalledExactlyOnceWith({
    type: "tool.confirm",
    campaignId: "fill",
    reviewId: "r2",
  });
});

it("runs an agent's idea only when told to, and says what happened to a lost one", async () => {
  const session = testSession({
    id: "cards",
    toolProposals: [
      {
        id: "idea",
        accountId: account.id,
        account: account.label,
        tool: entry.name,
        args: { image_id: "fieldwork:asset:ridge", prompt: "Wider ridge" },
      },
    ],
    toolCalls: [
      {
        id: "lost",
        accountId: account.id,
        provider: "higgsfield",
        tool: entry.name,
        title: entry.title,
        args: {},
        at: "2026-12-21T00:00:00Z",
        state: "uncertain",
        shotId: null,
        nodeId: null,
        jobIds: [],
        estimate: 4,
        charged: null,
        detail: "The connection dropped.",
        text: "",
        facts: [],
        links: [],
        assetIds: [],
      },
    ],
  });
  session.price.mockResolvedValue({
    id: "r1",
    toolReview: {
      spends: true,
      effect: "none",
      sends: [],
      estimate: 4,
      priceNeedsFiles: false,
    },
  });
  await using screen = await render(<ToolActivity session={session} results={1} />);
  await expect.element(screen.getByText("The connection dropped.")).toBeVisible();
  await screen.getByRole("button", { name: "It never ran" }).click();
  expect(session.run).toHaveBeenLastCalledWith({
    type: "tool.settle",
    campaignId: "cards",
    callId: "lost",
  });
  await screen.getByRole("button", { name: "Create" }).click();
  await expect.element(screen.getByText("4", { exact: true })).toBeVisible();
  expect(session.run).toHaveBeenCalledTimes(1);
  await screen.getByRole("button", { name: "Create" }).click();
  expect(session.run).toHaveBeenLastCalledWith({
    type: "tool.confirm",
    campaignId: "cards",
    reviewId: "r1",
  });
});
