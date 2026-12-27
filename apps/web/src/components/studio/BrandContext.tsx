import { FieldMark } from "../FieldworkDetails";
import type { StudioBrandProfile } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Swatches, brandColors } from "./BrandKit";
import { useState } from "react";
import { PlusIcon } from "lucide-react";
import { Button } from "../ui/button";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { useCompanyGoals } from "./company";

export function useBrandLines(profile?: StudioBrandProfile) {
  const gt = useGT();
  const goals = useCompanyGoals();
  if (!profile) return [];
  return [
    { key: "description", label: gt`Brief`, value: profile.description },
    { key: "audience", label: gt`Audience`, value: profile.audience },
    { key: "voice", label: gt`Voice`, value: profile.voice },
    { key: "guardrails", label: gt`What to avoid`, value: profile.guardrails },
    { key: "accent", label: gt`Brand color`, value: brandColors(profile).join(", ") },
    { key: "visualStyle", label: gt`Visual direction`, value: profile.visualStyle },
    { key: "typography", label: gt`Typography`, value: profile.typography },
    { key: "goal", label: gt`Goal`, value: goals.find((g) => g.id === profile.goal)?.name },
  ].flatMap((item) => (item.value?.trim() ? [{ ...item, value: item.value.trim() }] : []));
}

export function BrandContext({
  profile,
  name,
  cover,
  edit,
  selection,
  insert,
}: {
  profile: StudioBrandProfile;
  name: string;
  cover?: string | null | undefined;
  edit?: () => void;
  selection?: { excluded: readonly string[]; change: (keys: string[]) => void } | undefined;
  insert: (value: string) => void;
}) {
  const gt = useGT();
  const [open, show] = useState(false);
  const excluded = selection?.excluded ?? [];
  const rows = useBrandLines(profile);
  const count = rows.filter((row) => !excluded.includes(row.key)).length;
  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger render={<Button size="sm" variant="ghost-muted" />}>
        <FieldMark name="brand" />
        {gt`Brand`}
        {selection ? <span className="text-xs tabular-nums">{count}</span> : null}
      </PopoverTrigger>
      <PopoverPopup width="lg" padding="compact" align="center">
        <div className="flex min-w-0 items-center gap-3 px-2 py-2">
          {cover ? <img src={cover} alt="" className="size-10 rounded-lg object-cover" /> : null}
          <span className="grid min-w-0 flex-1">
            <span className="text-xs text-muted-foreground">{gt`Brand kit`}</span>
            <strong className="truncate text-base tracking-tight">{name}</strong>
          </span>
          {edit ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                show(false);
                edit();
              }}
            >{gt`Edit`}</Button>
          ) : null}
        </div>
        <div className="grid max-h-[min(42vh,18rem)] gap-0.5 overflow-y-auto py-1 text-sm">
          <p className="mb-1 border-b px-2 pb-3 text-xs leading-relaxed text-muted-foreground">
            {selection
              ? gt`Choose what to append to this message. The agent can still read the project’s company profile.`
              : gt`Add a detail to your prompt. You can edit it before generating.`}
          </p>
          {rows.map(({ key, label, value }) => {
            const copy = (
              <span className="grid min-w-0 flex-1 gap-1 text-start">
                <span className="font-medium">{label}</span>
                <span className="flex flex-wrap items-center gap-1.5 text-xs leading-relaxed text-muted-foreground">
                  {key === "accent" ? <Swatches colors={brandColors(profile)} /> : null}
                  <span className="min-w-0 break-words">{value}</span>
                </span>
              </span>
            );
            return selection ? (
              <label
                key={key}
                className="flex cursor-pointer items-start gap-3 rounded-xl p-2 hover:bg-accent/70 has-[:not(:checked):is(input)]:text-muted-foreground"
              >
                <input
                  className="mt-0.5 size-4 shrink-0 cursor-pointer accent-foreground"
                  type="checkbox"
                  checked={!excluded.includes(key)}
                  onChange={(e) =>
                    selection.change(
                      e.target.checked ? excluded.filter((k) => k !== key) : [...excluded, key],
                    )
                  }
                />
                {copy}
              </label>
            ) : (
              <button
                key={key}
                type="button"
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg p-2 hover:bg-accent"
                onClick={() => {
                  show(false);
                  insert(label + " · " + value);
                }}
              >
                {copy}
                <PlusIcon className="size-4" />
              </button>
            );
          })}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
