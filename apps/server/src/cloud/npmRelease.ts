import {
  type ServerNpmRelease,
  ServerNpmReleaseError,
  type ServerNpmReleaseInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export class NpmRelease extends Context.Service<
  NpmRelease,
  {
    readonly get: (
      input: ServerNpmReleaseInput,
    ) => Effect.Effect<ServerNpmRelease | null, ServerNpmReleaseError>;
  }
>()("fieldwork-studio/cloud/npmRelease") {}

/** Fieldwork publishes nothing to npm, and a package there under either name belongs to someone else. */
export const layer = Layer.succeed(
  NpmRelease,
  NpmRelease.of({
    get: Effect.fn("NpmRelease.get")(function* () {
      return yield* new ServerNpmReleaseError({ reason: "Fieldwork is not published to npm." });
    }),
  }),
);
