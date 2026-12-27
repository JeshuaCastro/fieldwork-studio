import type { EnvironmentId, StudioPriority } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";

export const STUDIO_VIEWS = ["board", "ugc", "make", "edit", "cut", "results"] as const;
export type StudioView = (typeof STUDIO_VIEWS)[number];

/** What to have written as soon as the page is open: the prompt, or new lines for a clip that did well. */
export const STUDIO_WRITES = ["prompt", "lines"] as const;
export type StudioWrites = (typeof STUDIO_WRITES)[number];

const VIEW_OF = {
  canvas: "make",
  round: "make",
  thread: "make",
  series: "make",
  versions: "cut",
  release: "cut",
  report: "results",
} as const satisfies Record<StudioPriority["target"], StudioView>;

/** Opens a project with the thing someone came for already in view. */
export function useOpenProject(environmentId: EnvironmentId) {
  const navigate = useNavigate();
  return (
    campaignId: string,
    to: {
      target?: StudioPriority["target"];
      refId?: string | null;
      view?: StudioView;
      write?: StudioWrites;
    } = {},
  ) =>
    void navigate({
      to: "/studio/$environmentId/$campaignId",
      params: { environmentId, campaignId },
      search: {
        ...(to.view ? { view: to.view } : to.target ? { view: VIEW_OF[to.target] } : {}),
        ...(to.refId ? { ref: to.refId } : {}),
        ...(to.write ? { write: to.write } : {}),
      },
    });
}
