import type { StudioBrandProfile } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { IconAction } from "./IconAction";
import styles from "./studio.module.css";

export const brandColors = (profile: StudioBrandProfile) => [
  ...new Set(
    [...(profile.accent ? [profile.accent] : []), ...(profile.supportingColors ?? [])].map(
      (color) => color.toUpperCase(),
    ),
  ),
];

export function kitTheme(profile?: StudioBrandProfile) {
  if (!profile?.accent) return undefined;
  return {
    "--studio-ink": profile.accent,
    "--studio-light": profile.supportingColors?.[0],
  } as CSSProperties;
}

export function Swatches({ colors }: { colors: readonly string[] }) {
  return (
    <span aria-hidden="true" className="flex shrink-0 overflow-hidden rounded-md border">
      {colors.map((color) => (
        <span key={color} className="size-5" style={{ backgroundColor: color }} />
      ))}
    </span>
  );
}

function ColorEditor({ color, save }: { color?: string; save: (value: string) => void }) {
  const gt = useGT();
  const [open, show] = useState(false);
  const [hex, write] = useState("");
  const normalized = "#" + hex.trim().replace(/^#/u, "");
  const valid = /^#[0-9a-f]{6}$/iu.test(normalized);
  const commit = () => {
    if (!valid) return;
    save(normalized.toUpperCase());
    show(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) write(color ?? "");
        show(next);
      }}
    >
      <PopoverTrigger render={<Button variant="ghost-muted" size="sm" />}>
        {color ? (
          <>
            <span className="size-4 rounded border" style={{ background: color }} />
            {color.toUpperCase()}
          </>
        ) : (
          <>
            <PlusIcon />
            {gt`Add color`}
          </>
        )}
      </PopoverTrigger>
      <PopoverPopup padding="compact">
        <div className="flex items-center gap-2">
          <input
            type="color"
            aria-label={gt`Brand color`}
            className={styles.swatch}
            value={valid ? normalized : "#808080"}
            onChange={(e) => write(e.target.value)}
          />
          <Input
            size="sm"
            autoFocus
            aria-label={gt`Brand color` + " (HEX)"}
            className="w-24"
            value={hex}
            maxLength={7}
            placeholder="#RRGGBB"
            onChange={(e) => write(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commit();
              }
            }}
          />
          <Button size="sm" variant="send" disabled={!valid} onClick={commit}>{gt`Done`}</Button>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** The first color is the existing company accent. Empty slots never become brand defaults. */
export function KitColors({
  profile,
  edit,
  change,
}: {
  profile: StudioBrandProfile;
  edit: boolean;
  change: (value: StudioBrandProfile) => void;
}) {
  const gt = useGT();
  const colors = brandColors(profile);
  const save = (next: string[]) => {
    const { accent: _accent, supportingColors: _supporting, ...rest } = profile;
    const [accent, ...supportingColors] = next;
    change({
      ...rest,
      ...(accent ? { accent } : {}),
      ...(supportingColors.length ? { supportingColors } : {}),
    });
  };
  if (!edit)
    return colors.length ? (
      <div className="flex flex-wrap items-center gap-2 pb-1">
        <Swatches colors={colors} />
        <span className="text-xs uppercase text-muted-foreground tabular-nums">
          {colors.join("  ·  ")}
        </span>
      </div>
    ) : null;
  return (
    <div className="flex flex-wrap items-center gap-1.5 py-1">
      {colors.map((color, index) => (
        <span key={color} className="flex items-center gap-1 rounded-lg border bg-background p-1">
          <ColorEditor color={color} save={(value) => save(colors.with(index, value))} />
          <IconAction
            size="icon-micro"
            label={gt`Remove` + " " + color}
            onClick={() => save(colors.filter((_, i) => i !== index))}
          >
            <XIcon />
          </IconAction>
        </span>
      ))}
      {colors.length < 5 ? <ColorEditor save={(value) => save([...colors, value])} /> : null}
    </div>
  );
}
