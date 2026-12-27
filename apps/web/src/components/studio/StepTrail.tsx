import styles from "./studio.module.css";
import type { StudioNodeKind } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ClapperboardIcon,
  FileImageIcon,
  ImageIcon,
  TypeIcon,
  VideoIcon,
} from "lucide-react";
import { Fragment } from "react";

const ICONS = {
  reference: FileImageIcon,
  image: ImageIcon,
  video: VideoIcon,
  graphic: TypeIcon,
  finish: ClapperboardIcon,
} as const;

export interface TrailStep {
  readonly id: string;
  readonly kind: StudioNodeKind | "finish";
  readonly name: string;
  readonly done?: boolean;
}

/** The steps of a workflow in order, small enough for a card. */
export function StepTrail({
  steps,
  names = false,
}: {
  steps: ReadonlyArray<TrailStep>;
  names?: boolean;
}) {
  const gt = useGT();
  const shown = steps.slice(0, names ? steps.length : 5);
  return (
    <span className={styles.trail} role="img" aria-label={steps.map((s) => s.name).join(", ")}>
      {shown.map((step, index) => {
        const Icon = step.done ? CheckIcon : ICONS[step.kind];
        return (
          <Fragment key={step.id}>
            {index ? <i /> : null}
            <span data-kind={step.kind}>
              <Icon className="size-3.5" />
              {names ? <span className="max-w-32 truncate">{step.name}</span> : null}
            </span>
          </Fragment>
        );
      })}
      {steps.length > shown.length ? (
        <small>{gt`+${{ count: steps.length - shown.length }}`}</small>
      ) : null}
    </span>
  );
}
