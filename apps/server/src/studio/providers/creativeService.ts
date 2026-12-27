import { readBalance } from "@t3tools/shared/studio/capabilities";
import * as Effect from "effect/Effect";
import type { ProviderAdapter } from "./adapter.ts";
import { ProviderError } from "./mcp.ts";

/** These services expose their own Flows, voices, music and project tools.
 * They don't implement Fieldwork's image-step pricing and job protocol. */
export function creativeService(label: string, endpoint: string): ProviderAdapter {
  const unsupported = () =>
    Effect.fail(
      new ProviderError({
        reason: "refused",
        message: "Use Creative tools for " + label + " workflows.",
      }),
    );
  return {
    label,
    endpoint,
    idempotent: false,
    discover: Effect.fn("Studio.discoverCreativeTools")(function* (session) {
      const tools = (yield* session.tools).map((tool) => tool.name);
      const credits = tools.includes("balance")
        ? yield* session.call("balance", {}).pipe(
            Effect.map(readBalance),
            Effect.catchIf(
              (error) => error.reason === "refused",
              () => Effect.succeed(null),
            ),
          )
        : null;
      return {
        account: null,
        payer: label + " account",
        credits,
        workspaceId: null,
        workspaces: [],
        tools,
        models: [],
        detail: tools.length
          ? null
          : "No tools were shared. Review the permissions on this account.",
      };
    }),
    quote: unsupported,
    upload: unsupported,
    submit: unsupported,
    poll: unsupported,
    cancel: unsupported,
  };
}
