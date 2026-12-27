import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, StudioOverview, StudioReport } from "@t3tools/contracts";
import { addDays } from "@t3tools/shared/studio/metrics";
import { standingsOf, type Standing } from "@t3tools/shared/studio/standings";
import { Atom } from "effect/reactivity";
import { serverEnvironment } from "../../state/server";

type Campaign = StudioOverview["campaigns"][number];
type Ask = { readonly campaignId: string; readonly to: string };

/** The week that ends on the given day, and the one before it, for each project. */
const weeksAtom = Atom.family((key: string) => {
  const { environmentId, asks } = JSON.parse(key) as {
    environmentId: EnvironmentId;
    asks: ReadonlyArray<Ask>;
  };
  return Atom.make((get) =>
    asks.map(({ campaignId, to }) => {
      const week = (last: string): StudioReport | "failed" | null => {
        const answer = get(
          serverEnvironment.studioReport({
            environmentId,
            input: { campaignId, window: { from: addDays(last, -6), to: last } },
          }),
        );
        return answer._tag === "Success"
          ? answer.value
          : answer._tag === "Failure"
            ? "failed"
            : null;
      };
      return { now: week(to), before: week(addDays(to, -7)) };
    }),
  ).pipe(Atom.withLabel("studio-week-results"));
});

export interface PostStanding extends Standing {
  readonly campaign: Campaign;
  readonly currency: string;
  /** Up to two weeks of what the post is judged by, oldest first. A gap is a day nobody measured. */
  readonly days: ReadonlyArray<{ day: string; value: number | null; recent: boolean }>;
}

export interface WeekTotal {
  readonly id: "hold" | "clicks" | "spend" | "impressions" | "views" | "purchases" | "cost";
  readonly value: number;
  readonly before: number | null;
}

const dailyOf = {
  cost: (d: StudioReport["daily"][number]) =>
    d.platformPurchases && d.spendCents !== null ? d.spendCents / d.platformPurchases : null,
  hold: (d: StudioReport["daily"][number]) => d.hold,
  clicks: (d: StudioReport["daily"][number]) => d.outboundCtr,
  views: null,
};

/** One currency's figures. A project that does not know a figure leaves that figure out. */
export const totalsOf = (
  reports: ReadonlyArray<{
    goal: NonNullable<Campaign["results"]>["goal"];
    now: StudioReport;
    before: StudioReport | null;
  }>,
) => {
  const add = (
    pick: (total: StudioReport["total"]) => number | null,
    id: WeekTotal["id"],
  ): WeekTotal | null => {
    const known = reports.map((r) => pick(r.now.total));
    if (known.length === 0 || known.includes(null)) return null;
    const earlier = reports.map((r) =>
      r.before && r.before.total.completeDays === 7 ? pick(r.before.total) : null,
    );
    const sum = (values: ReadonlyArray<number | null>) =>
      values.reduce<number>((total, value) => total + (value ?? 0), 0);
    return { id, value: sum(known), before: earlier.includes(null) ? null : sum(earlier) };
  };
  const spend = add((t) => t.spendCents, "spend");
  const purchases = add((t) => t.platformPurchases, "purchases");
  const cost: WeekTotal | null =
    spend && purchases && purchases.value > 0 && spend.value > 0
      ? {
          id: "cost",
          value: spend.value / purchases.value,
          before: spend.before && purchases.before ? spend.before / purchases.before : null,
        }
      : null;
  const views = add((t) => t.views, "views");
  const impressions = add((t) => t.impressions, "impressions");
  const goal = reports[0]?.goal;
  if (goal && reports.every((r) => r.goal === goal) && goal !== "purchases" && goal !== "leads") {
    // Weight rates by exposure. Averaging project percentages gives small campaigns too much influence.
    const rates = goal === "hold" || goal === "outbound_ctr";
    const events =
      goal === "hold"
        ? add((t) => t.threeSecondPlays, "hold")
        : add((t) => t.outboundClicks, "clicks");
    const rate: WeekTotal | null =
      rates && events && impressions?.value
        ? {
            id: events.id,
            value: events.value / impressions.value,
            before:
              impressions.before && events.before !== null
                ? events.before / impressions.before
                : null,
          }
        : null;
    return [rate, views, impressions, spend].filter(
      (x): x is WeekTotal => x !== null && (x.value > 0 || x === rate),
    );
  }
  return [spend, impressions ?? views, purchases, cost].filter(
    (x): x is WeekTotal => x !== null && x.value > 0,
  );
};

/** How everything that is posted did in the newest week whose purchases have mostly come in. */
export function useWeekResults(
  environmentId: EnvironmentId,
  campaigns: ReadonlyArray<Campaign>,
  timezoneOf: (campaign: Campaign) => string,
  now: number,
) {
  const asked = campaigns.flatMap((campaign) => {
    if (!campaign.results) return [];
    const today = new Date(now).toLocaleDateString("sv-SE", { timeZone: timezoneOf(campaign) });
    const settled = addDays(today, -2);
    const { lastDay } = campaign.results;
    return [
      {
        campaign,
        goal: campaign.results.goal,
        to: lastDay && lastDay < settled ? lastDay : settled,
      },
    ];
  });
  const weeks = useAtomValue(
    weeksAtom(
      JSON.stringify({
        environmentId,
        asks: asked.map(({ campaign, to }): Ask => ({ campaignId: campaign.id, to })),
      }),
    ),
  );
  const read = asked.flatMap(({ campaign, goal }, index) => {
    const week = weeks[index];
    return week?.now && week.now !== "failed"
      ? [{ campaign, goal, now: week.now, before: week.before === "failed" ? null : week.before }]
      : [];
  });
  const posts = read.flatMap(({ campaign, goal, now: report, before }): PostStanding[] =>
    standingsOf(report, before, goal).map((standing) => {
      const value = dailyOf[standing.measure];
      const daysIn = (r: StudioReport | null, recent: boolean) =>
        value && r
          ? r.daily
              .filter((d) => d.releaseId === standing.releaseId)
              .map((d) => ({ day: d.day, value: value(d), recent }))
          : [];
      return {
        ...standing,
        campaign,
        currency: report.currency,
        days: [...daysIn(before, false), ...daysIn(report, true)],
      };
    }),
  );
  // Money in two currencies cannot be added, so the one most projects use stands here.
  const currencies = read.map((r) => r.now.currency);
  const count = (c: string) => currencies.filter((x) => x === c).length;
  const currency = currencies.toSorted((a, b) => count(b) - count(a))[0] ?? "USD";
  const ends = new Set(read.map((r) => r.now.window.to));
  return {
    through: ends.size === 1 ? read[0]?.now.window.to : null,
    mixedCurrency: new Set(currencies).size > 1,
    loading: weeks.some((w) => w.now === null || w.before === null),
    failed: weeks.some((w) => w.now === "failed" || w.before === "failed"),
    posts,
    currency,
    totals:
      read.length === asked.length ? totalsOf(read.filter((r) => r.now.currency === currency)) : [],
  };
}
