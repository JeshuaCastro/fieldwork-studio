import "~/index.css";
import { EnvironmentId, type StudioCommand } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import type { NewProject, useNewProject } from "./newProject";
import { ScheduleTask, TaskDialog } from "./ScheduleTask";

type Projects = ReturnType<typeof useNewProject>;
const setup = (campaigns: ReadonlyArray<{ id: string; clientId: string; name: string }> = []) => {
  const run = vi.fn((_: StudioCommand): Promise<{ id: string } | null> =>
    Promise.resolve({ id: "saved" }),
  );
  const create = vi.fn((_: NewProject): Promise<string | null> => Promise.resolve("made"));
  const brand = { id: "brand", name: "Strata", currency: "USD", timezone: "UTC", demo: false };
  return {
    run,
    create,
    value: {
      environmentId: EnvironmentId.make("local"),
      company: campaigns.length ? brand : undefined,
      brands: campaigns.length ? [brand] : [],
      data: { campaigns: campaigns.map((c) => ({ ...c, updatedAt: "2026-12-21T00:00:00Z" })) },
      opening: false,
      error: null,
      run,
      create,
    } as unknown as Projects,
  };
};

it("makes the first project only on submit, and once when the task has to be saved again", async () => {
  const { value, run, create } = setup();
  await using _screen = await render(<ScheduleTask projects={value} />);
  await page.getByRole("button", { name: "Schedule task" }).click();
  await page.getByRole("textbox", { name: "Task" }).fill("Book the studio");
  await page.getByLabelText("Date").fill("2099-01-05");
  await page.getByLabelText("Time").fill("14:30");
  const submit = page.getByRole("button", { name: "Schedule", exact: true });
  await expect.element(submit).toBeDisabled();
  await page.getByRole("textbox", { name: "Project name" }).fill("Spring launch");
  expect(create).not.toHaveBeenCalled();

  run.mockResolvedValueOnce(null);
  await submit.click();
  await expect.element(page.getByRole("alert")).toBeVisible();
  await submit.click();
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(create).toHaveBeenCalledTimes(1);
  expect(create.mock.calls[0]?.[0]).toMatchObject({ name: "Spring launch", brandId: null });
  expect(run).toHaveBeenCalledTimes(2);
  expect(run).toHaveBeenLastCalledWith({
    type: "plan.save",
    campaignId: "made",
    title: "Book the studio",
    kind: "other",
    dueAt: new Date("2099-01-05T14:30").toISOString(),
    done: false,
  });
});

it("refuses a time that has passed", async () => {
  const { value, run } = setup([{ id: "spring", clientId: "brand", name: "Spring" }]);
  await using _screen = await render(<ScheduleTask projects={value} />);
  await page.getByRole("button", { name: "Schedule task" }).click();
  await page.getByRole("textbox", { name: "Task" }).fill("Book the studio");
  await page.getByLabelText("Date").fill("2020-01-05");
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await expect
    .element(page.getByRole("alert"))
    .toHaveTextContent("Choose a time that has not passed.");
  expect(run).not.toHaveBeenCalled();
});

it("renames an overdue task without changing the rest, and asks before deleting it", async () => {
  const { value, run } = setup([{ id: "spring", clientId: "brand", name: "Spring" }]);
  const close = vi.fn();
  await using _screen = await render(
    <TaskDialog
      projects={value}
      open
      close={close}
      item={{
        id: "task",
        campaignId: "spring",
        campaignName: "Spring",
        threadId: null,
        title: "Shoot",
        kind: "task",
        at: "2026-01-05T14:30:20.000Z",
        status: "shoot",
        done: false,
        posterAssetId: null,
      }}
    />,
  );
  await page.getByRole("textbox", { name: "Task" }).fill("Shoot the mug");
  await page.getByRole("button", { name: "Save" }).click();
  await vi.waitFor(() => expect(close).toHaveBeenCalledTimes(1));
  expect(run).toHaveBeenLastCalledWith({
    type: "plan.save",
    campaignId: "spring",
    itemId: "task",
    title: "Shoot the mug",
    kind: "shoot",
    dueAt: "2026-01-05T14:30:20.000Z",
    done: false,
  });
  await page.getByRole("button", { name: "Delete" }).click();
  expect(run).toHaveBeenCalledTimes(1);
  await page.getByRole("button", { name: "Delete task" }).click();
  await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
  expect(run).toHaveBeenLastCalledWith({
    type: "plan.remove",
    campaignId: "spring",
    itemId: "task",
  });
});
