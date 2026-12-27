import type {
  StudioCampaignView,
  StudioDraft,
  StudioReport,
  StudioReportRow,
} from "@t3tools/contracts";
import { castOnStep, withoutLegend } from "./graph.ts";
import { spreadFor, THIN_SAMPLE } from "./metrics.ts";
import { sceneOf } from "./performance.ts";
import { splitLine } from "./rounds.ts";

type Goal = StudioDraft["primaryMetric"];

export interface Standing {
  readonly releaseId: string;
  readonly row: StudioReportRow;
  /** Cost for purchases, a rate for watching and clicking, views a day for reach. */
  readonly measure: "cost" | "hold" | "clicks" | "views";
  readonly value: number;
  /** What it is held against: its own week before, or the project's other posts. */
  readonly against: { readonly value: number; readonly basis: "before" | "others" } | null;
  readonly verdict: "well" | "poorly" | "steady" | "early";
}

interface Count {
  readonly events: number;
  readonly exposure: number;
}

const measureOf = (goal: Goal): Standing["measure"] =>
  goal === "purchases"
    ? "cost"
    : goal === "outbound_ctr"
      ? "clicks"
      : goal === "hold"
        ? "hold"
        : "views";

const countOf = (row: StudioReportRow, measure: Standing["measure"]): Count | null => {
  const [events, exposure] =
    measure === "cost"
      ? [row.platformPurchases, row.spendCents]
      : measure === "clicks"
        ? [row.outboundClicks, row.impressions]
        : measure === "hold"
          ? [row.threeSecondPlays, row.impressions]
          : [row.views, row.completeDays];
  return events !== null && exposure !== null && exposure > 0 ? { events, exposure } : null;
};

const pooled = (counts: ReadonlyArray<Count>): Count | null =>
  counts.length === 0
    ? null
    : {
        events: counts.reduce((sum, x) => sum + x.events, 0),
        exposure: counts.reduce((sum, x) => sum + x.exposure, 0),
      };

/** Whether one count really stands above or below another, or is too small to say. */
const judge = (
  own: Count,
  other: Count,
  measure: Standing["measure"],
  posts: number,
): "above" | "below" | "level" | "early" => {
  const gap = Math.log(own.events / own.exposure / (other.events / other.exposure));
  // Views come in bursts, so only a post far from the usual is worth naming.
  if (measure === "views")
    return own.exposure < 2 || own.events + other.events < 500
      ? "early"
      : Math.abs(gap) < Math.log(1.6)
        ? "level"
        : gap > 0
          ? "above"
          : "below";
  if (own.events < THIN_SAMPLE || other.events < THIN_SAMPLE) return "early";
  const spread = spreadFor(posts) * Math.sqrt(1 / own.events + 1 / other.events);
  return Math.abs(gap) < Math.max(0.1, spread) ? "level" : gap > 0 ? "above" : "below";
};

/**
 * How each post of a project is doing, worst news first. A post is held against its own week before
 * and against the project's other posts, and is only called good or bad when the numbers carry it.
 */
export const standingsOf = (
  now: StudioReport,
  before: StudioReport | null,
  goal: Goal,
): ReadonlyArray<Standing> => {
  // A view count cannot tell us whether a lead was captured.
  if (goal === "leads") return [];
  const measure = measureOf(goal);
  const shown = ({ events, exposure }: Count) =>
    measure === "cost" ? (events > 0 ? exposure / events : 0) : events / exposure;
  const counted = now.rows.flatMap((row) => {
    const count = countOf(row, measure);
    return row.releaseId !== null && count ? [{ releaseId: row.releaseId, row, count }] : [];
  });
  const rank = { poorly: 0, well: 1, steady: 2, early: 3 } as const;
  return counted
    .map(({ releaseId, row, count }): Standing => {
      const base = { releaseId, row, measure, value: shown(count) };
      const last = before?.rows.find((r) => r.releaseId === releaseId);
      // A post that started inside that week has no full week to be compared with.
      const earlier = last && last.completeDays >= 7 ? countOf(last, measure) : null;
      const others = pooled(counted.filter((x) => x.releaseId !== releaseId).map((x) => x.count));
      const seen = [
        earlier && { basis: "before" as const, other: earlier, posts: counted.length + 1 },
        others && { basis: "others" as const, other: others, posts: counted.length },
      ].flatMap((x) =>
        x && x.other.events > 0
          ? [{ ...x, says: count.events > 0 ? judge(count, x.other, measure, x.posts) : "early" }]
          : [],
      );
      const pick =
        seen.find((x) => x.says === "below") ??
        seen.find((x) => x.says === "above") ??
        seen.find((x) => x.says === "level") ??
        seen[0];
      return {
        ...base,
        against: pick ? { value: shown(pick.other), basis: pick.basis } : null,
        verdict:
          pick?.says === "below"
            ? "poorly"
            : pick?.says === "above"
              ? "well"
              : pick?.says === "level"
                ? "steady"
                : "early",
      };
    })
    .toSorted((a, b) => rank[a.verdict] - rank[b.verdict]);
};

export interface Lesson {
  readonly releaseId: string;
  readonly verdict: "well" | "poorly";
  /** What was said. Empty when the words are only in the prompt, or there are none. */
  readonly line: string;
  readonly prompt: string;
  /** Who and what was in it. */
  readonly cast: ReadonlyArray<string>;
}

/** What the clips asked for in posts whose numbers say something, best first. */
export const lessonsOf = (
  c: StudioCampaignView,
  now: StudioReport,
  before: StudioReport | null,
): ReadonlyArray<Lesson> => {
  const shots = [...c.draft.shots, ...(c.draft.directions ?? []).flatMap(({ shots }) => shots)];
  return standingsOf(now, before, c.draft.primaryMetric)
    .flatMap(({ releaseId, verdict, row }): Lesson[] => {
      if (verdict !== "well" && verdict !== "poorly") return [];
      const clip = c.versions.find(({ id }) => id === row.versionId)?.clips[0];
      const take = c.takes.findLast(
        ({ assetIds }) => clip?.assetId && assetIds.includes(clip.assetId),
      );
      const shot = shots.find(({ nodes }) => nodes.some(({ id }) => id === take?.nodeId));
      const node = shot?.nodes.find(({ id }) => id === take?.nodeId);
      const asked = withoutLegend(take?.snapshot?.prompt ?? node?.prompt ?? "");
      const { line, prompt } = splitLine(asked);
      if (!line && !prompt) return [];
      return [
        {
          releaseId,
          verdict,
          line: sceneOf(node)?.line.trim() || line,
          prompt,
          cast: shot && node ? castOnStep(shot, node).map(({ characterId }) => characterId) : [],
        },
      ];
    })
    .toSorted((a, b) => Number(b.verdict === "well") - Number(a.verdict === "well"));
};
