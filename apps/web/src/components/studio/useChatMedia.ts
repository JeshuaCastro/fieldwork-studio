import type { StudioCampaignView, StudioChatGroup, EnvironmentId } from "@t3tools/contracts";
import { useEffect, useState } from "react";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

const NONE: ReadonlyArray<StudioChatGroup> = [];

/** What the project's chat has made so far. Looks again while the chat is working. */
export function useChatMedia(
  environmentId: EnvironmentId,
  campaign: StudioCampaignView | undefined,
  working: boolean,
) {
  // It may copy a large video, so it never holds up a save.
  const look = useAtomCommand(serverEnvironment.studioPrice, {
    label: "studio chat media",
    reportFailure: false,
  });
  const [groups, setGroups] = useState(NONE);
  const campaignId = campaign?.id;
  const threadId = campaign?.threadId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- files appear on disk without telling the client
  useEffect(() => {
    if (!campaignId || !threadId) return;
    let open = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      const result = await look({ environmentId, input: { type: "chat.sync", campaignId } });
      if (!open) return;
      if (result._tag === "Success") setGroups(result.value.chat ?? NONE);
      if (working) timer = setTimeout(() => void read(), 8000);
    };
    void read();
    return () => {
      open = false;
      clearTimeout(timer);
    };
  }, [campaignId, threadId, working, environmentId, look]);
  return threadId ? groups : NONE;
}
