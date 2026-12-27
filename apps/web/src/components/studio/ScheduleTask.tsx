import { FieldMark } from "../FieldworkDetails";
import { DayPage } from "./TodayParts";
import { Activity } from "./StudioLoading";
import type { StudioOverview, StudioPlanItem } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { toastManager } from "../ui/toast";
import { Choice } from "./Choice";
import type { useNewProject } from "./newProject";
import { useOpenProject } from "./openStudio";
import { asTime } from "./studioTime";

type Projects = ReturnType<typeof useNewProject>;
type Item = StudioOverview["schedule"][number];

const NEW = "new";
const KINDS: ReadonlyArray<StudioPlanItem["kind"]> = [
  "shoot",
  "edit",
  "review",
  "post",
  "measure",
  "other",
];
const two = (value: number) => String(value).padStart(2, "0");
const dateOf = (at: Date) => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
const timeOf = (at: Date) => `${two(at.getHours())}:${two(at.getMinutes())}`;
const nextHour = () => {
  const at = new Date();
  at.setHours(at.getHours() + 1, 0, 0, 0);
  return at;
};

/** The next hour today, or the morning of another day. */
const startOn = (day: string | undefined) => {
  const next = nextHour();
  return day && day !== dateOf(next) ? new Date(day + "T09:00") : next;
};

/** The saved task as a command, so a change to one detail keeps the rest. */
export const saveTask = (item: Item, patch: { title?: string; dueAt?: string; done?: boolean }) =>
  ({
    type: "plan.save",
    campaignId: item.campaignId,
    itemId: item.id,
    title: item.title,
    kind: KINDS.find((kind) => kind === item.status) ?? "other",
    dueAt: item.at,
    done: item.done,
    ...patch,
  }) as const;

