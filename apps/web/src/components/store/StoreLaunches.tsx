import type { StudioLaunch, StudioShop, StudioSiteSummary } from "@t3tools/contracts";
import { ENOUGH_CLICKS } from "@t3tools/shared/studio/launches";
import { moneyOf, sizedImage } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import { ArrowRightIcon, ChevronRightIcon, ImageIcon, RefreshCwIcon } from "lucide-react";
import { Fragment, useState } from "react";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery, useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Count } from "../FieldworkDetails";
import { BrandLogo } from "../studio/BrandLogo";
import { IconAction } from "../studio/IconAction";
import type { useNewProject } from "../studio/newProject";
import { useOpenProject } from "../studio/openStudio";
import { Activity } from "../studio/StudioLoading";
import { PostDialog } from "../studio/PostDesk";
import { useChannels } from "../studio/studioNames";
import { Button } from "../ui/button";
import { useOpenStore } from "./openStore";
import { askSiteChat } from "./StoreChat";
import { UgcTest } from "./UgcTest";
import { pageUrl, useCurrentLaunches } from "./useLaunches";

type Projects = ReturnType<typeof useNewProject>;
interface Props {
  projects: Projects;
  shop: StudioShop;
  sites: ReadonlyArray<StudioSiteSummary>;
  /** Opens the store's access with sales ticked. */
  allowSales: () => void;
}

const readsSales = (shop: StudioShop) =>
  shop.scopes.includes("read_orders") && shop.scopes.includes("read_reports");

/** Every product being tested, from its page to what it sold, and the one thing to do next. */
export function StoreLaunches({ children, ...props }: Props & { children: React.ReactNode }) {
  const gt = useGT();
  const { projects, shop } = props;
  const { data, error, refresh, isPending } = useCurrentLaunches(projects, shop);
  const launches = data?.launches;
  const [reading, read] = useState(false);
  const measure = async () => {
    read(true);
    await projects.run({ type: "shop.measure", shopId: shop.id });
    read(false);
    refresh();
  };
  if (!launches)
    return error ? (
      <p role="alert" className="flex items-center gap-2 text-sm">
        {error}
        <Button size="sm" variant="outline" onClick={refresh}>{gt`Retry`}</Button>
      </p>
    ) : (
      <Activity />
    );
  if (!launches.length)
    return (
      <>
        <div className="grid gap-1 py-1">
          <h2 className="text-2xl font-semibold leading-tight tracking-tight">{gt`Test a product`}</h2>
          <p className="max-w-xl text-sm text-muted-foreground">{gt`Give it a page, make a few videos that lead there, and see here which one sells.`}</p>
        </div>
        {children}
      </>
    );
  return (
    <section className="grid gap-4" aria-label={gt`Launches`}>
      <div className="flex items-center gap-2.5">
        <h2 className="text-2xl font-semibold leading-tight tracking-tight">{gt`Launches`}</h2>
        <Count>{launches.length}</Count>
        <span className="ms-auto text-xs text-muted-foreground">{gt`Last 28 complete days`}</span>
        <IconAction label={gt`Refresh results`} disabled={reading} onClick={() => void measure()}>
          {isPending || reading ? <Activity /> : <RefreshCwIcon />}
        </IconAction>
      </div>
      <ul className="grid gap-3">
        {launches.map((launch) => (
          <Launch key={launch.id} {...props} launch={launch} measure={measure} />
        ))}
      </ul>
    </section>
  );
}

