import "~/index.css";
import {
  EnvironmentId,
  type StudioAsset,
  type StudioCampaignView,
  type StudioCommand,
  type StudioRevisionPlan,
  type StudioVersion,
} from "@t3tools/contracts";
import { makeDraft } from "@t3tools/shared/studio/draft";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import stylesheet from "~/index.css?inline";
import { StudioCut } from "./StudioCut";
import StudioEditor from "./StudioEditor";
import type { Session } from "./useStudio";

const at = "2026-12-20T10:00:00.000Z";
const file = (id: string): StudioAsset => ({
  id,
  clientId: "brand",
  kind: "video",
  name: id,
  mimeType: "video/mp4",
  sha256: `sha-${id}`,
  sizeBytes: 1,
  width: 1080,
  height: 1920,
  durationSeconds: 3,
  hasAudio: false,
  frameRate: "30/1",
  startTimecode: null,
  variableFrameRate: false,
  origin: { type: "import", detail: "", provider: null },
  rights: { status: "cleared", expiresAt: null, note: "Ours" },
  simulated: false,
  posterAssetId: null,
  createdAt: at,
});
const draft = makeDraft("Launch", "");
const video = (id: string, market: string): StudioVersion => ({
  id,
  campaignId: "launch",
  number: 1,
  name: `${market} ${id}`,
  parentId: null,
  createdAt: at,
  createdBy: "person",
  clips: [
    {
      shotId: "end",
      name: "End card",
      assetId: "card",
      takeId: "take",
      sha256: "sha-card",
      sourceInFrame: 0,
      durationFrames: 90,
    },
  ],
  durationFrames: 90,
  format: draft.format,
  changes: [],
  test: null,
  renderAssetId: id,
  renderStatus: "ready",
  renderDetail: null,
  masterAssetId: null,
  shotMapping: "exact",
  approval: "approved",
  market,
  captions: [],
  exports: [],
});
const campaign: StudioCampaignView = {
  id: "launch",
  threadId: null,
  projectId: null,
  client: { id: "brand", name: "Atlas", currency: "USD", timezone: "UTC", demo: false },
  revision: 0,
  draft,
  view: { shotId: null, nodeId: null, task: "chat", positions: {} },
  undo: null,
  redo: null,
  assets: ["uk1", "uk2", "de1", "card"].map(file),
  characters: [],
  connections: [],
  models: [],
  components: [
    {
      id: "title-card",
      name: "Title card",
      description: "",
      version: "1",
      path: "",
      error: null,
      fields: [
        { id: "headline", label: "Headline", kind: "text", choices: [], default: "" },
        { id: "color", label: "Text", kind: "color", choices: [], default: "#ffffff" },
      ],
    },
  ],
  takes: [
    {
      id: "take",
      campaignId: "launch",
      shotId: "end",
      nodeId: "card",
      runId: null,
      assetIds: ["card"],
      snapshot: null,
      component: { id: "title-card", version: "1", fields: { headline: "Wishlist now" } },
      approval: "none",
      simulated: false,
      createdAt: at,
    },
  ],
  runs: [],
  reviews: [],
  versions: [video("de1", "DE"), video("uk1", "UK"), video("uk2", "UK")],
  releases: [],
  findings: [],
  plan: [],
  sources: [],
  imports: [],
  activity: [],
  updatedAt: at,
  clientReviews: [
    {
      id: "review",
      title: "Launch",
      canApprove: true,
      createdAt: at,
      link: { id: "link", expiresAt: "2099-01-01T00:00:00.000Z", closedAt: null, openedAt: at },
      items: ["uk1", "uk2", "de1"].map((id) => ({
        id: `item-${id}`,
        versionId: id,
        name: id,
        assetId: id,
        sha256: `sha-${id}`,
        width: 1080,
        height: 1920,
        caption: "Out now",
        landingUrl: "",
        previousItemId: null,
        changes: [],
        addedAt: at,
        withdrawnAt: null,
      })),
      notes: [
        {
          id: "note",
          itemId: "item-uk2",
          person: { name: "Dana", browserId: "b" },
          atSeconds: 2,
          text: "Say play the demo here",
          at,
          state: "open",
          reply: "",
        },
      ],
      decisions: ["uk2", "de1"].map((id) => ({
        id: `decision-${id}`,
        itemId: `item-${id}`,
        person: { name: "Dana", browserId: "b" },
        decision: "approved",
        at,
      })),
    },
  ],
};
const plan: StudioRevisionPlan = {
  videos: ["uk1", "uk2"].map((versionId) => ({
    versionId,
    changes: [{ shotId: "end", field: "text", from: "Wishlist now", to: "Play the demo" }],
    live: versionId === "uk1",
    clientApproved: versionId === "uk2",
  })),
  unchanged: [],
  kept: 1,
  keptApprovals: 1,
  layouts: [{ key: "a", name: "End card", width: 1080, height: 1920, assetId: "card" }],
  checks: [{ place: "speech", names: ["Opening"], text: "Wishlist now" }],
  problems: [],
};
const sessionWith = (answer: (command: StudioCommand) => object) => {
  const run = vi.fn(async (command: StudioCommand) => ({
    message: "",
    campaignId: "launch",
    id: null,
    revision: 1,
    handled: true,
    url: null,
    preview: null,
    ...answer(command),
  }));
  const session: Session = {
    environmentId: EnvironmentId.make("local"),
    campaign,
    busy: false,
    error: null,
    run,
    edit: vi.fn(),
    upload: vi.fn(),
    price: vi.fn(),
    write: vi.fn(),
  };
  return { session, run };
};

