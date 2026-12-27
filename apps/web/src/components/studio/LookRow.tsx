import { LOOK_PARTS, LOOKS, emptyLook, lookOf, type LookPart } from "@t3tools/shared/studio/looks";
import { useGT } from "gt-react";
import { ApertureIcon, CheckIcon, ChevronRightIcon } from "lucide-react";
import { useRef } from "react";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import pictures from "./looks.jpg";
import type { StepProps } from "./StepControls";

/** One picture for each choice, in the order the choices are listed. */
export function LookPicture({ part, choice }: { part: LookPart; choice: string }) {
  const column = Object.keys(LOOKS[part].choices).indexOf(choice);
  if (column === -1) return <ApertureIcon className="m-auto size-3.5" />;
  return (
    <span
      className="block size-full bg-cover"
      style={{
        backgroundImage: `url(${pictures})`,
        backgroundSize: "600% 400%",
        backgroundPosition: `${column * 20}% ${(LOOK_PARTS.indexOf(part) * 100) / 3}%`,
      }}
    />
  );
}

export function useLookNames() {
  const gt = useGT();
  return {
    lookStyle: {
      name: gt`Style`,
      choices: {
        phone: gt`Phone`,
        film: gt`Film`,
        studio: gt`Studio`,
        documentary: gt`Candid`,
        editorial: gt`Editorial`,
        nineties: gt`VHS`,
      },
    },
    lookCamera: {
      name: gt`Camera`,
      choices: {
        selfie: gt`Selfie`,
        closeup: gt`Close-up`,
        tracking: gt`Tracking`,
        low: gt`Low`,
        overhead: gt`Above`,
        locked: gt`Wide`,
      },
    },
    lookColor: {
      name: gt`Colour`,
      choices: {
        natural: gt`Natural`,
        warm: gt`Warm`,
        cool: gt`Cool`,
        vivid: gt`Vivid`,
        pastel: gt`Pastel`,
        mono: gt`Mono`,
      },
    },
    lookLight: {
      name: gt`Light`,
      choices: {
        window: gt`Window`,
        golden: gt`Golden`,
        overcast: gt`Overcast`,
        flash: gt`Flash`,
        neon: gt`Neon`,
        hard: gt`Hard`,
      },
    },
  } satisfies Record<LookPart, { name: string; choices: Record<string, string> }>;
}