export function useAdvice(
  launch: StudioLaunch,
  shop: StudioShop,
): { text: string; action: string } {
  const gt = useGT();
  const { measured, posts, currency } = launch;
  const clicks = measured?.clicks ?? 0;
  const orders = measured?.orders ?? 0;
  const rate = clicks > 0 ? ((orders / clicks) * 100).toFixed(1) : "0";
  const best = posts.find((post) => post.id === launch.postId)?.name ?? "";
  const money = (cents: number | null | undefined) => moneyOf((cents ?? 0) / 100, currency);
  switch (launch.step) {
    case "send_page":
      return {
        text: gt`The page is a draft. Finish it and send it to Shopify.`,
        action: gt`Finish page`,
      };
    case "publish_page":
      return {
        text: gt`The page is in Shopify, but customers can’t open it yet.`,
        action: gt`Publish page`,
      };
    case "make_content":
      return { text: gt`The page is live. Now make videos that lead to it.`, action: gt`Make UGC` };
    case "finish_content":
      return {
        text: gt`Generate the openings, then keep the ones worth posting.`,
        action: gt`Continue in Studio`,
      };
    case "post":
      return {
        text: gt`Videos are ready. Post them with this product’s link.`,
        action: gt`Post videos`,
      };
    case "confirm_post":
      return {
        text: gt`Add the link of the post you made, so its results can be counted.`,
        action: gt`Add post link`,
      };
    case "connect_results":
      return readsSales(shop)
        ? {
            text: gt`Posts are out. Their numbers show here after the first full day.`,
            action: gt`Check now`,
          }
        : {
            text: gt`Posts are out. Let Fieldwork read Shopify orders and visits to see what they sell.`,
            action: gt`Allow sales`,
          };
    case "wait":
      return {
        text:
          clicks === 0 && orders === 0
            ? gt`No tracked visits yet. Check the tracked link in Videos against the link on your profile or ad before changing the creative.`
            : orders > 0
              ? gt`Visits: ${{ clicks }}, orders: ${{ orders }}. A good sign, but too early to call.`
              : gt`Visits so far: ${{ clicks }}. Wait for about ${{ count: ENOUGH_CLICKS }} before judging the page.`,
        action: gt`See results`,
      };
    case "new_opening":
      return {
        text: gt`Plenty of people saw this, but very few came to the store. Try different openings.`,
        action: gt`Make new openings`,
      };
    case "fix_page":
      return {
        text: gt`${{ clicks }} visits and no orders. The videos bring people in, so work on the page, price or offer.`,
        action: gt`Improve page`,
      };
    case "cut_spend":
      return {
        text: gt`Ads cost ${{ spend: money(measured?.spendCents) }} and brought in ${{ net: money(measured?.netCents) }}. Find a stronger opening before spending more.`,
        action: gt`Make new openings`,
      };
    case "scale":
      return {
        text: gt`${{ rate }}% of visits order. “${{ name: best }}” sells the most, so make more like it.`,
        action: gt`Build on the winner`,
      };
  }
}

/** What one launch needs next, and doing it without leaving the page when that is possible. */
export function useLaunchStep({
  projects,
  shop,
  sites,
  launch,
  allowSales,
  measure,
}: Props & { launch: StudioLaunch; measure: () => Promise<void> }) {
  const gt = useGT();
  const { environmentId, run } = projects;
  const open = useOpenProject(environmentId);
  const openStore = useOpenStore();
  const [making, make] = useState(false);
  const [posting, post] = useState(false);
  const [busy, wait] = useState(false);
  const { page, measured, step } = launch;
  const { text, action } = useAdvice(launch, shop);
  const catalog = useEnvironmentQueryData(
    launch.handle && !(launch.productId && launch.image)
      ? serverEnvironment.studioLook({
          environmentId,
          input: { type: "shop.products", shopId: shop.id, query: "" },
        })
      : null,
  );
  const listed = catalog?.shopProducts?.items.find((item) => item.handle === launch.handle);
  const productId = launch.productId ?? listed?.id ?? null;
  const image = launch.image ?? listed?.image ?? null;
  const title = listed?.title ?? launch.title;
  const improve = async () => {
    if (page) {
      const site = sites.find((item) => item.id === page.siteId);
      if (site)
        askSiteChat(
          projects,
          shop,
          site,
          gt`${{ clicks: measured?.clicks ?? 0 }} people came to this page from our videos and nobody ordered. Compare the page with the promise the videos make. Find what could stop someone from buying and suggest the most important change first.`,
        );
      return openStore(page.siteId, page.pageId);
    }
    if (!productId) return open(launch.campaignId ?? "", { target: "report" });
    const made = await run({
      type: "site.create",
      custom: true,
      clientId: shop.clientId,
      shopId: shop.id,
      name: title.slice(0, 64).trim(),
      productIds: [productId],
    });
    if (made?.id) openStore(made.id, made.firstProductPageId ?? null);
  };
  const act = async () => {
    const { campaignId, postId: refId } = launch;
    if (step === "connect_results") return readsSales(shop) ? measure() : allowSales();
    if (step === "fix_page") return improve();
    if (page && step === "send_page") return openStore(page.siteId, page.pageId);
    if (page && step === "publish_page") {
      // A refusal explains itself in the editor, where the page can be sent again.
      const done = await run({
        type: "page.publish",
        siteId: page.siteId,
        pageId: page.pageId,
        live: true,
      });
      return done ? undefined : openStore(page.siteId, page.pageId);
    }
    if (campaignId && refId && (step === "new_opening" || step === "cut_spend"))
      return open(campaignId, { view: "ugc", refId, write: "lines" });
    if (["make_content", "new_opening", "cut_spend"].includes(step) && productId) return make(true);
    if (!campaignId) return;
    if (step === "finish_content") return open(campaignId, { target: "canvas" });
    if (step === "post" || step === "confirm_post") return post(true);
    if (step === "scale" && refId) return open(campaignId, { view: "ugc", refId, write: "lines" });
    return open(campaignId, { target: "report", refId });
  };
  return {
    title,
    image,
    text,
    action,
    busy,
    act: () => {
      wait(true);
      void act().finally(() => wait(false));
    },
    dialog:
      making && productId ? (
        <LaunchUgc
          projects={projects}
          shop={shop}
          productId={productId}
          landingUrl={page?.state === "live" ? pageUrl(shop, page.handle) : null}
          close={() => make(false)}
        />
      ) : posting && launch.campaignId ? (
        <PostDialog
          environmentId={environmentId}
          campaignId={launch.campaignId}
          refId={launch.postId}
          close={() => post(false)}
        />
      ) : null,
  };
}

