import { useGT } from "gt-react";
import { useState } from "react";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import { Input } from "../ui/input";
import { Button } from "../ui/button";
import { ComposerControl } from "../chat/ComposerControl";
import { Popover, PopoverTrigger, PopoverPopup } from "../ui/popover";

export function Choice<T extends string>({
  value,
  options,
  onChange,
  label,
  size,
  search,
}: {
  value: T;
  options: ReadonlyArray<{ id: T; name: string }>;
  onChange: (v: T) => void;
  /** Says what is being chosen when the value alone does not. */
  label?: string;
  search?: string;
  size?: "sm" | "xs";
}) {
  const [open, setOpen] = useState(false);
  const [query, filter] = useState("");
  const gt = useGT();
  const visible = options.filter(
    (o) => !search || o.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const name = options.find((o) => o.id === value)?.name ?? value;
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        filter("");
        setOpen(value);
      }}
    >
      <PopoverTrigger
        render={
          <ComposerControl
            type="button"
            className="min-w-0 shrink"
            {...(size ? { size } : {})}
            {...(label === undefined ? {} : { "aria-label": `${label}: ${name}` })}
          />
        }
      >
        <span className="max-w-56 truncate" dir="auto">
          {name}
        </span>
        <ChevronDownIcon />
      </PopoverTrigger>
      <PopoverPopup padding="compact">
        {search ? (
          <Input
            type="search"
            size="sm"
            aria-label={search}
            placeholder={search}
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        ) : null}
        <div className="grid max-h-72 max-w-80 overflow-auto">
          {visible.length === 0 ? (
            <span className="p-3 text-sm text-muted-foreground">{gt`No matches`}</span>
          ) : null}
          {visible.map((o) => (
            <Button
              key={o.id}
              className="min-w-0"
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onChange(o.id);
                setOpen(false);
              }}
            >
              <span className="min-w-0 flex-1 truncate text-start">{o.name}</span>
              {value === o.id ? <CheckIcon /> : null}
            </Button>
          ))}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