/** How everything in the batch should look, chosen from pictures or written in a few words. */
export function LookRow({ session, shot, step }: StepProps) {
  return (
    <LookPicker
      fields={step.fields}
      locked={shot.locked}
      busy={session.busy}
      save={(fields) =>
        void session.edit({
          type: "node.update",
          shotId: shot.id,
          nodeId: step.id,
          patch: { fields },
        })
      }
    />
  );
}
export function LookPicker({
  fields,
  save,
  locked = false,
  busy = false,
  compact = false,
}: {
  fields: StepProps["step"]["fields"];
  save: (fields: Record<string, string>) => void;
  locked?: boolean;
  busy?: boolean;
  compact?: boolean;
}) {
  const gt = useGT();
  const names = useLookNames();
  const step = { fields };
  const nameOf = (part: LookPart, value: string) =>
    (names[part].choices as Record<string, string>)[value] ?? value;
  const chosen = LOOK_PARTS.flatMap((part) => {
    const value = lookOf(step, part);
    return value ? [{ part, value }] : [];
  });
  const panel = useRef<HTMLDivElement>(null);
  const { referenceDirection } = step.fields;
  const summary = chosen.map(({ part, value }) => nameOf(part, value)).join(", ");
  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={locked}
            aria-label={summary ? gt`Look: ${{ summary }}` : gt`Look`}
            className={
              compact
                ? "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2 text-sm hover:bg-accent"
                : "flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-xl border p-2 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
            }
          />
        }
      >
        {compact ? (
          <>
            {chosen.length ? (
              <span className="flex gap-0.5">
                {chosen.map(({ part, value }) => (
                  <span key={part} className="flex size-6 overflow-hidden rounded-md">
                    <LookPicture part={part} choice={value} />
                  </span>
                ))}
              </span>
            ) : (
              <ApertureIcon className="size-4" />
            )}
            {gt`Look`}
          </>
        ) : (
          <>
            <span className="flex shrink-0 gap-0.5">
              {chosen.length ? (
                chosen.map(({ part, value }) => (
                  <span
                    key={part}
                    className="flex size-8 overflow-hidden rounded-md bg-muted text-muted-foreground"
                  >
                    <LookPicture part={part} choice={value} />
                  </span>
                ))
              ) : (
                <span className="grid size-8 place-content-center rounded-md bg-muted">
                  <ApertureIcon className="size-4" />
                </span>
              )}
            </span>
            <span className="grid min-w-0 flex-1">
              <span className="text-xs text-muted-foreground">{gt`Look`}</span>
              <span className="line-clamp-2 leading-4" dir="auto">
                {summary || gt`Style, camera, colour, light`}
              </span>
            </span>
            <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
          </>
        )}
      </PopoverTrigger>
      <PopoverPopup
        width="lg"
        padding="compact"
        side={compact ? "bottom" : "right"}
        align="start"
        initialFocus={panel}
      >
        <div
          ref={panel}
          tabIndex={-1}
          className="grid max-h-[70vh] gap-3 overflow-auto p-1 outline-none"
        >
          {LOOK_PARTS.map((part) => {
            const value = lookOf(step, part);
            const own = value !== "" && !(value in LOOKS[part].choices);
            return (
              <div key={part} role="group" aria-label={names[part].name} className="grid gap-1.5">
                <div className="flex items-center gap-3 text-xs">
                  <span className="w-14 shrink-0 font-semibold">{names[part].name}</span>
                  <DraftInput
                    size="sm"
                    aria-label={gt`${{ part: names[part].name }} in your own words`}
                    placeholder={gt`Or in your own words`}
                    value={own ? value : ""}
                    disabled={busy || locked}
                    onCommit={(next) => {
                      if (next.trim() !== (own ? value : "")) void save({ [part]: next.trim() });
                    }}
                  />
                </div>
                <div className="grid grid-cols-6 gap-1.5">
                  {Object.keys(LOOKS[part].choices).map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      aria-pressed={value === choice}
                      disabled={busy || locked}
                      className="group grid min-w-0 cursor-pointer gap-1 rounded-lg text-center text-xs text-muted-foreground outline-none aria-pressed:text-foreground"
                      onClick={() => void save({ [part]: value === choice ? "" : choice })}
                    >
                      <span className="relative aspect-square overflow-hidden rounded-lg opacity-80 ring-inset group-hover:opacity-100 group-focus-visible:ring-2 group-focus-visible:ring-ring group-aria-pressed:opacity-100 group-aria-pressed:outline-2 group-aria-pressed:-outline-offset-2 group-aria-pressed:outline-foreground">
                        <span className="block size-full motion-safe:transition-transform motion-safe:duration-300 motion-safe:group-hover:scale-110">
                          <LookPicture part={part} choice={choice} />
                        </span>
                        {value === choice ? (
                          <span className="absolute end-1 bottom-1 grid size-4 place-items-center rounded-full bg-white text-black shadow-sm">
                            <CheckIcon aria-hidden className="size-3" />
                          </span>
                        ) : null}
                      </span>
                      <span className="truncate">{nameOf(part, choice)}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
          {typeof referenceDirection === "string" ? (
            <label className="grid gap-1.5 text-xs text-muted-foreground">
              {gt`Reference instructions`}
              <textarea
                key={referenceDirection}
                className="w-full rounded-lg border bg-transparent p-2 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                rows={3}
                disabled={locked}
                defaultValue={referenceDirection}
                onBlur={(event) => {
                  const next = event.target.value;
                  if (next !== referenceDirection) void save({ referenceDirection: next });
                }}
              />
            </label>
          ) : null}
          {chosen.length ? (
            <Button
              size="sm"
              variant="ghost-muted"
              className="justify-self-start"
              disabled={busy || locked}
              onClick={() => void save(emptyLook(step) as Record<string, string>)}
            >{gt`Clear the look`}</Button>
          ) : null}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
