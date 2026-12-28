import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

const Id = TrimmedNonEmptyString;
const Secret = TrimmedNonEmptyString.check(Schema.isMaxLength(4000));

/** The channels Fieldwork can post to and read views from by itself. */
export const StudioPostingChannel = Schema.Literals(["instagram", "facebook", "tiktok", "youtube"]);
export type StudioPostingChannel = typeof StudioPostingChannel.Type;

/** A profile a company posts from. Its sign-in stays in the secret store and never travels here. */
export const StudioChannelAccount = Schema.Struct({
  id: Id,
  clientId: Id,
  channel: StudioPostingChannel,
  /** The platform's own id. A handle can change. */
  accountId: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["connected", "needs_attention"]),
  statusDetail: Schema.NullOr(Schema.String),
  /** When its view counts were last read. */
  readAt: Schema.NullOr(IsoDateTime),
});
export type StudioChannelAccount = typeof StudioChannelAccount.Type;

/** Choices the platforms ask the person posting to make. Nothing is assumed for them. */
export const StudioPostSettings = Schema.Struct({
  title: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
  privacy: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  comments: Schema.optionalKey(Schema.Boolean),
  duet: Schema.optionalKey(Schema.Boolean),
  stitch: Schema.optionalKey(Schema.Boolean),
  /** Promotes the poster's own business. */
  ownBrand: Schema.optionalKey(Schema.Boolean),
  /** Someone else paid for it. */
  paidPartnership: Schema.optionalKey(Schema.Boolean),
  aiMade: Schema.optionalKey(Schema.Boolean),
  madeForKids: Schema.optionalKey(Schema.Boolean),
});
export type StudioPostSettings = typeof StudioPostSettings.Type;

/** What this account lets a post do right now. */
export const StudioChannelOptions = Schema.Struct({
  name: Schema.String,
  privacy: Schema.Array(Schema.String),
  comments: Schema.Boolean,
  duet: Schema.Boolean,
  stitch: Schema.Boolean,
  maxSeconds: Schema.NullOr(Schema.Number),
});
export type StudioChannelOptions = typeof StudioChannelOptions.Type;

export const StudioChannelLook = [
  /** Which channels already have an app saved, so its keys are not asked for again. */
  Schema.Struct({ type: Schema.Literal("channel.apps") }),
  Schema.Struct({ type: Schema.Literal("channel.options"), channelId: Id }),
] as const;

export const StudioChannelCommand = [
  Schema.Struct({
    type: Schema.Literal("channel.authorize"),
    clientId: Id,
    channel: Schema.Literals(["tiktok", "youtube"]),
    /** The person's own app. Written to the secret store and never sent back. */
    app: Schema.optionalKey(Schema.Struct({ id: Secret, secret: Secret })),
  }),
  /** Answers without an id while the browser is still open. */
  Schema.Struct({
    type: Schema.Literal("channel.finish"),
    attempt: Id,
    /** The address the browser ended on, when it runs on another computer. */
    callbackUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(8000))),
  }),
  Schema.Struct({
    type: Schema.Literal("channel.token"),
    clientId: Id,
    channel: Schema.Literals(["instagram", "facebook"]),
    /** Left out to use the token this company's Instagram profile is connected with. */
    token: Schema.optionalKey(Secret),
    /** Which profile to use when the token reaches several. */
    accountId: Schema.optionalKey(Id),
  }),
  /** Counts views now instead of at the next turn. */
  Schema.Struct({ type: Schema.Literal("channel.read"), clientId: Id }),
  Schema.Struct({ type: Schema.Literal("channel.remove"), channelId: Id }),
] as const;

export const StudioChannelResult = {
  channelApps: Schema.optionalKey(Schema.Array(StudioPostingChannel)),
  channelOptions: Schema.optionalKey(StudioChannelOptions),
  channelChoices: Schema.optionalKey(
    Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  ),
};
