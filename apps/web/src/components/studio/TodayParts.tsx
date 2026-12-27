import type { EnvironmentId } from "@t3tools/contracts";
import { ClapperboardIcon } from "lucide-react";
import type { ReactNode } from "react";
import styles from "./studio.module.css";
import { Frame, Poster } from "./StudioMedia";

export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="grid min-w-0 content-start gap-2.5">
      <div className="flex min-h-7 items-center justify-between gap-2.5">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function DayPage({ date }: { date: Date }) {
  return (
    <span aria-hidden="true" className={styles.calendar}>
      <span>{date.toLocaleDateString(undefined, { month: "short" })}</span>
      <strong>{date.toLocaleDateString(undefined, { day: "numeric" })}</strong>
    </span>
  );
}

/** The adjacent text carries the complete date and time. */
export function TaskClock({ at }: { at: string }) {
  const date = new Date(at);
  const minutes = date.getHours() * 60 + date.getMinutes();
  return (
    <span aria-hidden="true" className={styles.clock}>
      <i style={{ transform: `rotate(${minutes * 0.5}deg)` }} />
      <i style={{ transform: `rotate(${minutes * 6}deg)` }} />
    </span>
  );
}

export function SmallPoster({
  environmentId,
  assetId,
  sample,
}: {
  environmentId: EnvironmentId;
  assetId: string | null | undefined;
  sample?: number | undefined;
}) {
  return (
    <span className="grid h-16 w-12 shrink-0 place-content-center overflow-hidden rounded-lg bg-muted text-muted-foreground *:h-16 *:w-12">
      {sample !== undefined ? (
        <Frame environmentId={environmentId} sample={sample} thumbnail />
      ) : assetId ? (
        <Poster environmentId={environmentId} assetId={assetId} />
      ) : (
        <span className="grid place-content-center">
          <ClapperboardIcon className="size-4" />
        </span>
      )}
    </span>
  );
}
