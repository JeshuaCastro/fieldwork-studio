import type { EnvironmentId, StudioCommand, StudioOverview } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { EllipsisIcon, PauseIcon, PencilIcon, PlayIcon, Trash2Icon } from "lucide-react";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { monthlyMost, SeriesEditor, weekdayName } from "./SeriesEditor";
import { useStudio } from "./useStudio";

type Series = NonNullable<StudioOverview["series"]>[number];

/** One repeating batch: when it runs, what is left, and what it may spend. */
export function SeriesRow({
  series,
  busy,
  run,
  edit,
}: {
  series: Series;
  busy: boolean;
  run: (command: StudioCommand) => void;
  edit: () => void;
}) {
  const gt = useGT();
  const { id: seriesId, campaignId, weekdays, ideas, paused } = series;
  const ref = { campaignId, seriesId };
  return (
    <li className="flex min-w-0 items-start gap-2 py-2 text-sm" aria-label={series.name}>
      <div className="grid min-w-0 flex-1 gap-0.5">
        <button
          type="button"
          onClick={edit}
          className="min-w-0 cursor-pointer truncate rounded text-start font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          dir="auto"
        >
          {series.name}
        </button>
        <span className="text-xs text-muted-foreground tabular-nums">
          {[
            paused ? gt`Paused` : null,
            weekdays.length === 0
              ? gt`Only when you run it`
              : weekdays.length === 7
                ? gt`Every day`
                : weekdays.map((day) => weekdayName(day)).join(", "),
            weekdays.length ? series.timeOfDay : null,
            gt`${{ count: ideas.length }} ideas left`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {series.autoCredits === null
            ? gt`Asks before spending`
            : gt`Up to ${{ credits: series.autoCredits }} credits each, ${{ month: monthlyMost(series) }} a month`}
        </span>
      </div>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              aria-label={gt`Options for ${{ name: series.name }}`}
            />
          }
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={edit}>
            <PencilIcon />
            {gt`Edit`}
          </MenuItem>
          <MenuItem
            disabled={busy || ideas.length === 0}
            onClick={() => run({ type: "series.run", ...ref })}
          >
            <PlayIcon />
            {gt`Make the next one now`}
          </MenuItem>
          <MenuItem
            disabled={busy}
            onClick={() => run({ type: "series.pause", ...ref, paused: !paused })}
          >
            {paused ? <PlayIcon /> : <PauseIcon />}
            {paused ? gt`Resume` : gt`Pause`}
          </MenuItem>
          <MenuItem disabled={busy} onClick={() => run({ type: "series.remove", ...ref })}>
            <Trash2Icon />
            {gt`Remove`}
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}

/** Loads the project behind a series only while its editor is open. */
export function EditSeries({
  environmentId,
  campaignId,
  seriesId,
  close,
}: {
  environmentId: EnvironmentId;
  campaignId: string;
  seriesId: string | null;
  close: () => void;
}) {
  const { session } = useStudio(environmentId, { campaignId });
  if (!session) return null;
  const series = session.campaign.series?.find((s) => s.id === seriesId);
  if (seriesId !== null && !series) return null;
  return <SeriesEditor session={session} {...(series ? { series } : {})} close={close} />;
}
