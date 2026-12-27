import type { EnvironmentId, StudioCommand, StudioOverview } from "@t3tools/contracts";
import { addDays } from "@t3tools/shared/studio/metrics";
import { useGT } from "gt-react";
import { CheckIcon, PlusIcon, RepeatIcon } from "lucide-react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { BrandLogo } from "./BrandLogo";
import { useChannels } from "./studioNames";
import { Section } from "./TodayParts";
import { SeriesRow } from "./TodaySeries";
import { Poster } from "./StudioMedia";

type Item = StudioOverview["schedule"][number];
type Series = NonNullable<StudioOverview["series"]>[number];

export const dayKey = (time: number | string) => new Date(time).toLocaleDateString("sv-SE");
export const clock = (time: string) =>
  new Date(time).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const SHOWN = 3;

/** Seven days of posts, tasks, new batches and results, and the way to add to them. */
export function TodayWeek({
  environmentId,
  date,
  items,
  series,
  projects,
  busy,
  open,
  run,
  addTask,
  editSeries,
  newSeries,
}: {
  environmentId: EnvironmentId;
  date: string;
  items: ReadonlyArray<Item>;
  series: ReadonlyArray<Series>;
  /** Projects a series can be made in. */
  projects: ReadonlyArray<{ id: string; name: string }>;
  busy: boolean;
  open: (item: Item) => void;
  run: (command: StudioCommand) => void;
  addTask: (day?: string) => void;
  editSeries: (id: string) => void;
  newSeries: (campaignId: string) => void;
}) {
  const gt = useGT();
  const channels = useChannels();
  const names = {
    episode: gt`New batch`,
    release: gt`Post`,
    measure: gt`Results are in`,
    task: gt`To do`,
  };
  const days = Array.from({ length: 7 }, (_, index) => addDays(date, index));
  const later = items.filter((item) => dayKey(item.at) > (days.at(-1) ?? date) && !item.done);
  const entry = (item: Item, dated = false) => {
    const channel = channels.find((c) => c.id === item.channel)?.name;
    const what = [names[item.kind], channel].filter(Boolean).join(" · ");
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => open(item)}
        aria-label={`${item.title}, ${what}, ${clock(item.at)}`}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-lg bg-background p-1 text-start text-xs shadow-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          item.done && "opacity-55",
        )}
      >
        <span className="grid h-9 w-7 shrink-0 @max-3xl/week:hidden place-items-center overflow-hidden rounded-md bg-muted *:size-full">
          {item.posterAssetId ? (
            <Poster environmentId={environmentId} assetId={item.posterAssetId} />
          ) : (
            <span className="grid place-content-center">
              {item.done ? (
                <CheckIcon className="size-3.5" />
              ) : item.channel ? (
                <BrandLogo brand={item.channel} className="size-3.5" />
              ) : item.kind === "episode" ? (
                <RepeatIcon className="size-3.5" />
              ) : (
                <span className="size-2 rounded-full border-2 border-current" />
              )}
            </span>
          )}
        </span>
        <span className="grid min-w-0 flex-1">
          <span className="line-clamp-2 font-medium wrap-anywhere" dir="auto">
            {item.title}
          </span>
          <span className="truncate text-muted-foreground tabular-nums">
            {dated
              ? new Date(item.at).toLocaleDateString(undefined, { month: "short", day: "numeric" })
              : clock(item.at)}
          </span>
        </span>
      </button>
    );
  };
  return (
    <Section
      title={gt`This week`}
      action={
        <span className="flex items-center gap-1">
          {series.length ? (
            <Popover>
              <PopoverTrigger render={<Button size="sm" variant="ghost-muted" />}>
                <RepeatIcon />
                {gt`Series`}
              </PopoverTrigger>
              <PopoverPopup width="md" align="end">
                <ul className="divide-y">
                  {series.map((item) => (
                    <SeriesRow
                      key={item.id}
                      series={item}
                      busy={busy}
                      run={run}
                      edit={() => editSeries(item.id)}
                    />
                  ))}
                </ul>
              </PopoverPopup>
            </Popover>
          ) : null}
          <Menu>
            <MenuTrigger render={<Button size="sm" variant="outline" />}>
              <PlusIcon />
              {gt`Add`}
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => addTask()}>{gt`Task or reminder`}</MenuItem>
              <MenuSub>
                <MenuSubTrigger disabled={!projects.length}>{gt`Series of videos`}</MenuSubTrigger>
                <MenuSubPopup>
                  {projects.slice(0, 12).map((project) => (
                    <MenuItem key={project.id} onClick={() => newSeries(project.id)}>
                      {project.name}
                    </MenuItem>
                  ))}
                </MenuSubPopup>
              </MenuSub>
            </MenuPopup>
          </Menu>
        </span>
      }
    >
      <ol className="@container/week grid grid-cols-[repeat(7,minmax(0,1fr))] gap-1.5 rounded-2xl border bg-card p-2 shadow-xs">
        {days.map((day) => {
          const own = items.filter((item) => dayKey(item.at) === day);
          const at = new Date(day + "T12:00");
          const today = day === date;
          return (
            <li
              key={day}
              className={cn(
                "group/day grid min-h-28 min-w-0 content-start gap-1.5 rounded-xl p-1.5",
                today && "bg-muted/70",
              )}
            >
              <span className="flex h-6 items-center justify-between ps-1 text-xs">
                <span className={today ? "font-semibold" : "text-muted-foreground"}>
                  {today ? gt`Today` : at.toLocaleDateString(undefined, { weekday: "short" })}
                  <span className="ps-1 tabular-nums">{at.getDate()}</span>
                </span>
                <span className="opacity-0 group-focus-within/day:opacity-100 group-hover/day:opacity-100">
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Add to ${{ day: at.toLocaleDateString(undefined, { weekday: "long" }) }}`}
                    onClick={() => addTask(day)}
                  >
                    <PlusIcon />
                  </Button>
                </span>
              </span>
              {own.slice(0, own.length > SHOWN + 1 ? SHOWN : SHOWN + 1).map((item) => entry(item))}
              {own.length > SHOWN + 1 ? (
                <Popover>
                  <PopoverTrigger render={<Button size="xs" variant="ghost-muted" />}>
                    {gt`${{ count: own.length - SHOWN }} more`}
                  </PopoverTrigger>
                  <PopoverPopup padding="compact">
                    <div className="grid w-56 gap-1">
                      {own.slice(SHOWN).map((item) => entry(item))}
                    </div>
                  </PopoverPopup>
                </Popover>
              ) : null}
            </li>
          );
        })}
      </ol>
      {later.length ? (
        <div className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 text-xs text-muted-foreground">{gt`Later`}</span>
          <div className="flex min-w-0 gap-1.5 overflow-x-auto">
            {later.map((item) => (
              <span key={item.id} className="w-44 shrink-0">
                {entry(item, true)}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </Section>
  );
}
