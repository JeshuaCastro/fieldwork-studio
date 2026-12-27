import { useGT } from "gt-react";
import type { ReactNode } from "react";
import { observeVisibleAnimation } from "../../lib/visibleAnimation";
import { cn } from "../../lib/utils";
import styles from "./studio.module.css";

type LoadingView = "studio" | "today" | "project" | "tools" | "results";

/** Three moving exposures for a wait of unknown duration. */
export function Activity() {
  return (
    <span ref={observeVisibleAnimation} aria-hidden="true" className={styles.activity}>
      <i />
      <i />
      <i />
    </span>
  );
}

/** No elapsed percentage is inferred from a provider job. */
export function Generation({
  video,
  phase,
}: {
  video: boolean;
  phase: "queued" | "submitting" | "running" | "rendering";
}) {
  const gt = useGT();
  const label =
    phase === "queued"
      ? gt`Queued`
      : phase === "submitting"
        ? gt`Sending…`
        : phase === "rendering"
          ? gt`Rendering`
          : video
            ? gt`Generating video`
            : gt`Generating image`;
  return (
    <span
      className={styles.generation}
      ref={observeVisibleAnimation}
      data-generation={video ? "video" : "image"}
      data-phase={phase}
    >
      <span aria-hidden="true" className={styles.exposures}>
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      <span className={styles.jobLabel}>{label}</span>
    </span>
  );
}

export function Placeholder({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("relative", styles.placeholder, className)}
      ref={observeVisibleAnimation}
    />
  );
}

function Skeleton({ view }: { view: LoadingView }) {
  if (view === "tools" || view === "results")
    return (
      <div className={view === "tools" ? "grid grid-cols-2 gap-2" : "grid grid-cols-3 gap-2"}>
        {(view === "tools" ? [1, 2, 3, 4] : [1, 2, 3]).map((key) => (
          <Placeholder
            key={key}
            className={view === "tools" ? "h-11 rounded-xl" : "h-20 rounded-xl"}
          />
        ))}
      </div>
    );
  if (view === "project")
    return (
      <div className="flex h-full gap-8 p-5">
        <div className="grid w-1/4 content-start gap-4">
          <Placeholder className="h-9 w-3/4 rounded-xl" />
          <Placeholder className="h-24 rounded-xl" />
          <Placeholder className="h-44 rounded-xl" />
          <Placeholder className="h-12 rounded-xl" />
        </div>
        <Placeholder className="m-auto aspect-[3/4] h-4/5 max-w-[55%] rounded-2xl" />
      </div>
    );
  if (view === "today")
    return (
      <div className="mx-auto grid w-full max-w-5xl gap-7 px-6 py-7">
        <div className="flex items-center gap-4">
          <Placeholder className="size-14 rounded-xl" />
          <Placeholder className="h-7 w-40 rounded-lg" />
        </div>
        <div className="grid grid-cols-[2fr_1fr] gap-7">
          <Placeholder className="h-52 rounded-3xl" />
          <div className="grid gap-3">
            {[1, 2, 3].map((key) => (
              <Placeholder key={key} className="rounded-xl" />
            ))}
          </div>
        </div>
      </div>
    );
  return (
    <div className="chat-composer-lane w-[100cqi] shrink-0 self-center">
      <div className="relative mx-auto w-full max-w-(--chat-content-max-width)">
        <Placeholder className="absolute inset-x-0 bottom-full mx-auto mb-4 h-9 w-60 rounded-xl" />
        <div className="grid h-28 content-between rounded-2xl border bg-card/70 p-3">
          <Placeholder className="h-5 w-2/5 rounded-full" />
          <div className="flex items-center gap-2">
            <Placeholder className="size-8 rounded-full" />
            <Placeholder className="h-5 w-1/4 rounded-md" />
            <Placeholder className="ms-auto h-9 w-32 rounded-full" />
          </div>
        </div>
        <Placeholder className="mx-auto mt-2 h-8 w-1/2 rounded-full" />
      </div>
    </div>
  );
}

export function StudioLoading({
  view,
  label,
  children,
}: {
  view: LoadingView;
  label: string;
  children?: ReactNode;
}) {
  const inline = view === "tools" || view === "results";
  return (
    <div
      role="status"
      className={cn(
        styles.loading,
        inline ? "relative" : "relative flex min-h-0 flex-1 flex-col",
        view === "studio" && "draft-composer-placement",
      )}
    >
      <Skeleton view={view} />
      <div
        className={cn(
          "absolute inset-0 flex items-center justify-center",
          view === "project" && "start-1/4",
          view === "today" && "bottom-auto top-44",
        )}
      >
        <div className="flex items-center gap-2.5 rounded-full border bg-card px-4 py-2 text-sm font-medium text-foreground shadow-sm">
          <Activity />
          {label}
          {children ? <span className="border-s ps-1">{children}</span> : null}
        </div>
      </div>
    </div>
  );
}
