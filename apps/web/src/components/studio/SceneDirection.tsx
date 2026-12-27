import { useGT } from "gt-react";
import type { StudioScene, StudioShot } from "@t3tools/contracts";
import {
  baseDirection,
  sceneOf,
  performanceText,
  styles,
  type Performance,
  scenePhoto,
  roles,
  scriptLength,
} from "@t3tools/shared/studio/ugc";
import { useState } from "react";
import { SlidersHorizontalIcon, CheckIcon } from "lucide-react";
import { Choice } from "./Choice";
import type { StepProps } from "./StepControls";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ComposerControl } from "../chat/ComposerControl";
import { resolveInput } from "@t3tools/shared/studio/graph";
import type { Session } from "./useStudio";
import { Frame } from "./StudioMedia";

export function SceneFrame({
  session,
  shot,
  firstFrame,
}: {
  session: Session;
  shot: StudioShot;
  firstFrame?: boolean;
}) {
  const gt = useGT();
  return (
    <div className="relative grid size-full grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden bg-muted">
      {[roles[1], roles[0], roles[2]].map((role, index) => {
        const input = scenePhoto(shot, role);
        const item = input ? resolveInput(shot, input, session.campaign) : null;
        const asset = item?.ok
          ? session.campaign.assets.find((a) => a.id === item.assetId)
          : undefined;
        return (
          <div
            key={role}
            className={index === 0 ? "col-span-2 overflow-hidden" : "overflow-hidden"}
          >
            <Frame environmentId={session.environmentId} asset={asset} thumbnail />
          </div>
        );
      })}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent pt-6 pb-2 text-center text-xs text-white">
        {firstFrame ? gt`First frame · Reference photos` : gt`References`}
      </span>
    </div>
  );
}

export function DirectionControls({
  value,
  change,
}: {
  value: Performance;
  change: (p: Partial<Performance>) => void;
}) {
  const gt = useGT();
  const labels = {
    delivery: gt`Delivery`,
    pace: gt`Pace`,
    pause: gt`Pause`,
    gaze: gt`Eye contact`,
    hands: gt`Hands`,
    camera: gt`Camera`,
    focus: gt`Focus`,
    sound: gt`Sound`,
  };
  const controls = Object.keys(styles) as Array<keyof typeof styles>;
  return (
    <div className="grid gap-1 text-xs">
      {controls.map((key) => (
        <div key={key} className="flex min-w-0 items-center justify-between gap-2">
          <span className="text-muted-foreground">{labels[key]}</span>
          <Choice
            size="xs"
            label={labels[key]}
            value={value[key]}
            options={styles[key].map((id) => ({ id, name: id }))}
            onChange={(v) => change({ [key]: v })}
          />
        </div>
      ))}
    </div>
  );
}

export function LengthHint({ line, seconds }: { line: string; seconds: number }) {
  const gt = useGT();
  const words = scriptLength(line);
  return words > Math.ceil(2.6 * seconds) ? (
    <span className="text-xs text-warning">{gt`May feel rushed · ${{ words }} words in ${{ seconds }}s`}</span>
  ) : null;
}

export function DirectPerformance({ session, shot, step }: StepProps) {
  const gt = useGT();
  const [draft, set] = useState<StudioScene | null>(null);
  if (step.kind !== "video") return null;
  const scene = sceneOf(step) ?? {
    ...baseDirection(),
    setup: "",
    beat: "Opening" as const,
    line: "",
    subtitles: false,
  };
  const d = draft ?? scene;
  return (
    <Popover open={!!draft} onOpenChange={(open) => set(open ? scene : null)}>
      <PopoverTrigger render={<ComposerControl size="xs" disabled={shot.locked || session.busy} />}>
        <SlidersHorizontalIcon />
        <span className="@max-[56rem]/desk:sr-only">{gt`Acting`}</span>
      </PopoverTrigger>
      <PopoverPopup width="md" padding="compact">
        <div className="grid max-h-[72vh] gap-2 overflow-auto p-2 text-sm">
          <label className="grid gap-1 text-xs">
            {gt`Spoken line`}
            <Input value={d.line} onChange={(event) => set({ ...d, line: event.target.value })} />
          </label>
          <LengthHint
            line={d.line}
            seconds={shot.durationFrames / session.campaign.draft.format.fps}
          />
          <DirectionControls value={d} change={(p) => set({ ...d, ...p })} />
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">{gt`Added to the prompt`}</summary>
            <p className="pt-2 whitespace-pre-line">{performanceText(d)}</p>
          </details>
          <span className="text-xs text-muted-foreground">{gt`The model interprets these notes. Review speech and sync on the take.`}</span>
          <Button
            variant="secondary"
            disabled={shot.locked || session.busy}
            size="sm"
            onClick={async () => {
              if (
                await session.edit({
                  type: "node.update",
                  shotId: shot.id,
                  nodeId: step.id,
                  patch: { fields: { ...d } },
                })
              )
                set(null);
            }}
          >
            <CheckIcon />
            {gt`Apply to this step`}
          </Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
