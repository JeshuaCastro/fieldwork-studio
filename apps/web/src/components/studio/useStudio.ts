import { useRef, useState } from "react";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationOperateScope,
  AuthProvidersManageScope,
} from "@t3tools/contracts";
import { useEnvironmentScope } from "../../state/session";
import type {
  EnvironmentId,
  StudioCampaignInput,
  StudioCommand,
  StudioCampaignView,
  StudioEdit,
  StudioCommandResult,
  StudioPromptInput,
  StudioCutInput,
  StudioWriteResult,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { PlaybackCopy } from "@t3tools/client-runtime/studio-edit";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  startAttachmentUpload,
  awaitAttachmentUploads,
  readAttachmentUpload,
  releaseAttachmentUpload,
} from "../../lib/attachmentUploadQueue";

type MediaUse = Extract<StudioCommand, { type: "media.import" }>["use"];
type PersonCommand = Extract<StudioCommand, { type: "person.create" }>;
export interface NewPersonInput extends Pick<
  PersonCommand,
  "clientId" | "name" | "kind" | "description" | "role" | "size"
> {
  /** A new photo, or the id of a picture already in the company's library. */
  readonly picture: File | string;
  /** The same person from more sides. */
  readonly views?: ReadonlyArray<{ readonly file: File; readonly role: string }>;
  /** Why this person may be shown. */
  readonly note: string;
}
export interface Session {
  environmentId: EnvironmentId;
  campaign: StudioCampaignView;
  /** Temporary playback choices follow the open project across tabs, never a saved cut. */
  playback?: {
    copies: readonly PlaybackCopy[];
    update: (copies: readonly PlaybackCopy[]) => void;
  };
  busy: boolean;
  fileAccess?: "browse" | "deliver" | undefined;
  /** Why the last change did not go through. */
  error: string | null;
  importEdit?: (file: File) => Promise<StudioCommandResult | null>;
  run: (input: StudioCommand) => Promise<StudioCommandResult | null>;
  edit: (...edits: StudioEdit[]) => Promise<StudioCommandResult | null>;
  upload: (
    file: File,
    use?: MediaUse,
    /** The model that made it somewhere else. */
    madeWith?: string,
  ) => Promise<StudioCommandResult | null>;
  /** Asks what a tool would do and cost, without waiting behind saves. */
  price: (
    input: Extract<StudioCommand, { type: "tool.review" }>,
  ) => Promise<StudioCommandResult | { readonly problem: string }>;
  /** Has a prompt or a list of lines written from what a step shows, without saving it. */
  write: (
    input: Omit<StudioPromptInput, "campaignId"> | Omit<StudioCutInput, "campaignId">,
  ) => Promise<StudioWriteResult | { readonly problem: string }>;
  /** Hands something to the agent in the project's chat. */
  agentLabel?: string;
  ask?: (text: string) => Promise<void>;
  /** Codex can draw for this project, which no creative account pays for. */
  gptImages?: boolean;
  askForImages?: (text: string) => Promise<void>;
}

/** A saved command answers before the updated campaign arrives, and the next one builds on it. */
const savedRevisions = new Map<string, number>();

/** Releasing an upload deletes the server's copy, so it is held until `use` has imported the file. */
const withUploadedFiles = async <A>(
  environmentId: EnvironmentId,
  files: ReadonlyArray<File>,
  use: (attachmentIds: ReadonlyArray<string> | null) => Promise<A>,
) => {
  const ids = files.map(() => randomUUID());
  try {
    files.forEach((file, index) =>
      startAttachmentUpload({
        environmentId,
        image: {
          type: "file",
          id: ids[index] ?? "",
          name: file.name,
          file,
          mimeType: file.type || "application/octet-stream",
          sizeBytes: file.size,
        },
      }),
    );
    await awaitAttachmentUploads(ids);
    const ready = ids.flatMap((id) => {
      const uploaded = readAttachmentUpload(id);
      return uploaded?.status === "ready" ? [uploaded.attachmentId] : [];
    });
    return await use(ready.length === files.length ? ready : null);
  } finally {
    for (const id of ids) releaseAttachmentUpload(id);
  }
};

