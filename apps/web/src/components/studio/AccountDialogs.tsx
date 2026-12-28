import { lazy, Suspense } from "react";

import { useConnectionsStore } from "../../connectionsStore";
import { useMidjourneyStore } from "./midjourneyStore";

const ConnectionsDialog = lazy(() => import("./ConnectionsDialog"));
const MidjourneyDialog = lazy(() => import("./MidjourneyDialog"));

/** Where `useConnect` and `useMidjourney` open. Every page that offers them mounts this once. */
export function AccountDialogs() {
  const connecting = useConnectionsStore((state) => state.open !== null);
  const drawing = useMidjourneyStore((state) => state.visit !== null);
  return (
    <Suspense fallback={null}>
      {connecting ? <ConnectionsDialog /> : null}
      {drawing ? <MidjourneyDialog /> : null}
    </Suspense>
  );
}
