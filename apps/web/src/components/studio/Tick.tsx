import { CheckIcon } from "lucide-react";
import { cn } from "../../lib/utils";

/** Ticks one of a wall of pictures. It waits for the pointer until something is ticked. */
export function Tick({
  label,
  on,
  toggle,
  shown = on,
}: {
  label: string;
  on: boolean;
  toggle: () => void;
  shown?: boolean;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      tabIndex={-1}
      onClick={toggle}
      className={cn(
        "absolute start-0 top-0 grid size-8 cursor-pointer place-content-center opacity-0 outline-none group-hover/cell:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100",
        shown && "opacity-100",
      )}
    >
      <span
        className={cn(
          "grid size-4.5 place-content-center rounded-md border",
          on ? "border-white bg-white text-black" : "border-white/80 bg-black/40 text-transparent",
        )}
      >
        <CheckIcon className="size-3.5" />
      </span>
    </button>
  );
}
