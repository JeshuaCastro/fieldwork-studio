import type { StudioCampaignView, StudioRelease, StudioVersion } from "@t3tools/contracts";
import { addDays, type DailyFact } from "@t3tools/shared/studio/metrics";
import { clipsOf, totalFrames, trackedUrl } from "@t3tools/shared/studio/versions";
import * as DateTime from "effect/DateTime";
import type { StoreOrder } from "./accounts/shopify.ts";

/** The fictional Altitude 01 week: three openings, one account, one store. */
const OPENINGS = [
  {
    name: "Impact",
    spend: 432_000,
    impressions: 180_000,
    plays: 68_400,
    clicks: 3_240,
    bought: 180,
    orders: 156,
  },
  {
    name: "Portrait",
    spend: 360_000,
    impressions: 150_000,
    plays: 78_000,
    clicks: 2_100,
    bought: 110,
    orders: 102,
  },
  {
    name: "Ridgeline",
    spend: 288_000,
    impressions: 120_000,
    plays: 37_200,
    clicks: 1_320,
    bought: 70,
    orders: 68,
  },
] as const;
const UNASSIGNED_ORDERS = 42;
const DAYS = 7;
const ACCOUNT = "example";

/** Splits a whole number over the week without losing any of it. */
const share = (total: number, day: number) =>
  Math.floor((total * (day + 1)) / DAYS) - Math.floor((total * day) / DAYS);

/** Everything here is simulated. It ends three days ago, so its attribution window has closed. */
export function exampleResults(c: StudioCampaignView, today: string, now: string) {
  const last = addDays(today, -3);
  const days = Array.from({ length: DAYS }, (_, index) => addDays(last, index + 1 - DAYS));
  const first = days[0] ?? last;
  const createdAt = DateTime.formatIso(DateTime.makeUnsafe(Date.parse(first + "T16:00:00Z")));
  const clips = clipsOf(c.draft, c).map(({ placeholder: _, ...clip }) => clip);
  const versions = OPENINGS.map(({ name }, index): StudioVersion => ({
    id: `${c.id}-cut-${index + 1}`,
    campaignId: c.id,
    number: index + 1,
    name,
    parentId: index === 0 ? null : `${c.id}-cut-1`,
    createdAt,
    createdBy: "person",
    clips,
    durationFrames: totalFrames(clips),
    format: c.draft.format,
    changes: [],
    test: null,
    renderAssetId: null,
    renderStatus: "none",
    renderDetail: null,
    masterAssetId: null,
    shotMapping: "exact",
    approval: "approved",
    exports: [],
  }));
  const releases = OPENINGS.map(({ name }, index): StudioRelease => {
    const tag = `ALT-0${index + 1}`;
    const landingUrl = "https://strata.example/altitude";
    return {
      id: `${c.id}-release-${index + 1}`,
      clientId: c.client.id,
      campaignId: c.id,
      versionId: `${c.id}-cut-${index + 1}`,
      tag,
      name,
      channel: "meta_ads",
      accountId: ACCOUNT,
      caption: "Altitude. Made for the ridge.",
      offer: "",
      landingUrl,
      trackedUrl: trackedUrl(landingUrl, tag, "meta_ads", c.draft.name),
      scheduledAt: null,
      checkpointDays: 7,
      publisher: "demo",
      status: "ended",
      statusDetail: null,
      frozen: null,
      bindings: [
        {
          id: `${c.id}-binding-${index + 1}`,
          accountId: ACCOUNT,
          externalId: `810${index + 1}`,
          creativeId: null,
          effectiveFrom: first,
          effectiveTo: last,
          method: "import",
          verifiedAt: now,
        },
      ],
      controlReleaseId: null,
      hypothesis: "",
      liveAt: createdAt,
      simulated: true,
      createdAt,
    };
  });
  const facts = OPENINGS.flatMap((item, index) =>
    days.map((day, at): DailyFact => ({
      accountId: ACCOUNT,
      externalId: `810${index + 1}`,
      day,
      spendCents: share(item.spend, at),
      impressions: share(item.impressions, at),
      threeSecondPlays: share(item.plays, at),
      outboundClicks: share(item.clicks, at),
      purchases: share(item.bought, at),
      reach: null,
      views: null,
    })),
  );
  const order = (day: string, orderId: string, tag: string | null): StoreOrder => ({
    orderId,
    day,
    tag,
    visitAgeSeconds: tag === null ? null : 1_800,
    paid: true,
    canceled: false,
    netCents: 18_000,
  });
  const orders = days.flatMap((day, at) => [
    ...OPENINGS.flatMap((item, index) =>
      Array.from({ length: share(item.orders, at) }, (_, n) =>
        order(day, `${day}-${index + 1}-${n}`, `ALT-0${index + 1}`),
      ),
    ),
    ...Array.from({ length: share(UNASSIGNED_ORDERS, at) }, (_, n) =>
      order(day, `${day}-0-${n}`, null),
    ),
  ]);
  return {
    next: {
      ...c,
      versions,
      releases,
      draft: { ...c.draft, objective: "Purchases", parentVersionId: versions[0]?.id ?? null },
      imports: [
        {
          id: `${c.id}-results`,
          clientId: c.client.id,
          kind: "api" as const,
          name: "Example results",
          at: now,
          rows: facts.length + orders.length,
          summary: "Simulated ad and store results",
        },
      ],
    },
    window: { from: first, to: last },
    days,
    facts,
    orders,
    accountId: ACCOUNT,
  };
}