it("checks video tools only on request and explains a missing native renderer", async () => {
  const { session, run } = sessionWith(() => ({
    videoTools: { video: true, speech: "ready", zip: true, blender: false, motion: true },
  }));
  await using screen = await render(
    <div className="flex flex-col" style={{ width: 790, height: 690 }}>
      <style>{stylesheet}</style>
      <StudioEditor session={session} reference="empty-transfer" openVideo={vi.fn()} />
    </div>,
  );
  expect(run).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Check video tools" }).click();
  await expect.element(screen.getByText(/Install Blender 4.4/)).toBeVisible();
  expect(run.mock.calls[0]?.[0]).toEqual({ type: "footage.check", campaignId: campaign.id });
  await screen.getByRole("button", { name: "Dismiss", exact: true }).click();
  await expect.element(screen.getByRole("button", { name: "Check video tools" })).toBeVisible();
});

it("opens a single editor package as its own timeline without appending or saving over an edit", async () => {
  const { session, run } = sessionWith(() => ({}));
  const openEdit = vi.fn();
  const openVideo = vi.fn();
  const importEdit = vi.fn(async (_file: File) => ({
    id: "reopened",
    campaignId: "launch",
    revision: 1,
    handled: true,
    url: null,
    preview: null,
    message: "",
  }));
  await using screen = await render(
    <div className="flex flex-col" style={{ width: 790, height: 630 }}>
      <style>{stylesheet}</style>
      <StudioEditor
        session={{ ...session, importEdit }}
        reference="first-cut"
        openVideo={openVideo}
        openEdit={openEdit}
      />
    </div>,
  );
  const input = document.querySelector<HTMLInputElement>(
    '[data-studio-editor] input[type="file"][multiple]',
  )!;
  const zip = new File(["x"], "Editor.zip", { type: "application/zip" });
  await userEvent.upload(input, [zip, new File(["b"], "movie.mp4", { type: "video/mp4" })]);
  await expect.element(screen.getByText(/Import one Editor.zip/)).toBeVisible();
  expect(importEdit).not.toHaveBeenCalled();
  await userEvent.upload(input, zip);
  await vi.waitFor(() => expect(openEdit).toHaveBeenCalledWith("reopened"));
  expect(importEdit).toHaveBeenCalledTimes(1);
  expect(openVideo).not.toHaveBeenCalled();
  expect(session.upload).not.toHaveBeenCalled();
  expect(run).not.toHaveBeenCalled();
});

