import {
  StudioError,
  type StudioCampaignView,
  type StudioCommand,
  type StudioOverview,
  type StudioSeries,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { nextScheduledRunAt } from "../scheduledTasks/Schedule.ts";
import { StudioActor } from "./actor.ts";
import type { Change } from "./campaign.ts";

export type SeriesCommand = Extract<StudioCommand, { type: `series.${string}` }>;
type Slot = Pick<StudioSeries, "weekdays" | "timeOfDay" | "paused">;

export const invalid = (message: string) => new StudioError({ code: "invalid", message });
export const missingSeries = new StudioError({
  code: "not_found",
  message: "This series no longer exists.",
});
const MAX_IDEAS = 500;

/** The next slot on the client's clock, or null while nothing is planned. */
const nextSlot = (series: Slot, timezone: string, from: number): number | null => {
  if (series.paused || series.weekdays.length === 0) return null;
  const now = DateTime.makeZoned(from, { timeZone: timezone });
  if (Option.isNone(now)) return null;
  const next = nextScheduledRunAt(
    { type: "fixed_time", timeOfDay: series.timeOfDay, weekdays: [...series.weekdays] },
    now.value,
  );
  return next === null ? null : DateTime.toEpochMillis(next);
};
/** The same slot as it is stored. */
export const nextAt = (series: Slot, timezone: string, from: number) => {
  const at = nextSlot(series, timezone, from);
  return at === null ? null : DateTime.formatIso(DateTime.makeUnsafe(at));
};

/** Every slot in the coming week, for the calendar. */
export const seriesSchedule = (
  c: StudioCampaignView,
  now: string,
): ReadonlyArray<{ id: string; title: string; at: string }> => {
  const end = Date.parse(now) + 7 * 86_400_000;
  return (c.series ?? []).flatMap((series) => {
    const slots: Array<{ id: string; title: string; at: string }> = [];
    let at = series.nextAt === null ? null : Date.parse(series.nextAt);
    while (at !== null && at < end && slots.length < 7) {
      const iso = DateTime.formatIso(DateTime.makeUnsafe(at));
      slots.push({ id: `${series.id}@${iso}`, title: series.name, at: iso });
      at = nextSlot(series, c.client.timezone, at);
    }
    return slots;
  });
};

export const seriesOverview = (
  c: StudioCampaignView,
  models: StudioCampaignView["models"],
): NonNullable<StudioOverview["series"]> =>
  (c.series ?? []).map((series) => {
    const step = c.draft.shots
      .find((s) => s.id === series.shotId)
      ?.nodes.find((n) => n.id === series.nodeId);
    const used = series.model ?? step;
    return {
      ...series,
      campaignId: c.id,
      campaignName: c.draft.name,
      threadId: c.threadId,
      timezone: c.client.timezone,
      lastRoundId: c.draft.rounds?.findLast((r) => r.seriesId === series.id)?.id ?? null,
      modelName:
        models.find((m) => m.id === used?.modelId && m.connectionId === used.connectionId)?.name ??
        null,
    };
  });

export const changeSeries = Effect.fn("Studio.changeSeries")(function* (
  c: StudioCampaignView,
  cmd: Exclude<SeriesCommand, { type: "series.run" }>,
  id: string,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  const all = c.series ?? [];
  const previous = all.find((s) => s.id === cmd.seriesId);
  if (cmd.seriesId !== undefined && !previous) return yield* missingSeries;
  const saved = (series: StudioSeries, label: string): Change => ({
    next: {
      ...c,
      series: previous ? all.map((s) => (s === previous ? series : s)) : [...all, series],
    },
    id: series.id,
    label,
  });
  if (cmd.type !== "series.save") {
    if (!previous) return yield* missingSeries;
    if (cmd.type === "series.remove")
      return {
        next: { ...c, series: all.filter((s) => s !== previous) },
        id: previous.id,
        label: "Remove " + previous.name,
      };
    if (cmd.type === "series.ideas") {
      const ideas = [...previous.ideas, ...cmd.ideas.map((i) => i.trim()).filter(Boolean)];
      if (ideas.length > MAX_IDEAS)
        return yield* invalid(`A series holds up to ${MAX_IDEAS} ideas.`);
      return saved({ ...previous, ideas }, "Add ideas to " + previous.name);
    }
    const changed = { ...previous, paused: cmd.paused };
    return saved(
      { ...changed, nextAt: nextAt(changed, c.client.timezone, Date.parse(now)) },
      (cmd.paused ? "Pause " : "Resume ") + previous.name,
    );
  }
  const step = c.draft.shots
    .find((s) => s.id === cmd.shotId)
    ?.nodes.find((n) => n.id === cmd.nodeId);
  if (step?.kind !== "image" && step?.kind !== "video")
    return yield* invalid("Choose an image or video step for the series to copy.");
  const { model } = cmd;
  const offered =
    model && c.models.find((m) => m.id === model.modelId && m.connectionId === model.connectionId);
  if (model && (!offered || offered.task !== step.kind))
    return yield* invalid("That model does not fit this step. Choose another.");
  // Spending unattended is agreed for one model and one payer, whatever the step is changed to later.
  if (cmd.autoCredits !== null && !model)
    return yield* invalid("Choose the model this series may spend credits on.");
  if (cmd.autoCredits !== null && (yield* StudioActor) !== "person")
    return yield* new StudioError({
      code: "blocked",
      message: "Only a person can let a series spend without asking.",
    });
  const ideas = cmd.ideas.map((idea) => idea.trim()).filter(Boolean);
  if (ideas.length > MAX_IDEAS) return yield* invalid(`A series holds up to ${MAX_IDEAS} ideas.`);
  const { name, shotId, nodeId, variable, perEpisode, timeOfDay, autoCredits, paused } = cmd;
  const series = {
    id: previous?.id ?? id,
    name,
    shotId,
    nodeId,
    variable,
    model,
    ideas,
    perEpisode,
    weekdays: [...new Set(cmd.weekdays)].toSorted((a, b) => a - b),
    timeOfDay,
    autoCredits,
    paused,
    problem: null,
    episodes: previous?.episodes ?? 0,
    lastAt: previous?.lastAt ?? null,
  };
  return saved(
    { ...series, nextAt: nextAt(series, c.client.timezone, Date.parse(now)) },
    "Save " + name,
  );
});