function Launch(props: Props & { launch: StudioLaunch; measure: () => Promise<void> }) {
  const gt = useGT();
  const channels = useChannels();
  const { projects, shop, launch, allowSales } = props;
  const open = useOpenProject(projects.environmentId);
  const { title, image, text, action, act, busy, dialog } = useLaunchStep(props);
  const { page, posts, measured, step } = launch;
  const out = posts.filter((post) => post.status === "live" || post.status === "ended").length;
  const ready = launch.projects.reduce((sum, project) => sum + project.ready, 0);
  const stages = [
    {
      name: gt`Page`,
      done: page ? page.state === "live" : launch.projects.length > 0,
      now: ["send_page", "publish_page", "fix_page"],
      value: !page
        ? launch.handle
          ? gt`Product page`
          : gt`Store page`
        : page.state === "live"
          ? gt`Live`
          : page.state === "hidden"
            ? gt`Hidden`
            : gt`Draft`,
    },
    {
      name: gt`Content`,
      done: ready > 0 || posts.length > 0,
      now: ["make_content", "finish_content", "new_opening", "cut_spend", "scale"],
      value: ready
        ? gt`${{ count: ready }} ready`
        : posts.length
          ? gt`Made`
          : launch.projects.length
            ? gt`In Studio`
            : "–",
    },
    {
      name: gt`Posts`,
      done: out > 0,
      now: ["post", "confirm_post"],
      value: out ? gt`${{ count: out }} live` : "–",
    },
    {
      name: gt`Sales`,
      done: (measured?.orders ?? 0) > 0,
      now: ["connect_results", "wait"],
      value: measured
        ? measured.netCents === null
          ? measured.orders === 1
            ? gt`1 order`
            : gt`${{ count: measured.orders }} orders`
          : moneyOf(measured.netCents / 100, launch.currency)
        : "–",
    },
  ];
  return (
    <li className="grid gap-3 rounded-2xl border bg-card p-3 text-sm shadow-xs">
      <div className="flex min-w-0 items-center gap-4">
        <span className="grid size-20 shrink-0 place-items-center overflow-hidden rounded-xl bg-muted text-muted-foreground">
          {image ? (
            <img
              src={sizedImage(image.url, 200)}
              alt=""
              loading="lazy"
              className="size-full object-cover"
            />
          ) : (
            <ImageIcon className="size-5" />
          )}
        </span>
        <div className="grid min-w-0 flex-1 gap-2">
          <h3 className="truncate text-base font-semibold tracking-tight" dir="auto">
            {title}
          </h3>
          <dl className="grid grid-cols-4">
            {stages.map((stage) => {
              const current = stage.now.includes(step);
              return (
                <div key={stage.name} className="grid min-w-0 gap-1">
                  <span
                    aria-hidden
                    className={cn(
                      "me-1 h-0.75 rounded-full",
                      current ? "bg-primary" : stage.done ? "bg-foreground/45" : "bg-foreground/10",
                    )}
                  />
                  <dt className="text-xs text-muted-foreground">{stage.name}</dt>
                  <dd
                    className={cn(
                      "truncate font-medium tabular-nums",
                      !stage.done && !current && "text-muted-foreground",
                    )}
                  >
                    {stage.value}
                  </dd>
                </div>
              );
            })}
          </dl>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-xl bg-muted/60 py-2 ps-3 pe-2">
        <p className="min-w-0 flex-[1_1_18rem]">{text}</p>
        <Button size="sm-pill" variant="send" disabled={busy} onClick={act}>
          {busy ? <Activity /> : null}
          {action}
          <ArrowRightIcon />
        </Button>
      </div>
      {posts.length ? (
        <details className="group px-1">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" />
            {gt`Compare posts`}
          </summary>
          <div className="mt-2 grid grid-cols-[minmax(0,1fr)_repeat(4,auto)] items-center gap-x-5 gap-y-1.5 text-end tabular-nums">
            <span />
            {[gt`Views`, gt`Visits`, gt`Orders`, gt`Net sales`].map((name) => (
              <span key={name} className="text-xs text-muted-foreground">
                {name}
              </span>
            ))}
            {posts.map((post) => (
              <Fragment key={post.id}>
                <button
                  type="button"
                  className="flex min-w-0 cursor-pointer items-center gap-2 text-start hover:underline"
                  onClick={() => open(post.campaignId, { target: "report", refId: post.id })}
                >
                  <BrandLogo brand={post.channel} className="size-3.5 shrink-0" />
                  <span className="truncate" dir="auto">
                    {post.name}
                  </span>
                  <span className="sr-only">
                    {channels.find((c) => c.id === post.channel)?.name ?? post.channel}
                  </span>
                </button>
                <span>{post.impressions?.toLocaleString() ?? "–"}</span>
                <span>{post.clicks?.toLocaleString() ?? "–"}</span>
                <span>{post.orders?.toLocaleString() ?? "–"}</span>
                <span>
                  {post.netCents === null ? "–" : moneyOf(post.netCents / 100, launch.currency)}
                </span>
              </Fragment>
            ))}
          </div>
          {readsSales(shop) ? (
            <p className="mt-2 text-xs text-muted-foreground">{gt`A dash means the channel or store has not reported it. Orders count when someone bought within a day of a tagged visit.`}</p>
          ) : (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {gt`Fieldwork can’t read this store’s visits and orders yet.`}
              {step === "connect_results" ? null : (
                <Button size="sm" variant="outline" onClick={allowSales}>{gt`Allow sales`}</Button>
              )}
            </div>
          )}
        </details>
      ) : null}
      {projects.error &&
      busy === false &&
      (step === "publish_page" || step === "connect_results") ? (
        <p role="alert" className="px-1 text-xs text-destructive-foreground">
          {projects.error}
        </p>
      ) : null}
      {dialog}
    </li>
  );
}

function LaunchUgc({
  projects,
  shop,
  productId,
  landingUrl,
  close,
}: {
  projects: Projects;
  shop: StudioShop;
  productId: string;
  landingUrl: string | null;
  close: () => void;
}) {
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId: projects.environmentId,
      input: { type: "shop.product", shopId: shop.id, productId },
    }),
  );
  const product = data?.shopProduct;
  if (!product)
    return error ? (
      <p role="alert" className="px-1 text-xs text-destructive-foreground">
        {error}
      </p>
    ) : (
      <Activity />
    );
  return (
    <UgcTest
      projects={projects}
      shop={shop}
      product={product}
      landingUrl={landingUrl ?? product.url}
      close={close}
    />
  );
}