it("seeks and splits at the visible frame in a narrow timeline even with long source names", async () => {
  const { session, run } = sessionWith(() => ({ id: "edited" }));
  const original = video("narrow", "US");
  const clips = Array.from({ length: 5 }, (_, i) => ({
    ...original.clips[0]!,
    shotId: "view-" + i,
    name: "Close view of the product and details " + (i + 1),
  }));
  const cut = { ...original, clips, durationFrames: 450 };
  const local = { ...session, campaign: { ...campaign, versions: [cut] } };
  const opened = vi.fn();
  await using screen = await render(
    <div className="flex flex-col" style={{ width: 610, height: 620 }}>
      <style>{stylesheet}</style>
      <StudioEditor session={local} reference="narrow" openVideo={opened} />
    </div>,
  );
  const third = screen.getByRole("button", { name: /Close view of the product and details 3/ });
  await third.click();
  await screen.getByRole("button", { name: "Split at playhead (S)" }).click();
  await screen.getByRole("button", { name: "Save cut" }).click();
  await vi.waitFor(() => expect(opened).toHaveBeenCalledWith("edited"));
  const command = run.mock.calls.at(-1)?.[0];
  if (command?.type !== "version.assemble") throw new Error("No cut saved");
  const ranges = command.timeline.clips;
  expect(ranges).toHaveLength(6);
  expect(Math.abs(ranges[2]!.durationFrames - 45)).toBeLessThanOrEqual(2);
  expect(ranges[3]?.sourceInFrame).toEqual(ranges[2]?.durationFrames);
  expect(ranges[3]?.name).toEqual(clips[2]?.name);
  expect(command.timeline.parentVersionId).toBe("narrow");
  expect(command.render).toBe(false);
});

it("preserves a product price and styling when replacing its headline through an empty field", async () => {
  const { session, run } = sessionWith(() => ({ id: "edited" }));
  const original = video("label", "US");
  const overlay = {
    text: "Insulated",
    detail: "$48.00",
    position: "lower",
    style: "label",
    color: "#FFD700",
  } as const;
  const cut = { ...original, clips: original.clips.map((clip) => ({ ...clip, overlay })) };
  const local = { ...session, campaign: { ...campaign, versions: [cut] } };
  await using screen = await render(
    <div className="flex flex-col" style={{ width: 810, height: 690 }}>
      <style>{stylesheet}</style>
      <StudioEditor session={local} reference="label" openVideo={vi.fn()} />
    </div>,
  );
  await screen.getByRole("button", { name: "Text", exact: true }).click();
  const headline = screen.getByRole("textbox", { name: "On-screen text" });
  await headline.fill("");
  await headline.fill("Éclat · 夜のバッグ");
  await screen.getByRole("button", { name: "Save cut" }).click();
  await vi.waitFor(() => expect(run).toHaveBeenCalled());
  const command = run.mock.calls.at(-1)?.[0];
  if (command?.type !== "version.assemble") throw new Error("No cut saved");
  expect(command.timeline.clips[0]?.overlay).toEqual({ ...overlay, text: "Éclat · 夜のバッグ" });
});

it("previews one market's new words and makes them only after the leftovers are checked", async () => {
  const { session, run } = sessionWith(() => ({ plan }));
  await using screen = await render(
    <StudioCut session={session} initialRef={null} openShot={vi.fn()} openBoard={vi.fn()} />,
  );
  await expect.element(page.getByText("Dana approved this")).toBeVisible();
  await screen.getByRole("button", { name: "Change words" }).click();
  const words = page.getByRole("textbox", { name: "End card · 2" });
  await expect.element(words).toHaveValue("Wishlist now");
  await words.fill("Play the demo");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect.element(page.getByText("2 changed, 1 untouched")).toBeVisible();
  const make = page.getByRole("button", { name: "Make 2 videos" });
  await expect.element(make).toBeDisabled();
  await page.getByRole("checkbox", { name: "I checked these" }).click();
  await make.click();
  const request = {
    type: "version.revise",
    campaignId: "launch",
    versionIds: ["uk1", "uk2"],
    words: [{ place: "screen", from: "Wishlist now", to: "Play the demo" }],
    replace: true,
  };
  expect(run.mock.calls.map(([command]) => command)).toEqual([
    { ...request, stage: "draw", acceptChecks: false },
    { ...request, stage: "make", acceptChecks: true },
  ]);
});

it("says when the client has not approved these exact words, and records posting anyway", async () => {
  const { session, run } = sessionWith(() => ({ id: "release" }));
  await using screen = await render(
    <StudioCut session={session} initialRef={null} openShot={vi.fn()} openBoard={vi.fn()} />,
  );
  await screen.getByRole("button", { name: "Post or schedule", exact: true }).click();
  await page.getByRole("textbox", { name: "Account" }).fill("atlas");
  const caption = page.getByRole("textbox", { name: "Caption" });
  await caption.fill("Out now");
  await expect.element(page.getByText("Dana approved this")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
  await caption.fill("Out today");
  await page.getByRole("button", { name: "Continue anyway" }).click();
  await vi.waitFor(() =>
    expect(run).toHaveBeenCalledWith({
      type: "release.approve",
      campaignId: "launch",
      releaseId: "release",
      withoutClient: true,
    }),
  );
});
