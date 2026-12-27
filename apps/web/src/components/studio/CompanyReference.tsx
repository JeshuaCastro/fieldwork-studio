import { useGT } from "gt-react";
import { cn } from "../../lib/utils";

/** A local company cover, never an input frame or a generated take. */
export function CompanyReference({ src, className }: { src: string; className: string }) {
  const gt = useGT();
  return (
    <figure className={cn("relative shrink-0 overflow-hidden bg-muted", className)}>
      <img className="absolute inset-0 size-full object-cover" src={src} alt="" />
      <figcaption className="absolute start-2 bottom-2 rounded-md bg-black/65 px-2 py-1 text-xs font-medium text-white">{gt`Reference`}</figcaption>
    </figure>
  );
}
