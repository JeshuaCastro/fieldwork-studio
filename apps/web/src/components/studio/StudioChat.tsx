import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { Maximize2Icon, XIcon } from "lucide-react";
import { lazy, Suspense, type CSSProperties } from "react";
import { RESIZABLE_WIDTH_PROPERTY, useResizableWidth } from "../../hooks/useResizableWidth";
import { RightPanelResizeHandle } from "../preview/RightPanelResizeHandle";
import { IconAction } from "./IconAction";

const ThreadPane = lazy(() => import("../workflows/WorkflowThreadPane"));

/** The project's own chat, beside the clips it is about. */
export function StudioChat({
  environmentId,
  threadId,
  expand,
  close,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  expand: () => void;
  close: () => void;
}) {
  const gt = useGT();
  const { width, handlers } = useResizableWidth({
    storageKey: "t3code:studio-chat-width",
    defaultWidth: 380,
    minWidth: 320,
    maxWidth: 560,
    edge: "left",
  });
  return (
    <aside
      aria-label={gt`Chat`}
      // Keys pressed in here belong to the chat, never to the clips or a waiting price.
      data-studio-chat
      className="relative flex min-h-0 w-[var(--resizable-width)] shrink-0 flex-col border-s bg-background"
      style={{ [RESIZABLE_WIDTH_PROPERTY]: `${width}px` } as CSSProperties}
    >
      <RightPanelResizeHandle handlers={handlers} label={gt`Resize the chat`} />
      <div className="flex shrink-0 items-center gap-0.5 px-3 py-2 text-sm font-medium">
        <span className="me-auto">{gt`Chat`}</span>
        <IconAction label={gt`Open as a page`} size="icon-xs" onClick={expand}>
          <Maximize2Icon />
        </IconAction>
        <IconAction label={gt`Close`} size="icon-xs" onClick={close}>
          <XIcon />
        </IconAction>
      </div>
      <Suspense fallback={null}>
        <ThreadPane
          viaEnvironmentId={environmentId}
          threadRef={scopeThreadRef(environmentId, threadId)}
        />
      </Suspense>
    </aside>
  );
}
