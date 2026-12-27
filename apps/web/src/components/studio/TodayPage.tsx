import type { EnvironmentId, StudioOverview } from "@t3tools/contracts";
import { addDays } from "@t3tools/shared/studio/metrics";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ArrowRightIcon, UploadIcon } from "lucide-react";
import { useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { useCurrentLaunches } from "../store/useLaunches";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { kitTheme } from "./BrandKit";
import { companyCover } from "./companyCover";
import { CompanySetup } from "./CompanySetup";
import { accountsNeedingSignIn, needsOf } from "./needs";
import { useCastingProject } from "./NewPerson";
import { useNewProject } from "./newProject";
import { useOpenProject } from "./openStudio";
import { saveTask, TaskDialog } from "./ScheduleTask";
import styles from "./studio.module.css";
import { StudioPhoto } from "./StudioArtwork";
import { ImportButton, MOVIES } from "./StudioMedia";
import { useChannels } from "./studioNames";
import { StudioPlace, StudioStatus } from "./StudioPage";
import { NextStep, QueuedStep, type StepActions, type TodayStep } from "./TodayNext";
import { DayPage } from "./TodayParts";
import { TodayResults } from "./TodayResults";
import { EditSeries } from "./TodaySeries";
import { TodaySetup, useSetupHidden } from "./TodaySetup";
import { clock, dayKey, TodayWeek } from "./TodayWeek";
import { useStudioCommands } from "./useStudio";

type Campaign = StudioOverview["campaigns"][number];
type Item = StudioOverview["schedule"][number];

const QUEUED = 4;
/** Steps of a launch that only wait for time or numbers. */
const PASSIVE = new Set(["wait"]);

function Today({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const channels = useChannels();
  const projects = useNewProject(environmentId);
  const { run, busy, error } = useStudioCommands(environmentId);
  const open = useOpenProject(environmentId);
  const now = Date.parse(`${useNowMinute()}:00Z`);
  const date = dayKey(now);
  const [chosen, choose] = useState<string>();
  const [everything, showEverything] = useState(false);
  const [editing, setEditing] = useState<{ campaignId: string; seriesId: string | null } | null>(
    null,
  );
  const [task, editTask] = useState<{ id: string } | { day?: string } | null>(null);
  const [hidden, hide] = useSetupHidden(environmentId);
  const { data, company } = projects;
  const clientId = company?.id ?? null;
  const [castingId] = useCastingProject(environmentId, clientId);
  const [shopId] = useLocalStorage(
    "fieldwork:store:" + environmentId + ":" + clientId,
    "",
    Schema.String,
  );
  const shop = data?.shops?.find((s) => s.id === shopId) ?? data?.shops?.[0];
  const launches = useCurrentLaunches(projects, shop);
  if (!data) return <StudioStatus today error={projects.loadError} retry={projects.refresh} />;
  const brands = new Map(data.clients.map((b) => [b.id, b]));
  const demo = (c: Campaign) => brands.get(c.clientId)?.demo === true;
  const own = data.campaigns.filter((c) => !demo(c) && c.id !== castingId);
  const mine = new Map(own.map((c) => [c.id, c]));
  const scheduled = new Map(data.schedule.map((item) => [item.id, item]));
  const planned = data.schedule.filter(
    (item) =>
      mine.has(item.campaignId) &&
      dayKey(item.at) >= date &&
      // A task has no other page to find it on, so it shows however far ahead it is.
      (item.kind === "task" || dayKey(item.at) <= addDays(date, 6)),
  );
  const series = (data.series ?? []).filter((s) => mine.has(s.campaignId));
  const needs = needsOf(data, now).filter((need) => mine.has(need.campaignId));
  // A task is the person's own note, so it never stands in for the project's next step.
  const busyWith = new Set(
    needs
      .filter((need) => scheduled.get(need.refId ?? "")?.kind !== "task")
      .map((need) => need.campaignId),
  );
  const recent = own.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // Measured posts already have their own section.
  const ongoing = recent.find((c) => !busyWith.has(c.id) && c.next?.kind !== "results");
  const steps: TodayStep[] = [
    ...accountsNeedingSignIn(data).map((account) => ({
      id: account.id,
      kind: "account" as const,
      account,
    })),
    ...needs.map((need) => {
      const item = need.refId ? scheduled.get(need.refId) : undefined;
      const due = need.tone === "due" || need.tone === "blocked" ? need.dueAt : null;
      const when = !due
        ? need.detail
        : Date.parse(due) < now
          ? gt`Overdue · ${{ time: clock(due) }}`
          : dayKey(due) === date
            ? gt`Today at ${{ time: clock(due) }}`
            : `${new Date(due).toLocaleDateString(undefined, { weekday: "long" })} ${clock(due)}`;
      const channel = due && channels.find((c) => c.id === item?.channel)?.name;
      return {
        id: need.id,
        kind: "need" as const,
        need,
        title: need.title,
        detail: [channel, when].filter(Boolean).join(" · "),
        poster: need.posterAssetId ?? mine.get(need.campaignId)?.posterAssetId ?? null,
        task: item?.kind === "task" ? item : undefined,
      };
    }),
    ...(shop
      ? (launches.data?.launches ?? []).flatMap((launch) =>
          PASSIVE.has(launch.step) || (launch.campaignId && busyWith.has(launch.campaignId))
            ? []
            : [{ id: `launch-${launch.id}`, kind: "launch" as const, launch, shop }],
        )
      : []),
  ];
  const count = steps.length;
  // The work itself comes last, so a quiet day still has a next thing.
  if (ongoing && !steps.some((s) => s.kind === "launch" && s.launch.campaignId === ongoing.id))
    steps.push({ id: ongoing.id, kind: "project", project: ongoing });
  const featured = steps.find((step) => step.id === chosen) ?? steps[0];
  const queue = steps.filter((step) => step !== featured);
  const everPosted = own.some((c) => c.results || c.liveReleases > 0);
  const settingUp = !everPosted && !hidden;
  // A post that stopped a while ago is history, not something to look at today.
  const posted = own.filter(
    (c) => c.results && (!c.results.lastDay || c.results.lastDay >= addDays(date, -9)),
  );
  const examples = data.campaigns.filter((c) => demo(c) && c.results).slice(0, 1);
  const sample = posted.length === 0 && !everPosted && examples.length > 0;
  const start = () => void navigate({ to: "/studio" });
  const movie = (file: File) =>
    void projects
      .create({
        brief: "",
        files: [],
        brandId: projects.brands[0]?.id ?? null,
        brandName: "",
        name: file.name.replace(/\.[^.]+$/u, ""),
        movie: file,
      })
      .then((id) => {
        if (id) open(id, { target: "versions" });
      });
  const editSeries = (seriesId: string | null) => {
    const found = series.find((s) => s.id === seriesId);
    if (found) setEditing({ campaignId: found.campaignId, seriesId });
  };
  const openItem = (item: Item) =>
    item.kind === "task"
      ? editTask({ id: item.id })
      : item.kind === "episode"
        ? editSeries(item.id.slice(0, item.id.indexOf("@")))
        : open(item.campaignId, {
            target: item.kind === "release" ? "release" : "report",
            refId: item.id.replace(/-checkpoint$/u, ""),
          });
  const finishTask = async (item: Item) => {
    if (!(await run(saveTask(item, { done: true })))) return;
    // A finished task leaves most lists, so this is the way back.
    toastManager.add({
      type: "success",
      title: gt`Task done`,
      description: item.title,
      actionProps: {
        children: gt`Undo`,
        onClick: () => void run(saveTask(item, { done: false })),
      },
    });
  };
  const actions: StepActions = {
    projects,
    busy,
    finishTask: (item) => void finishTask(item),
    editTask: (id) => editTask({ id }),
    editSeries,
    measure: async () => {
      if (shop) await projects.run({ type: "shop.measure", shopId: shop.id });
      launches.refresh();
    },
  };
  const today = planned.filter((item) => dayKey(item.at) === date);
  const going = today.filter((item) => item.kind === "release" && !item.done).length;
  const calendar = new Date(now);
  const cover = company && companyCover(projects, company.id);
  const shownTask = task && "id" in task ? scheduled.get(task.id) : undefined;
  const importMovie = (variant: "outline" | "ghost-muted") => (
    <ImportButton
      size="default"
      variant={variant}
      label={gt`Import finished video`}
      accept={MOVIES}
      disabled={projects.opening}
      onFile={movie}
    >
      <UploadIcon />
      {projects.opening ? gt`Opening…` : gt`Import finished video`}
    </ImportButton>
  );
  const sampleButton = (
    <Button
      variant="ghost-muted"
      disabled={projects.opening}
      onClick={() => void projects.example()}
    >{gt`Show me a sample`}</Button>
  );
  const setup = settingUp ? (
    <TodaySetup projects={projects} hide={() => hide(true)} start={start} />
  ) : null;
  return (
    <div
      style={kitTheme(company?.profile)}
      className={cn(
        styles.daily,
        "@container/today mx-auto grid w-full max-w-4xl grid-cols-[minmax(0,1fr)] content-start gap-8 px-4 pt-5 pb-16 sm:px-6 sm:pt-8",
      )}
    >
      <header className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 @min-[30rem]/today:grid-cols-[auto_minmax(0,1fr)_auto]">
        <DayPage date={calendar} />
        <div className="grid min-w-0 gap-0.5">
          <h2 className="text-3xl font-semibold tracking-tight">
            <time dateTime={date}>
              {calendar.toLocaleDateString(undefined, { weekday: "long" })}
              <span className="sr-only">
                {" "}
                {calendar.toLocaleDateString(undefined, { month: "long", day: "numeric" })}
              </span>
            </time>
          </h2>
          <p className="text-sm text-muted-foreground">
            {[
              count === 0
                ? settingUp
                  ? gt`Let’s get your first video out`
                  : gt`Nothing is waiting for you`
                : count === 1
                  ? gt`1 thing to do`
                  : gt`${{ count }} things to do`,
              going === 0
                ? null
                : going === 1
                  ? gt`1 post today`
                  : gt`${{ count: going }} posts today`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="col-span-2 min-w-0 @min-[30rem]/today:col-span-1 @min-[30rem]/today:ms-auto">
          <CompanySetup projects={projects} />
        </div>
      </header>
      {error || projects.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error ?? projects.error}
        </p>
      ) : null}
      {count ? null : setup}
      {featured ? (
        <section aria-label={gt`Up next`} className="grid min-w-0 gap-2">
          <NextStep key={featured.id} step={featured} {...actions} />
          {queue.length ? (
            <>
              <ul className="grid" aria-label={gt`After that`}>
                {(everything ? queue : queue.slice(0, QUEUED)).map((step) => (
                  <QueuedStep
                    key={step.id}
                    step={step}
                    projects={projects}
                    busy={busy}
                    finishTask={actions.finishTask}
                    choose={() => choose(step.id)}
                  />
                ))}
              </ul>
              {queue.length > QUEUED ? (
                <div className="ps-2">
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    onClick={() => showEverything(!everything)}
                  >
                    {everything ? gt`Show fewer` : gt`${{ count: queue.length - QUEUED }} more`}
                  </Button>
                </div>
              ) : null}
            </>
          ) : null}
        </section>
      ) : setup ? (
        <div className="flex flex-wrap items-center justify-center gap-x-1 text-sm text-muted-foreground">
          {gt`Already have a video?`}
          {importMovie("ghost-muted")}
          {company || examples.length ? null : sampleButton}
        </div>
      ) : (
        <section
          aria-label={gt`Up next`}
          className={cn(
            styles.feature,
            "flex min-h-56 min-w-0 items-stretch overflow-hidden rounded-3xl border bg-card",
          )}
        >
          <div className="grid min-w-0 flex-1 content-center justify-items-start gap-2 p-6 sm:p-8">
            <h3 className="text-2xl leading-tight font-semibold tracking-tight text-balance sm:text-3xl">
              {company ? gt`Make something for ${{ name: company.name }}` : gt`Make something new`}
            </h3>
            <p className="max-w-md text-sm leading-relaxed text-muted-foreground">
              {gt`Describe a video or picture in Studio, or bring in one you already finished.`}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="send" onClick={start}>
                {gt`Create in Studio`}
                <ArrowRightIcon />
              </Button>
              {importMovie("outline")}
              {company || examples.length ? null : sampleButton}
            </div>
          </div>
          <div className="relative w-[34%] shrink-0">
            {cover ? (
              <img src={cover} alt="" className="absolute inset-0 size-full object-cover" />
            ) : (
              <StudioPhoto scene="today" className="absolute inset-0 size-full" />
            )}
          </div>
        </section>
      )}
      {count ? setup : null}
      {own.length || planned.length ? (
        <TodayWeek
          environmentId={environmentId}
          date={date}
          items={planned}
          series={series}
          projects={recent.filter((c) => c.shots > 0)}
          busy={busy}
          open={openItem}
          run={(command) => void run(command)}
          addTask={(day) => editTask(day ? { day } : {})}
          editSeries={editSeries}
          newSeries={(campaignId) => setEditing({ campaignId, seriesId: null })}
        />
      ) : null}
      {posted.length || sample ? (
        <TodayResults
          now={now}
          environmentId={environmentId}
          campaigns={sample ? examples : posted}
          timezoneOf={(c) => brands.get(c.clientId)?.timezone ?? "UTC"}
          sample={sample}
          open={open}
        />
      ) : null}
      {task ? (
        <TaskDialog
          key={"id" in task ? task.id : (task.day ?? "new")}
          projects={projects}
          {...(shownTask ? { item: shownTask } : {})}
          {...("day" in task && task.day ? { day: task.day } : {})}
          open={!("id" in task) || !!shownTask}
          close={() => editTask(null)}
        />
      ) : null}
      {editing && mine.has(editing.campaignId) ? (
        <EditSeries
          environmentId={environmentId}
          campaignId={editing.campaignId}
          seriesId={editing.seriesId}
          close={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}

export function TodayPage() {
  const gt = useGT();
  return (
    <StudioPlace area="home" title={gt`Today`}>
      {(environmentId, layout) =>
        layout(<Today key={environmentId} environmentId={environmentId} />)
      }
    </StudioPlace>
  );
}
