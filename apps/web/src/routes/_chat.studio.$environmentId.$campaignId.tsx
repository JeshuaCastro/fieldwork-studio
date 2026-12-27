import { EnvironmentId } from "@t3tools/contracts";
import { createFileRoute } from "@tanstack/react-router";

import {
  STUDIO_VIEWS,
  STUDIO_WRITES,
  type StudioView,
  type StudioWrites,
} from "../components/studio/openStudio";
import { StudioProject } from "../components/studio/StudioProject";

export const Route = createFileRoute("/_chat/studio/$environmentId/$campaignId")({
  validateSearch: (search: Record<string, unknown>): { view?: StudioView; ref?: string; write?: StudioWrites } => {
    const write = STUDIO_WRITES.find((item) => item === search.write);
    const view = STUDIO_VIEWS.find((item) => item === search.view);
    return {
      ...(view ? { view } : {}),
      ...(typeof search.ref === "string" ? { ref: search.ref } : {}),
      ...(write ? { write } : {}),
    };
  },
  component: StudioRoute,
});

function StudioRoute() {
  const { environmentId, campaignId } = Route.useParams();
  const { view, ref, write } = Route.useSearch();
  return (
    <StudioProject
      key={campaignId}
      environmentId={EnvironmentId.make(environmentId)}
      campaignId={campaignId}
      view={view ?? null}
      refId={ref ?? null}
      write={write ?? null}
    />
  );
}
