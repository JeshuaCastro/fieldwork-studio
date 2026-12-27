import "~/index.css";
import { EnvironmentId, type StudioConnection, type StudioModel } from "@t3tools/contracts";
import { RegistryProvider } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { serverEnvironment } from "../../state/server";
import { GenerationOptions, GenerationPrice } from "./GenerationOptions";

const account: StudioConnection = {
  id: "studio",
  provider: "higgsfield",
  mode: "live",
  label: "Higgsfield",
  endpoint: "https://example.invalid",
  account: null,
  payer: "Personal",
  workspaceId: null,
  workspaces: [],
  status: "connected",
  statusDetail: null,
  credits: 150,
  tools: ["estimate_video_cost"],
  capabilityRevision: "v1",
  checkedAt: null,
};
const model: StudioModel = {
  connectionId: account.id,
  task: "video",
  id: "test",
  name: "Test model",
  hint: "",
  maxReferences: 1,
  startFrame: true,
  endFrame: false,
  fromCredits: null,
  capabilityRevision: "v1",
  params: [
    {
      id: "duration",
      label: "Duration",
      kind: "choice",
      default: 5,
      choices: [
        { value: 5, label: "5s" },
        { value: 10, label: "10s" },
      ],
    },
    { id: "sound", label: "Sound", kind: "toggle", default: true, choices: [] },
  ],
};
const params = { duration: 5, sound: true };

it("changes the model settings without creating a project", async () => {
  const save = vi.fn(),
    openProject = vi.fn();
  await using screen = await render(
    <GenerationOptions model={model} params={params} save={save} openProject={openProject} />,
  );
  await screen.getByRole("button", { name: "Customize" }).click();
  await screen.getByRole("radio", { name: "10s" }).click();
  expect(save).toHaveBeenCalledWith({ duration: 10, sound: true });
  await screen.getByRole("tab", { name: "Sound" }).click();
  await screen.getByRole("radio", { name: "Off" }).click();
  expect(save).toHaveBeenCalledWith({ duration: 5, sound: false });
  expect(openProject).not.toHaveBeenCalled();
});

it("shows a price for the current settings across all shots and the live balance", async () => {
  const environmentId = EnvironmentId.make("local");
  const query = serverEnvironment.studioLook({
    environmentId,
    input: {
      type: "connection.estimate",
      connectionId: model.connectionId,
      modelId: model.id,
      params,
    },
  });
  const result = AsyncResult.success({
    message: "",
    id: null,
    preview: null,
    handled: true,
    url: null,
    revision: null,
    campaignId: null,
    estimate: { type: "estimate", credits: 9, source: "fixture", guessed: false },
  });
  await using screen = await render(
    <RegistryProvider initialValues={[[query, result]]}>
      <GenerationPrice
        environmentId={environmentId}
        model={model}
        account={account}
        params={params}
        count={3}
        references={false}
      />
    </RegistryProvider>,
  );
  await expect.element(screen.getByText("≈ 27 credits")).toBeVisible();
  await expect.element(screen.getByText("150 credits left")).toBeVisible();
});

it("opens on the setting that was pressed and takes a typed length", async () => {
  const save = vi.fn();
  const edited: StudioModel = {
    ...model,
    name: '{"display_name":"Muse Video"}',
    params: [
      {
        id: "mode",
        label: "Mode",
        kind: "choice",
        default: "generate",
        choices: ["generate", "video_edit", "video_extend"].map((value) => ({
          value,
          label: value,
        })),
      },
      {
        id: "duration",
        label: "Length",
        kind: "number",
        default: 5,
        min: 4,
        max: 30,
        step: 1,
        choices: [],
      },
    ],
  };
  await using screen = await render(
    <GenerationOptions
      model={edited}
      params={{ mode: "generate", duration: 5 }}
      save={save}
      openProject={vi.fn()}
    />,
  );
  await screen.getByText("5s").click();
  await expect
    .element(screen.getByRole("dialog", { name: "Settings for Muse Video" }))
    .toBeVisible();
  // Pressing the length lands on the lengths, where every one the model takes is a row.
  await expect.element(screen.getByRole("radio", { name: /^5s/u })).toBeChecked();
  await screen.getByRole("radio", { name: "10s" }).click();
  expect(save).toHaveBeenLastCalledWith({ mode: "generate", duration: 10 });
  const typed = screen.getByRole("textbox", { name: "Type a value for Length" });
  await typed.fill("31");
  await expect.element(screen.getByText("Outside this model’s range")).toBeVisible();
  await typed.fill("17");
  await userEvent.keyboard("{Enter}");
  expect(save).toHaveBeenLastCalledWith({ mode: "generate", duration: 17 });
  await screen.getByRole("tab", { name: "Mode" }).click();
  await screen.getByRole("radio", { name: "Edit video" }).click();
  expect(save).toHaveBeenLastCalledWith({ mode: "video_edit", duration: 5 });
});
