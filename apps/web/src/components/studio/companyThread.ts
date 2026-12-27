import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, MessageId, type EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { newMessageId } from "../../lib/utils";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { isProviderInstancePickerReady } from "../../providerInstances";
import { useThreadShell } from "../../state/entities";
import { toastManager } from "../ui/toast";
import type { useNewProject } from "./newProject";
import { useStudioAgent } from "./useStudioAgent";

// The thread owns the conversation. Remember only which thread is still being set up.
const SetupThread = Schema.Struct({
  id: Schema.NullOr(ThreadId),
  kickoff: Schema.optional(MessageId),
});
const blank: typeof SetupThread.Type = { id: null };
export function useCompanyThread(environmentId: EnvironmentId) {
  return useLocalStorage("fieldwork:company-setup:" + environmentId, blank, SetupThread);
}

export function useStartCompanyThread(projects: ReturnType<typeof useNewProject>) {
  const { environmentId, run, guard } = projects;
  const gt = useGT();
  const navigate = useNavigate();
  const [{ id, kickoff: previousKickoff }, store] = useCompanyThread(environmentId);
  const shell = useThreadShell(id ? scopeThreadRef(environmentId, id) : null);
  const agent = useStudioAgent(environmentId, null, run);
  return () =>
    void guard(async () => {
      const resume = id && shell && !shell.archivedAt ? shell : null;
      if (id && resume && (previousKickoff || resume.latestRun)) {
        agent.openPage(id);
        return;
      }
      const { canStart, entries, startCompanyChat, send } = agent.setup;
      const chat = resume?.modelSelection ?? agent.setup.chat;
      if (
        !chat ||
        !entries.some((e) => e.instanceId === chat.instanceId && isProviderInstancePickerReady(e))
      ) {
        toastManager.add({
          type: "info",
          title: gt`Connect a chat provider to set up your company.`,
        });
        void navigate({ to: "/settings/providers", search: { environmentId } });
        return;
      }
      if (!canStart) {
        toastManager.add({ type: "error", title: gt`Open a workspace to start a company chat.` });
        return;
      }
      const threadId = resume ? id : await startCompanyChat(chat);
      if (!threadId) return;
      const kickoff = newMessageId();
      store({ id: threadId, kickoff });
      agent.openPage(threadId);
      await send(
        chat,
        gt`Help me set up my company. Ask for my website or a short intro, then set up my workspace around how I work. Ask about missing details one at a time. Leave project ideas to me.`,
        { threadId },
        kickoff,
      );
    });
}
