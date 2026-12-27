import type { ReactNode } from "react";
export function LimitCard({ children }: { children: ReactNode }) {
  return (
    <div className="grid items-center gap-x-6 gap-y-3 rounded-lg border border-border/60 p-4 md:grid-cols-[11rem_minmax(0,1fr)]">
      {children}
    </div>
  );
}
