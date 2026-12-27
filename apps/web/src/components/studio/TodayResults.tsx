import { StudioLoading } from "./StudioLoading";
import type { EnvironmentId, StudioOverview } from "@t3tools/contracts";
import { formatMoney, formatPercent } from "@t3tools/shared/studio/metrics";
import { useGT } from "gt-react";
import { TrendingDownIcon, TrendingUpIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import type { useOpenProject } from "./openStudio";
import { Section, SmallPoster } from "./TodayParts";
import { useWeekResults, type PostStanding, type WeekTotal } from "./weekResults";

type Campaign = StudioOverview["campaigns"][number];

const change = (value: number, before: number) => Math.round((value / before - 1) * 100);

function Totals({ totals, currency }: { totals: ReadonlyArray<WeekTotal>; currency: string }) {
  const gt = useGT();
  const names = {
    hold: gt`Watched 3 seconds`,
    clicks: gt`Click-through rate`,
    spend: gt`Spent`,
    impressions: gt`Impressions`,
    views: gt`Views`,
    purchases: gt`Purchases`,
    cost: gt`Cost per purchase`,
  };
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4 sm:divide-x">
      {totals.map(({ id, value, before }) => {
        const moved = before ? change(value, before) : null;
        return (
          <div key={id} className="grid content-start gap-1 sm:not-first:ps-2">
            <dt className="text-xs text-muted-foreground">{names[id]}</dt>
            <dd className="text-xl font-semibold tracking-tight tabular-nums xl:text-2xl">
              {id === "hold" || id === "clicks"
                ? formatPercent(value)
                : id === "spend"
                  ? formatMoney(value, currency).replace(/\.\d+$/u, "")
                  : id === "cost"
                    ? formatMoney(value, currency)
                    : value.toLocaleString(undefined, {
                        notation: value >= 100_000 ? "compact" : "standard",
                        maximumFractionDigits: 1,
                      })}
            </dd>
            {moved === null ? null : (
              <dd className="text-xs text-muted-foreground tabular-nums">
                {moved === 0
                  ? gt`Same as the week before`
                  : moved > 0
                    ? gt`Up ${{ percent: moved }}% on the week before`
                    : gt`Down ${{ percent: -moved }}% on the week before`}
              </dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}

/** The last two weeks at a glance. The week before is lighter. */
function Trend({ days, verdict }: Pick<PostStanding, "days" | "verdict">) {
  const top = Math.max(0, ...days.map((d) => d.value ?? 0));
  if (top === 0) return <span className="hidden w-24 sm:block" />;
  return (
    <span aria-hidden className="hidden h-9 w-24 shrink-0 items-end gap-0.5 sm:flex">
      {days.map(({ day, value, recent }) => (
        <span
          key={day}
          className={cn(
            "max-w-2 flex-1 rounded-xs",
            !recent
              ? "bg-foreground/20"
              : verdict === "well"
                ? "bg-success-foreground/75"
                : verdict === "poorly"
                  ? "bg-destructive-foreground/65"
                  : "bg-foreground/55",
          )}
          style={{ height: value === null ? 0 : `max(2px, ${(100 * value) / top}%)` }}
        />
      ))}
    </span>
  );
}

function Post({
  environmentId,
  post,
  sample,
  named,
  open,
}: {
  environmentId: EnvironmentId;
  post: PostStanding;
  sample: number | undefined;
  /** Whether posts of more than one project are listed. */
  named: boolean;
  open: ReturnType<typeof useOpenProject>;
}) {
  const gt = useGT();
  const { measure, value, against, verdict, row, currency, campaign } = post;
  const figure =
    measure === "cost"
      ? value > 0
        ? gt`${{ cost: formatMoney(value, currency) }} per purchase`
        : gt`No purchases yet`
      : measure === "hold"
        ? gt`${{ rate: formatPercent(value) }} watched 3 seconds`
        : measure === "clicks"
          ? gt`${{ rate: formatPercent(value) }} clicked through`
          : gt`${{ count: Math.round(value).toLocaleString() }} views a day`;
  const moved = against && value > 0 ? change(value, against.value) : null;
  const percent = Math.abs(moved ?? 0);
  const compared =
    verdict === "early"
      ? gt`Too early to say`
      : !against || !moved
        ? null
        : measure === "cost"
          ? against.basis === "before"
            ? moved > 0
              ? gt`Costs ${{ percent }}% more than the week before`
              : gt`Costs ${{ percent }}% less than the week before`
            : moved > 0
              ? gt`Costs ${{ percent }}% more than your other posts`
              : gt`Costs ${{ percent }}% less than your other posts`
          : against.basis === "before"
            ? moved > 0
              ? gt`Up ${{ percent }}% on the week before`
              : gt`Down ${{ percent }}% on the week before`
            : moved > 0
              ? gt`${{ percent }}% above your other posts`
              : gt`${{ percent }}% below your other posts`;
  const ref = { view: "ugc", refId: post.releaseId, write: "lines" } as const;
  return (
    <li className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1.5 py-2.5 text-sm sm:flex">
      <SmallPoster
        environmentId={environmentId}
        assetId={row.posterAssetId ?? campaign.posterAssetId}
        sample={sample}
      />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <button
          type="button"
          onClick={() => open(campaign.id, { target: "report", refId: post.releaseId })}
          className="flex min-w-0 cursor-pointer items-baseline gap-2 rounded text-start outline-none hover:underline focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="truncate font-medium" dir="auto">
            {row.name}
          </span>
          {named ? (
            <span className="truncate text-xs text-muted-foreground" dir="auto">
              {campaign.name}
            </span>
          ) : null}
        </button>
        <span className="tabular-nums">{figure}</span>
        {compared ? (
          <span className="text-xs text-muted-foreground tabular-nums">{compared}</span>
        ) : null}
      </div>
      <Trend days={post.days} verdict={verdict} />
      {verdict === "well" || verdict === "poorly" ? (
        <span className="col-start-2 flex shrink-0 sm:w-36 sm:justify-end">
          <Button size="sm" variant="secondary" onClick={() => open(campaign.id, ref)}>
            {verdict === "well" ? gt`Make more like it` : gt`Try a new opening`}
          </Button>
        </span>
      ) : (
        <span className="hidden sm:block sm:w-36" />
      )}
    </li>
  );
}

/** Which posts are working, which are not, and what the week came to. */
export function TodayResults({
  environmentId,
  campaigns,
  timezoneOf,
  now,
  sample,
  open,
}: {
  environmentId: EnvironmentId;
  campaigns: ReadonlyArray<Campaign>;
  timezoneOf: (campaign: Campaign) => string;
  now: number;
  sample: boolean;
  open: ReturnType<typeof useOpenProject>;
}) {
  const gt = useGT();
  const [all, showAll] = useState(false);
  const { posts, totals, currency, loading, failed, through, mixedCurrency } = useWeekResults(
    environmentId,
    campaigns,
    timezoneOf,
    now,
  );
  const end =
    through &&
    new Date(through + "T12:00:00").toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  const groups = [
    {
      id: "poorly",
      name: gt`Falling behind`,
      icon: <TrendingDownIcon className="size-3.5 text-destructive-foreground" />,
    },
    {
      id: "well",
      name: gt`Doing well`,
      icon: <TrendingUpIcon className="size-3.5 text-success-foreground" />,
    },
  ] as const;
  const rest = posts.filter((p) => p.verdict === "steady" || p.verdict === "early");
  const loud = posts.length - rest.length;
  // When something stands out, the rest can wait behind the button.
  const quiet = loud ? 0 : 2;
  const row = (post: PostStanding) => (
    <Post
      key={post.releaseId}
      environmentId={environmentId}
      post={post}
      // Example posts use the sample media.
      sample={sample ? Number(/(\d+)$/u.exec(post.releaseId)?.[1] ?? 1) - 1 : undefined}
      named={campaigns.length > 1}
      open={open}
    />
  );
  if (!loading && !failed && !posts.length && !totals.length) return null;
  return (
    <Section
      title={gt`Performance`}
      action={
        sample ? (
          <Badge variant="secondary">{gt`Sample`}</Badge>
        ) : posts.length || totals.length ? (
          <span className="text-xs text-muted-foreground">
            {end ? gt`7 days through ${{ end }}` : gt`Latest week per project`}
          </span>
        ) : null
      }
    >
      {failed ? (
        <p
          role="alert"
          className="text-sm text-muted-foreground"
        >{gt`Some reports could not load. Open the project’s Results to check its connection.`}</p>
      ) : null}
      {loading ? (
        <StudioLoading view="results" label={gt`Loading results…`} />
      ) : !posts.length && !totals.length ? null : (
        <div className="grid gap-5">
          {totals.length ? (
            <div className="grid gap-2 rounded-2xl border bg-card px-5 py-4">
              {mixedCurrency ? (
                <span className="text-xs text-muted-foreground">{gt`Totals for ${{ currency }} projects only`}</span>
              ) : null}
              <Totals totals={totals} currency={currency} />
            </div>
          ) : null}
          {groups.map(({ id, name, icon }) => {
            const mine = posts.filter((p) => p.verdict === id);
            return mine.length ? (
              <div key={id}>
                <h3 className="flex items-center gap-1.5 text-xs font-medium">
                  {icon}
                  {name}
                </h3>
                <ul className="divide-y">{mine.map(row)}</ul>
              </div>
            ) : null;
          })}
          {rest.length ? (
            <div>
              <h3 className="flex items-center justify-between text-xs font-medium">
                {loud ? gt`Other posts` : gt`Steady or still gathering data`}
                {rest.length > quiet ? (
                  <Button size="xs" variant="ghost-muted" onClick={() => showAll(!all)}>
                    {all ? gt`Show fewer` : gt`Show all ${{ count: rest.length }}`}
                  </Button>
                ) : null}
              </h3>
              <ul className="divide-y">{(all ? rest : rest.slice(0, quiet)).map(row)}</ul>
            </div>
          ) : null}
        </div>
      )}
    </Section>
  );
}
