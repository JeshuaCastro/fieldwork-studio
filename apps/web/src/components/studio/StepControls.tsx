import { useState } from "react";
import type { StudioNode, StudioParamSpec, StudioShot } from "@t3tools/contracts";
import { DraftInput } from "../ui/draft-input";
import { Switch } from "../ui/switch";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Choice } from "./Choice";
import { displayChoice } from "./creativeLabels";
import type { Session } from "./useStudio";

export interface StepProps {
  session: Session;
  shot: StudioShot;
  step: StudioNode;
}

/** The step's prompt while someone types. It is saved when they leave the field or act on it. */
export function useStepPrompt({ session, shot, step }: StepProps) {
  const [draft, setDraft] = useState<{ text: string; from: string; saved: boolean } | null>(null);
  // The saved text has arrived, so the campaign speaks for itself again, including on undo.
  if (draft?.saved && step.prompt !== draft.from) setDraft(null);
  const text = draft?.text ?? step.prompt;
  const replace = async (value: string) => {
    const result = await session.edit({
      type: "node.update",
      shotId: shot.id,
      nodeId: step.id,
      patch: { prompt: value },
    });
    if (result === null) return false;
    setDraft((now) =>
      now?.text === draft?.text ? { text: value, from: step.prompt, saved: true } : now,
    );
    return true;
  };
  const save = async () => {
    if (draft === null || draft.saved) return true;
    if (draft.text === step.prompt) {
      setDraft(null);
      return true;
    }
    return replace(draft.text);
  };
  return {
    text,
    replace,
    change: (next: string) => setDraft({ text: next, from: step.prompt, saved: false }),
    save,
  };
}

export function chatImageRequest(shotId: string, nodeId: string) {
  const ids = JSON.stringify({ shotId, nodeId });
  return [
    "Make one image with your built-in image generation only. Never use a connected provider, spend provider credits or prepare a run. If built-in image generation is unavailable, tell me and stop.",
    "Read studio_read with referenceStep " +
      ids +
      ". Use the saved prompt and direction, inspect and pass every referencePath as an image input in order. Stop if any reference is unavailable.",
    "Import the generated file as a take with studio_act import_file to that same shotId and nodeId, including madeWith. Leave the other steps alone.",
  ].join(" ");
}

/** The outline a picture of this ratio has. */
export function RatioShape({ ratio }: { ratio: string }) {
  const [width = 1, height = 1] = ratio.split(":").map(Number);
  if (!(width > 0 && height > 0)) return null;
  const scale = 12 / Math.max(width, height);
  return (
    <span
      aria-hidden
      className="rounded-xs border border-current"
      style={{ width: width * scale, height: height * scale }}
    />
  );
}

/** One model setting as a labeled row, for a settings page. Composers use SettingsPanel. */
export function ModelParameter({
  spec,
  value,
  save,
}: {
  spec: StudioParamSpec;
  value: string | number | boolean;
  save: (next: string | number | boolean) => Promise<unknown>;
}) {
  const update = (next: string | number | boolean) => void save(next);
  const pick = (text: string) => {
    const option = spec.choices.find((item) => String(item.value) === text);
    if (option) update(option.value);
  };
  return (
    <div className="flex min-h-7 items-center justify-between gap-3">
      <span>{spec.label}</span>
      {spec.kind === "toggle" ? (
        <Switch
          size="sm"
          aria-label={spec.label}
          checked={value === true}
          onCheckedChange={(next) => update(next)}
        />
      ) : spec.kind === "number" ? (
        <span className="w-20">
          <DraftInput
            type="number"
            size="sm"
            aria-label={spec.label}
            min={spec.min}
            max={spec.max}
            step={spec.step ?? "any"}
            value={String(value)}
            onCommit={(next) => {
              if (next.trim() !== "" && Number.isFinite(Number(next))) update(Number(next));
            }}
          />
        </span>
      ) : spec.choices.length > 4 ? (
        <Choice
          label={spec.label}
          value={String(value)}
          options={spec.choices.map((item) => ({
            id: String(item.value),
            name: displayChoice(item.label, spec.label),
          }))}
          onChange={pick}
        />
      ) : (
        <ToggleGroup
          aria-label={spec.label}
          value={[String(value)]}
          onValueChange={([next]) => {
            if (next !== undefined) pick(String(next));
          }}
        >
          {spec.choices.map((item) => (
            <ToggleGroupItem key={String(item.value)} value={String(item.value)}>
              {/^\d+:\d+$/u.test(item.label) ? (
                <RatioShape ratio={displayChoice(item.label, spec.label)} />
              ) : null}
              {displayChoice(item.label, spec.label)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
    </div>
  );
}