function TaskForm({
  projects,
  item,
  day,
  saving,
  setSaving,
  close,
}: {
  projects: Projects;
  item: Item | undefined;
  day: string | undefined;
  saving: boolean;
  setSaving: (saving: boolean) => void;
  close: () => void;
}) {
  const gt = useGT();
  const { company, data, brands, environmentId } = projects;
  const open = useOpenProject(environmentId);
  const own = (data?.campaigns ?? [])
    .filter((c) => brands.some((b) => b.id === c.clientId))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [start] = useState(() => (item ? new Date(item.at) : startOn(day)));
  const [project, setProject] = useState(item?.campaignId ?? own[0]?.id ?? NEW);
  const [name, setName] = useState("");
  const [title, setTitle] = useState(item?.title ?? "");
  const [date, setDate] = useState(() => dateOf(start));
  const [time, setTime] = useState(() => timeOf(start));
  const [past, setPast] = useState(false);
  const [failed, setFailed] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const creating = !item && project === NEW;
  const ready = title.trim() && date && time && (!creating || name.trim());

  const attempt = async (work: () => Promise<boolean>) => {
    if (saving) return;
    setFailed(false);
    setSaving(true);
    const saved = await work();
    setSaving(false);
    if (saved) close();
    else setFailed(true);
  };
  const save = () => {
    if (!ready) return;
    const moved = date !== dateOf(start) || time !== timeOf(start);
    const at = new Date(`${date}T${time}`);
    // An overdue task can still be renamed. Only a newly chosen time has to be ahead.
    const late = (!item || moved) && at.getTime() < Date.now() - 60_000;
    setPast(late);
    if (late) return;
    const dueAt = item && !moved ? item.at : at.toISOString();
    void attempt(async () => {
      if (item) return !!(await projects.run(saveTask(item, { title: title.trim(), dueAt })));
      const campaignId = creating
        ? await projects.create({
            name: name.trim(),
            brief: "",
            ...(company?.profile?.goal ? { goal: company.profile.goal } : {}),
            brandId: company?.id ?? null,
            brandName: "",
            files: [],
            kind: company?.profile?.start === "image" ? "image" : "video",
          })
        : project;
      if (!campaignId) return false;
      // Trying again after a failed save uses the project that now exists.
      setProject(campaignId);
      const saved = await projects.run({
        type: "plan.save",
        campaignId,
        title: title.trim(),
        kind: "other",
        dueAt,
        done: false,
      });
      if (!saved) return false;
      toastManager.add({
        type: "success",
        title: gt`Task scheduled`,
        description: asTime(dueAt),
      });
      return true;
    });
  };

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <DialogHeader>
        <div className="flex items-center gap-4">
          {date && Number.isFinite(Date.parse(date + "T12:00")) ? (
            <DayPage date={new Date(date + "T12:00")} />
          ) : null}
          <div className="grid gap-1">
            <DialogTitle>{item ? gt`Edit task` : gt`Schedule task`}</DialogTitle>
            <DialogDescription>
              {item ? item.campaignName : gt`A reminder for you. Nothing runs or posts on its own.`}
            </DialogDescription>
          </div>
        </div>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-4 text-sm" inert={saving}>
          <label className="grid gap-1.5 font-medium">
            {gt`Task`}
            <Input
              required
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          {!item && (own.length > 0 || !creating) ? (
            <div className="flex items-center justify-between gap-3 font-medium">
              {gt`Project`}
              <Choice
                size="sm"
                label={gt`Project`}
                value={project}
                onChange={setProject}
                {...(own.length > 8 ? { search: gt`Search projects` } : {})}
                options={[
                  ...own.map((c) => ({ id: c.id, name: c.name })),
                  // A project made a moment ago can be saved before the list has it.
                  ...(creating || own.some((c) => c.id === project)
                    ? []
                    : [{ id: project, name: name.trim() }]),
                  { id: NEW, name: gt`New project` },
                ]}
              />
            </div>
          ) : null}
          {creating ? (
            <label className="grid gap-1.5 font-medium">
              {gt`Project name`}
              <Input
                required
                maxLength={64}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
          ) : null}
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1.5 font-medium">
              {gt`Date`}
              <Input
                type="date"
                required
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <label className="grid gap-1.5 font-medium">
              {gt`Time`}
              <Input
                type="time"
                required
                value={time}
                onChange={(event) => setTime(event.target.value)}
              />
            </label>
          </div>
          {past || failed ? (
            <p role="alert" className="text-destructive-foreground">
              {past
                ? gt`Choose a time that has not passed.`
                : (projects.error ?? gt`Could not save this change.`)}
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        {item && deleting ? (
          <>
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={() => setDeleting(false)}
            >{gt`Keep task`}</Button>
            <Button
              type="button"
              variant="destructive"
              disabled={saving}
              onClick={() =>
                void attempt(
                  async () =>
                    !!(await projects.run({
                      type: "plan.remove",
                      campaignId: item.campaignId,
                      itemId: item.id,
                    })),
                )
              }
            >
              {saving ? <Activity /> : null}
              {gt`Delete task`}
            </Button>
          </>
        ) : (
          <>
            {item ? (
              <div className="me-auto flex gap-2">
                <Button
                  type="button"
                  variant="ghost-destructive"
                  disabled={saving}
                  onClick={() => setDeleting(true)}
                >{gt`Delete`}</Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={saving}
                  onClick={() => {
                    close();
                    open(item.campaignId, { target: "thread", refId: item.id });
                  }}
                >{gt`Open project`}</Button>
              </div>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={close}
            >{gt`Cancel`}</Button>
            <Button type="submit" variant="send" disabled={saving || !ready}>
              {saving ? <Activity /> : null}
              {item ? gt`Save` : gt`Schedule`}
            </Button>
          </>
        )}
      </DialogFooter>
    </form>
  );
}

export function TaskDialog({
  projects,
  item,
  day,
  open,
  close,
}: {
  projects: Projects;
  /** The task to change, or nothing to schedule a new one. */
  item?: Item;
  /** The day a new task starts out on. */
  day?: string;
  open: boolean;
  close: () => void;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !saving) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-lg">
        <TaskForm
          projects={projects}
          item={item}
          day={day}
          saving={saving}
          setSaving={setSaving}
          close={close}
        />
      </DialogPopup>
    </Dialog>
  );
}

export function ScheduleTask({ projects }: { projects: Projects }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="outline"
        disabled={!projects.data || projects.opening}
        onClick={() => setOpen(true)}
      >
        <FieldMark name="schedule" />
        {gt`Schedule task`}
      </Button>
      <TaskDialog projects={projects} open={open} close={() => setOpen(false)} />
    </>
  );
}
