import type {
  StudioCampaignView,
  StudioReport,
  StudioReportRow,
  StudioWindow,
} from "@t3tools/contracts";
import { addDays, formatMoney, formatPercent } from "@t3tools/shared/studio/metrics";
import { useGT } from "gt-react";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { todayFor } from "./studioTime";
import type { Session } from "./useStudio";

/** The days the campaign's posts were live, at most four weeks, without days still gathering purchases. */
export const liveWindow = (session: Session): StudioWindow => {
  const today = todayFor(session);
  const live = session.campaign.releases.flatMap((r) => r.bindings);
  const first = live.map((b) => b.effectiveFrom).toSorted()[0];
  const settled = addDays(today, -2);
  const newest = first !== undefined && first > settled ? addDays(today, -1) : settled;
  if (first === undefined || first > newest) return { from: addDays(newest, -6), to: newest };
  const last = live
    .map((b) => (b.effectiveTo === null || b.effectiveTo > newest ? newest : b.effectiveTo))
    .toSorted()
    .at(-1);
  const to = last ?? newest;
  const earliest = addDays(to, -27);
  return { from: first > earliest ? first : earliest, to };
};

export type Metric = "purchases" | "store" | "hold" | "outbound_ctr" | "reach" | "spend";
export type Daily = StudioReport["daily"][number];

export const useMetrics = (): ReadonlyArray<{
  id: Metric;
  name: string;
  value: (row: StudioReportRow) => number | null;
  daily: ((day: Daily) => number | null) | null;
  dailyName: string;
  format: "money" | "percent" | "count";
}> => {
  const gt = useGT();
  return [
    {
      id: "purchases",
      name: gt`Cost per purchase`,
      value: (r) => r.platformCpaCents,
      daily: (d) => d.platformPurchases,
      dailyName: gt`Purchases`,
      format: "money",
    },
    {
      id: "store",
      name: gt`Cost per store order`,
      value: (r) => r.storeCpaCents,
      daily: (d) => d.storeOrders,
      dailyName: gt`Store orders`,
      format: "money",
    },
    {
      id: "hold",
      name: gt`Watched 3 seconds`,
      value: (r) => r.hold,
      daily: (d) => d.hold,
      dailyName: gt`Watched 3 seconds`,
      format: "percent",
    },
    {
      id: "outbound_ctr",
      name: gt`Clicked through`,
      value: (r) => r.outboundCtr,
      daily: (d) => d.outboundCtr,
      dailyName: gt`Clicked through`,
      format: "percent",
    },
    {
      id: "reach",
      name: gt`Views`,
      value: (r) => r.views,
      daily: null,
      dailyName: gt`Views`,
      format: "count",
    },
    {
      id: "spend",
      name: gt`Spend`,
      value: (r) => r.spendCents,
      daily: (d) => d.spendCents,
      dailyName: gt`Spend`,
      format: "money",
    },
  ];
};

export const posterFor = (c: StudioCampaignView, row: StudioReportRow | undefined) => {
  const version = c.versions.find((v) => v.id === row?.versionId);
  const id =
    c.releases.find((r) => r.id === row?.releaseId)?.frozen?.assetId ??
    version?.masterAssetId ??
    version?.renderAssetId ??
    version?.clips[0]?.assetId;
  return c.assets.find((a) => a.id === id);
};

export function sample(
  gt: ReturnType<typeof useGT>,
  row: StudioReportRow,
  metric: Metric,
  currency: string,
) {
  const number = (value: number | null) => value?.toLocaleString() ?? "–";
  const spend = formatMoney(row.spendCents, currency);
  const impressions = number(row.impressions);
  switch (metric) {
    case "purchases":
      return gt`${{ count: number(row.platformPurchases) }} purchases · ${{ spend }}`;
    case "store":
      return gt`${{ count: number(row.storeOrders) }} orders · ${{ spend }}`;
    case "outbound_ctr":
      return gt`${{ count: number(row.outboundClicks) }} clicks / ${{ impressions }}`;
    case "hold":
      return gt`${{ count: number(row.threeSecondPlays) }} plays / ${{ impressions }}`;
    default:
      return gt`${{ impressions }} impressions`;
  }
}

export interface ClipResult {
  readonly value: string;
  readonly name: string;
  readonly sample: string;
  /** The clip was one of several in the video, so the number is not its alone. */
  readonly shared: boolean;
}

/** What each clip's posted video measured, by clip. Nothing is asked for until something is live. */
export function useClipResults(session: Session): ReadonlyMap<string, ClipResult> {
  const gt = useGT();
  const metrics = useMetrics();
  const { campaign: c, environmentId } = session;
  const [window] = useState(() => liveWindow(session));
  const posted = c.releases.some((r) => r.bindings.length > 0);
  const { data } = useEnvironmentQuery(
    posted
      ? serverEnvironment.studioReport({ environmentId, input: { campaignId: c.id, window } })
      : null,
  );
  const metric = metrics.find((m) => m.id === c.draft.primaryMetric) ?? metrics[0];
  const found = new Map<string, ClipResult>();
  if (!data || !metric) return found;
  for (const row of data.rows) {
    const value = metric.value(row);
    const clips = c.versions.find((v) => v.id === row.versionId)?.clips ?? [];
    if (value === null) continue;
    for (const { assetId } of clips) {
      // Two posts of one clip are two numbers. The newest stands on the tile, and Results has both.
      if (assetId)
        found.set(assetId, {
          name: metric.name,
          value:
            metric.format === "money"
              ? formatMoney(value, data.currency)
              : metric.format === "percent"
                ? formatPercent(value)
                : value.toLocaleString(),
          sample: sample(gt, row, metric.id, data.currency),
          shared: clips.length > 1,
        });
    }
  }
  return found;
}
