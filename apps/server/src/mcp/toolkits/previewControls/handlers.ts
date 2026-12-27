import {
  INCOGNITO_BROWSER_PROFILE_ID,
  type PreviewAutomationStatus,
  type PreviewTabId,
} from "@t3tools/contracts";
import { publicPins, readPublicPins } from "./pinterest.ts";
import * as Effect from "effect/Effect";
import * as Preview from "../../../preview/Manager.ts";
import { requireThreadMcpCapability } from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { PreviewControlsToolkit } from "./tools.ts";
import * as PreviewAutomationBroker from "../../PreviewAutomationBroker.ts";

const access = Effect.gen(function* () {
  const scope = yield* requireThreadMcpCapability("preview");
  return { scope, manager: yield* Preview.PreviewManager };
});
const closeTab = Effect.fn("PreviewControls.closeTab")(function* (tabId: PreviewTabId) {
  const { scope, manager } = yield* access;
  const { sessions } = yield* manager.list({ threadId: scope.thread.threadId });
  if (sessions.some((session) => session.tabId === tabId && session.runtime === "server")) {
    const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
    yield* broker.invoke({
      scope,
      operation: "close",
      input: {},
      tabId,
      updateCurrentTab: false,
    });
    return;
  }
  yield* manager
    .close({ threadId: scope.thread.threadId, tabId })
    .pipe(Effect.mapError(unavailable));
});
export const layer = McpToolAccess.toLayer(PreviewControlsToolkit, {
  t3_preview_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { scope, manager } = yield* access;
      const result = yield* manager.list({ threadId: scope.thread.threadId });
      const start = input.cursor ?? 0;
      const end = start + (input.limit ?? 20);
      return {
        ...result,
        sessions: result.sessions.slice(start, end),
        nextCursor: end < result.sessions.length ? end : null,
      };
    }),
  ),
  t3_preview_close: McpToolAccess.actsAsCaller(({ tabId }) => closeTab(tabId).pipe(Effect.as({}))),
  studio_pinterest_search: McpToolAccess.actsAsCaller(({ query }) =>
    Effect.gen(function* () {
      const { scope } = yield* access;
      const broker = yield* PreviewAutomationBroker.PreviewAutomationBroker;
      const searchUrl = "https://www.pinterest.com/search/pins/?q=" + encodeURIComponent(query);
      const pins = yield* Effect.acquireUseRelease(
        broker.invoke<PreviewAutomationStatus>({
          scope,
          operation: "open",
          updateCurrentTab: false,
          input: {
            url: searchUrl,
            open: false,
            show: false,
            reuseExistingTab: false,
            profileId: INCOGNITO_BROWSER_PROFILE_ID,
          },
        }),
        ({ tabId }) =>
          tabId
            ? Effect.gen(function* () {
                yield* broker.invoke({
                  scope,
                  operation: "waitFor",
                  tabId,
                  input: { urlIncludes: "www.pinterest.com/search/pins", timeoutMs: 6000 },
                  updateCurrentTab: false,
                });
                return publicPins(
                  yield* broker.invoke<unknown>({
                    scope,
                    operation: "evaluate",
                    tabId,
                    updateCurrentTab: false,
                    timeoutMs: 7000,
                    input: { expression: readPublicPins, awaitPromise: true },
                  }),
                );
              })
            : Effect.succeed([]),
        ({ tabId }) => (tabId ? closeTab(tabId).pipe(Effect.ignore) : Effect.void),
      ).pipe(Effect.orElseSucceed(() => []));
      return { searchUrl, pins };
    }),
  ),
});
