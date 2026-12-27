import { adNetworks } from "@t3tools/shared/studio/csv";
import type {
  StudioCampaignView,
  StudioFinding,
  StudioReport,
  StudioReportRow,
  StudioWindow,
} from "@t3tools/contracts";
import { recheckTime } from "@t3tools/shared/studio/priorities";
import { postChanges } from "@t3tools/shared/studio/versions";
import {
  addDays,
  daysIn,
  formatMoney,
  formatPercent,
  currentFinding,
  comparisonWindow,
} from "@t3tools/shared/studio/metrics";
import { useGT } from "gt-react";
import { campaignPoster, posterOf } from "@t3tools/shared/studio/priorities";
import { StudioPhoto } from "./StudioArtwork";
import { InfoIcon, ListPlusIcon, ScaleIcon, SplitIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { SceneResults } from "./SceneResults";
import { ResultSources } from "./ResultSources";
import { Frame, PictureButton, Poster, shapeOf } from "./StudioMedia";
import { liveWindow, posterFor, sample, useMetrics, type Daily, type Metric } from "./clipResults";
import { asTime, todayFor } from "./studioTime";
import type { Session } from "./useStudio";

/** One post, day by day. A day nobody measured shows a gap, never a zero. */
export function DailyBars({
  report,
  releaseId,
  name,
  value,
  format,
}: {
  report: StudioReport;
  releaseId: string;
  name: string;
  value: (day: Daily) => number | null;
  format: (value: number) => string;
}) {
  const gt = useGT();
  const [cursor, setCursor] = useState<string | null>(null);
  const days = daysIn(report.window);
  const data = new Map(
    report.daily.filter((d) => d.releaseId === releaseId).map((d) => [d.day, value(d)]),
  );
  const max = Math.max(0, ...Array.from(data.values(), (n) => n ?? 0));
  const say = (day: string) => {
    const n = data.get(day);
    return day + " · " + (n == null ? gt`Unknown` : format(n));
  };
  return (
    <div className="grid gap-1 text-xs tabular-nums">
      <span className="flex justify-between">
        <span>{name}</span>
        <span>{cursor ? say(cursor) : null}</span>
      </span>
      <div className="flex h-16 items-end border-b" onMouseLeave={() => setCursor(null)}>
        {days.map((day) => {
          const n = data.get(day);
          return (
            <button
              key={day}
              type="button"
              aria-label={say(day)}
              className="flex h-full min-w-1 flex-1 items-end justify-center px-px outline-none hover:bg-muted focus-visible:bg-muted"
              onMouseEnter={() => setCursor(day)}
              onFocus={() => setCursor(day)}
              onClick={() => setCursor(day)}
            >
              {n == null ? null : (
                <span
                  className="w-full max-w-10 rounded-t-sm bg-foreground/70"
                  style={{ height: "max(2px, " + (max > 0 ? (100 * n) / max : 0) + "%)" }}
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function AdMetrics({ row, currency }: { row: StudioReportRow; currency: string }) {
  const gt = useGT();
  const ad = row.ad;
  if (!ad) return null;
  const money = (n: number | null) => formatMoney(n, currency);
  const roas =
    ad.purchaseValueCents != null && row.spendCents && row.spendCents > 0
      ? ad.purchaseValueCents / row.spendCents
      : null;
  const stats = [
    [gt`Spend`, money(row.spendCents)],
    [gt`Impressions`, row.impressions?.toLocaleString()],
    [
      ad.network === "google_ads" ? gt`Ad clicks` : gt`Destination clicks`,
      ad.clicks?.toLocaleString(),
    ],
    ...(ad.network === "tiktok_ads"
      ? [[gt`2-second views`, ad.twoSecondPlays?.toLocaleString()]]
      : []),
    [gt`Video views`, row.views?.toLocaleString()],
    [gt`Purchases`, row.platformPurchases?.toLocaleString(undefined, { maximumFractionDigits: 6 })],
    [gt`Cost per purchase`, money(row.platformCpaCents)],
    [gt`Purchase value`, money(ad.purchaseValueCents)],
    [gt`Return on ad spend`, roas === null ? null : roas.toFixed(2) + "×"],
  ];
  return (
    <div className="grid min-w-0 gap-3 rounded-xl border p-4 text-sm">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="font-medium">{adNetworks[ad.network]}</span>
        <span className="truncate text-muted-foreground" dir="auto">
          {row.name}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-3 tabular-nums sm:grid-cols-3">
        {stats.map(([label, n]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-base font-medium">{n ?? "–"}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">{gt`These numbers follow the ad report’s attribution settings. Store orders are counted separately.`}</p>
    </div>
  );
}

function About({ report }: { report: StudioReport }) {
  const gt = useGT();
  const money = (cents: number | null) => formatMoney(cents, report.currency);
  const { total } = report;
  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button size="icon-sm" variant="ghost-muted" aria-label={gt`About these numbers`}>
            <InfoIcon />
          </Button>
        }
      />
      <PopoverPopup width="md" align="end">
        <div className="grid gap-1.5 text-sm">
          <p>
            {report.window.from} – {report.window.to}
          </p>
          <p>{gt`${{ spend: money(total.spendCents) }} spent`}</p>
          <p>{gt`${{ count: total.platformPurchases ?? "–" }} purchases on the platform`}</p>
          {total.storeOrders === null ? null : (
            <p>{gt`${{ matched: report.matchedOrders }} of ${{ orders: report.eligibleOrders }} store orders matched to a post`}</p>
          )}
          {report.unboundSpendCents > 0 ? (
            <p>{gt`${{ spend: money(report.unboundSpendCents) }} on ads that are not linked here`}</p>
          ) : null}
          {report.caveats.map((text) => (
            <p key={text}>{text}</p>
          ))}
          <p className="text-xs text-muted-foreground">
            {[report.definition, report.timezone, report.refreshedAt && asTime(report.refreshedAt)]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

const changesOf = (c: StudioCampaignView, finding: StudioFinding) => {
  const first = c.releases.find((r) => r.id === finding.controlReleaseId);
  const other = c.releases.find((r) => r.id === finding.comparedReleaseId);
  const a = c.versions.find((v) => v.id === first?.versionId);
  const b = c.versions.find((v) => v.id === other?.versionId);
  if (!first || !other || !a || !b) return [];
  const changes = postChanges(first, other, c);
  const fields = new Set(
    changes.map((change) => {
      const shot =
        a.clips.find((item) => item.shotId === change.shotId)?.name ??
        b.clips.find((item) => item.shotId === change.shotId)?.name;
      return shot ? shot + " · " + change.field : change.field;
    }),
  );
  if (changes.some((change) => change.reported)) fields.add("External master · verify changes");
  return [...fields];
};

/** The comparison is immutable. Chart selection below never changes this decision. */
export function NextVersion({
  session,
  finding,
  openMake,
  alone = false,
}: {
  session: Session;
  finding: StudioFinding;
  /** Goes to the shot a new version was started on. */
  openMake: (shotId: string) => void;
  /** Nothing around it shows the videos being compared. */
  alone?: boolean;
}) {
  const gt = useGT();
  const metrics = useMetrics();
  const { campaign: c, run, busy, environmentId } = session;
  const base = c.releases.find((r) => r.id === finding.controlReleaseId);
  const version = c.versions.find((v) => v.id === base?.versionId);
  const clips = version?.clips ?? [];
  const [shotId, setShotId] = useState(clips[0]?.shotId);
  const [now] = useState(() => Date.now());
  const supported = version && version.shotMapping !== "unverified" && clips.length > 0;
  const usable = finding.confidence !== "inconclusive" && supported;
  const ref = { campaignId: c.id, findingId: finding.id };
  const { evidence } = finding;
  const changes = changesOf(c, finding);
  const metric = metrics.find((m) => m.id === finding.metric);
  const recheck = recheckTime(c, finding);
  const rows = evidence.rows.filter(
    (r) => r.releaseId === finding.controlReleaseId || r.releaseId === finding.comparedReleaseId,
  );
  const recheckDue = recheck && Date.parse(recheck) <= now;
  const tryVariation = async () => {
    const result = await run({ type: "finding.try", ...ref, ...(shotId ? { shotId } : {}) });
    if (result && shotId) openMake(shotId);
  };
  const recompare = () => {
    const [a, b] = rows.map((row) => c.releases.find((r) => r.id === row.releaseId));
    if (!a || !b) return;
    const window = comparisonWindow(a, b, addDays(todayFor(session), -2));
    if (window) void run({ type: "finding.create", campaignId: c.id, window });
  };
  return (
    <section
      className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 rounded-xl border p-4"
      aria-label={gt`What we learned`}
    >
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs text-muted-foreground">
            {[
              evidence.simulated && gt`Sample`,
              metric?.name,
              finding.confidence === "inconclusive" ? gt`No conclusion` : finding.confidence,
              evidence.window.from + " – " + evidence.window.to,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <p className="mt-1 text-base font-medium">{finding.headline}</p>
        </div>
        <About report={evidence} />
        <IconAction
          label={gt`Dismiss`}
          disabled={busy}
          onClick={() => void run({ type: "finding.dismiss", ...ref })}
        >
          <XIcon />
        </IconAction>
      </div>
      {alone && metric ? (
        <div className="grid grid-cols-2 gap-3">
          {rows.map((row) => {
            const asset = posterFor(c, row);
            return (
              <figure key={row.releaseId} className="grid min-w-0 gap-1">
                <div className="h-48 overflow-hidden rounded-lg bg-black">
                  <Frame
                    environmentId={environmentId}
                    asset={asset}
                    sample={
                      evidence.simulated
                        ? c.versions.findIndex((v) => v.id === row.versionId)
                        : undefined
                    }
                  />
                </div>
                <figcaption className="truncate font-medium">{row.name}</figcaption>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {sample(gt, row, metric.id, evidence.currency)}
                </span>
              </figure>
            );
          })}
        </div>
      ) : null}
      <div className="grid gap-1 text-xs text-muted-foreground">
        {finding.detail ? <p>{finding.detail}</p> : null}
        {changes.length ? (
          <p>
            {gt`Recorded differences`} · {changes.join(", ")}
          </p>
        ) : null}
        <p>{gt`Delivery can vary by audience and placement. These results do not prove cause.`}</p>
        {finding.confidence === "inconclusive" ? (
          <p>{finding.action}</p>
        ) : !supported ? (
          <p>{gt`Verify the source shot timings before trying a variation.`}</p>
        ) : null}
        {recheck ? (
          recheckDue ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={recompare}
            >{gt`Recheck now`}</Button>
          ) : (
            <p>
              {gt`Next check`} · {asTime(recheck)}
            </p>
          )
        ) : null}
      </div>
      {usable ? (
        <div className="flex flex-wrap items-center gap-2">
          {clips.length > 1
            ? clips.map((clip) => (
                <PictureButton
                  key={clip.shotId}
                  label={gt`Change ${{ name: clip.name }}`}
                  picked={clip.shotId === shotId}
                  onClick={() => setShotId(clip.shotId)}
                  className="h-14"
                >
                  <span className="block h-full" style={shapeOf(c)}>
                    <Frame
                      environmentId={environmentId}
                      asset={c.assets.find((a) => a.id === clip.assetId)}
                      thumbnail
                    />
                  </span>
                </PictureButton>
              ))
            : null}
          <span className="text-xs text-muted-foreground">{gt`Saves the current draft and pins all other shots.`}</span>
          <span className="ms-auto">
            <Button variant="send" disabled={busy} onClick={() => void tryVariation()}>
              <SplitIcon />
              {shotId === clips[0]?.shotId ? gt`Draft a new opening` : gt`Draft a variation`}
            </Button>
          </span>
        </div>
      ) : null}
    </section>
  );
}

export function StudioResults({
  session,
  openVideos,
  openMake,
  makeMore,
  initialRef,
}: {
  session: Session;
  openMake: (shotId: string) => void;
  /** Opens the clip of a post again, for new lines. */
  makeMore: (releaseId: string) => void;
  openVideos: (ref?: string) => void;
  initialRef?: string | null | undefined;
}) {
  const gt = useGT();
  const metrics = useMetrics();
  const { campaign: c, environmentId, run, busy } = session;
  const live = liveWindow(session);
  const [imported, selectDates] = useState<StudioWindow | undefined>(
    () => c.imports.findLast((item) => item.reportWindow)?.reportWindow,
  );
  const [today] = useState(() => todayFor(session));
  const arms = c.releases.filter((r) => r.bindings.length > 0);
  const requested = c.findings.find((f) => f.id === initialRef);
  const [firstId, setFirst] = useState(requested?.controlReleaseId ?? initialRef);
  const [secondId, setSecond] = useState(requested?.comparedReleaseId);
  const first =
    arms.find((r) => r.id === firstId) ??
    arms.findLast((r) => r.controlReleaseId !== null) ??
    arms[0];
  const second =
    arms.find((r) => r.id === (secondId ?? first?.controlReleaseId) && r.id !== first?.id) ??
    arms.find((r) => r.id !== first?.id);
  const launch = first && second ? comparisonWindow(first, second, addDays(today, -2)) : null;
  const [period, setPeriod] = useState<"live" | "7" | "28" | "launch" | "saved" | "report">(
    requested && currentFinding(c, requested) && requested.confidence !== "inconclusive"
      ? "saved"
      : launch &&
          (initialRef ||
            first?.controlReleaseId ||
            first?.bindings[0]?.effectiveFrom !== second?.bindings[0]?.effectiveFrom)
        ? "launch"
        : "live",
  );
  const [other, setOther] = useState<Metric | null>(null);
  const [picked, setPicked] = useState<string | null>(firstId ?? null);
  const [confirm, setConfirm] = useState(false);
  const importedWindow =
    imported && imported.from >= addDays(imported.to, -399) ? imported : undefined;
  const window =
    period === "report" && importedWindow
      ? importedWindow
      : period === "saved" && requested
        ? requested.evidence.window
        : period === "launch" && launch
          ? launch
          : period === "7" || period === "28"
            ? { from: addDays(live.to, 1 - Number(period)), to: live.to }
            : live;
  const query = useEnvironmentQuery(
    serverEnvironment.studioReport({ environmentId, input: { campaignId: c.id, window } }),
  );
  const report = query.data;
  const onRead = (dates?: StudioWindow) => {
    if (dates && dates.from >= addDays(dates.to, -399)) {
      selectDates(dates);
      setPeriod("report");
    }
    query.refresh();
  };
  const goal = metrics.find((m) => m.id === c.draft.primaryMetric);
  const metric = metrics.find((m) => m.id === other) ?? goal ?? metrics[0];
  if (!metric) return null;
  const canCompare = metric === goal && (metric.id !== "reach" || !!window.match);
  const finding =
    canCompare && report
      ? c.findings.findLast(
          (f) =>
            f.status === "open" &&
            currentFinding(c, f) &&
            f.evidence.window.from === window.from &&
            f.evidence.window.to === window.to &&
            f.evidence.window.concurrent === window.concurrent &&
            f.evidence.window.match?.toSorted().join() === window.match?.toSorted().join() &&
            f.evidence.rows.length === report.rows.length &&
            f.evidence.rows.every((row) => report.rows.some((r) => r.releaseId === row.releaseId)),
        )
      : null;
  if (arms.length === 0) {
    const post =
      c.releases.find((r) => r.status === "awaiting_confirmation") ??
      c.releases
        .filter((r) => r.status === "approved" && r.scheduledAt)
        .toSorted((a, b) => (a.scheduledAt ?? "").localeCompare(b.scheduledAt ?? ""))[0] ??
      c.releases.at(-1);
    const cover =
      posterOf(c, c.versions.find((v) => v.id === post?.versionId)?.masterAssetId ?? null) ??
      campaignPoster(c);
    const confirm = post?.status === "awaiting_confirmation";
    const planned = post?.status === "approved" && post.scheduledAt;
    const shot = c.draft.shots[0];
    return (
      <div className="grid gap-6">
        <div className="flex min-w-0 flex-col items-start gap-4 rounded-2xl border bg-card p-4 sm:flex-row sm:gap-6 sm:p-6">
          <div className="size-24 shrink-0 overflow-hidden rounded-xl sm:size-36">
            {cover ? (
              <Poster environmentId={environmentId} assetId={cover} />
            ) : (
              <StudioPhoto scene="today" className="size-full" />
            )}
          </div>
          <div className="grid justify-items-start gap-3">
            <h2 className="text-2xl font-semibold leading-tight tracking-tight text-balance">
              {confirm
                ? gt`Confirm your post`
                : planned
                  ? gt`Your video is scheduled`
                  : c.versions.length
                    ? gt`Link a published video`
                    : gt`Start with a video`}
            </h2>
            <p className="max-w-lg leading-relaxed text-muted-foreground">
              {confirm
                ? gt`Record where you posted the video so its numbers can be matched.`
                : planned
                  ? gt`Scheduled for ${{ date: new Date(planned).toLocaleString() }}. Link the post once it goes live to track results.`
                  : c.versions.length
                    ? gt`Approve the video and record where it went live. Then import its numbers here to see which version performed best.`
                    : gt`Make a clip or import a finished video. Once you link a post, its results appear here.`}
            </p>
            <div className="flex flex-wrap gap-2">
              {!c.versions.length && shot ? (
                <Button variant="send" onClick={() => openMake(shot.id)}>{gt`Make a clip`}</Button>
              ) : null}
              <Button
                variant={c.versions.length ? "send" : "outline"}
                onClick={() => openVideos(post?.id)}
              >
                {confirm ? gt`Confirm post` : planned ? gt`View scheduled post` : gt`Open videos`}
              </Button>
            </div>
          </div>
        </div>
        <ResultSources
          report={undefined}
          session={session}
          window={{ from: window.from, to: window.to }}
          onRead={onRead}
        />
      </div>
    );
  }
  const say = (value: number | null) =>
    value === null
      ? "–"
      : metric.format === "money"
        ? formatMoney(value, report?.currency ?? "USD")
        : metric.format === "percent"
          ? formatPercent(value)
          : value.toLocaleString();
  const rows = report?.rows ?? [];
  const selected = rows.find((r) => r.releaseId === picked) ?? rows[0];
  const newGoal =
    metric.id === "purchases" ||
    metric.id === "hold" ||
    metric.id === "outbound_ctr" ||
    metric.id === "reach"
      ? metric.id
      : null;
  const { daily } = metric;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span>
          {gt`Goal`} · {goal?.name ?? gt`Choose a supported goal`}
        </span>
        {c.goalSince ? (
          <span>
            {gt`Since`} {asTime(c.goalSince)}
          </span>
        ) : null}
        {metric !== goal && goal ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setOther(null);
              setConfirm(false);
            }}
          >{gt`View goal`}</Button>
        ) : null}
        {metric !== goal && newGoal ? (
          confirm ? (
            <>
              <span>{gt`Start a new goal period? Earlier comparisons stay in history.`}</span>
              <Button
                variant="send"
                size="xs"
                disabled={busy}
                onClick={() =>
                  void session
                    .edit({ type: "campaign.update", patch: { primaryMetric: newGoal } })
                    .then((result) => {
                      if (result) {
                        setOther(null);
                        setConfirm(false);
                      }
                    })
                }
              >{gt`Use ${{ goal: metric.name }}`}</Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setConfirm(false)}
              >{gt`Cancel`}</Button>
            </>
          ) : (
            <Button
              size="xs"
              variant="outline"
              onClick={() => setConfirm(true)}
            >{gt`Change goal`}</Button>
          )
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <Choice<Metric>
          label={gt`Number`}
          value={metric.id}
          options={metrics}
          onChange={(id) => {
            setOther(id);
            setConfirm(false);
          }}
        />
        <Choice<typeof period>
          label={gt`Days`}
          value={period}
          options={[
            ...(requested ? [{ id: "saved" as const, name: gt`Original dates` }] : []),
            ...(launch
              ? [
                  {
                    id: "launch" as const,
                    name: launch.concurrent ? gt`Days live together` : gt`Match launch days`,
                  },
                ]
              : []),
            ...(importedWindow ? [{ id: "report" as const, name: gt`Last report` }] : []),
            { id: "live", name: gt`While live` },
            { id: "7", name: gt`7 days` },
            { id: "28", name: gt`28 days` },
          ]}
          onChange={setPeriod}
        />
        <span className="ms-auto flex items-center">
          {report?.simulated ? (
            <span className="text-xs text-muted-foreground">{gt`Sample`}</span>
          ) : null}
          {rows.length > 1 && canCompare ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run({ type: "finding.create", campaignId: c.id, window })}
            >
              <ScaleIcon />
              {gt`Compare`}
            </Button>
          ) : null}
          {report ? <About report={report} /> : null}
        </span>
      </div>
      {period === "launch" && launch && first && second ? (
        <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          <Choice
            label={gt`First release`}
            options={arms.filter((r) => r.id !== second.id)}
            value={first.id}
            onChange={(id) => {
              setFirst(id);
              setSecond(second.id);
              setPicked(id);
            }}
          />
          {gt`vs`}
          <Choice
            label={gt`Second release`}
            options={arms.filter((r) => r.id !== first.id)}
            value={second.id}
            onChange={setSecond}
          />
          <span>
            {launch.concurrent
              ? gt`${{ days: report?.expectedDays ?? "–" }} days live together`
              : gt`First ${{ days: report?.expectedDays ?? "–" }} live days`}
          </span>
        </div>
      ) : null}
      {report ? (
        <div className="grid gap-1 text-xs text-muted-foreground">
          <span>
            {window.from} – {window.to} · {report.timezone}
            {report.refreshedAt ? " · " + gt`Last import` + " " + asTime(report.refreshedAt) : null}
          </span>
          {report.unboundSpendCents > 0 ? (
            <p>
              {gt`Unlinked spend`} · {formatMoney(report.unboundSpendCents, report.currency)}
            </p>
          ) : null}
          {report.settling ? <p>{gt`Late purchases may still arrive.`}</p> : null}
        </div>
      ) : null}
      {query.error ? <p role="alert">{query.error}</p> : null}
      {finding ? (
        <NextVersion key={finding.id} session={session} finding={finding} openMake={openMake} />
      ) : null}
      <div
        className={
          rows.length === 3 ? "grid grid-cols-2 gap-3 sm:grid-cols-3" : "grid grid-cols-2 gap-3"
        }
      >
        {rows.map((row) => {
          const value = metric.value(row);
          const asset = posterFor(c, row);
          return (
            <button
              key={row.releaseId}
              type="button"
              aria-pressed={row === selected}
              onClick={() => setPicked(row.releaseId)}
              className="grid min-w-0 cursor-pointer gap-1 rounded-xl p-2 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent"
            >
              <span className="block h-40 w-full overflow-hidden rounded-lg bg-muted">
                {asset || !row.posterAssetId ? (
                  <Frame
                    environmentId={environmentId}
                    asset={asset}
                    sample={
                      report?.simulated
                        ? c.versions.findIndex((v) => v.id === row.versionId)
                        : undefined
                    }
                    thumbnail
                  />
                ) : (
                  <Poster environmentId={environmentId} assetId={row.posterAssetId} />
                )}
              </span>
              <span className="text-xl font-medium tabular-nums">{say(value)}</span>
              <span className="truncate" dir="auto">
                {row.name}
              </span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {sample(gt, row, metric.id, report?.currency ?? "USD")}
              </span>
              {window.match && report ? (
                <span className="text-xs text-muted-foreground">
                  {report.daily.find((d) => d.releaseId === row.releaseId)?.day} –{" "}
                  {report.daily.findLast((d) => d.releaseId === row.releaseId)?.day}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {selected?.releaseId ? (
        <Button
          size="sm"
          variant="outline"
          className="justify-self-start"
          onClick={() => makeMore(selected.releaseId ?? "")}
        >
          <ListPlusIcon />
          {gt`Make more like this one`}
        </Button>
      ) : null}
      {report && selected?.ad ? <AdMetrics row={selected} currency={report.currency} /> : null}
      {report && selected?.releaseId && daily ? (
        <DailyBars
          report={report}
          releaseId={selected.releaseId}
          name={metric.dailyName}
          value={daily}
          format={(n) =>
            metric.format === "percent"
              ? formatPercent(n)
              : metric.id === "spend"
                ? formatMoney(n, report.currency)
                : n.toLocaleString()
          }
        />
      ) : null}
      {c.findings.length ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">
            {gt`Comparison history`} · {c.findings.length}
          </summary>
          {c.findings.toReversed().map((f) => (
            <div key={f.id} className="mt-2 grid gap-1 border-t pt-2">
              <span>
                {f.evidence.window.from} – {f.evidence.window.to} · {f.metric ?? gt`Earlier goal`} ·{" "}
                {f.confidence}
              </span>
              <p className="text-foreground">{f.headline}</p>
              <p>{f.detail}</p>
            </div>
          ))}
        </details>
      ) : null}
      {report ? <SceneResults report={report} session={session} /> : null}
      <ResultSources
        report={report ?? undefined}
        session={session}
        window={{ from: window.from, to: window.to }}
        onRead={onRead}
      />
    </div>
  );
}
