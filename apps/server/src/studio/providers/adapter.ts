import {
  StudioParamValue,
  type StudioConnection,
  type StudioModel,
  type StudioQuote,
  type StudioReview,
  type StudioRunSnapshot,
} from "@t3tools/contracts";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { HttpClient } from "effect/http";

import type { ProviderError, ProviderSession } from "./mcp.ts";

const NullableField = Schema.NullOr(Schema.String);
/** The part of a model only the server sees. */
export const ModelRoute = Schema.Struct({
  binding: Schema.Struct({
    prompt: Schema.String,
    startFrame: NullableField,
    endFrame: NullableField,
    references: NullableField,
    referencesMultiple: Schema.Boolean,
    sourceVideo: Schema.optionalKey(Schema.String),
    sourceVideoMultiple: Schema.optionalKey(Schema.Boolean),
    params: Schema.Record(Schema.String, Schema.String),
  }),
  /** Fuser node type, or the tool that generates on Higgsfield. */
  target: Schema.String,
  /** Arguments that pick this model rather than describe the run. */
  fixed: Schema.Record(Schema.String, StudioParamValue),
  /** The provider's mode for remaking a clip, where it has to be named. */
  sourceMode: Schema.optionalKey(Schema.String),
});

export interface LiveModel extends Schema.Schema.Type<typeof ModelRoute> {
  readonly model: Omit<StudioModel, "connectionId" | "capabilityRevision">;
}

export interface Discovery {
  readonly account: string | null;
  readonly payer: string;
  readonly workspaceId: string | null;
  readonly workspaces: StudioConnection["workspaces"];
  readonly credits: number | null;
  readonly tools: ReadonlyArray<string>;
  readonly models: ReadonlyArray<LiveModel>;
  readonly detail: string | null;
}

export interface UploadFile {
  readonly assetId: string;
  readonly path: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  /** Hex digest. */
  readonly sha256: string;
}

export type ProviderDraft = NonNullable<StudioReview["providerDraft"]>;

/** One step's run as the provider is about to see it. */
export interface RunRequest {
  readonly session: ProviderSession;
  readonly connection: StudioConnection;
  readonly live: Pick<LiveModel, keyof typeof ModelRoute.Type>;
  readonly snapshot: StudioRunSnapshot;
  readonly title: string;
  /** Provider addresses of files it already holds, by content digest. */
  readonly known: ReadonlyMap<string, string>;
}

export interface Quoted {
  readonly quote: StudioQuote;
  readonly credits: number | null;
  readonly blockers: ReadonlyArray<string>;
  readonly warnings: ReadonlyArray<string>;
  readonly draft: ProviderDraft | null;
}

export type JobState =
  | { readonly type: "running" }
  | {
      readonly type: "succeeded";
      readonly urls: ReadonlyArray<string>;
      /** What the provider accepts as a later input for each file, where it names one. */
      readonly held: ReadonlyArray<string>;
      readonly charged: number | null;
    }
  | { readonly type: "failed"; readonly detail: string; readonly charged: number | null }
  | { readonly type: "cancelled"; readonly charged: number | null };

export type Submitted =
  | { readonly type: "started"; readonly jobId: string; readonly url: string | null }
  | { readonly type: "finished"; readonly job: JobState }
  /** Nothing started: the exact price is no longer covered by what the person approved. */
  | { readonly type: "requote"; readonly quoted: Quoted }
  /** The provider answered, but not with a job or a result, so it may still be working. */
  | { readonly type: "uncertain"; readonly detail: string };

export interface ProviderAdapter {
  /** How a library file reaches this account for its own tools, when it has a way. */
  readonly files?: {
    readonly available: (tools: ReadonlyArray<string>) => boolean;
    /** What the account calls each file afterwards, by content digest. */
    readonly hold: (
      session: ProviderSession,
      files: ReadonlyArray<UploadFile>,
    ) => Effect.Effect<ReadonlyMap<string, string>, ProviderError, HttpClient.HttpClient>;
  };
  readonly endpoint: string;
  readonly label: string;
  /** Resending a submission returns the first run instead of starting another. */
  readonly idempotent: boolean;
  /** Optional account-specific alternative to the balance tool. */
  readonly balance?: (
    session: ProviderSession,
    current: StudioConnection,
  ) => Effect.Effect<number | null, ProviderError>;
  readonly discover: (
    session: ProviderSession,
    current: Pick<StudioConnection, "workspaceId">,
  ) => Effect.Effect<Discovery, ProviderError>;
  /** Prices a run without starting it or sending any file. */
  readonly quote: (
    request: RunRequest,
    space: { readonly canvas: string | null; readonly key: string },
  ) => Effect.Effect<Quoted, ProviderError>;
  /** Sends local files after the person approved the transfer. */
  readonly upload: (
    request: RunRequest,
    draft: ProviderDraft | null,
    files: ReadonlyArray<UploadFile>,
  ) => Effect.Effect<ReadonlyMap<string, string>, ProviderError, HttpClient.HttpClient>;
  readonly submit: (
    request: RunRequest,
    approved: {
      readonly draft: ProviderDraft | null;
      readonly credits: number | null;
      readonly key: string;
    },
  ) => Effect.Effect<Submitted, ProviderError>;
  readonly poll: (
    input: Pick<RunRequest, "session" | "connection">,
    job: { readonly id: string; readonly draft: ProviderDraft | null },
  ) => Effect.Effect<JobState, ProviderError>;
  readonly cancel: (
    input: Pick<RunRequest, "session" | "connection">,
    job: { readonly id: string; readonly draft: ProviderDraft | null },
  ) => Effect.Effect<void, ProviderError>;
}

/** Media arguments for the files the provider already holds, and the ones it still needs. */
export const heldMedia = (snapshot: StudioRunSnapshot, known: ReadonlyMap<string, string>) => {
  const at = (port: string) =>
    snapshot.inputs
      .filter((input) => input.port === port)
      .flatMap((input) => known.get(input.sha256) ?? []);
  return {
    source: at("source")[0],
    startFrame: at("startFrame")[0],
    endFrame: at("endFrame")[0],
    references: at("references"),
    missing: snapshot.inputs.filter((input) => !known.has(input.sha256)),
  };
};
