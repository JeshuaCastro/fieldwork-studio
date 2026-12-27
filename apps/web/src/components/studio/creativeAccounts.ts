import type {
  EnvironmentId,
  StudioCommand,
  StudioCommandResult,
  StudioProvider,
} from "@t3tools/contracts";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";
import { useConnectionsStore, type ConnectTarget } from "../../connectionsStore";
import { ensureLocalApi } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";

/** What a provider needs before its sign-in page can open, or instead of it. */
export type Proof = "key" | "client";
export const CREATIVE_PROVIDERS: ReadonlyArray<{
  id: StudioProvider;
  name: string;
  proofs: ReadonlyArray<Proof>;
}> = [
  { id: "higgsfield", name: "Higgsfield", proofs: [] },
  { id: "fuser", name: "Fuser", proofs: [] },
  { id: "elevenlabs", name: "ElevenLabs", proofs: ["key", "client"] },
  { id: "artlist", name: "Artlist", proofs: ["client"] },
];

type Run = (input: StudioCommand) => Promise<StudioCommandResult | null>;

/** Opens the provider's own page to approve this computer. */
export const signInTo = async (run: Run, connectionId: string) => {
  const result = await run({ type: "connection.authorize", connectionId });
  if (result?.url) await ensureLocalApi().shell.openExternal(result.url);
  return result;
};

/** The image, video and voice accounts of one device, managed beside its coding providers. */
export function useCreativeAccounts(environmentId: EnvironmentId, readOnly: boolean) {
  const gt = useGT();
  const messages = useMessages();
  const read = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const { data } = useEnvironmentQuery(
    read ? serverEnvironment.studioOverview({ environmentId, input: {} }) : null,
  );
  const execute = useAtomCommand(serverEnvironment.studioExecute, {
    label: "manage creative providers",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [error, report] = useState<string | null>(null);
  const canManage = operate && manage && !readOnly;
  const run: Run = async (input) => {
    if (!canManage || busy) return null;
    setBusy(true);
    report(null);
    const result = await execute({ environmentId, input }).finally(() => setBusy(false));
    if (result._tag === "Success") return result.value;
    report(
      thrownErrorMessage(squashAtomCommandFailure(result), messages) ??
        gt`Could not update this account.`,
    );
    return null;
  };
  return {
    ready: data !== null,
    accounts: data?.connections.filter((account) => account.mode === "live") ?? [],
    models: data?.videoModels ?? [],
    creditDays: data?.creditDays ?? [],
    canManage,
    busy,
    error,
    report,
    run,
  };
}
export type CreativeAccounts = ReturnType<typeof useCreativeAccounts>;

/** Connects an account over the page that needs it. */
export function useConnect(environmentId: EnvironmentId) {
  const show = useConnectionsStore((state) => state.show);
  return (to: ConnectTarget = "any", want?: "sales" | "files") => show({ environmentId, to, want });
}
