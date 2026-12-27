import { useGT } from "gt-react";
import type {
  EnvironmentId,
  StudioBrandProfile,
  StudioClient,
  StudioOverview,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";

export function suggestDefaults(description: string): Pick<StudioBrandProfile, "start" | "goal"> {
  const start = /\b(photos?|photography|stills?|carousels?|images?|posters?|lookbooks?)\b/iu.test(
    description,
  )
    ? "image"
    : /\b(scripts?|plan|planning|storyboards?|briefs?|copywriting)\b/iu.test(description)
      ? "agent"
      : "video";
  const goal =
    /\b(leads?|bookings?|appointments?|inquiries|sign[ -]?ups?|subscribers?|clicks?|traffic|visits?|ctr)\b/iu.test(
      description,
    )
      ? "outbound_ctr"
      : /\b(retention|watch time|hooks?|hold)\b/iu.test(description)
        ? "hold"
        : /\b(sales?|sell|orders?|purchases?|revenue|conversions?|shop)\b/iu.test(description)
          ? "purchases"
          : "reach";
  return { start, goal };
}

export function forCompany(data: StudioOverview, company: StudioClient): StudioOverview {
  const campaigns = data.campaigns.filter((c) => c.clientId === company.id);
  const ids = new Set(campaigns.map((c) => c.id));
  return {
    ...data,
    clients: [company],
    campaigns,
    priorities: data.priorities.filter((p) => ids.has(p.campaignId)),
    schedule: data.schedule.filter((p) => ids.has(p.campaignId)),
    series: (data.series ?? []).filter((p) => ids.has(p.campaignId)),
    workflows: (data.workflows ?? []).filter((w) => w.clientId === company.id),
    shops: (data.shops ?? []).filter((shop) => shop.clientId === company.id),
    sources: (data.sources ?? []).filter((source) => source.clientId === company.id),
    sites: (data.sites ?? []).filter((site) => site.clientId === company.id),
  };
}

export function useCompany(
  environmentId: EnvironmentId | null,
  overview: StudioOverview | undefined | null,
) {
  const [selected, chooseCompany] = useLocalStorage(
    "fieldwork:company:" + environmentId,
    "",
    Schema.String,
  );
  const companies = overview?.clients.filter((c) => !c.demo) ?? [];
  const company = companies.find((c) => c.id === selected) ?? companies[0];
  const data = overview && company ? forCompany(overview, company) : overview;
  return { company, companies, chooseCompany, data };
}

export function useCompanyGoals() {
  const gt = useGT();
  return [
    { id: "reach", name: gt`Views` },
    { id: "hold", name: gt`Watched 3 seconds` },
    { id: "outbound_ctr", name: gt`Click-through rate` },
    { id: "purchases", name: gt`Cost per purchase` },
  ] as const;
}
