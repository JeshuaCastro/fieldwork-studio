import type { StudioModel, StudioParams, StudioParamSpec } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ClapperboardIcon,
  ClockIcon,
  MonitorIcon,
  GemIcon,
  RatioIcon,
  SlidersHorizontalIcon,
  Volume2Icon,
} from "lucide-react";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { displayChoice } from "./creativeLabels";
import { RatioShape } from "./StepControls";

type Value = string | number | boolean;
type Option = { value: Value; label: string };

const ICONS: Readonly<Record<string, typeof ClockIcon>> = {
  mode: ClapperboardIcon,
  aspect: RatioIcon,
  duration: ClockIcon,
  resolution: MonitorIcon,
  quality: GemIcon,
  audio: Volume2Icon,
  sound: Volume2Icon,
};
const FIRST = ["mode", "aspect", "duration", "resolution", "quality"];
const MOST_ROWS = 120;

export const settingsOrder = (specs: ReadonlyArray<StudioParamSpec>) => {
  const place = (id: string) => (FIRST.includes(id) ? FIRST.indexOf(id) : FIRST.length);
  return specs.toSorted((a, b) => place(a.id) - place(b.id));
};

/** Whether a typed number is one the model accepts. */
export function fits(spec: StudioParamSpec, value: number) {
  const { min = -Infinity, max = Infinity, step } = spec;
  if (!Number.isFinite(value) || value < min || value > max) return false;
  if (!step) return true;
  const steps = (value - (Number.isFinite(min) ? min : 0)) / step;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

/** Every value of a short range, or the usual ones of a long or continuous range. */
function numbersOf(spec: StudioParamSpec, current: number) {
  const { min, max, step } = spec;
  const count = min !== undefined && max !== undefined && step ? (max - min) / step + 1 : Infinity;
  const all =
    count <= MOST_ROWS
      ? Array.from({ length: Math.floor(count + 1e-6) }, (_, i) =>
          Number(((min ?? 0) + i * (step ?? 1)).toFixed(4)),
        )
      : [min, 5, 10, 15, 30, 60, max].flatMap((n) => (n !== undefined && fits(spec, n) ? [n] : []));
  return [...new Set([...all, current])].filter(Number.isFinite).toSorted((a, b) => a - b);
}

/** The model picker's rail and list, for everything a model lets someone set. */
export function SettingsPanel({
  model,
  params,
  specs = model.params,
  start,
  save,
  footer,
  rail,
}: {
  model: StudioModel;
  params: StudioParams;
  specs?: ReadonlyArray<StudioParamSpec>;
  /** The setting to open on. */
  start?: string | undefined;
  save: (id: string, value: Value) => void;
  footer?: ReactNode;
  /** Pinned under the rail, where the model picker keeps Add provider. */
  rail?: ReactNode;
}) {
  const gt = useGT();
  const [tab, open] = useState(start);
  const [query, search] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const ordered = settingsOrder(specs);
  const spec = ordered.find((s) => s.id === tab) ?? ordered[0];
  if (!spec) return null;
  const value = params[spec.id] ?? spec.default;
  const timed = spec.kind === "number" && spec.id === "duration";
  const unit = timed ? "s" : "";
  const options: Option[] =
    spec.kind === "toggle"
      ? [
          { value: true, label: gt`On` },
          { value: false, label: gt`Off` },
        ]
      : spec.kind === "number"
        ? numbersOf(spec, Number(value)).map((n) => ({ value: n, label: `${n}${unit}` }))
        : spec.choices.map((c) => ({
            value: c.value,
            label: displayChoice(c.label, spec.label),
          }));
  const typed = query.trim().replace(/s$/iu, "");
  const shown = typed ? options.filter((o) => String(o.value).startsWith(typed)) : options;
  const exact = typed !== "" && fits(spec, Number(typed)) ? Number(typed) : null;
  if (exact !== null && !shown.some((o) => o.value === exact))
    shown.unshift({ value: exact, label: `${exact}${unit}` });
  const pick = (next: Value) => {
    search("");
    save(spec.id, next);
  };
  const rows = () => [...(list.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? [])];
  const move = (event: KeyboardEvent) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const from = at >= 0 ? at + step : all.findIndex((row) => row.ariaChecked === "true");
    all[(Math.max(0, from) + all.length) % all.length]?.focus();
  };
  const index = ordered.indexOf(spec);
  return (
    <div className="flex h-72 max-h-(--available-height) w-[min(17.5rem,92vw)] overflow-hidden text-sm">
      {ordered.length > 1 || rail ? (
        <div className="flex w-11 shrink-0 flex-col justify-between bg-muted/30 p-1">
          <div
            role="tablist"
            aria-orientation="vertical"
            aria-label={gt`Settings`}
            className="relative grid gap-1"
            onKeyDown={(event) => {
              const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
              if (event.key === "ArrowRight") {
                event.preventDefault();
                const all = rows();
                (all.find((row) => row.ariaChecked === "true") ?? all[0])?.focus();
              }
              if (!step) return;
              event.preventDefault();
              const next = ordered.at((index + step) % ordered.length);
              if (!next) return;
              open(next.id);
              search("");
              const tabs = event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]');
              tabs[ordered.indexOf(next)]?.focus();
            }}
          >
            <span
              aria-hidden
              className="pointer-events-none absolute end-0 z-10 h-5 w-0.75 rounded-full bg-primary transition-[top] duration-200 ease-out forced-colors:bg-[Highlight] motion-reduce:transition-none"
              style={{ top: `calc(${index} * 2.5rem + 0.5rem)` }}
            />
            {ordered.map((item) => {
              const Icon = ICONS[item.id] ?? SlidersHorizontalIcon;
              const selected = item === spec;
              return (
                <Tooltip key={item.id}>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-label={item.label}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => {
                          open(item.id);
                          search("");
                        }}
                        className={cn(
                          "grid size-9 cursor-pointer place-content-center rounded-md outline-none transition-colors hover:bg-foreground/10 focus-visible:bg-foreground/10",
                          selected ? "text-foreground" : "text-muted-foreground",
                        )}
                      >
                        <Icon className="size-4.5" />
                      </button>
                    }
                  />
                  <TooltipPopup side="left" sideOffset={8}>
                    {item.label}
                  </TooltipPopup>
                </Tooltip>
              );
            })}
          </div>
          {rail}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden border-s border-border/70 bg-muted/40">
        <div className="mx-3 mt-2.5 flex h-8 shrink-0 items-center gap-2 border-b border-border/70 pb-1.5 focus-within:border-ring">
          <span className="font-medium">{spec.label}</span>
          {spec.kind === "number" ? (
            <span className="ms-auto min-w-0 flex-1 [&_input]:text-end [&_input]:tabular-nums">
              <Input
                unstyled
                inputMode="decimal"
                aria-label={gt`Type a value for ${{ name: spec.label }}`}
                placeholder={
                  spec.min !== undefined && spec.max !== undefined
                    ? `${spec.min}–${spec.max}${unit}`
                    : gt`Type a value`
                }
                value={query}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (exact !== null) pick(exact);
                  } else move(e);
                }}
              />
            </span>
          ) : null}
        </div>
        <ScrollArea className="min-h-0 flex-1" observeContent scrollbarGutter scrollFade>
          <div
            key={spec.id}
            ref={list}
            role="radiogroup"
            aria-label={spec.label}
            className="p-1"
            onKeyDown={move}
          >
            {shown.map((option) => {
              const selected = option.value === value;
              return (
                <button
                  key={String(option.value)}
                  // The chosen value of a long list starts in view.
                  ref={selected ? (row) => row?.scrollIntoView({ block: "nearest" }) : undefined}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={selected || !shown.some((o) => o.value === value) ? 0 : -1}
                  onClick={() => pick(option.value)}
                  className="flex min-h-7 w-full cursor-pointer items-center gap-2 rounded-sm px-2 py-1 text-start tabular-nums outline-none hover:bg-foreground/[0.09] focus-visible:bg-foreground/[0.09]"
                >
                  {spec.id === "aspect" ? (
                    <span className="grid size-4 place-content-center text-muted-foreground">
                      <RatioShape ratio={option.label} />
                    </span>
                  ) : null}
                  <span className="min-w-0 truncate">{option.label}</span>
                  {selected ? <CheckIcon className="size-3.5 shrink-0" aria-hidden /> : null}
                  {option.value === spec.default ? (
                    <span className="ms-auto text-xs text-muted-foreground/70">{gt`Default`}</span>
                  ) : null}
                </button>
              );
            })}
            {!shown.length ? (
              <p className="p-2 text-center text-muted-foreground">{gt`Outside this model’s range`}</p>
            ) : null}
          </div>
        </ScrollArea>
        {footer ? (
          <div className="flex min-h-8 shrink-0 items-center justify-between gap-1 border-t px-2 py-1 text-xs text-muted-foreground">
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}
