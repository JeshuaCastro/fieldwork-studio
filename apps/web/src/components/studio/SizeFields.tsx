import type { StudioSize } from "@t3tools/contracts";
import { readLength, writeLength } from "@t3tools/shared/studio/scale";
import { useGT } from "gt-react";
import { useState } from "react";
import { Input } from "../ui/input";

/** Inches where people buy in inches, centimetres everywhere else. */
const imperial = () => /-(?:US|LR|MM)$/u.test(navigator.language);

export const heightText = (size: StudioSize, person: boolean) =>
  writeLength(size.height, { imperial: imperial(), person });

function Length({
  label,
  value,
  placeholder,
  person,
  change,
}: {
  label: string;
  value: number | undefined;
  placeholder: string;
  person: boolean;
  change: (value: number | undefined) => void;
}) {
  const gt = useGT();
  const units = { imperial: imperial(), person };
  const shown = value === undefined ? "" : writeLength(value, units);
  const [text, write] = useState<string | null>(null);
  const read = text === null || text.trim() === "" ? undefined : readLength(text, units);
  const wrong = read === null;
  return (
    <label className="grid min-w-0 flex-1 gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <Input
        value={text ?? shown}
        placeholder={placeholder}
        aria-invalid={wrong}
        title={wrong ? gt`Write a length, such as 14 cm or 5.5 in` : undefined}
        onChange={(event) => write(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        onBlur={() => {
          if (text === null || wrong) return;
          write(null);
          if (text !== shown) change(read);
        }}
      />
    </label>
  );
}

/** How big someone or something really is, written the way people write it. */
export function SizeFields({
  person,
  size,
  suggestedWidth,
  change,
}: {
  person: boolean;
  size: StudioSize | undefined;
  /** Follows from the shape of the picture. */
  suggestedWidth?: number | undefined;
  change: (size: StudioSize | null) => void;
}) {
  const gt = useGT();
  const units = { imperial: imperial(), person };
  const set = (patch: {
    height?: number;
    width?: number | undefined;
    depth?: number | undefined;
  }) => {
    const { height, width, depth } = { ...size, ...patch };
    if (height === undefined) return change(null);
    change({ height, ...(width ? { width } : {}), ...(depth ? { depth } : {}) });
  };
  return (
    <div className="flex gap-2">
      <Length
        label={gt`Height`}
        value={size?.height}
        placeholder={writeLength(person ? 168 : 14, units)}
        person={person}
        change={(height) => (height === undefined ? change(null) : set({ height }))}
      />
      {person ? null : (
        <>
          <Length
            label={gt`Width`}
            value={size?.width}
            placeholder={suggestedWidth ? writeLength(suggestedWidth, units) : gt`Optional`}
            person={false}
            change={(width) => set({ width })}
          />
          <Length
            label={gt`Depth`}
            value={size?.depth}
            placeholder={gt`Optional`}
            person={false}
            change={(depth) => set({ depth })}
          />
        </>
      )}
    </div>
  );
}

const PHONE = { height: 14.7, width: 7.2 };

/** The thing at its real size beside something everybody has held, or a person if it is big. */
export function SizeCheck({
  picture,
  size,
}: {
  picture: { url: string; width: number; height: number } | null;
  size: StudioSize;
}) {
  const gt = useGT();
  const width =
    size.width ?? (picture ? (size.height * picture.width) / picture.height : size.height / 2);
  const big = Math.max(size.height, width) > 42;
  const beside = big ? { height: 168, width: 48 } : PHONE;
  const tallest = Math.max(size.height, beside.height);
  const widest = width + beside.width;
  const unit = Math.min(9 / tallest, 13 / widest);
  const rem = (value: number) => `${Math.max(value * unit, 0.2)}rem`;
  return (
    <figure
      className="grid gap-2 rounded-xl bg-muted/50 p-3"
      aria-label={big ? gt`Beside a person` : gt`Beside a phone`}
    >
      <div className="flex h-38 items-end justify-center gap-4">
        <span className="block shrink-0" style={{ height: rem(size.height), width: rem(width) }}>
          {picture ? (
            <img src={picture.url} alt="" className="size-full object-fill" />
          ) : (
            <span className="block size-full rounded-sm bg-foreground/70" />
          )}
        </span>
        {big ? (
          <svg
            viewBox="0 0 48 168"
            style={{ height: rem(beside.height), width: rem(beside.width) }}
            className="shrink-0 fill-foreground/25"
            aria-hidden
          >
            <circle cx="24" cy="11" r="11" />
            <path d="M12 26h24a10 10 0 0 1 10 10v44a4 4 0 0 1-8 0V42h-2v122a4 4 0 0 1-4 4h-3a4 4 0 0 1-4-4V94h-2v70a4 4 0 0 1-4 4h-3a4 4 0 0 1-4-4V42h-2v38a4 4 0 0 1-8 0V36a10 10 0 0 1 10-10Z" />
          </svg>
        ) : (
          <span
            aria-hidden
            className="block shrink-0 rounded-md border-2 border-foreground/30"
            style={{ height: rem(beside.height), width: rem(beside.width) }}
          />
        )}
      </div>
      <figcaption className="text-center text-xs text-muted-foreground">
        {big ? gt`At true size beside a person` : gt`At true size beside a phone`}
      </figcaption>
    </figure>
  );
}
