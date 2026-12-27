import type { StudioReport } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { totalsOf } from "./weekResults";

const report = (impressions: number, threeSecondPlays: number | null) =>
  ({
    total: {
      impressions,
      threeSecondPlays,
      views: impressions,
      completeDays: 7,
      spendCents: null,
      platformPurchases: null,
      outboundClicks: 0,
    },
  }) as StudioReport;
it("shows the brand goal first and weights watch rates by impressions", () => {
  const totals = totalsOf([
    { goal: "hold", now: report(100, 80), before: report(100, 10) },
    { goal: "hold", now: report(900, 120), before: report(900, 90) },
  ]);
  expect(totals[0]).toEqual({ id: "hold", value: 0.2, before: 0.1 });
});
it("distinguishes missing measurements from a measured zero", () => {
  const now = report(100, null);
  expect(totalsOf([{ goal: "hold", now, before: null }]).some((t) => t.id === "hold")).toBe(false);
  expect(totalsOf([{ goal: "outbound_ctr", now, before: null }])[0]).toEqual({
    id: "clicks",
    value: 0,
    before: null,
  });
});
