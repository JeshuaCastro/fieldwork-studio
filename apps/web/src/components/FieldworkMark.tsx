import type { SVGProps } from "react";

/** An F made of three stacked frames. */
export function FieldworkMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="2 2 16 16" fill="currentColor" xmlns="http://www.w3.org/2000/svg">
      <rect x="2" y="2" width="16" height="4.5" rx="1.25" />
      <rect x="2" y="7.75" width="11" height="4.5" rx="1.25" />
      <rect x="2" y="13.5" width="5" height="4.5" rx="1.25" />
    </svg>
  );
}
