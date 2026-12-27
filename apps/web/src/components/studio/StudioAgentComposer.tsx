import { ProviderDriverKind, type EnvironmentId, type ModelSelection } from "@t3tools/contracts";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import {
  providerSkillHasFile,
  providerSkillInstructions,
  resolveProviderSkillsForCwd,
  resolveProviderSlashCommandsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import { detectComposerTrigger, isTriggerAtPromptStart } from "@t3tools/shared/composerTrigger";
import { Popover, PopoverPopup } from "../ui/popover";
import { useGT, useMessages } from "gt-react";
import { useId, useRef, useState, type RefObject } from "react";
import { useTheme } from "../../hooks/useTheme";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { projectEnvironment } from "../../state/projects";
import {
  ComposerCommandMenu,
  composerSuggestionOptionId,
  type ComposerCommandItem,
} from "../chat/ComposerCommandMenu";
import { ComposerEffortColumn, describeComposerEffort } from "../chat/ComposerModelEffort";
import { ProviderModelPicker } from "../chat/ProviderModelPicker";
import { readPromptUltrathink, type TraitsSelectionInput } from "../chat/TraitsPicker";
import { useComposerMenuItems } from "../chat/useComposerMenuItems";
import { useProviderWorkspaceSnapshotRefresh } from "../chat/useProviderWorkspaceSnapshotRefresh";
import type { useStudioAgent } from "./useStudioAgent";

type Setup = ReturnType<typeof useStudioAgent>["setup"];
interface Context {
  environmentId: EnvironmentId;
  setup: Setup;
  selection: ModelSelection;
  text: string;
}
export function StudioAgentModel({
  environmentId,
  setup,
  selection,
  text,
  open,
  onOpen,
  change,
  configure,
}: Context & {
  open: boolean;
  onOpen: (value: boolean) => void;
  change: (patch: { selection?: ModelSelection; text?: string }) => void;
  configure: () => void;
}) {
  const m = useMessages();
  const { settings, providers, entries } = setup;
  const { instanceId, model } = selection;
  const entry = entries.find((e) => e.instanceId === instanceId);
  const traits: TraitsSelectionInput | null = entry
    ? {
        provider: entry.driverKind,
        instanceId,
        model,
        models: entry.models,
        modelOptions: selection.options,
        promptUltrathink: readPromptUltrathink(text),
        onPromptEdit: (edit) => {
          change({ text: edit(text) });
        },
        onModelOptionsChange: (options) => {
          change({ selection: { instanceId, model, ...(options ? { options } : {}) } });
        },
      }
    : null;
  const effort = describeComposerEffort(traits, settings.effortDisplay, "sm", m);
  return (
    <ProviderModelPicker
      environmentId={environmentId}
      workspaceCwd={setup.cwd}
      open={open}
      onOpenChange={onOpen}
      activeInstanceId={instanceId}
      model={model}
      lockedProvider={setup.lockedProvider}
      instanceEntries={entries}
      onAddProvider={configure}
      modelOptionsByInstance={getCustomModelOptionsByInstance(
        settings,
        providers,
        instanceId,
        model,
      )}
      onInstanceModelChange={(id, name) => {
        if (id !== instanceId || name !== model)
          change({ selection: { instanceId: id, model: name } });
      }}
      triggerSuffix={effort.suffix}
      triggerDetail={effort.detail}
      effortColumn={<ComposerEffortColumn traits={traits} />}
    />
  );
}

export const PROMPT_STYLE =
  "max-h-52 min-h-[round(up,calc(2lh+--spacing(2)),1px)] field-sizing-content w-full resize-none bg-transparent px-2 py-1 text-sm leading-relaxed outline-none placeholder:text-muted-foreground";

/** Use the same workspace catalog, ranking, command rows and skill syntax as Chats. */
export function StudioAgentPrompt({
  environmentId,
  setup,
  selection,
  text,
  box,
  placeholder,
  sendOnEnter,
  write,
  submit,
  chooseModel,
  add,
  report,
}: Context & {
  box: RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
  sendOnEnter?: boolean;
  write: (value: string) => void;
  submit: () => void;
  chooseModel: () => void;
  add: (files: File[]) => void;
  report: (message: string) => void;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const form = useRef<HTMLFormElement>(null);
  const listId = useId();
  const dismissedAt = useRef<number | null>(null);
  const [cursor, move] = useState<number | null>(null);
  const [highlight, mark] = useState<string | null>(null);
  const { entries, settings, providers } = setup;
  const entry = entries.find((e) => e.instanceId === selection.instanceId);
  const cwd = setup.cwd;
  const { refresh, scanning } = useProviderWorkspaceSnapshotRefresh({
    environmentId,
    gitCwd: cwd,
    instanceId: entry?.instanceId,
  });
  const token = cursor === null ? null : detectComposerTrigger(text, cursor);
  const trigger = token?.kind === "skill" || token?.kind === "slash-command" ? token : null;
  const skills = entry ? resolveProviderSkillsForCwd(entry.snapshot, cwd) : [];
  const commands = entry ? resolveProviderSlashCommandsForCwd(entry.snapshot, cwd) : [];
  const inline = trigger && text[trigger.rangeStart] === ":";
  const { items, isLoading, emptyState } = useComposerMenuItems({
    composerTrigger: trigger,
    environmentId,
    linkedEnvironments: new Map(),
    gitCwd: cwd,
    activeThreadId: null,
    pullRequestProjectId: null,
    pullRequestRepository: null,
    threadPullRequests: undefined,
    sideChatAvailable: false,
    sideChatDisabledReason: null,
    freshSessionAvailable: false,
    forkAvailable: false,
    secretAvailable: false,
    compactSlashCommandAvailable: false,
    slashCommandAtPromptStart: !!trigger && isTriggerAtPromptStart(text, trigger),
    selectedProvider: entry?.driverKind ?? ProviderDriverKind.make("codex"),
    selectedProviderSkills: inline ? skills.filter(providerSkillHasFile) : skills,
    selectedProviderSlashCommands: commands,
    showSkillsInSlashMenu: settings.showSkillsInSlashMenu,
    workspaceSkillsScanning: scanning,
    questionAttachmentTarget: null,
    modelMentions: {
      instanceEntries: entries,
      modelOptionsByInstance: getCustomModelOptionsByInstance(
        settings,
        providers,
        selection.instanceId,
        selection.model,
      ),
    },
  });
  const index = Math.max(
    0,
    items.findIndex((i) => i.id === highlight),
  );
  const active = items[index];
  const dismiss = () => {
    dismissedAt.current = cursor;
    move(null);
    mark(null);
  };
  const choose = async (item: ComposerCommandItem) => {
    if (!trigger) return;
    const { rangeStart, rangeEnd } = trigger;
    let replacement = "";
    const el = box.current;
    dismiss();
    if (item.type === "skill") {
      if (inline) {
        if (!cwd) return;
        const result = await executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.readFile({
            environmentId,
            input: { cwd, relativePath: item.skill.path },
          }),
          { refresh: true, signal: AbortSignal.timeout(15000) },
        );
        if (!el || !el.isConnected || el.value !== text) return;
        const instructions =
          result._tag === "Success" ? providerSkillInstructions(result.value) : null;
        if (!instructions) return report(gt`Could not read this skill file.`);
        replacement = instructions + "\n";
      } else replacement = "$" + item.skill.name + " ";
    } else if (item.type === "provider-slash-command") replacement = "/" + item.command.name + " ";
    else if (item.type !== "slash-command" || item.command !== "model") return;
    const end = rangeEnd + (replacement.endsWith(" ") && text[rangeEnd] === " " ? 1 : 0);
    write(text.slice(0, rangeStart) + replacement + text.slice(end));
    if (item.type === "slash-command") return chooseModel();
    const next = rangeStart + replacement.length;
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(next, next);
    });
  };
  return (
    <form ref={form} className="relative grid min-w-0" onSubmit={(e) => e.preventDefault()}>
      <textarea
        ref={box}
        autoFocus
        aria-label={gt`Your idea`}
        rows={2}
        value={text}
        className={PROMPT_STYLE}
        aria-autocomplete="list"
        aria-controls={trigger && active ? listId : undefined}
        aria-activedescendant={
          trigger && active ? composerSuggestionOptionId(listId, active.id) : undefined
        }
        placeholder={placeholder ?? gt`What would you like the agent to do?`}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault();
            add([...e.clipboardData.files]);
          }
        }}
        onSelect={(e) => {
          const el = e.currentTarget;
          // Chromium can emit a selection event on Escape key-up without moving the caret.
          if (el.selectionStart === dismissedAt.current && el.selectionEnd === el.selectionStart)
            return;
          dismissedAt.current = null;
          move(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
        }}
        onChange={(e) => {
          dismissedAt.current = null;
          refresh();
          mark(null);
          move(e.target.selectionStart);
          write(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (trigger && e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            dismiss();
            return;
          }
          if (trigger && active && !e.metaKey && !e.ctrlKey) {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              mark(
                items[(index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]
                  ?.id ?? null,
              );
              return;
            }
            if ((e.key === "Tab" || e.key === "Enter") && !e.shiftKey) {
              e.preventDefault();
              void choose(active);
              return;
            }
          }
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey || (sendOnEnter && !e.shiftKey))) {
            e.preventDefault();
            submit();
          }
        }}
      />
      {trigger ? (
        <Popover
          open
          onOpenChange={(open, details) => {
            if (!open && details.reason !== "outside-press" && details.reason !== "focus-out")
              dismiss();
          }}
        >
          <PopoverPopup
            anchor={() =>
              form.current?.closest<HTMLElement>('[data-slot="composer-host"]') ?? form.current
            }
            align="start"
            side="top"
            sideOffset={8}
            padding="none"
            initialFocus={false}
            finalFocus={false}
            className="w-(--anchor-width) overflow-hidden"
          >
            <div className="flex max-h-[min(18rem,var(--available-height))] flex-col overflow-hidden bg-popover">
              <ComposerCommandMenu
                detached
                listId={listId}
                composerFormRef={form}
                items={items}
                resolvedTheme={resolvedTheme}
                isLoading={isLoading}
                triggerKind={trigger.kind}
                emptyStateText={emptyState}
                activeItemId={active?.id ?? null}
                onHighlightedItemChange={mark}
                onSelect={(item) => void choose(item)}
                onDismiss={dismiss}
              />
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}
    </form>
  );
}
