import { useAtomValue } from "@effect/atom-react";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { isManagedDriverAllowed, type EnvironmentId, type ServerConfig } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { environmentProvidersIgnoringCheckedAtAtom, serverEnvironment } from "../state/server";
import { groupWelcomeAgents } from "./welcomePage.logic";

export type WelcomeServerConfig = Pick<ServerConfig, "environment" | "managedPolicy" | "settings">;

const welcomeServerConfigAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get): WelcomeServerConfig | null => {
    const config = get(serverEnvironment.configValueAtom(environmentId));
    if (config === null) return null;
    const previous = Option.getOrNull(get.self<WelcomeServerConfig | null>());
    if (
      previous !== null &&
      previous.environment === config.environment &&
      previous.managedPolicy === config.managedPolicy &&
      previous.settings === config.settings
    ) {
      return previous;
    }
    return {
      environment: config.environment,
      settings: config.settings,
      ...(config.managedPolicy !== undefined ? { managedPolicy: config.managedPolicy } : {}),
    };
  }).pipe(Atom.withLabel(`web-welcome-server-config:${environmentId}`)),
);

/** What every setup surface shows, so Welcome, the introduction and Today agree on what is ready. */
export function useWelcomeAgents(environmentId: EnvironmentId) {
  const providers = useAtomValue(environmentProvidersIgnoringCheckedAtAtom(environmentId));
  const serverConfig = useAtomValue(welcomeServerConfigAtom(environmentId));
  const managedPolicy = serverConfig?.managedPolicy;
  return {
    providers,
    serverConfig,
    ...groupWelcomeAgents(
      providers,
      serverConfig?.settings,
      resolveProviderInstanceDisplayName,
      (provider) => isManagedDriverAllowed(managedPolicy, provider.driver),
    ),
  };
}
