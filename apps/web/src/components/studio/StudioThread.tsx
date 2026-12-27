import type { EnvironmentId, ProjectId, StudioCampaignView, ThreadId } from "@t3tools/contracts";
import { prioritiesOf, recentWork } from "@t3tools/shared/studio/priorities";
import { useGT } from "gt-react";
import { ClapperboardIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ReviewCompany } from "./CompanyReview";
import { useCompanyThread } from "./companyThread";
import { useNewProject } from "./newProject";
import { useOpenProject } from "./openStudio";
import { Poster } from "./StudioMedia";
import { useStudio } from "./useStudio";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useOpenStore } from "../store/openStore";

/** Opens the project this chat works on, or starts one that the chat can work on. */
export function StudioButton({
  environmentId,
  threadId,
  projectId,
  title,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  projectId: ProjectId | null;
  title: string;
}) {
  const gt = useGT();
  const { session, loading } = useStudio(environmentId, { threadId });
  const projects = useNewProject(environmentId);
  const [{ id }] = useCompanyThread(environmentId);
  const { create, brands, opening } = projects;
  const open = useOpenProject(environmentId);
  if (id === threadId) return <ReviewCompany key={threadId} projects={projects} title={title} />;
  return (
    <SharedTooltipTrigger
      label={gt`Open Studio`}
      render={
        <Button
          size="xs"
          variant="ghost-muted"
          aria-label={gt`Open Studio`}
          disabled={loading || opening}
          onClick={async () => {
            const id =
              session?.campaign.id ??
              (await create({
                brief: "",
                name: title,
                brandId:
                  brands.find((c) => c.setupThreadId === threadId)?.id ??
                  projects.company?.id ??
                  null,
                brandName: "",
                files: [],
                threadId,
                ...(projectId ? { projectId } : {}),
              }));
            if (id) open(id);
          }}
        />
      }
    >
      <ClapperboardIcon />
      <span className="hidden sm:inline">{gt`Studio`}</span>
    </SharedTooltipTrigger>
  );
}

function useStage(c: StudioCampaignView, now: string) {
  const gt = useGT();
  const live = c.releases.findLast((r) => r.status === "live");
  const planned = c.releases.find((r) => r.scheduledAt && r.status === "approved")?.scheduledAt;
  if (live) {
    if (!live.liveAt) return gt`Live`;
    const day = Math.max(1, 1 + Math.floor((Date.parse(now) - Date.parse(live.liveAt)) / 86400000));
    return day > live.checkpointDays
      ? gt`Live · Day ${{ day }}`
      : gt`Live · Day ${{ day }} of ${{ total: live.checkpointDays }}`;
  }
  if (planned) return gt`Planned for ${{ when: new Date(planned).toLocaleDateString() }}`;
  if (c.releases.some((r) => r.status === "awaiting_confirmation")) return gt`Check delivery`;
  if (c.versions.at(-1)?.approval === "approved") return gt`Approved`;
  return c.versions.length ? gt`In review` : gt`Draft`;
}

function Strip({
  environmentId,
  campaign: c,
}: {
  environmentId: EnvironmentId;
  campaign: StudioCampaignView;
}) {
  const gt = useGT();
  const open = useOpenProject(environmentId);
  const [now] = useState(() => new Date().toISOString());
  const stage = useStage(c, now);
  const [need] = prioritiesOf(c, now);
  const recent = recentWork(c, 3);
  return (
    <div className="flex min-w-0 items-center gap-2 px-1 pb-2 text-xs text-muted-foreground">
      <Button size="xs" variant="ghost" className="min-w-0 shrink" onClick={() => open(c.id)}>
        {recent.length ? (
          <span className="flex shrink-0 -space-x-1">
            {recent.map((id) => (
              <span
                key={id}
                className="size-6 overflow-hidden rounded-md bg-muted ring-1 ring-background"
              >
                <Poster environmentId={environmentId} assetId={id} />
              </span>
            ))}
          </span>
        ) : (
          <ClapperboardIcon />
        )}
        <span className="min-w-0 truncate" dir="auto">
          {c.draft.name}
        </span>
      </Button>
      <span className="shrink-0 rounded-full bg-accent px-2 py-0.5">{stage}</span>
      {need ? (
        <Button
          size="xs"
          variant="ghost"
          className="ms-auto min-w-0 shrink"
          onClick={() => open(c.id, { target: need.target, refId: need.refId })}
        >
          <span className="min-w-0 truncate" dir="auto">
            {need.title}
          </span>
        </Button>
      ) : c.versions.length ? (
        <Button
          size="xs"
          variant="ghost"
          className="ms-auto"
          onClick={() => open(c.id, { target: "versions" })}
        >{gt`Videos`}</Button>
      ) : null}
    </div>
  );
}

/** Above the chat composer: the project this chat works on, and what it needs. */
export default function StudioThread({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const { session } = useStudio(environmentId, { threadId });
  const gt = useGT();
  const openStore = useOpenStore();
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId, input: {} }),
  );
  const site = data?.sites?.find((s) => s.threadId === threadId);
  if (site)
    return (
      <div className="flex justify-end pb-1">
        <Button
          size="sm"
          variant="outline"
          onClick={() => openStore(site.id, site.focusPage)}
        >{gt`Open site · ${{ name: site.name }}`}</Button>
      </div>
    );
  return session ? <Strip environmentId={environmentId} campaign={session.campaign} /> : null;
}
