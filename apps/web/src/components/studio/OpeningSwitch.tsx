import { useGT } from "gt-react";
import { CheckIcon, CopyPlusIcon, XIcon } from "lucide-react";
import { cn, randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { IconAction } from "./IconAction";
import { openingTitle, unusedStep, varyStep, type Variations } from "./openings";
import type { StepProps } from "./StepControls";

function useVariationName(steps: Variations["steps"]) {
  const gt = useGT();
  return (index: number) => {
    const step = steps[index];
    return (
      (step && openingTitle(step)) ||
      (index === 0 ? gt`Original` : gt`Variation ${{ number: index + 1 }}`)
    );
  };
}

/** Copies what is in the composer into a step beside it, to change without losing the first. */
export function TryVariation({
  session,
  shot,
  step,
  steps,
  words,
  save,
  added,
}: StepProps & {
  steps: Variations["steps"];
  /** The prompt as it reads now, saved or not. */
  words: string;
  save: () => Promise<boolean>;
  added: (nodeId: string) => void;
}) {
  const gt = useGT();
  const nameOf = useVariationName(steps);
  const { campaign: c, edit, run, busy } = session;
  if (!words.trim() || shot.locked) return null;
  const vary = async () => {
    if (!(await save())) return;
    const taken = new Set(steps.map((_, index) => nameOf(index)));
    let number = steps.length + 1;
    while (taken.has(gt`Variation ${{ number }}`)) number++;
    const nodeId = randomUUID();
    const name = gt`Variation ${{ number }}`;
    if (!(await edit(...varyStep(c, shot, step, words, nodeId, name)))) return;
    added(nodeId);
    await run({ type: "view", campaignId: c.id, shotId: shot.id, nodeId });
  };
  return (
    <Button size="xs" variant="ghost-muted" disabled={busy} onClick={() => void vary()}>
      <CopyPlusIcon />
      {gt`Try a variation`}
    </Button>
  );
}

/** The variations of one step. Looking at one never changes which one the shot uses. */
export function OpeningSwitch({
  session,
  shot,
  step,
  variations,
}: StepProps & { variations: Variations }) {
  const gt = useGT();
  const { campaign: c, edit, run, busy } = session;
  const { active, steps, use } = variations;
  const nameOf = useVariationName(steps);
  if (steps.length < 2) return null;
  return (
    <ul
      aria-label={gt`Variations`}
      className="grid max-h-56 gap-0.5 overflow-y-auto rounded-xl border bg-card p-1"
    >
      {steps.map((item, index) => {
        const viewed = item.id === step.id;
        const name = nameOf(index);
        return (
          <li
            key={item.id}
            className={cn(
              "flex min-w-0 items-center gap-1 rounded-lg pe-1.5",
              viewed && "bg-accent",
            )}
          >
            <button
              type="button"
              aria-pressed={viewed}
              aria-label={name}
              data-opening-step={item.id}
              onClick={() =>
                void run({ type: "view", campaignId: c.id, shotId: shot.id, nodeId: item.id })
              }
              className="grid min-w-0 flex-1 cursor-pointer rounded-lg px-2 py-1.5 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            >
              <span className="truncate font-medium" dir="auto">
                {name}
              </span>
              <span className="truncate text-xs text-muted-foreground" dir="auto">
                {item.prompt.trim() || gt`Nothing written yet`}
              </span>
            </button>
            {item === active ? (
              <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                <CheckIcon className="size-3.5" />
                {gt`In the video`}
              </span>
            ) : viewed && !shot.locked ? (
              <>
                {use ? (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy || !item.prompt.trim()}
                    onClick={() => void edit(use(item))}
                  >{gt`Use in the video`}</Button>
                ) : null}
                {unusedStep(c, shot, item.id) ? (
                  <IconAction
                    label={gt`Remove ${{ name }}`}
                    size="icon-xs"
                    disabled={busy}
                    onClick={() =>
                      void edit({ type: "node.remove", shotId: shot.id, nodeId: item.id })
                    }
                  >
                    <XIcon />
                  </IconAction>
                ) : null}
              </>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
