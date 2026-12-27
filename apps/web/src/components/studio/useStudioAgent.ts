import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  ProviderDriverKind,
  type EnvironmentId,
  type ModelSelection,
  type StudioCampaignView,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useScratchProject } from "../../hooks/useScratchProject";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId, newThreadId } from "../../lib/utils";
import {
  isProviderInstanceHealthy,
  getDefaultProviderInstanceModel,
  providerInstanceEntriesFor,
  resolveProjectDefaultProviderModelSelection,
} from "../../providerInstances";
import { useProjects, useThreadShell } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { toastManager } from "../ui/toast";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { useBrandLines } from "./BrandContext";
import type { RunStudio } from "./newProject";

const CODEX = ProviderDriverKind.make("codex");
const NO_PROVIDERS: [] = [];

/** The project's chat, started the first time something is asked of it. */
export function useStudioAgent(
  environmentId: EnvironmentId,
  campaign:
    | (Pick<StudioCampaignView, "id" | "projectId" | "threadId"> & {
        draft?: StudioCampaignView["draft"];
        client?: StudioCampaignView["client"];
        name?: string;
      })
    | null,
  run: RunStudio,
  workspaceId?: string,
  company?: StudioCampaignView["client"],
  excluded: readonly string[] = [],
) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const providers = useEnvironmentProviders().get(environmentId) ?? NO_PROVIDERS;
  const settings = useEnvironmentSettings(environmentId);
  const projects = useProjects().filter((p) => p.environmentId === environmentId);
  const shell = useThreadShell(
    campaign?.threadId ? scopeThreadRef(environmentId, campaign.threadId) : null,
  );
  const createThread = useAtomCommand(threadEnvironment.create, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const linkedId = shell?.projectId ?? campaign?.projectId;
  const project = linkedId
    ? projects.find((p) => p.id === linkedId)
    : (projects.find((p) => p.id === workspaceId) ??
      projects.find((p) => p.isScratch) ??
      projects[0]);
  const { openScratchProject, scratchWorkspaceRootFor } = useScratchProject();
  const scratchRoot = !linkedId && !project ? scratchWorkspaceRootFor(environmentId) : null;
  const canStart = !!project || !!scratchRoot;
  const entries = providerInstanceEntriesFor(providers, settings, project?.id ?? null);
  const own = shell?.modelSelection.model !== "none" ? shell?.modelSelection : undefined;
  const chat =
    own ?? resolveProjectDefaultProviderModelSelection(providers, settings, project?.id ?? null);
  const ownEntry = entries.find((entry) => entry.instanceId === own?.instanceId);
  const codex = entries.find(
    (entry) => entry.driverKind === CODEX && isProviderInstanceHealthy(entry),
  );
  const codexModel = codex && getDefaultProviderInstanceModel(providers, codex.instanceId);
  const artist: ModelSelection | null =
    own && ownEntry?.driverKind === CODEX
      ? own
      : codex && codexModel
        ? { instanceId: codex.instanceId, model: codexModel }
        : null;
  const fail = (cause: unknown) =>
    toastManager.add({
      type: "error",
      title: gt`Could not reach the chat`,
      description: thrownErrorMessage(cause, messages) ?? undefined,
    });
  const createChat = async (selection: ModelSelection, title: string, standalone = false) => {
    const workspace =
      standalone && scratchWorkspaceRootFor(environmentId)
        ? await openScratchProject(environmentId)
        : (project ?? (scratchRoot ? await openScratchProject(environmentId) : null));
    if (!workspace) return null;
    const threadId = newThreadId();
    const created = await createThread({
      environmentId,
      input: {
        threadId,
        projectId: workspace.id,
        title,
        modelSelection: selection,
        runtimeMode: settings.defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        branch: null,
        worktreePath: null,
      },
    });
    if (created._tag === "Failure") {
      fail(squashAtomCommandFailure(created));
      return null;
    }
    return { threadId, projectId: workspace.id };
  };
  const threadOf = async (
    selection: ModelSelection,
    target:
      | { id: string; title: string; threadId?: ThreadId | null }
      | { threadId: ThreadId }
      | null,
  ): Promise<ThreadId | null> => {
    if (!target) return null;
    if (target.threadId) return target.threadId;
    if (!("id" in target)) return null;
    const created = await createChat(selection, target.title);
    if (!created) return null;
    const { threadId, projectId } = created;
    const linked = await run({
      type: "campaign.link",
      campaignId: target.id,
      threadId,
      projectId,
    });
    return linked ? threadId : null;
  };
  const target = campaign && {
    id: campaign.id,
    title: campaign.draft?.name ?? campaign.name ?? gt`Studio`,
    threadId: campaign.threadId,
  };
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Studio campaign client is the company record.
  const { client = company } = campaign ?? {};
  const brandLines = useBrandLines(client?.profile);
  const send = async (
    selection: ModelSelection,
    text: string,
    destination: typeof target | { id: string; title: string } | { threadId: ThreadId },
    messageId = newMessageId(),
  ) => {
    const threadId = await threadOf(selection, destination);
    if (!threadId) return null;
    const context = brandLines
      .filter((row) => !excluded.includes(row.key))
      .map(({ label, value }) => label + " · " + value)
      .join("\n");
    const content =
      context && client
        ? text + "\n\n" + gt`Brand context for ${{ name: client.name }}` + "\n" + context
        : text;
    const sent = await startTurn({
      environmentId,
      input: {
        threadId,
        message: { messageId, role: "user", text: content, attachments: [] },
        modelSelection: selection,
        runtimeMode: shell?.runtimeMode ?? settings.defaultRuntimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        dispatchMode: "queue",
      },
    });
    if (sent._tag === "Failure") {
      fail(squashAtomCommandFailure(sent));
      return null;
    }
    return threadId;
  };
  const say = async (selection: ModelSelection, text: string) => {
    await send(selection, text, target);
  };
  const available = campaign !== null && canStart;
  return {
    setup: {
      canStart,
      cwd: shell?.worktreePath ?? project?.workspaceRoot ?? scratchRoot,
      lockedProvider: ownEntry?.driverKind ?? null,
      providers,
      entries,
      settings,
      chat,
      artist,
      project,
      projects,
      startSiteChat: async (selection: ModelSelection, name: string) =>
        (await createChat(selection, gt`Store · ${{ name }}`, true))?.threadId,
      startCompanyChat: async (selection: ModelSelection) =>
        (await createChat(selection, gt`Company setup`, true))?.threadId,
      send,
    },
    working: shell !== null && isThreadWorking(shell),
    /** The chat to show, started now if the project has none yet. */
    ensureChat:
      available && (chat || campaign.threadId)
        ? async () => campaign.threadId ?? (chat && (await threadOf(chat, target)))
        : null,
    openPage: (threadId: ThreadId) =>
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
      }),
    capabilities: {
      ...(available && chat
        ? { ask: (text: string) => say(chat, text), agentLabel: chat.model }
        : {}),
      ...(available && artist
        ? { gptImages: true, askForImages: (text: string) => say(artist, text) }
        : {}),
    },
  };
}
