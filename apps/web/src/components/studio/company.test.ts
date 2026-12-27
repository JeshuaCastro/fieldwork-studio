import type { StudioOverview } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { forCompany, suggestDefaults } from "./company";

it("suggests a starting mode and goal from the brief", () => {
  expect(suggestDefaults("Portrait photography to get bookings")).toEqual({
    start: "image",
    goal: "outbound_ctr",
  });
  expect(suggestDefaults("Write scripts that drive traffic")).toEqual({
    start: "agent",
    goal: "outbound_ctr",
  });
  expect(suggestDefaults("Short films for watch time")).toEqual({ start: "video", goal: "hold" });
  expect(suggestDefaults("Product images for sales")).toEqual({
    start: "image",
    goal: "purchases",
  });
});
it("keeps another company's work out of the feed and workflow picker", () => {
  const companies = ["north", "south"].map((id) => ({
    id,
    name: id,
    timezone: "UTC",
    currency: "USD",
    demo: false,
  }));
  const rows = companies.map(({ id }) => ({ campaignId: id + "-project" }));
  const data = {
    clients: companies,
    campaigns: companies.map(({ id }) => ({ id: id + "-project", clientId: id })),
    priorities: rows,
    series: rows,
    schedule: rows,
    workflows: companies.map(({ id }) => ({ clientId: id })),
  } as unknown as StudioOverview;
  for (const company of companies) {
    const selected = forCompany(data, company);
    expect(selected.clients).toEqual([company]);
    expect(selected.campaigns.map((c) => c.clientId)).toEqual([company.id]);
    expect(selected.workflows).toEqual([{ clientId: company.id }]);
    for (const entries of [selected.priorities, selected.series, selected.schedule]) {
      expect(entries).toEqual([{ campaignId: company.id + "-project" }]);
    }
  }
});
