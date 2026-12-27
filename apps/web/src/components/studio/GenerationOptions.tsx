import { modelLabel, displayChoice } from "./creativeLabels";
import type {
  EnvironmentId,
  StudioConnection,
  StudioModel,
  StudioParams,
} from "@t3tools/contracts";
import { defaultParams, paramLabel } from "@t3tools/shared/studio/models";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useGT } from "gt-react";
import { ChevronDownIcon, FileVideoIcon, Maximize2Icon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SettingsPanel } from "./SettingsPanel";
import { RatioShape } from "./StepControls";

const format = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
type Settings = { model: StudioModel; params: StudioParams };

export function GenerationOptions({
  model,
  params,
  save,
  onOpenChange,
  openProject,
  price,
}: Settings & {
  save: (next: StudioParams) => void;
  onOpenChange?: (open: boolean) => void;
  openProject?: () => void;
  price?: React.ReactNode;
}) {
  const gt = useGT();
  const [start, startOn] = useState<string>();
  const clip = params.mode === "video_edit" || params.mode === "video_extend";
  const summary = [...(clip ? ["mode"] : []), "aspect", "duration", "resolution", "quality"]
    .flatMap((id) => {
      const spec = model.params.find((p) => p.id === id);
      return spec
        ? [{ id, label: displayChoice(paramLabel(spec, params[id] ?? spec.default)) }]
        : [];
    })
    .slice(0, 3);
  const changed = model.params.some((p) => (params[p.id] ?? p.default) !== p.default);
  const next = clip ? gt`Choose source clip` : gt`Open in editor`;
  if (!model.params.length) return null;
  return (
    <Popover onOpenChange={(open) => onOpenChange?.(open)}>
      <PopoverTrigger
        render={<Button size="sm" variant="ghost" className="min-w-0" aria-label={gt`Customize`} />}
        // Pressing the length opens the lengths, pressing the shape opens the shapes.
        onClick={(event) =>
          startOn(
            event.target instanceof Element
              ? event.target.closest<HTMLElement>("[data-setting]")?.dataset.setting
              : undefined,
          )
        }
      >
        {summary.length
          ? summary.map(({ id, label }) => (
              <span key={id} data-setting={id} className="flex items-center gap-1.5 tabular-nums">
                {id === "aspect" ? <RatioShape ratio={label} /> : null}
                {label}
              </span>
            ))
          : gt`Settings`}
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup
        aria-label={gt`Settings for ${{ name: modelLabel(model) }}`}
        align="start"
        padding="none"
        touchBackdrop
        className="before:hidden"
      >
        <SettingsPanel
          model={model}
          params={params}
          start={
            start ?? (clip ? "mode" : (summary.find((s) => s.id === "duration")?.id ?? undefined))
          }
          save={(id, value) => save({ ...params, [id]: value })}
          rail={
            openProject ? (
              <SharedTooltipTrigger
                label={next}
                render={
                  <button
                    type="button"
                    aria-label={next}
                    onClick={openProject}
                    className="grid size-9 cursor-pointer place-content-center rounded-md text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:bg-foreground/10"
                  >
                    {clip ? (
                      <FileVideoIcon className="size-4.5" />
                    ) : (
                      <Maximize2Icon className="size-4.5" />
                    )}
                  </button>
                }
              />
            ) : null
          }
          footer={
            <>
              <span className="min-w-0 truncate">
                {clip ? gt`Priced after you choose a clip` : price}
              </span>
              <Button
                size="xs"
                variant="ghost-muted"
                disabled={!changed}
                onClick={() => save(defaultParams(model))}
              >{gt`Reset`}</Button>
            </>
          }
        />
      </PopoverPopup>
    </Popover>
  );
}

export function GenerationPrice({
  environmentId,
  model,
  params,
  account,
  count,
  references,
  compact = false,
}: Settings & {
  environmentId: EnvironmentId;
  account: StudioConnection | undefined;
  count: number;
  references: boolean;
  compact?: boolean;
}) {
  const gt = useGT();
  const key = JSON.stringify([model.connectionId, model.id, params, model.capabilityRevision]);
  const [settled] = useDebouncedValue(key, { wait: 350 });
  const supported =
    account?.status === "connected" && account.mode === "live" && account.provider === "higgsfield";
  const { data, error } = useEnvironmentQuery(
    supported && key === settled
      ? serverEnvironment.studioLook({
          environmentId,
          input: {
            type: "connection.estimate",
            connectionId: model.connectionId,
            modelId: model.id,
            params,
          },
        })
      : null,
  );
  const price =
    key === settled && data?.estimate?.type === "estimate" ? data.estimate.credits : null;
  const total = price === null ? null : price * count;
  const balance = account?.credits;
  const cost =
    total !== null
      ? gt`≈ ${{ credits: format.format(total) }} credits`
      : supported && (key !== settled || (!error && !data))
        ? gt`Checking credits…`
        : model.fromCredits != null
          ? gt`From ${{ credits: format.format(model.fromCredits * count) }} credits`
          : gt`Price on review`;
  const remaining = balance != null && total !== null ? balance - total : null;
  const short = remaining !== null && remaining < 0;
  const amount = (
    <span
      className={short ? "font-medium text-destructive-foreground" : "font-medium text-foreground"}
    >
      {cost}
    </span>
  );
  const available =
    balance != null
      ? gt`${{ credits: format.format(balance) }} credits left`
      : gt`Balance unavailable`;
  if (compact)
    return (
      <div
        role="status"
        className="flex items-center justify-end gap-2 pe-2 text-xs text-muted-foreground tabular-nums"
      >
        {amount}
        <span aria-hidden>·</span>
        {available}
      </div>
    );
  return (
    <div
      role="status"
      className="grid gap-2 rounded-xl border bg-muted/45 px-3 py-2.5 text-xs text-muted-foreground tabular-nums"
    >
      <div className="flex items-center justify-between gap-2 text-sm">
        <span>{count > 1 ? gt`Estimate for ${{ count }} shots` : gt`Estimated cost`}</span>
        {amount}
      </div>
      <div className="flex items-center justify-between gap-2">
        <span>{available}</span>
        {remaining === null ? null : short ? (
          <span className="text-destructive-foreground">{gt`${{ credits: format.format(-remaining) }} short`}</span>
        ) : (
          <span>{gt`≈ ${{ credits: format.format(remaining) }} after`}</span>
        )}
      </div>
      {references ? <span>{gt`Final cost is checked with your files.`}</span> : null}
    </div>
  );
}
