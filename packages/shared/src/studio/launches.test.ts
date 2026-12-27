import type { StudioShopMarketing } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { launchesOf } from "./launches.ts";

type Post = StudioShopMarketing[number]["posts"][number];
const post = (id: string, patch: Partial<Post> = {}): Post => ({
  id,
  name: id,
  channel: "tiktok",
  status: "live",
  destination: "/products/lamp",
  clicks: 0,
  orders: 0,
  netCents: 0,
  impressions: 0,
  spendCents: null,
  ...patch,
});
const project = (posts: Post[], ready = 0): StudioShopMarketing[number] => ({
  campaignId: "c",
  name: "Lamp",
  from: "2026-11-24",
  to: "2026-12-21",
  currency: "USD",
  connected: true,
  lastSync: null,
  posts,
  destination: "/products/lamp",
  ready,
});
const next = (posts: Post[], ready = 0) => launchesOf([], [project(posts, ready)], "USD")[0];

it("only judges a product once the numbers can carry it", () => {
  expect(next([])?.step).toBe("finish_content");
  expect(next([], 2)?.step).toBe("post");
  expect(next([post("a", { status: "awaiting_confirmation" })])?.step).toBe("confirm_post");
  for (const status of ["draft", "failed", "approved"] as const)
    expect(next([post("a", { status })])).toMatchObject({
      step: "post",
      postId: "a",
      campaignId: "c",
    });
  expect(next([post("a", { clicks: null, orders: null })])?.step).toBe("connect_results");
  // Clicks alone say nothing about sales, so the missing orders are not read as zero.
  expect(next([post("a", { clicks: 900, orders: null })])).toMatchObject({
    step: "connect_results",
    measured: null,
  });
  expect(next([post("a", { clicks: 99 })])?.step).toBe("wait");
  // An ad can be tapped. A normal post sends people to the profile first, so it gets more slack.
  expect(next([post("a", { clicks: 20, impressions: 9000 })])?.step).toBe("wait");
  expect(next([post("a", { clicks: 0, impressions: 9000 })])?.step).toBe("wait");
  expect(next([post("a", { clicks: 5, impressions: 9000 })])?.step).toBe("new_opening");
  expect(next([post("a", { clicks: 20, impressions: 9000, channel: "meta_ads" })])?.step).toBe(
    "new_opening",
  );
  expect(next([post("a", { clicks: 60 }), post("b", { clicks: 60 })])?.step).toBe("fix_page");
  expect(
    next([post("a", { clicks: 200, orders: 2, netCents: 9600, spendCents: 20000 })])?.step,
  ).toBe("cut_spend");
  expect(
    next([
      post("a", { clicks: 150, orders: 1, netCents: 4800 }),
      post("b", { clicks: 90, orders: 4, netCents: 19200 }),
    ]),
  ).toMatchObject({ step: "scale", postId: "b", measured: { clicks: 240, orders: 5 } });
});

it("joins a landing page and the product page into one launch", () => {
  const item = { id: "p1", handle: "lamp", title: "Ridge lamp", images: [] };
  const page = {
    id: "page",
    title: "Lamp",
    handle: "lamp-offer",
    product: item,
    sections: [],
    remote: { pageId: "gid", live: false },
  };
  const sites = [{ id: "site", pages: [page] }] as unknown as Parameters<typeof launchesOf>[0];
  expect(launchesOf(sites, [], "USD")).toMatchObject([
    { title: "Ridge lamp", step: "publish_page", page: { state: "hidden", handle: "lamp-offer" } },
  ]);
  const joined = launchesOf(
    sites,
    [project([post("a"), post("b", { destination: "/pages/lamp-offer" })])],
    "USD",
  );
  expect(joined).toHaveLength(1);
  expect(joined[0]).toMatchObject({ productId: "p1", projects: [{ campaignId: "c" }] });
  expect(joined[0]?.posts).toHaveLength(2);
});
