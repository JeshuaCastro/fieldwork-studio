import "~/index.css";
import {
  EnvironmentId,
  ThreadId,
  type StudioAsset,
  type StudioCampaignView,
  type StudioCharacter,
} from "@t3tools/contracts";
import { makeDraft } from "@t3tools/shared/studio/draft";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ProfileEditor } from "./ProfileEditor";

const at = "2026-12-21T00:00:00Z";
const picture = (id: string): StudioAsset => ({
  id,
  clientId: "brand",
  kind: "image",
  name: id,
  mimeType: "image/png",
  sizeBytes: 1,
  sha256: id,
  width: 800,
  height: 800,
  durationSeconds: null,
  frameRate: null,
  hasAudio: false,
  startTimecode: null,
  variableFrameRate: false,
  posterAssetId: null,
  origin: { type: "import", detail: "", provider: null },
  simulated: false,
  rights: { status: "unknown", note: "", expiresAt: null },
  createdAt: at,
});
const serum: StudioCharacter = {
  id: "serum",
  clientId: "brand",
  name: "Serum",
  kind: "product",
  description: "",
  references: [],
  primaryAssetId: null,
  rights: { status: "unknown", note: "", expiresAt: null },
  updatedAt: at,
};
const setup = (characters: StudioCampaignView["characters"]) => ({
  session: {
    environmentId: EnvironmentId.make("local"),
    campaign: {
      id: "campaign",
      threadId: ThreadId.make("thread"),
      projectId: null,
      client: { id: "brand", name: "Strata", currency: "USD", timezone: "UTC", demo: false },
      revision: 0,
      draft: makeDraft("Launch", ""),
      view: { shotId: null, nodeId: null, task: "chat" as const, positions: {} },
      undo: null,
      redo: null,
      assets: ["face", "outfit", "idea"].map(picture),
      characters,
      connections: [],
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
      updatedAt: at,
    } satisfies StudioCampaignView,
    busy: false,
    error: null,
    edit: vi.fn(),
    price: vi.fn(),
    write: vi.fn(),
    run: vi.fn().mockResolvedValue({ id: "saved" }),
    upload: vi.fn(),
  },
  onSaved: vi.fn(),
  onCancel: vi.fn(),
});

it("saves a new person with only a name and uploaded photos", async () => {
  const props = setup([]);
  props.session.upload.mockImplementation((file: File) => Promise.resolve({ id: file.name }));
  await using screen = await render(<ProfileEditor {...props} kind="character" />);
  await screen.getByRole("textbox", { name: "Name" }).fill("Maya");
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, [
    new File(["a"], "face", { type: "image/png" }),
    new File(["b"], "outfit", { type: "image/png" }),
  ]);
  await screen.getByRole("button", { name: "Make outfit the main picture" }).click();
  await screen.getByRole("button", { name: "Save" }).click();
  await vi.waitFor(() => expect(props.onSaved).toHaveBeenCalledWith("saved"));
  const [saved] = props.session.run.mock.calls[0]!;
  expect(saved).toMatchObject({
    type: "character.save",
    name: "Maya",
    primaryAssetId: "outfit",
    references: [{ assetId: "outfit" }, { assetId: "face" }],
    rights: { status: "unknown" },
  });
  expect(saved).not.toHaveProperty("profile");
});

it("edits one detail and keeps everything else on record", async () => {
  const maya: StudioCharacter = {
    ...serum,
    id: "maya",
    name: "Maya",
    kind: "actor",
    references: [
      { assetId: "face", role: "Pose", approval: "approved" },
      { assetId: "idea", role: "Reference", approval: "pending" },
    ],
    primaryAssetId: "face",
    rights: { status: "cleared", note: "Release 24", expiresAt: "2027-03-01T08:00:00.000Z" },
    profile: { accent: "Glasgow", pace: "slow", terms: "No paid ads" },
  };
  const props = setup([serum, maya]);
  await using screen = await render(<ProfileEditor {...props} kind="actor" record={maya} />);
  await screen.getByRole("textbox", { name: "Wardrobe" }).fill("Big knits");
  await page.getByRole("button", { name: "Serum", exact: true }).click();
  await screen.getByRole("button", { name: "Save" }).click();
  expect(props.session.run).toHaveBeenCalledWith({
    type: "character.save",
    campaignId: "campaign",
    characterId: "maya",
    name: "Maya",
    kind: "actor",
    description: "",
    references: maya.references,
    primaryAssetId: "face",
    rights: maya.rights,
    profile: { ...maya.profile, wardrobe: "Big knits", approvedProductIds: ["serum"] },
  });
});
