import { createFileRoute } from "@tanstack/react-router";

import { StorePage } from "../components/store/StorePage";

export const Route = createFileRoute("/_chat/store")({
  validateSearch: (search: Record<string, unknown>,): { site?: string; page?: string; section?: string } => ({
    ...(typeof search.site === "string" ? { site: search.site } : {}),
    ...(typeof search.page === "string" ? { page: search.page } : {}),
    ...(typeof search.section === "string" ? { section: search.section } : {}),
  }),
  component: StoreRoute,
});

function StoreRoute() {
  const { site, page, section } = Route.useSearch();
  return <StorePage siteId={site ?? null} pageId={page ?? null} sectionId={section ?? null} />;
}
