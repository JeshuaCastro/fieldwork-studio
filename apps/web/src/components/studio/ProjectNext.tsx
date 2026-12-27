import type { EnvironmentId, StudioOverview } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ArrowRightIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { useOpenProject } from "./openStudio";
import type { RunStudio } from "./newProject";
import { CompanyReference } from "./CompanyReference";
import { companyCover } from "./companyCover";
import styles from "./studio.module.css";
import { Activity } from "./StudioLoading";
import { Poster } from "./StudioMedia";

type Project = StudioOverview["campaigns"][number];

/** What moves a project forward, from its saved state. */
export function useNextLabel() {
  const gt = useGT();
  const labels = {
    make: gt`Make this shot`,
    image: gt`Review image`,
    pick: gt`Choose a take`,
    shot: gt`Work on the next shot`,
    finish: gt`Finish the video`,
    post: gt`Review or schedule`,
    results: gt`See results`,
  };
  return ({ next, versions }: Pick<Project, "next" | "versions">) =>
    next ? labels[next.kind] : versions ? gt`View videos` : gt`Resume draft`;
}

/** Opens a project at its next action, which may be another shot than the one last looked at. */
export function useOpenNext(environmentId: EnvironmentId, run: RunStudio) {
  const open = useOpenProject(environmentId);
  return async ({ id, next, versions }: Pick<Project, "id" | "next" | "versions">) => {
    if (!next) return open(id, versions ? { target: "versions" } : {});
    if (next.kind === "finish" || next.kind === "post") return open(id, { target: "versions" });
    if (next.kind === "results") return open(id, { target: "report" });
    const { kind, shotId, nodeId } = next;
    if (shotId) await run({ type: "view", campaignId: id, shotId, ...(nodeId ? { nodeId } : {}) });
    open(id, { target: "canvas", refId: (kind === "pick" ? nodeId : shotId) ?? null });
  };
}

/** One project as the thing to do next in it. */
export function ProjectNext({
  environmentId,
  project,
  run,
}: {
  environmentId: EnvironmentId;
  project: Project;
  run: RunStudio;
}) {
  const gt = useGT();
  const labelOf = useNextLabel();
  const openNext = useOpenNext(environmentId, run);
  const [opening, setOpening] = useState(false);
  const assetId = project.recentAssetIds?.[0] ?? project.posterAssetId;
  const { next } = project;
  const cover = !assetId && companyCover({ environmentId }, project.clientId);
  const facts = [
    next?.title === project.name ? null : next?.title,
    project.shots > 1 ? gt`${{ count: project.shots }} shots` : null,
    project.versions === 1
      ? gt`1 video`
      : project.versions
        ? gt`${{ count: project.versions }} videos`
        : null,
  ].filter(Boolean);
  return (
    <article
      aria-label={project.name}
      className={
        styles.feature + " flex min-w-0 items-stretch overflow-hidden rounded-3xl border bg-card"
      }
    >
      <div className="grid min-w-0 flex-1 content-center justify-items-start gap-1.5 p-6">
        <h3
          className="line-clamp-2 max-w-full text-2xl font-semibold leading-tight tracking-tight break-words"
          dir="auto"
        >
          {project.name}
        </h3>
        {facts.length ? (
          <p className="max-w-full truncate text-sm text-muted-foreground" dir="auto">
            {facts.join(" · ")}
          </p>
        ) : null}
        {next?.prompt ? (
          <p className="mt-1 line-clamp-2 max-w-lg text-sm leading-relaxed break-words">
            {next.prompt}
          </p>
        ) : null}
        <div className="mt-3">
          <Button
            variant="send"
            disabled={opening}
            onClick={() => {
              setOpening(true);
              void openNext(project).finally(() => setOpening(false));
            }}
          >
            {labelOf(project)}
            {opening ? <Activity /> : <ArrowRightIcon />}
          </Button>
        </div>
      </div>
      {assetId ? (
        <div className="relative w-[44%] shrink-0 bg-muted">
          <div className="absolute inset-0">
            <Poster environmentId={environmentId} assetId={assetId} />
          </div>
        </div>
      ) : cover ? (
        <CompanyReference src={cover} className="w-[44%]" />
      ) : null}
    </article>
  );
}