/** Saves in order, with or without a project open. */
export function useStudioCommands(
  environmentId: EnvironmentId,
  campaign: StudioCampaignView | null = null,
) {
  const execute = useAtomCommand(serverEnvironment.studioExecute, { label: "studio edit" });
  const m = useMessages();
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const reasonOf = (cause: unknown) =>
    thrownErrorMessage(cause, m) ?? gt`Could not save this change.`;
  const dispatch = async (input: StudioCommand) => {
    const guarded =
      campaign && input.type !== "view" && "campaignId" in input && input.campaignId === campaign.id
        ? {
            expectedRevision: Math.max(campaign.revision, savedRevisions.get(campaign.id) ?? 0),
            ...input,
          }
        : input;
    const result = await execute({ environmentId, input: guarded });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) setError(reasonOf(squashAtomCommandFailure(result)));
      return null;
    }
    const { campaignId, revision } = result.value;
    if (result.value.renderFailures?.length) {
      const detail = result.value.renderFailures.join(" ");
      setError(gt`Your cut was saved. Rendering failed. ${{ detail }}`);
    }
    if (campaignId !== null && revision !== null) savedRevisions.set(campaignId, revision);
    return result.value;
  };
  // One at a time and in order: leaving a field saves it, and the button that took the focus acts next.
  const perform = (action: () => Promise<StudioCommandResult | null>) => {
    let slow: ReturnType<typeof setTimeout> | undefined;
    const next = queue.current
      .then(() => {
        setError(null);
        // Turning buttons off at once would cancel the very click whose blur began this save.
        slow = setTimeout(() => setBusy(true), 250);
        return action();
      })
      .catch((cause: unknown) => {
        setError(thrownErrorMessage(cause, m) ?? gt`This change could not be saved.`);
        return null;
      })
      .then((result) => {
        clearTimeout(slow);
        setBusy(false);
        return result;
      });
    queue.current = next;
    return next;
  };
  const run = (cmd: StudioCommand) =>
    cmd.type === "view" ? dispatch(cmd) : perform(() => dispatch(cmd));
  const upload = (campaignId: string, file: File, use?: MediaUse | "timeline", madeWith?: string) =>
    perform(() =>
      withUploadedFiles(environmentId, [file], async (uploaded) => {
        const attachmentId = uploaded?.[0];
        if (attachmentId === undefined) {
          setError(gt`Upload failed. Check the file type, size and connection.`);
          return null;
        }
        const from = { type: "attachment" as const, attachmentId, name: file.name };
        if (use === "timeline") return dispatch({ type: "version.import", campaignId, from });
        return dispatch({
          type: "media.import",
          campaignId,
          from,
          ...(use ? { use } : {}),
          ...(madeWith ? { madeWith } : {}),
        });
      }),
    );
  const addPerson = (person: NewPersonInput) =>
    perform(() => {
      const { picture, note, views = [], ...about } = person;
      const sides = views.map(({ file }) => file);
      return withUploadedFiles(
        environmentId,
        typeof picture === "string" ? sides : [...sides, picture],
        async (ids) => {
          const main = ids?.[sides.length];
          if (!ids || (typeof picture !== "string" && main === undefined)) {
            setError(gt`Upload failed. Check the file type, size and connection.`);
            return null;
          }
          return dispatch({
            type: "person.create",
            ...about,
            from:
              typeof picture === "string"
                ? { type: "asset", assetId: picture }
                : { type: "attachment", attachmentId: main ?? "", name: picture.name },
            views: views.map(({ file, role }, index) => ({
              attachmentId: ids[index] ?? "",
              name: file.name,
              role,
            })),
            rights: { status: "cleared", note, expiresAt: null },
          });
        },
      );
    });
  return { run, upload, addPerson, error, busy, reasonOf, dismiss: () => setError(null) };
}

export function useStudio(environmentId: EnvironmentId, input: StudioCampaignInput) {
  const [playback, setPlayback] = useState<{
    environmentId: EnvironmentId;
    project: string;
    copies: readonly PlaybackCopy[];
  } | null>(null);
  const query = useEnvironmentQuery(serverEnvironment.studioCampaign({ environmentId, input }));
  const ask = useAtomCommand(serverEnvironment.studioPrice, {
    label: "studio price",
    reportFailure: false,
  });
  const compose = useAtomCommand(serverEnvironment.studioWrite, {
    label: "studio write",
    reportFailure: false,
  });
  const campaign = query.data;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Client is the company record in this campaign.
  const { client: company } = campaign ?? {};
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const hostFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const { run, upload, error, busy, reasonOf, dismiss } = useStudioCommands(
    environmentId,
    campaign,
  );
  const session: Session | null = campaign
    ? {
        environmentId,
        campaign,
        fileAccess:
          !company?.demo && manage && operate ? (hostFiles ? "deliver" : "browse") : undefined,
        playback: {
          copies:
            playback?.environmentId === environmentId && playback.project === campaign.id
              ? playback.copies
              : [],
          update: (copies) => setPlayback({ environmentId, project: campaign.id, copies }),
        },
        busy,
        error,
        run,
        price: async (input) => {
          const result = await ask({ environmentId, input });
          return result._tag === "Success"
            ? result.value
            : { problem: reasonOf(squashAtomCommandFailure(result)) };
        },
        write: async (input) => {
          const result = await compose({
            environmentId,
            input: { ...input, campaignId: campaign.id },
          });
          return result._tag === "Success"
            ? result.value
            : { problem: reasonOf(squashAtomCommandFailure(result)) };
        },
        edit: (...edits) => run({ type: "edit", campaignId: campaign.id, edits }),
        upload: (file, use, madeWith) => upload(campaign.id, file, use, madeWith),
        importEdit: (file) => upload(campaign.id, file, "timeline"),
      }
    : null;
  return {
    environmentId,
    session,
    upload,
    run,
    error: error ?? query.error,
    busy,
    loading: !query.isSuccess,
    refresh: query.refresh,
    dismiss,
  };
}
