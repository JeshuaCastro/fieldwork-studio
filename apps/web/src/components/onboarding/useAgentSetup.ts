import { resolveProviderInstanceDisplayName as agentName } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { vendorCliInstallCommand } from "@t3tools/shared/vendorCliInstall";
import { useGT, useMessages } from "gt-react";
import { useEffect } from "react";

import { usePersistEnvironmentProviderInstanceMutation } from "../../hooks/useSettings";
import { resolveOnboardingProviderLoginCommand } from "../../onboarding/providerReadiness.logic";
import { useWelcomeAgents, type WelcomeServerConfig } from "../../onboarding/useWelcomeAgents";
import { isFirstClassAgentDriver, turnedOnInstance } from "../../onboarding/welcomePage.logic";
import { setUpInstance, welcomeSetupStep } from "../../onboarding/welcomeSetup.logic";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { managedInstanceLocks, useManagedPolicy } from "../../state/managedPolicy";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { toastManager } from "../ui/toast";
import { useWelcomeSetup } from "./WelcomeAgentSetup";

/**
 * What the setup terminal types for an agent: the vendor's install script, or the CLI's sign-in
 * once installed. Null when the agent has no such command.
 */
export function terminalCommandFor(
  provider: ServerProvider,
  serverConfig: WelcomeServerConfig | null,
) {
  if (serverConfig === null) return null;
  const os = serverConfig.environment.platform.os;
  if (provider.installed) {
    return resolveOnboardingProviderLoginCommand(provider, serverConfig.settings, os);
  }
  return isFirstClassAgentDriver(provider.driver)
    ? vendorCliInstallCommand(provider.driver, os)
    : null;
}

/** One computer's agents and the actions that install, turn on and sign in to them. */
export function useAgentSetup({
  environmentId,
  onTurnedOn,
  onCancel,
}: {
  readonly environmentId: EnvironmentId;
  readonly onTurnedOn?: (driver: ServerProvider["driver"]) => void;
  readonly onCancel: (instanceId: ProviderInstanceId) => void;
}) {
  const agents = useWelcomeAgents(environmentId);
  const { serverConfig, firstClass } = agents;
  const gt = useGT();
  const m = useMessages();
  const managedPolicy = useManagedPolicy(environmentId);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const persistProviderInstance = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const canManageProviders = useEnvironmentScope(environmentId, AuthProvidersManageScope);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the environment to refresh its provider list when the environment changes
  useEffect(() => {
    void refreshProviders({ environmentId, input: {} });
  }, [environmentId, refreshProviders]);

  const settings = serverConfig?.settings;
  const setupModeLocked = (provider: ServerProvider) =>
    managedInstanceLocks(managedPolicy, provider.driver, m)?.configKeys.has("setupMode") ?? false;
  const stepOf = (provider: ServerProvider) => {
    const step = welcomeSetupStep(provider, settings, setupModeLocked(provider));
    // With no sign-in command to type, such as Antigravity on an older server, Settings signs in.
    return step === "terminalSignIn" &&
      serverConfig !== null &&
      terminalCommandFor(provider, serverConfig) === null
      ? "done"
      : step;
  };
  // Set up reads the computer's latest config, since it can run long after a render.
  const readConfig = () => appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));

  // Turn on only enables the agent; Set up also moves a ChatGPT account instance to the CLI.
  const turnOn = async (provider: ServerProvider, setUp: boolean) => {
    const config = readConfig();
    if (config === null) return false;
    const instance = config.settings.providerInstances[provider.instanceId] ?? {
      driver: provider.driver,
    };
    const result = await persistProviderInstance({
      operation: "upsert",
      instanceId: provider.instanceId,
      instance: setUp
        ? setUpInstance(instance, setupModeLocked(provider))
        : turnedOnInstance(instance),
    });
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        const cause = squashAtomCommandFailure(result);
        toastManager.add({
          type: "error",
          title: gt`Could not turn on ${{ agent: agentName(provider) }}`,
          ...(cause instanceof Error ? { description: cause.message } : {}),
        });
      }
      return false;
    }
    void refreshProviders({ environmentId, input: { instanceId: provider.instanceId } });
    onTurnedOn?.(provider.driver);
    return true;
  };

  const setup = useWelcomeSetup({
    environmentId,
    setupModeLocked,
    turnOn: (provider) => turnOn(provider, true),
    finished: (instanceId) =>
      firstClass.some(
        (provider) => provider.instanceId === instanceId && stepOf(provider) === "done",
      ),
    onCancel,
  });
  return {
    ...agents,
    settings,
    setup,
    stepOf,
    turnOn,
    readConfig,
    refreshProviders,
    canManageProviders,
    canSetUp: canManageProviders && serverConfig !== null,
  };
}
