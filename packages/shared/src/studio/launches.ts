import type {
  StudioLaunch,
  StudioLaunchStep,
  StudioShopMarketing,
  StudioSite,
} from "@t3tools/contracts";

/** With no order in this many visits, the real rate is very likely under 3%. */
export const ENOUGH_CLICKS = 100;
const ENOUGH_ORDERS = 5;
const ENOUGH_IMPRESSIONS = 5_000;
const WEAK_CLICK_RATE = 0.01;
/** People who see a normal post have to go to the profile for the link, so far fewer do. */
const WEAK_ORGANIC_RATE = 0.001;

type Post = StudioLaunch["posts"][number];
type Building = Pick<
  StudioLaunch,
  "id" | "productId" | "handle" | "title" | "image" | "currency"
> & {
  page: StudioLaunch["page"];
  projects: Array<StudioLaunch["projects"][number]>;
  posts: Post[];
};

const paid = (post: Post) =>
  post.channel === "meta_ads" || post.channel === "tiktok_ads" || post.channel === "google_ads";
const words = (handle: string) => {
  const text = handle.replace(/[-_]+/gu, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};
const add = (posts: ReadonlyArray<Post>, key: "netCents" | "spendCents") =>
  posts.reduce<number | null>(
    (sum, post) => (sum === null || post[key] === null ? null : sum + post[key]),
    0,
  );
const known = (post: Post): post is Post & { clicks: number; orders: number } =>
  post.clicks !== null && post.orders !== null;

/** What the numbers support doing next. Too few visits is an answer too. */
function read(posts: ReadonlyArray<Post>) {
  const counted = posts.filter(known);
  const clicks = counted.reduce((sum, post) => sum + post.clicks, 0);
  const orders = counted.reduce((sum, post) => sum + post.orders, 0);
  const netCents = add(counted, "netCents");
  const spendCents = add(counted, "spendCents");
  const measured = counted.length ? { clicks, orders, netCents, spendCents } : null;
  const step = (): StudioLaunchStep => {
    if (!measured) return "connect_results";
    if (clicks < ENOUGH_CLICKS && orders < ENOUGH_ORDERS) {
      // Organic reach without a single tracked visit can mean a missing bio link.
      const seen = counted.filter(
        (post) => post.impressions !== null && (paid(post) || post.clicks > 0),
      );
      const impressions = seen.reduce((sum, post) => sum + (post.impressions ?? 0), 0);
      const visits = seen.reduce((sum, post) => sum + post.clicks, 0);
      const weak = seen.reduce(
        (sum, post) =>
          sum + (post.impressions ?? 0) * (paid(post) ? WEAK_CLICK_RATE : WEAK_ORGANIC_RATE),
        0,
      );
      return impressions >= ENOUGH_IMPRESSIONS && visits < weak ? "new_opening" : "wait";
    }
    if (orders === 0) return "fix_page";
    if (spendCents !== null && netCents !== null && spendCents > netCents) return "cut_spend";
    return "scale";
  };
  const best = counted.toSorted(
    (a, b) => b.orders - a.orders || (b.netCents ?? 0) - (a.netCents ?? 0) || b.clicks - a.clicks,
  )[0];
  return { measured, step: step(), best };
}

/** Joins drafted pages, Studio projects and their posts around the product they are about. */
export function launchesOf(
  sites: ReadonlyArray<Pick<StudioSite, "id" | "pages">>,
  marketing: StudioShopMarketing,
  currency: string,
): StudioLaunch[] {
  const groups = new Map<string, Building>();
  const pages = sites.flatMap((site) => site.pages.map((page) => ({ site, page })));
  const at = (id: string, make: () => Omit<Building, "id" | "projects" | "posts" | "currency">) => {
    const found = groups.get(id);
    if (found) return found;
    const group = { id, currency, projects: [], posts: [], ...make() };
    groups.set(id, group);
    return group;
  };
  const stateOf = ({ remote }: StudioSite["pages"][number]) =>
    !remote?.pageId ? "draft" : remote.live ? "live" : "hidden";
  const rank = { draft: 0, hidden: 1, live: 2 } as const;
  for (const { site, page } of pages) {
    const { product } = page;
    if (!product) continue;
    const group = at("product:" + product.handle, () => ({
      productId: product.id,
      handle: product.handle,
      title: product.title,
      image: product.images[0] ?? null,
      page: null,
    }));
    const state = stateOf(page);
    // The furthest along is the one customers reach. Sites come newest first.
    if (!group.page || rank[state] > rank[group.page.state])
      group.page = { siteId: site.id, pageId: page.id, handle: page.handle, state };
  }
  const groupFor = (path: string) => {
    const [, kind, handle] = /^\/(products|pages)\/([^/]+)/u.exec(path) ?? [];
    const drafted = kind === "pages" ? pages.find(({ page }) => page.handle === handle) : undefined;
    const product = drafted?.page.product?.handle ?? (kind === "products" ? handle : undefined);
    if (product)
      return at("product:" + product, () => ({
        productId: null,
        handle: product,
        title: words(product),
        image: null,
        page: null,
      }));
    return at("path:" + path, () => ({
      productId: null,
      handle: null,
      title: drafted?.page.title ?? (handle ? words(handle) : path),
      image: drafted?.page.sections.flatMap((section) => section.images)[0] ?? null,
      page: drafted
        ? {
            siteId: drafted.site.id,
            pageId: drafted.page.id,
            handle: drafted.page.handle,
            state: stateOf(drafted.page),
          }
        : null,
    }));
  };
  for (const row of marketing) {
    const { campaignId, name, ready } = row;
    const joined = new Set<Building>();
    if (row.destination) joined.add(groupFor(row.destination));
    for (const post of row.posts) {
      const group = groupFor(post.destination);
      group.posts.push({ ...post, campaignId });
      joined.add(group);
    }
    for (const group of joined) group.projects.push({ campaignId, name, ready });
  }
  return [...groups.values()]
    .map((group): StudioLaunch => {
      const running = group.posts.filter(
        (post) => post.status === "live" || post.status === "ended",
      );
      const { measured, step, best } = read(running);
      const done = (next: StudioLaunchStep, campaignId?: string, postId?: string) => ({
        ...group,
        measured,
        step: next,
        campaignId: campaignId ?? null,
        postId: postId ?? null,
      });
      const unlinked = group.posts.find((post) => post.status === "awaiting_confirmation");
      if (unlinked) return done("confirm_post", unlinked.campaignId, unlinked.id);
      const pending = group.posts.find((p) => p.status === "failed" || p.status === "draft");
      if (pending) return done("post", pending.campaignId, pending.id);
      const ready = group.projects.find((project) => project.ready > 0);
      const verdict = running.length > 0 && !["wait", "connect_results"].includes(step);
      if (verdict) return done(step, best?.campaignId, best?.id);
      if (ready) return done("post", ready.campaignId);
      if (running.length) return done(step, running[0]?.campaignId, running[0]?.id);
      if (group.posts[0]) return done("post", group.posts[0].campaignId, group.posts[0].id);
      if (group.page?.state === "draft") return done("send_page");
      if (group.page?.state === "hidden") return done("publish_page");
      const [project] = group.projects;
      return project ? done("finish_content", project.campaignId) : done("make_content");
    })
    .toSorted((a, b) => b.posts.length - a.posts.length || b.projects.length - a.projects.length);
}
