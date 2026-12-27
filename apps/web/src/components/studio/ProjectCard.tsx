import type { EnvironmentId, StudioOverview } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MessageCircleIcon, PencilIcon, FilmIcon, ArrowUpRightIcon } from "lucide-react";
import { useNextLabel } from "./ProjectNext";
import styles from "./studio.module.css";
import { Frame, Poster } from "./StudioMedia";

/** A project as its newest work, so it can be found by looking. */
export function ProjectCard({
  environmentId,
  project,
  sample,
  brand,
  compact,
  onClick,
}: {
  environmentId: EnvironmentId;
  project: StudioOverview["campaigns"][number];
  sample: boolean;
  compact: boolean;
  brand: string | null;
  onClick: () => void;
}) {
  const gt = useGT();
  const recent = project.recentAssetIds?.length
    ? project.recentAssetIds.slice(0, 3)
    : project.posterAssetId
      ? [project.posterAssetId]
      : [];
  const date = new Date(project.updatedAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  const videos =
    project.versions === 1
      ? gt`1 video`
      : project.versions
        ? gt`${{ count: project.versions }} videos`
        : null;
  const live = project.liveReleases ? gt`${{ count: project.liveReleases }} live` : null;
  const labelOf = useNextLabel();
  const next = project.next && !sample ? labelOf(project) : null;
  const owner = sample ? gt`Sample` : brand;
  const Icon = project.threadId ? MessageCircleIcon : PencilIcon;
  if (!recent.length && !sample && !compact)
    return (
      <button
        type="button"
        onClick={onClick}
        data-linked={!!project.threadId}
        className={
          styles.draft +
          " flex aspect-[1.45] min-w-0 cursor-pointer flex-col items-start justify-between gap-3 rounded-xl border bg-card p-4 text-start hover:border-foreground/35 focus-visible:ring-inset focus-visible:ring-2"
        }
      >
        <span className="flex items-center gap-1.5 text-xs font-medium">
          <span className={styles.draftIcon}>
            <Icon className="size-3.5" />
          </span>
          {project.threadId ? gt`Linked chat` : gt`Draft`}
        </span>
        <span
          className="line-clamp-3 break-words text-lg font-medium leading-snug tracking-tight"
          dir="auto"
        >
          {project.name}
        </span>
        <span className="max-w-full truncate text-xs text-muted-foreground">
          {[owner, next ?? date].filter(Boolean).join(" · ")}
        </span>
      </button>
    );
  return (
    <button
      type="button"
      onClick={onClick}
      className={
        styles.project +
        " min-w-0 cursor-pointer text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring " +
        (compact
          ? "flex items-center gap-3 px-2 py-2 first:rounded-t-xl last:rounded-b-xl hover:bg-muted/70"
          : "grid content-start gap-2 rounded-xl")
      }
    >
      <span
        data-frames={compact ? 1 : recent.length}
        className={
          styles.contact +
          " bg-muted " +
          (compact ? "h-11 w-16 shrink-0 rounded-md" : "aspect-[1.45] w-full rounded-xl")
        }
      >
        {recent.length ? (
          (compact ? recent.slice(0, 1) : recent).map((assetId) => (
            <span key={assetId} className="min-w-0 overflow-hidden">
              <Poster environmentId={environmentId} assetId={assetId} />
            </span>
          ))
        ) : sample ? (
          <Frame environmentId={environmentId} sample={0} thumbnail />
        ) : (
          <span className="grid size-full place-items-center text-muted-foreground">
            <Icon className="size-4" />
          </span>
        )}
        {!compact ? (
          <span className={styles.openProject} aria-hidden="true">
            <ArrowUpRightIcon className="size-4" />
          </span>
        ) : null}
      </span>
      <span className="grid min-w-0 gap-0.5 px-0.5 text-sm">
        <span className="line-clamp-2 break-words font-semibold tracking-tight" dir="auto">
          {project.name}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {compact
            ? [owner, next].filter(Boolean).join(" · ")
            : [owner, next ?? videos, live, date].filter(Boolean).join(" · ")}
        </span>
      </span>
      {compact ? (
        <span className="ms-auto flex shrink-0 items-center gap-4 text-xs text-muted-foreground">
          {live ? <span className="text-success-foreground">{live}</span> : null}
          <span className="flex w-24 items-center gap-1.5">
            {videos ? <FilmIcon className="size-3.5" /> : <Icon className="size-3.5" />}
            {videos ?? (project.threadId ? gt`Linked chat` : gt`Draft`)}
          </span>
          <time dateTime={project.updatedAt} className="w-16 text-end tabular-nums">
            {date}
          </time>
        </span>
      ) : null}
    </button>
  );
}
