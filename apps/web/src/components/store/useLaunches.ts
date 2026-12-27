import { useEffect, useRef } from "react";
import type { useNewProject } from "../studio/newProject";
import type { EnvironmentId, StudioShop } from "@t3tools/contracts";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";

export const useLaunches = (
  environmentId: EnvironmentId,
  shop: Pick<StudioShop, "id"> | undefined,
) =>
  useEnvironmentQuery(
    shop
      ? serverEnvironment.studioFreshLook({
          environmentId,
          input: { type: "shop.marketing", shopId: shop.id },
        })
      : null,
  );

/** The launches, asked for again whenever a project or the store's access changes. */
export function useCurrentLaunches(
  { environmentId, data }: Pick<ReturnType<typeof useNewProject>, "environmentId" | "data">,
  shop: StudioShop | undefined,
) {
  const launches = useLaunches(environmentId, shop);
  const { refresh } = launches;
  const changed = [
    ...(shop?.scopes ?? []),
    ...(data?.campaigns ?? []).map((c) => c.updatedAt),
  ].join();
  const seen = useRef(changed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The server works launches out from its projects and only answers when asked.
  useEffect(() => {
    if (seen.current === changed) return;
    seen.current = changed;
    refresh();
  }, [changed, refresh]);
  return launches;
}

export const pageUrl = (shop: Pick<StudioShop, "url">, handle: string) =>
  URL.canParse(shop.url) ? new URL(`/pages/${handle}`, shop.url).toString() : null;

/** The published landing page for a product, which beats the theme's own product page. */
export function usePageLink(environmentId: EnvironmentId, shop: StudioShop, handle: string) {
  const { data } = useLaunches(environmentId, shop);
  const page = data?.launches?.find((item) => item.handle === handle)?.page;
  return page?.state === "live" ? pageUrl(shop, page.handle) : null;
}
