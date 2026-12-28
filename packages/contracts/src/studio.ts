import * as Schema from "effect/Schema";

import {
  StudioCredit,
  StudioFileCommand,
  StudioFileLook,
  StudioFileResult,
} from "./studioFiles.ts";
import { ModelSelection } from "./modelSelection.ts";
import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  StudioChannelAccount,
  StudioChannelCommand,
  StudioChannelLook,
  StudioChannelResult,
  StudioPostSettings,
} from "./studioChannels.ts";
import { StudioClientReview, StudioReviewCommand } from "./studioReview.ts";
import {
  StudioShop,
  StudioShopCommand,
  StudioShopLook,
  StudioShopResult,
  StudioSiteSummary,
} from "./studioShop.ts";

/** Studio ids are opaque strings minted by the server, or by a client that names a new shot or node. */
export const StudioId = TrimmedNonEmptyString;
const NullableId = Schema.NullOr(StudioId);

export const StudioProvider = Schema.Literals(["higgsfield", "fuser", "elevenlabs", "artlist"]);
export type StudioProvider = typeof StudioProvider.Type;

export const StudioTask = Schema.Literals(["image", "video"]);
export type StudioTask = typeof StudioTask.Type;

export const StudioParamValue = Schema.Union([Schema.String, Schema.Number, Schema.Boolean]);
export type StudioParamValue = typeof StudioParamValue.Type;

export const StudioParams = Schema.Record(Schema.String, StudioParamValue);
export type StudioParams = typeof StudioParams.Type;

export const StudioParamSpec = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  kind: Schema.Literals(["choice", "number", "toggle"]),
  choices: Schema.Array(Schema.Struct({ value: StudioParamValue, label: Schema.String })),
  min: Schema.optional(Schema.Number),
  max: Schema.optional(Schema.Number),
  step: Schema.optional(Schema.Number),
  default: StudioParamValue,
});
export type StudioParamSpec = typeof StudioParamSpec.Type;

/** One model as one authorized connection offers it. The same name on two services is two models. */
export const StudioModel = Schema.Struct({
  id: Schema.String,
  connectionId: StudioId,
  task: StudioTask,
  name: Schema.String,
  hint: Schema.String,
  maxReferences: Schema.Int,
  startFrame: Schema.Boolean,
  requiresStartFrame: Schema.optionalKey(Schema.Boolean),
  /** Takes a clip and keeps its movement, camera and timing. */
  sourceVideo: Schema.optionalKey(Schema.Boolean),
  requiresSourceVideo: Schema.optionalKey(Schema.Boolean),
  endFrame: Schema.Boolean,
  params: Schema.Array(StudioParamSpec),
  /** About what one run costs at its cheapest settings, when the provider says. */
  fromCredits: Schema.NullOr(Schema.Number),
  capabilityRevision: Schema.String,
});
export type StudioModel = typeof StudioModel.Type;

export const StudioConnection = Schema.Struct({
  id: StudioId,
  provider: StudioProvider,
  /** `demo` runs a local simulation: nothing is sent and nothing is charged. */
  mode: Schema.Literals(["demo", "live"]),
  label: Schema.String,
  endpoint: Schema.String,
  clientId: Schema.optionalKey(TrimmedNonEmptyString),
  /** Uses a key kept on the server instead of a sign-in. */
  keyed: Schema.optionalKey(Schema.Boolean),
  account: Schema.NullOr(Schema.String),
  payer: Schema.String,
  /** Fuser workspace that pays, or null for the personal balance. */
  workspaceId: Schema.NullOr(Schema.String),
  workspaces: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
  status: Schema.Literals(["connected", "authorizing", "disconnected", "needs_attention"]),
  statusDetail: Schema.NullOr(Schema.String),
  credits: Schema.NullOr(Schema.Number),
  tools: Schema.Array(Schema.String),
  capabilityRevision: Schema.String,
  /** Separates sign-ins when the provider does not identify the account. */
  billingSession: Schema.optionalKey(Schema.String),
  checkedAt: Schema.NullOr(IsoDateTime),
});
export type StudioConnection = typeof StudioConnection.Type;

export const StudioRights = Schema.Struct({
  status: Schema.Literals(["cleared", "pending", "restricted", "unknown"]),
  note: Schema.String,
  expiresAt: Schema.NullOr(Schema.String),
});
export type StudioRights = typeof StudioRights.Type;

export const StudioAsset = Schema.Struct({
  id: StudioId,
  clientId: StudioId,
  kind: Schema.Literals(["image", "video", "audio", "file"]),
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  sha256: Schema.String,
  width: Schema.NullOr(Schema.Number),
  height: Schema.NullOr(Schema.Number),
  durationSeconds: Schema.NullOr(Schema.Number),
  /** Exact rational frame rate, e.g. `30000/1001`. */
  frameRate: Schema.NullOr(Schema.String),
  hasAudio: Schema.Boolean,
  startTimecode: Schema.NullOr(Schema.String),
  variableFrameRate: Schema.Boolean,
  posterAssetId: NullableId,
  credit: Schema.optionalKey(StudioCredit),
  /** Frozen media dependencies for derived files. */
  sourceAssetIds: Schema.optionalKey(Schema.Array(StudioId)),
  origin: Schema.Struct({
    type: Schema.Literals(["import", "generated", "render", "component", "master", "demo"]),
    detail: Schema.String,
    provider: Schema.NullOr(StudioProvider),
  }),
  simulated: Schema.Boolean,
  rights: StudioRights,
  createdAt: IsoDateTime,
});
export type StudioAsset = typeof StudioAsset.Type;

/** One thing an account listed: a voice, preset, song, character, project or earlier result. */
export const StudioToolItem = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  detail: Schema.String,
  image: Schema.NullOr(Schema.String),
  media: Schema.NullOr(Schema.String),
  kind: Schema.NullOr(Schema.Literals(["image", "video", "audio"])),
  fields: StudioParams,
});
export type StudioToolItem = typeof StudioToolItem.Type;

const ProfileText = Schema.String.check(Schema.isMaxLength(1000));

const Centimetres = Schema.Number.check(
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(10_000),
);

/** Real measurements in centimetres. For a person only the height means anything. */
export const StudioSize = Schema.Struct({
  height: Centimetres,
  width: Schema.optionalKey(Centimetres),
  depth: Schema.optionalKey(Centimetres),
});
export type StudioSize = typeof StudioSize.Type;

/**
 * How someone sounds and behaves, or what may be said about a product. A field left out was never
 * recorded, which is not the same as a no.
 */
export const StudioProfile = Schema.Struct({
  voice: Schema.optionalKey(ProfileText),
  accent: Schema.optionalKey(ProfileText),
  pace: Schema.optionalKey(Schema.Literals(["slow", "natural", "fast"])),
  speech: Schema.optionalKey(ProfileText),
  personality: Schema.optionalKey(ProfileText),
  wardrobe: Schema.optionalKey(ProfileText),
  environments: Schema.optionalKey(ProfileText),
  filming: Schema.optionalKey(ProfileText),
  /** Products they may appear with. Left out means any, and an empty list means none. */
  approvedProductIds: Schema.optionalKey(Schema.Array(StudioId)),
  /** What their permission covers and rules out, beyond the yes or no in `rights`. */
  terms: Schema.optionalKey(ProfileText),
  size: Schema.optionalKey(StudioSize),
  packaging: Schema.optionalKey(ProfileText),
  usage: Schema.optionalKey(ProfileText),
  /** The only claims anyone may make about the product. */
  claims: Schema.optionalKey(Schema.Array(ProfileText)),
  avoid: Schema.optionalKey(Schema.Array(ProfileText)),
});
export type StudioProfile = typeof StudioProfile.Type;

export const StudioCharacter = Schema.Struct({
  id: StudioId,
  clientId: StudioId,
  name: TrimmedNonEmptyString,
  kind: Schema.Literals(["character", "actor", "product", "location"]),
  /** Added to a prompt when a step uses this character. */
  description: Schema.String,
  references: Schema.Array(
    Schema.Struct({
      assetId: StudioId,
      role: Schema.String,
      approval: Schema.Literals(["pending", "approved", "rejected"]),
    }),
  ),
  primaryAssetId: NullableId,
  /** Who they are in each account: the voice, trained face or element found with one of its tools. */
  known: Schema.optionalKey(
    Schema.Array(Schema.Struct({ accountId: StudioId, tool: Schema.String, item: StudioToolItem })),
  ),
  rights: StudioRights,
  profile: Schema.optionalKey(StudioProfile),
  updatedAt: IsoDateTime,
});
export type StudioCharacter = typeof StudioCharacter.Type;

export const StudioInput = Schema.Union([
  Schema.Struct({ type: Schema.Literal("follow"), nodeId: StudioId }),
  Schema.Struct({ type: Schema.Literal("asset"), assetId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("character"),
    characterId: StudioId,
    /** Only these of their pictures, the main one first. Left out, their sheet decides. */
    assetIds: Schema.optionalKey(Schema.Array(StudioId).check(Schema.isMaxLength(16))),
  }),
]);
export type StudioInput = typeof StudioInput.Type;

export const StudioPort = Schema.Literals(["source", "references", "startFrame", "endFrame"]);
export type StudioPort = typeof StudioPort.Type;

export const StudioNodeKind = Schema.Literals(["reference", "image", "video", "graphic"]);
export type StudioNodeKind = typeof StudioNodeKind.Type;

export const StudioNode = Schema.Struct({
  id: StudioId,
  kind: StudioNodeKind,
  name: Schema.String,
  prompt: Schema.String,
  connectionId: NullableId,
  modelId: Schema.NullOr(Schema.String),
  params: StudioParams,
  /** What a reference step shows. */
  source: Schema.NullOr(StudioInput),
  references: Schema.Array(StudioInput),
  startFrame: Schema.NullOr(StudioInput),
  endFrame: Schema.NullOr(StudioInput),
  componentId: Schema.NullOr(Schema.String),
  fields: StudioParams,
  /** The take this step hands on. Selecting another take never runs a model. */
  selected: Schema.NullOr(Schema.Struct({ takeId: StudioId, assetId: StudioId })),
});
export type StudioNode = typeof StudioNode.Type;

const Fraction = Schema.Number.check(Schema.isBetween({ minimum: -4, maximum: 8 }));

/** A free arrangement of people, products and pictures that shows a model where things go. */
export const StudioLayout = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: StudioId,
      input: StudioInput,
      /** Which of their pictures stands here. Left out, the main one. */
      assetId: Schema.optionalKey(StudioId),
      /** The middle, as a share of the frame's width and height. */
      x: Fraction,
      y: Fraction,
      /** Height as a share of the frame's. */
      height: Fraction,
      turn: Schema.Number,
      flip: Schema.optionalKey(Schema.Boolean),
      /** Fills the frame behind everything else. */
      backdrop: Schema.optionalKey(Schema.Boolean),
      /** Keeps its plain background. */
      whole: Schema.optionalKey(Schema.Boolean),
      /** Sized by hand instead of from its measurements. */
      loose: Schema.optionalKey(Schema.Boolean),
      /** How much bigger it looks for being nearer the camera than the first person. */
      near: Schema.optionalKey(Schema.Number.check(Schema.isBetween({ minimum: 0.2, maximum: 5 }))),
      /** Share of a person's height that their picture shows. */
      shows: Schema.optionalKey(
        Schema.Number.check(Schema.isBetween({ minimum: 0.05, maximum: 1 })),
      ),
    }),
  ).check(Schema.isMaxLength(24)),
  /** The picture made of it that a step looks at. */
  assetId: Schema.optionalKey(NullableId),
  /** Rearranged since that picture was made. */
  moved: Schema.optionalKey(Schema.Boolean),
});
export type StudioLayout = typeof StudioLayout.Type;

const Gain = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 2 }));
const Focus = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
const titleLine = TrimmedNonEmptyString.check(
  Schema.isMaxLength(80),
  Schema.isPattern(/^[^\p{Cc}]+$/u),
);
/** On-screen copy stays with the shot through a trim, split or rearrangement. */
export const StudioOverlay = Schema.Struct({
  text: titleLine,
  detail: Schema.optionalKey(titleLine),
  style: Schema.Literals(["headline", "label", "action"]),
  position: Schema.Literals(["top", "center", "lower"]),
  color: Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/iu)),
  scale: Schema.optionalKey(
    Schema.Number.check(Schema.isBetween({ minimum: 0.65, maximum: 1.35 })),
  ),
});
export type StudioOverlay = typeof StudioOverlay.Type;
const ClipSettings = {
  overlay: Schema.optionalKey(Schema.NullOr(StudioOverlay)),
  /** No crop fits the whole source. A crop fills the output at this relative position. */
  crop: Schema.optionalKey(Schema.Struct({ x: Focus, y: Focus })),
  gain: Schema.optionalKey(Gain),
  voiceInFrame: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
};

export const StudioShot = Schema.Struct({
  ...ClipSettings,
  origin: Schema.optionalKey(
    Schema.Struct({
      campaignId: StudioId,
      shotId: StudioId,
      workflowId: NullableId,
      versionId: NullableId,
      label: TrimmedNonEmptyString,
    }),
  ),
  id: StudioId,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  /** What is said or shown over it, as the audience gets it. */
  line: Schema.optionalKey(Schema.String),
  nodes: Schema.Array(StudioNode),
  layout: Schema.optionalKey(StudioLayout),
  /** The step whose take plays in the cut. */
  outputNodeId: NullableId,
  /** Source in point and length, in campaign frames. The out point is exclusive. */
  sourceInFrame: Schema.Int,
  durationFrames: Schema.Int,
  /** Speech laid over this shot. Its own sound drops underneath. */
  voiceAssetId: Schema.optionalKey(NullableId),
  locked: Schema.Boolean,
  approval: Schema.Literals(["none", "requested", "approved", "changes"]),
});
export type StudioShot = typeof StudioShot.Type;

export const StudioCaption = Schema.Struct({
  startFrame: Schema.Int,
  endFrame: Schema.Int,
  text: Schema.String,
  /** Omitted to use the campaign's custom captions template. */
  appearance: Schema.optionalKey(
    Schema.Struct({
      style: Schema.Literals(["outline", "dark", "light"]),
      position: StudioOverlay.fields.position,
    }),
  ),
});
export type StudioCaption = typeof StudioCaption.Type;

export const StudioFormat = Schema.Struct({
  width: Schema.Int,
  height: Schema.Int,
  fps: Schema.Int,
});
export type StudioFormat = typeof StudioFormat.Type;

/** A cut references library files only. The server resolves provenance, hashes and paths. */
export const StudioTimelineClip = Schema.Struct({
  ...ClipSettings,
  id: StudioId.check(Schema.isMaxLength(256)),
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  assetId: StudioId,
  sourceInFrame: Schema.Int,
  durationFrames: Schema.Int,
  voiceAssetId: Schema.optionalKey(NullableId),
});
export type StudioTimelineClip = typeof StudioTimelineClip.Type;
export const StudioTimeline = Schema.Struct({
  format: StudioFormat,
  parentVersionId: NullableId,
  clips: Schema.Array(StudioTimelineClip).check(Schema.isMaxLength(100)),
  captions: Schema.Array(StudioCaption).check(Schema.isMaxLength(1000)),
  audioAssetId: NullableId,
  audioGain: Schema.optionalKey(Gain),
});
export type StudioTimeline = typeof StudioTimeline.Type;

/** One controlled change per copy. Opening alternatives keep the original size. */
export const StudioCutVariants = Schema.Struct({
  sizes: Schema.Array(Schema.Literals(["9:16", "4:5", "1:1", "16:9"])).check(Schema.isMaxLength(4)),
  fill: Schema.Boolean,
  openingAssetIds: Schema.Array(StudioId).check(Schema.isMaxLength(3)),
});
export type StudioCutVariants = typeof StudioCutVariants.Type;

export const StudioInterval = Schema.Struct({ startFrame: Schema.Int, endFrame: Schema.Int });
export const StudioFootage = Schema.Struct({
  scenes: Schema.Array(Schema.Int).check(Schema.isMaxLength(500)),
  pauses: Schema.Array(StudioInterval).check(Schema.isMaxLength(1000)),
  captions: Schema.Array(StudioCaption).check(Schema.isMaxLength(1000)),
  waveform: Schema.Array(Schema.Number).check(Schema.isMaxLength(1800)),
});
export type StudioFootage = typeof StudioFootage.Type;
export const StudioSelection = Schema.Struct({
  /** One-based clip index, with zero-based offsets relative to the clip's in point. */
  clip: Schema.Int,
  ...StudioInterval.fields,
});
export type StudioSelection = typeof StudioSelection.Type;
export const StudioEditPlan = Schema.Array(StudioSelection).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(100),
);

export const StudioTest = Schema.Struct({
  controlVersionId: StudioId,
  controlReleaseId: NullableId,
  findingId: NullableId,
  hypothesis: Schema.String,
  variable: Schema.String,
});
export type StudioTest = typeof StudioTest.Type;

/** Public inspiration links stay separate from assets cleared for generation. */
export const StudioInspiration = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(240)),
  pins: Schema.Array(
    Schema.Struct({
      title: TrimmedNonEmptyString.check(Schema.isMaxLength(160)),
      url: Schema.String.check(
        Schema.isPattern(/^https:\/\/(?:www\.)?pinterest\.com\/pin\/[0-9]{1,30}\/?$/u),
      ),
      thumbnail: Schema.optionalKey(
        Schema.String.check(
          Schema.isMaxLength(500),
          Schema.isPattern(/^https:\/\/i\.pinimg\.com\/[a-zA-Z0-9_/-]+\.(?:jpg|jpeg|webp|png)$/u),
        ),
      ),
    }),
  ).check(Schema.isMaxLength(16)),
});

/** Versions of one step that differ in a single thing, made to be judged side by side. */
export const StudioRound = Schema.Struct({
  id: StudioId,
  name: TrimmedNonEmptyString,
  shotId: StudioId,
  /** The step every version was copied from. */
  baseNodeId: StudioId,
  variable: Schema.Literals(["line", "action", "model"]),
  versions: Schema.Array(
    Schema.Struct({
      nodeId: StudioId,
      value: Schema.String,
      verdict: Schema.Literals(["open", "keep", "cut"]),
    }),
  ),
  /** The series that made it, when nobody made it by hand. */
  seriesId: Schema.optionalKey(StudioId),
});
export type StudioRound = typeof StudioRound.Type;

const DirectionFields = {
  id: StudioId,
  name: TrimmedNonEmptyString,
  /** The idea behind it, in a sentence. */
  angle: Schema.String,
};

/** Another way to tell the same story, kept whole beside the one videos are made from. */
export const StudioDirection = Schema.Struct({
  ...DirectionFields,
  shots: Schema.Array(StudioShot),
});
export type StudioDirection = typeof StudioDirection.Type;

/** The working draft. Every change to it goes through one reducer and can be undone. */
export const StudioDraft = Schema.Struct({
  /** What `shots` is called, once it has been told apart from the others. */
  direction: Schema.optionalKey(Schema.Struct(DirectionFields)),
  directions: Schema.optionalKey(Schema.Array(StudioDirection)),
  rounds: Schema.optionalKey(Schema.Array(StudioRound)),
  inspiration: Schema.optionalKey(StudioInspiration),
  name: TrimmedNonEmptyString,
  objective: Schema.String,
  audience: Schema.String,
  primaryMetric: Schema.Literals(["purchases", "outbound_ctr", "hold", "reach", "leads"]),
  brief: Schema.String,
  offer: Schema.String,
  landingUrl: Schema.String,
  format: StudioFormat,
  shots: Schema.Array(StudioShot),
  audioAssetId: NullableId,
  audioGain: Schema.optionalKey(Gain),
  captions: Schema.Array(StudioCaption),
  parentVersionId: NullableId,
  test: Schema.NullOr(StudioTest),
});
export type StudioDraft = typeof StudioDraft.Type;

const ShotPatch = Schema.Struct({
  crop: StudioShot.fields.crop,
  overlay: StudioShot.fields.overlay,
  name: Schema.optionalKey(TrimmedNonEmptyString),
  description: Schema.optionalKey(Schema.String),
  line: Schema.optionalKey(Schema.String),
  layout: Schema.optionalKey(StudioLayout),
  durationFrames: Schema.optionalKey(Schema.Int),
  sourceInFrame: Schema.optionalKey(Schema.Int),
  voiceAssetId: Schema.optionalKey(NullableId),
  outputNodeId: Schema.optionalKey(NullableId),
  approval: Schema.optionalKey(StudioShot.fields.approval),
});

export const StudioEdit = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("campaign.update"),
    patch: Schema.Struct({
      name: Schema.optionalKey(TrimmedNonEmptyString),
      objective: Schema.optionalKey(Schema.String),
      audience: Schema.optionalKey(Schema.String),
      primaryMetric: Schema.optionalKey(StudioDraft.fields.primaryMetric),
      inspiration: Schema.optionalKey(StudioInspiration),
      brief: Schema.optionalKey(Schema.String),
      offer: Schema.optionalKey(Schema.String),
      landingUrl: Schema.optionalKey(Schema.String),
      format: Schema.optionalKey(StudioFormat),
      audioAssetId: Schema.optionalKey(NullableId),
      captions: Schema.optionalKey(Schema.Array(StudioCaption)),
      test: Schema.optionalKey(Schema.Null),
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("shot.add"),
    shotId: StudioId,
    name: TrimmedNonEmptyString,
    index: Schema.optionalKey(Schema.Int),
    durationFrames: Schema.optionalKey(Schema.Int),
    /** Leave out for the direction videos are made from. */
    directionId: Schema.optionalKey(StudioId),
  }),
  Schema.Struct({
    type: Schema.Literal("shot.duplicate"),
    shotId: StudioId,
    newShotId: StudioId,
    /** Copies it into another direction. */
    directionId: Schema.optionalKey(StudioId),
    index: Schema.optionalKey(Schema.Int),
  }),
  Schema.Struct({
    type: Schema.Literal("direction.add"),
    directionId: StudioId,
    name: TrimmedNonEmptyString,
    angle: Schema.optionalKey(Schema.String),
    shots: Schema.Array(
      Schema.Struct({
        shotId: StudioId,
        /** Starts as a copy of this shot, pictures included. */
        copy: Schema.optionalKey(StudioId),
        name: Schema.optionalKey(TrimmedNonEmptyString),
        description: Schema.optionalKey(Schema.String),
        line: Schema.optionalKey(Schema.String),
        /** What its first picture should show. */
        prompt: Schema.optionalKey(Schema.String),
        durationFrames: Schema.optionalKey(Schema.Int),
      }),
    ).check(Schema.isMaxLength(60)),
  }),
  Schema.Struct({
    type: Schema.Literal("direction.update"),
    directionId: StudioId,
    patch: Schema.Struct({
      name: Schema.optionalKey(TrimmedNonEmptyString),
      angle: Schema.optionalKey(Schema.String),
    }),
  }),
  /** Makes this the one videos are made from. The one before it stays on the board. */
  Schema.Struct({ type: Schema.Literal("direction.use"), directionId: StudioId }),
  Schema.Struct({ type: Schema.Literal("direction.remove"), directionId: StudioId }),
  Schema.Struct({ type: Schema.Literal("shot.update"), shotId: StudioId, patch: ShotPatch }),
  Schema.Struct({ type: Schema.Literal("shot.lock"), shotId: StudioId, locked: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("shot.move"), shotId: StudioId, index: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("shot.remove"), shotId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("node.add"),
    shotId: StudioId,
    nodeId: StudioId,
    kind: StudioNodeKind,
    name: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("node.remove"), shotId: StudioId, nodeId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("node.update"),
    shotId: StudioId,
    nodeId: StudioId,
    patch: Schema.Struct({
      name: Schema.optionalKey(Schema.String),
      prompt: Schema.optionalKey(Schema.String),
      params: Schema.optionalKey(StudioParams),
      useChatImage: Schema.optionalKey(Schema.Literal(true)),
      fields: Schema.optionalKey(StudioParams),
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("node.model"),
    shotId: StudioId,
    nodeId: StudioId,
    connectionId: StudioId,
    modelId: Schema.String,
    /** Accept that settings the new model cannot take are reset. Without it the edit is refused. */
    acceptReset: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("node.component"),
    shotId: StudioId,
    nodeId: StudioId,
    componentId: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("node.input"),
    shotId: StudioId,
    nodeId: StudioId,
    port: StudioPort,
    /** References take a list; every other input takes at most one. */
    inputs: Schema.Array(StudioInput),
  }),
  Schema.Struct({
    type: Schema.Literal("node.select"),
    shotId: StudioId,
    nodeId: StudioId,
    takeId: StudioId,
    assetId: StudioId,
  }),
  Schema.Struct({
    type: Schema.Literal("round.add"),
    roundId: StudioId,
    shotId: StudioId,
    /** The step to copy. Everything it uses stays the same in every version. */
    nodeId: StudioId,
    name: TrimmedNonEmptyString,
    variable: StudioRound.fields.variable,
    seriesId: Schema.optionalKey(StudioId),
    versions: Schema.Array(
      Schema.Struct({
        nodeId: StudioId,
        /** The spoken line, what happens, or the model's name. */
        value: Schema.String,
        /** Puts one person, product or place where another was, or adds them where nobody was. */
        swaps: Schema.optionalKey(
          Schema.Array(Schema.Struct({ from: NullableId, to: StudioId })).check(
            Schema.isMaxLength(8),
          ),
        ),
        /** Null is the agent's own image generation, which no account pays for. */
        model: Schema.optionalKey(
          Schema.NullOr(
            Schema.Struct({
              connectionId: StudioId,
              modelId: Schema.String,
              params: Schema.optionalKey(StudioParams),
            }),
          ),
        ),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(48)),
  }),
  Schema.Struct({
    type: Schema.Literal("round.judge"),
    roundId: StudioId,
    nodeId: StudioId,
    verdict: Schema.Literals(["open", "keep", "cut"]),
  }),
  Schema.Struct({ type: Schema.Literal("round.remove"), roundId: StudioId }),
]);
export type StudioEdit = typeof StudioEdit.Type;

/** Where people are looking. Not part of history and never affects a quote. */
export const StudioViewState = Schema.Struct({
  shotId: NullableId,
  nodeId: NullableId,
  task: Schema.Literals(["chat", "image", "video"]),
  positions: Schema.Record(Schema.String, Schema.Struct({ x: Schema.Number, y: Schema.Number })),
});
export type StudioViewState = typeof StudioViewState.Type;

export const StudioReviewInput = Schema.Struct({
  port: StudioPort,
  assetId: StudioId,
  sha256: Schema.String,
  label: Schema.String,
  /** The provider that made the file, when that is not the one about to receive it. */
  crossesFrom: Schema.NullOr(Schema.String),
  /** Another view of someone already in the run, added so they stay the same. */
  extra: Schema.optionalKey(Schema.Boolean),
  /** The file leaves this machine for the provider. */
  transfers: Schema.Boolean,
});
export type StudioReviewInput = typeof StudioReviewInput.Type;

export const StudioRunSnapshot = Schema.Struct({
  task: StudioTask,
  connectionId: StudioId,
  provider: StudioProvider,
  payer: Schema.String,
  modelId: Schema.String,
  modelName: Schema.String,
  capabilityRevision: Schema.String,
  prompt: Schema.String,
  params: StudioParams,
  inputs: Schema.Array(StudioReviewInput),
  outputs: Schema.Int,
});
export type StudioRunSnapshot = typeof StudioRunSnapshot.Type;

export const StudioQuote = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("estimate"),
    credits: Schema.Number,
    source: Schema.String,
    /** The provider charges actual use for part of this run, so it can cost more. */
    guessed: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("unknown"), reason: Schema.String }),
]);
export type StudioQuote = typeof StudioQuote.Type;

export const StudioReview = Schema.Struct({
  id: StudioId,
  campaignId: StudioId,
  shotId: StudioId,
  nodeId: StudioId,
  createdAt: IsoDateTime,
  /** Hash of everything the approval covers. Any change makes the approval stale. */
  fingerprint: Schema.String,
  snapshot: StudioRunSnapshot,
  quote: StudioQuote,
  credits: Schema.NullOr(Schema.Number),
  blockers: Schema.Array(Schema.String),
  warnings: Schema.Array(Schema.String),
  simulated: Schema.Boolean,
  status: Schema.Literals(["open", "approved", "stale"]),
  /** What the provider prepared for this quote; Fuser prices a canvas. */
  providerDraft: Schema.NullOr(
    Schema.Struct({
      canvasId: Schema.String,
      url: Schema.NullOr(Schema.String),
      nodeIds: Schema.Array(Schema.String),
    }),
  ),
});
export type StudioReview = typeof StudioReview.Type;

export const StudioRun = Schema.Struct({
  id: StudioId,
  reviewId: StudioId,
  campaignId: StudioId,
  shotId: StudioId,
  nodeId: StudioId,
  connectionId: StudioId,
  status: Schema.Literals([
    "queued",
    "submitting",
    "running",
    "succeeded",
    "failed",
    "cancelled",
    /** The provider may have accepted the job, but its answer never arrived. */
    "uncertain",
  ]),
  idempotencyKey: Schema.String,
  providerJobId: Schema.NullOr(Schema.String),
  providerUrl: Schema.NullOr(Schema.String),
  quotedCredits: Schema.NullOr(Schema.Number),
  billingKey: Schema.optionalKey(Schema.String),
  chargedCredits: Schema.NullOr(Schema.Number),
  detail: Schema.NullOr(Schema.String),
  takeId: NullableId,
  simulated: Schema.Boolean,
  createdAt: IsoDateTime,
  completedAt: Schema.NullOr(IsoDateTime),
});
export type StudioRun = typeof StudioRun.Type;

export const StudioTake = Schema.Struct({
  id: StudioId,
  campaignId: StudioId,
  shotId: StudioId,
  nodeId: StudioId,
  runId: NullableId,
  assetIds: Schema.Array(StudioId),
  /** The exact approved run, or null for an imported file. */
  snapshot: Schema.NullOr(StudioRunSnapshot),
  component: Schema.NullOr(
    Schema.Struct({ id: Schema.String, version: Schema.String, fields: StudioParams }),
  ),
  approval: Schema.Literals(["none", "approved", "rejected"]),
  simulated: Schema.Boolean,
  createdAt: IsoDateTime,
});
export type StudioTake = typeof StudioTake.Type;

/** Frozen at cut time. Direction is an editor's description of a scene, not a measured outcome. */
export const StudioScene = Schema.Struct({
  setup: Schema.String,
  beat: Schema.Literals(["Opening", "Demonstration", "Reaction", "Close"]),
  line: Schema.String,
  delivery: Schema.String,
  gaze: Schema.String,
  camera: Schema.String,
  pace: Schema.String,
  hands: Schema.String,
  sound: Schema.String,
  focus: Schema.String,
  pause: Schema.String,
  location: Schema.String,
  subtitles: Schema.Boolean,
});
export type StudioScene = typeof StudioScene.Type;

export const StudioClip = Schema.Struct({
  ...ClipSettings,
  scene: Schema.optionalKey(
    Schema.Struct({
      direction: StudioScene,
      creator: Schema.String,
      product: Schema.String,
      creatorId: NullableId,
      productId: NullableId,
      option: Schema.String,
    }),
  ),
  shotId: StudioId,
  name: Schema.String,
  assetId: NullableId,
  sha256: Schema.NullOr(Schema.String),
  sourceInFrame: Schema.Int,
  durationFrames: Schema.Int,
  takeId: NullableId,
  voiceAssetId: Schema.optionalKey(NullableId),
});
export type StudioClip = typeof StudioClip.Type;

export const StudioChange = Schema.Struct({
  shotId: NullableId,
  field: Schema.String,
  from: Schema.String,
  to: Schema.String,
  /** The file came back from another editor, so nothing here could check this. */
  reported: Schema.optionalKey(Schema.Boolean),
});
export type StudioChange = typeof StudioChange.Type;

export const StudioMotionStyle = Schema.Literals(["product", "editorial", "focus", "mono"]);
export type StudioMotionStyle = typeof StudioMotionStyle.Type;

export const StudioVersion = Schema.Struct({
  id: StudioId,
  campaignId: StudioId,
  number: Schema.Int,
  name: TrimmedNonEmptyString,
  parentId: NullableId,
  createdAt: IsoDateTime,
  createdBy: Schema.Literals(["person", "assistant", "automation"]),
  clips: Schema.Array(StudioClip),
  durationFrames: Schema.Int,
  format: StudioFormat,
  changes: Schema.Array(StudioChange),
  test: Schema.NullOr(StudioTest),
  renderAssetId: NullableId,
  renderStatus: Schema.Literals(["none", "rendering", "ready", "failed"]),
  renderDetail: Schema.NullOr(Schema.String),
  /** A movie that came back from an editor. It replaces the render for release. */
  masterAssetId: NullableId,
  /** Whether shot timings still describe the file that ships. */
  shotMapping: Schema.Literals(["exact", "confirmed", "unverified"]),
  approval: Schema.Literals(["none", "approved"]),
  /** Who it is for, such as `UK`. */
  market: Schema.optionalKey(Schema.String),
  /**
   * The video this one takes the place of. The old one stays, with whatever was approved. Null
   * means it was made to stand beside its parent.
   */
  replacesId: Schema.optionalKey(NullableId),
  /** Absent on videos saved before these were compared. */
  captions: Schema.optionalKey(Schema.Array(StudioCaption)),
  audioAssetId: Schema.optionalKey(NullableId),
  audioGain: Schema.optionalKey(Gain),
  exports: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      createdAt: IsoDateTime,
      warnings: Schema.Array(Schema.String),
      files: Schema.optionalKey(Schema.Array(Schema.String)),
      packageSha256: Schema.optionalKey(Schema.String),
      packageAssetIds: Schema.optionalKey(Schema.Array(StudioId)),
      motionAssetId: Schema.optionalKey(StudioId),
      motionStyle: Schema.optionalKey(StudioMotionStyle),
    }),
  ),
});
export type StudioVersion = typeof StudioVersion.Type;

export const StudioAdNetwork = Schema.Literals(["tiktok_ads", "google_ads"]);
export type StudioAdNetwork = typeof StudioAdNetwork.Type;
const AdLink = Schema.Struct({ releaseId: StudioId, externalId: StudioId, firstDay: StudioId });
export type StudioAdLink = typeof AdLink.Type;
export const StudioAdImport = Schema.Struct({
  network: StudioAdNetwork,
  /** Explicitly confirmed that the generic Conversions column is filtered to purchases. */
  purchaseConversions: Schema.optionalKey(Schema.Boolean),
  decimalComma: Schema.optionalKey(Schema.Boolean),
  dayFirst: Schema.optionalKey(Schema.Boolean),
});
export type StudioAdImport = typeof StudioAdImport.Type;
export const StudioChannel = Schema.Literals([
  "meta_ads",
  "tiktok_ads",
  "google_ads",
  "instagram",
  "facebook",
  "tiktok",
  "youtube",
  "other",
]);
export type StudioChannel = typeof StudioChannel.Type;

export const StudioBinding = Schema.Struct({
  id: StudioId,
  accountId: Schema.String,
  /** Platform ad or post id, kept as the platform writes it. */
  externalId: Schema.String,
  creativeId: Schema.NullOr(Schema.String),
  effectiveFrom: Schema.String,
  effectiveTo: Schema.NullOr(Schema.String),
  method: Schema.Literals(["publisher", "person", "import"]),
  verifiedAt: IsoDateTime,
});
export type StudioBinding = typeof StudioBinding.Type;

export const StudioRelease = Schema.Struct({
  retention: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        from: Schema.String,
        to: Schema.String,
        at: IsoDateTime,
        sha256: Schema.String,
        points: Schema.Array(Schema.Struct({ second: Schema.Number, percent: Schema.Number })),
      }),
    ),
  ),
  id: StudioId,
  clientId: StudioId,
  campaignId: StudioId,
  versionId: StudioId,
  /** Unique per destination; travels as utm_content. */
  tag: TrimmedNonEmptyString,
  name: Schema.String,
  channel: StudioChannel,
  accountId: Schema.String,
  caption: Schema.String,
  offer: Schema.String,
  landingUrl: Schema.String,
  trackedUrl: Schema.String,
  scheduledAt: Schema.NullOr(IsoDateTime),
  /** Days after going live when the result is ready to compare. */
  checkpointDays: Schema.Int,
  /** `channel` posts through the profile connected for it. */
  publisher: Schema.Literals(["manual", "demo", "meta_ads", "channel"]),
  post: Schema.optionalKey(StudioPostSettings),
  status: Schema.Literals([
    "draft",
    "approved",
    "publishing",
    "awaiting_confirmation",
    "live",
    "ended",
    "failed",
  ]),
  statusDetail: Schema.NullOr(Schema.String),
  /** Set once at approval and never rewritten. */
  frozen: Schema.NullOr(
    Schema.Struct({
      assetId: StudioId,
      sha256: Schema.String,
      caption: Schema.String,
      trackedUrl: Schema.String,
      accountId: Schema.String,
      approvedAt: IsoDateTime,
      /** The client's own approval of this file and these words, or null when the team went ahead. */
      client: Schema.optionalKey(
        Schema.NullOr(
          Schema.Struct({
            reviewId: StudioId,
            itemId: StudioId,
            name: Schema.String,
            at: IsoDateTime,
          }),
        ),
      ),
    }),
  ),
  /** The ad Fieldwork left switched off in the ad account, waiting for someone to turn it on. */
  preparedId: Schema.optionalKey(Schema.String),
  bindings: Schema.Array(StudioBinding),
  controlReleaseId: NullableId,
  hypothesis: Schema.String,
  liveAt: Schema.NullOr(IsoDateTime),
  simulated: Schema.Boolean,
  createdAt: IsoDateTime,
});
export type StudioRelease = typeof StudioRelease.Type;

export const StudioWindow = Schema.Struct({
  from: Schema.String,
  to: Schema.String,
  /** Match the first N settled live days of two named releases. Absent for calendar totals. */
  match: Schema.optionalKey(Schema.Tuple([StudioId, StudioId])),
  /** Limit this pair to calendar days when both were live. */
  concurrent: Schema.optionalKey(Schema.Boolean),
});
export type StudioWindow = typeof StudioWindow.Type;

const NullableNumber = Schema.NullOr(Schema.Number);

export const StudioReportRow = Schema.Struct({
  releaseId: NullableId,
  tag: Schema.NullOr(Schema.String),
  name: Schema.String,
  versionId: NullableId,
  posterAssetId: NullableId,
  /** Null means the figure is unknown for part of the window, never zero. */
  spendCents: NullableNumber,
  impressions: NullableNumber,
  threeSecondPlays: NullableNumber,
  outboundClicks: NullableNumber,
  platformPurchases: NullableNumber,
  storeOrders: NullableNumber,
  storeNetCents: NullableNumber,
  hold: NullableNumber,
  outboundCtr: NullableNumber,
  platformCpaCents: NullableNumber,
  storeCpaCents: NullableNumber,
  reach: NullableNumber,
  views: NullableNumber,
  ad: Schema.optionalKey(
    Schema.Struct({
      network: StudioAdNetwork,
      clicks: NullableNumber,
      twoSecondPlays: NullableNumber,
      purchaseValueCents: NullableNumber,
    }),
  ),
  /** Tagged visits the store counted itself. Absent when it was not asked. */
  storeVisits: Schema.optionalKey(NullableNumber),
  completeDays: Schema.Int,
});
export type StudioReportRow = typeof StudioReportRow.Type;

export const StudioReport = Schema.Struct({
  campaignId: StudioId,
  window: StudioWindow,
  expectedDays: Schema.Int,
  currency: Schema.String,
  timezone: Schema.String,
  definition: Schema.String,
  rows: Schema.Array(StudioReportRow),
  total: StudioReportRow,
  daily: Schema.Array(
    Schema.Struct({
      day: Schema.String,
      releaseId: StudioId,
      spendCents: NullableNumber,
      platformPurchases: NullableNumber,
      storeOrders: NullableNumber,
      hold: NullableNumber,
      outboundCtr: NullableNumber,
    }),
  ),
  eligibleOrders: Schema.Int,
  matchedOrders: Schema.Int,
  unmatchedOrders: Schema.Int,
  /** Spend from ads no release claims. Shown in account totals, left out of rankings. */
  unboundSpendCents: Schema.Number,
  refreshedAt: Schema.NullOr(IsoDateTime),
  /** The newest day may still change inside the attribution window. */
  settling: Schema.Boolean,
  caveats: Schema.Array(Schema.String),
  simulated: Schema.Boolean,
});
export type StudioReport = typeof StudioReport.Type;

export const StudioFinding = Schema.Struct({
  /** A descriptive comparison has no winner and should not start a recheck loop. */
  descriptive: Schema.optionalKey(Schema.Boolean),
  metric: Schema.optionalKey(StudioDraft.fields.primaryMetric),
  /** Identity of the source import and placements at comparison time. */
  scope: Schema.optionalKey(Schema.String),
  id: StudioId,
  campaignId: StudioId,
  createdAt: IsoDateTime,
  headline: Schema.String,
  detail: Schema.String,
  action: Schema.String,
  confidence: Schema.Literals(["directional", "consistent", "inconclusive"]),
  controlReleaseId: NullableId,
  comparedReleaseId: NullableId,
  /** What the team knew when it decided; never recalculated. */
  evidence: StudioReport,
  status: Schema.Literals(["open", "used", "dismissed"]),
});
export type StudioFinding = typeof StudioFinding.Type;

export const StudioPlanItem = Schema.Struct({
  id: StudioId,
  campaignId: StudioId,
  title: TrimmedNonEmptyString,
  kind: Schema.Literals(["shoot", "edit", "review", "post", "measure", "other"]),
  dueAt: IsoDateTime,
  done: Schema.Boolean,
  releaseId: NullableId,
});
export type StudioPlanItem = typeof StudioPlanItem.Type;

/**
 * A round made again on a schedule. It stays out of the draft, so undoing an edit can never bring
 * back permission to spend.
 */
export const StudioSeries = Schema.Struct({
  id: StudioId,
  name: TrimmedNonEmptyString,
  shotId: StudioId,
  nodeId: StudioId,
  variable: Schema.Literals(["line", "action"]),
  /** Pins the model and who pays. Null uses whatever the step uses. */
  model: Schema.NullOr(Schema.Struct({ connectionId: StudioId, modelId: Schema.String })),
  /** Used up from the front, one for each version. */
  ideas: Schema.Array(Schema.String),
  perEpisode: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 })),
  /** 0 is Sunday. The time is on the client's clock. */
  weekdays: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))),
  timeOfDay: Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/u)),
  /** The most one episode may spend without asking. Null waits for a person every time. */
  autoCredits: Schema.NullOr(Schema.Number.check(Schema.isFinite(), Schema.isGreaterThan(0))),
  paused: Schema.Boolean,
  nextAt: Schema.NullOr(IsoDateTime),
  /** Why the last episode is not finished. */
  problem: Schema.NullOr(Schema.String),
  episodes: Schema.Int,
  lastAt: Schema.NullOr(IsoDateTime),
});
export type StudioSeries = typeof StudioSeries.Type;

export const StudioActivity = Schema.Struct({
  id: StudioId,
  campaignId: StudioId,
  at: IsoDateTime,
  actor: Schema.Literals(["person", "assistant", "system"]),
  kind: Schema.Literals([
    "brief",
    "edit",
    "instruction",
    "take",
    "run",
    "version",
    "export",
    "release",
    "import",
    "finding",
  ]),
  text: Schema.String,
  /** What the person typed, when an instruction was applied directly. */
  prompt: Schema.NullOr(Schema.String),
  shotId: NullableId,
  nodeId: NullableId,
  refId: NullableId,
  /** Set when this row's change can be undone from here. */
  historyId: Schema.NullOr(Schema.Int),
});
export type StudioActivity = typeof StudioActivity.Type;

export const StudioComponent = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  version: Schema.String,
  path: Schema.String,
  fields: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      kind: Schema.Literals(["text", "color", "number", "choice"]),
      choices: Schema.Array(Schema.String),
      default: StudioParamValue,
    }),
  ),
  error: Schema.NullOr(Schema.String),
});
export type StudioComponent = typeof StudioComponent.Type;

const brandLine = Schema.String.check(Schema.isMaxLength(300));
export const StudioFirstProject = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  prompt: TrimmedNonEmptyString.check(Schema.isMaxLength(800)),
  kind: Schema.Literals(["video", "image"]),
});
const brandColor = Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/u));
export const StudioBrandProfile = Schema.Struct({
  audience: Schema.optionalKey(brandLine),
  voice: Schema.optionalKey(brandLine),
  guardrails: Schema.optionalKey(brandLine),
  accent: Schema.optionalKey(brandColor),
  supportingColors: Schema.optionalKey(Schema.Array(brandColor).check(Schema.isMaxLength(4))),
  typography: Schema.optionalKey(brandLine),
  visualStyle: Schema.optionalKey(brandLine),
  firstProject: Schema.optionalKey(StudioFirstProject),
  description: Schema.String.check(Schema.isMaxLength(2000)),
  start: Schema.Literals(["video", "image", "agent"]),
  goal: StudioDraft.fields.primaryMetric,
});
export type StudioBrandProfile = typeof StudioBrandProfile.Type;

export const StudioCompanyProposal = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  profile: StudioBrandProfile,
});
export type StudioCompanyProposal = typeof StudioCompanyProposal.Type;
const StudioLookFields = Schema.Struct({
  lookStyle: Schema.optionalKey(Schema.String),
  lookLight: Schema.optionalKey(Schema.String),
  lookCamera: Schema.optionalKey(Schema.String),
  lookColor: Schema.optionalKey(Schema.String),
});
export const StudioPreset = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(64)),
  mode: StudioBrandProfile.fields.start,
  prompt: Schema.String.check(Schema.isMaxLength(12000)),
  look: Schema.optionalKey(StudioLookFields),
  model: Schema.optionalKey(Schema.String),
  params: Schema.optionalKey(StudioParams),
  split: Schema.optionalKey(Schema.Boolean),
});
export type StudioPreset = typeof StudioPreset.Type;
export const StudioClient = Schema.Struct({
  presets: Schema.optionalKey(Schema.Array(StudioPreset)),
  setupThreadId: Schema.optionalKey(ThreadId),
  profile: Schema.optionalKey(StudioBrandProfile),
  id: StudioId,
  name: TrimmedNonEmptyString,
  timezone: Schema.String,
  currency: Schema.String,
  demo: Schema.Boolean,
});
export type StudioClient = typeof StudioClient.Type;

export const StudioSourceKind = Schema.Literals(["meta_ads", "shopify"]);
export type StudioSourceKind = typeof StudioSourceKind.Type;

export const StudioSource = Schema.Struct({
  id: StudioId,
  clientId: StudioId,
  kind: StudioSourceKind,
  name: Schema.String,
  /** Ad account number without its `act_` prefix, or the shop's domain. */
  accountId: Schema.String,
  /** The one platform action counted as a purchase. Aliases are never added together. */
  purchaseAction: Schema.String,
  /** Needed only to create paused ads: the page that owns the post and the ad set that holds the ad. */
  pageId: Schema.NullOr(Schema.String),
  adSetId: Schema.NullOr(Schema.String),
  hasToken: Schema.Boolean,
  status: Schema.Literals(["ready", "needs_token", "syncing", "failed"]),
  statusDetail: Schema.NullOr(Schema.String),
  lastSyncAt: Schema.NullOr(IsoDateTime),
});
export type StudioSource = typeof StudioSource.Type;

const Named = Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String }));
export const StudioMetaChoices = Schema.Struct({ accounts: Named, pages: Named, adSets: Named });
export type StudioMetaChoices = typeof StudioMetaChoices.Type;

export const StudioImport = Schema.Struct({
  id: StudioId,
  clientId: StudioId,
  kind: Schema.Literals(["ads_csv", "orders_csv", "posts_csv", "api"]),
  reportWindow: Schema.optionalKey(StudioWindow),
  ad: Schema.optionalKey(StudioAdImport),
  name: Schema.String,
  at: IsoDateTime,
  rows: Schema.Int,
  summary: Schema.String,
});
export type StudioImport = typeof StudioImport.Type;

const ToolFields = {
  account: TrimmedNonEmptyString,
  tool: TrimmedNonEmptyString,
  args: Schema.Record(Schema.String, Schema.Unknown),
  shotId: Schema.optionalKey(StudioId),
  /** The step the result becomes a take of. */
  nodeId: Schema.optionalKey(StudioId),
};
export const StudioToolProposal = Schema.Struct({
  ...ToolFields,
  id: StudioId,
  accountId: StudioId,
});
export type StudioToolProposal = typeof StudioToolProposal.Type;
/** One request a person sent to an account's own tool, kept with everything that came back. */
export const StudioToolCall = Schema.Struct({
  id: StudioId,
  accountId: StudioId,
  provider: StudioProvider,
  tool: Schema.String,
  title: Schema.String,
  args: Schema.Record(Schema.String, Schema.Unknown),
  at: IsoDateTime,
  /** `uncertain`: it was sent, and whether it ran is not known. It is never sent again by itself. */
  state: Schema.Literals(["sending", "working", "done", "failed", "uncertain"]),
  shotId: NullableId,
  nodeId: NullableId,
  jobIds: Schema.Array(Schema.String),
  estimate: Schema.NullOr(Schema.Number),
  billingKey: Schema.optionalKey(Schema.String),
  charged: Schema.NullOr(Schema.Number),
  detail: Schema.NullOr(Schema.String),
  text: Schema.String,
  facts: Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String })),
  links: Schema.Array(Schema.String),
  assetIds: Schema.Array(StudioId),
});
export type StudioToolCall = typeof StudioToolCall.Type;
/** One of an account's tools, described for the person choosing it. */
export const StudioToolEntry = Schema.Struct({
  name: Schema.String,
  title: Schema.String,
  about: Schema.String,
  group: Schema.Literals([
    "create",
    "edit",
    "sound",
    "cast",
    "ads",
    "insights",
    "projects",
    "history",
    "more",
  ]),
  /** Lower comes first. */
  rank: Schema.Int,
  /** It only shows something, so it runs without a review. */
  looks: Schema.Boolean,
  spends: Schema.Boolean,
  effect: Schema.Literals(["none", "deletes", "publishes"]),
  /** The step editor that already does this better. */
  editor: Schema.NullOr(StudioTask),
  accepts: Schema.Array(Schema.Literals(["image", "video", "audio"])),
  /** What it most likely makes. */
  makes: Schema.NullOr(Schema.Literals(["image", "video", "audio"])),
  /** The listing tools whose items it can use. */
  picks: Schema.Array(Schema.String),
});
export type StudioToolEntry = typeof StudioToolEntry.Type;
export const StudioToolSpec = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  readOnly: Schema.Boolean,
  destructive: Schema.optionalKey(Schema.Boolean),
  inputSchema: Schema.Unknown,
});
export type StudioToolSpec = typeof StudioToolSpec.Type;

export const StudioWorkflowInput = Schema.Struct({
  key: StudioId,
  label: TrimmedNonEmptyString,
});
export const StudioWorkflowValue = Schema.Struct({ key: StudioId, value: Schema.String });
/** Each save is immutable. A new revision gets a new id in the same series. */
export const StudioWorkflow = Schema.Struct({
  id: StudioId,
  seriesId: StudioId,
  number: Schema.Int,
  name: TrimmedNonEmptyString,
  archived: Schema.Boolean,
  campaignId: StudioId,
  campaignName: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  fps: Schema.Int,
  shot: StudioShot,
  inputs: Schema.Array(StudioWorkflowInput),
  components: Schema.Record(Schema.String, Schema.String),
});
export type StudioWorkflow = typeof StudioWorkflow.Type;

export const StudioDecision = Schema.Struct({
  campaignId: StudioId,
  campaign: Schema.String,
  versionId: StudioId,
  name: Schema.String,
  createdAt: IsoDateTime,
  posterAssetId: NullableId,
  approved: Schema.Boolean,
  hypothesis: Schema.String,
  changes: Schema.Array(Schema.String),
  placements: Schema.Array(Schema.String),
  references: Schema.Array(Schema.String),
  shots: Schema.Array(
    Schema.Struct({
      id: StudioId,
      name: Schema.String,
      assetId: NullableId,
    }),
  ),
  findings: Schema.Array(
    Schema.Struct({
      id: StudioId,
      headline: Schema.String,
      detail: Schema.String,
      window: StudioWindow,
      currency: Schema.String,
      rows: Schema.Array(StudioReportRow),
      confidence: StudioFinding.fields.confidence,
      status: StudioFinding.fields.status,
      simulated: Schema.Boolean,
    }),
  ),
});
export type StudioDecision = typeof StudioDecision.Type;

export const StudioCampaignView = Schema.Struct({
  series: Schema.optionalKey(Schema.Array(StudioSeries)),
  goalSince: Schema.optionalKey(IsoDateTime),
  workflows: Schema.optionalKey(Schema.Array(StudioWorkflow)),
  id: StudioId,
  client: StudioClient,
  projectId: Schema.NullOr(ProjectId),
  threadId: Schema.NullOr(ThreadId),
  revision: Schema.Int,
  draft: StudioDraft,
  view: StudioViewState,
  undo: Schema.NullOr(Schema.String),
  redo: Schema.NullOr(Schema.String),
  assets: Schema.Array(StudioAsset),
  characters: Schema.Array(StudioCharacter),
  connections: Schema.Array(StudioConnection),
  models: Schema.Array(StudioModel),
  components: Schema.Array(StudioComponent),
  takes: Schema.Array(StudioTake),
  reviews: Schema.Array(StudioReview),
  runs: Schema.Array(StudioRun),
  versions: Schema.Array(StudioVersion),
  releases: Schema.Array(StudioRelease),
  findings: Schema.Array(StudioFinding),
  plan: Schema.Array(StudioPlanItem),
  sources: Schema.Array(StudioSource),
  imports: Schema.Array(StudioImport),
  activity: Schema.Array(StudioActivity),
  toolProposals: Schema.optionalKey(Schema.Array(StudioToolProposal)),
  toolCalls: Schema.optionalKey(Schema.Array(StudioToolCall)),
  clientReviews: Schema.optionalKey(Schema.Array(StudioClientReview)),
  /** Files from the chat that are already in the library, by path. */
  chatFiles: Schema.optionalKey(Schema.Record(Schema.String, StudioId)),
  updatedAt: IsoDateTime,
});
export type StudioCampaignView = typeof StudioCampaignView.Type;

export const StudioPriority = Schema.Struct({
  id: Schema.String,
  campaignId: StudioId,
  threadId: Schema.NullOr(ThreadId),
  tone: Schema.Literals(["blocked", "due", "decide", "result"]),
  title: Schema.String,
  detail: Schema.String,
  action: Schema.String,
  target: Schema.Literals(["thread", "canvas", "round", "series", "release", "report", "versions"]),
  refId: NullableId,
  dueAt: Schema.NullOr(IsoDateTime),
  posterAssetId: NullableId,
});
export type StudioPriority = typeof StudioPriority.Type;

export const StudioCreditDay = Schema.Struct({
  connectionId: StudioId,
  day: Schema.String,
  charged: Schema.Number,
  unconfirmed: Schema.Int,
  estimated: Schema.Number,
  requests: Schema.Int,
});
export type StudioCreditDay = typeof StudioCreditDay.Type;

/** The latest revision of a saved workflow, with only what starting it again needs. */
export const StudioWorkflowSummary = Schema.Struct({
  id: StudioId,
  clientId: StudioId,
  name: TrimmedNonEmptyString,
  number: Schema.Int,
  campaignName: TrimmedNonEmptyString,
  createdAt: IsoDateTime,
  posterAssetId: NullableId,
  /** False while a graphic template it was saved with is missing or changed. */
  ready: Schema.Boolean,
  steps: Schema.Array(
    Schema.Struct({
      id: StudioId,
      kind: StudioNodeKind,
      name: Schema.String,
      done: Schema.Boolean,
    }),
  ),
  inputs: Schema.Array(
    Schema.Struct({
      ...StudioWorkflowInput.fields,
      kind: Schema.Literals(["text", "picture"]),
      value: Schema.String,
      /** The file a picture input holds now, whether it was chosen directly or through a character. */
      assetId: NullableId,
    }),
  ),
});
export type StudioWorkflowSummary = typeof StudioWorkflowSummary.Type;

export const StudioOverview = Schema.Struct({
  workflows: Schema.optionalKey(Schema.Array(StudioWorkflowSummary)),
  clients: Schema.Array(StudioClient),
  shops: Schema.optionalKey(Schema.Array(StudioShop)),
  channels: Schema.optionalKey(Schema.Array(StudioChannelAccount)),
  sites: Schema.optionalKey(Schema.Array(StudioSiteSummary)),
  /** The ad accounts and stores results are read from. */
  sources: Schema.optionalKey(Schema.Array(StudioSource)),
  campaigns: Schema.Array(
    Schema.Struct({
      id: StudioId,
      clientId: StudioId,
      name: Schema.String,
      objective: Schema.String,
      projectId: Schema.NullOr(ProjectId),
      threadId: Schema.NullOr(ThreadId),
      posterAssetId: NullableId,
      /** The newest work, most recent first. */
      recentAssetIds: Schema.optionalKey(Schema.Array(StudioId)),
      next: Schema.optionalKey(
        Schema.Struct({
          kind: Schema.Literals(["make", "pick", "shot", "image", "finish", "post", "results"]),
          shotId: Schema.optionalKey(StudioId),
          nodeId: Schema.optionalKey(StudioId),
          title: Schema.optionalKey(Schema.String),
          prompt: Schema.optionalKey(Schema.String),
        }),
      ),
      shots: Schema.Int,
      versions: Schema.Int,
      liveReleases: Schema.Int,
      /** What its posts are judged by, and the last day one ran. Null while one still does. */
      results: Schema.optionalKey(
        Schema.Struct({
          goal: StudioDraft.fields.primaryMetric,
          lastDay: Schema.NullOr(Schema.String),
        }),
      ),
      updatedAt: IsoDateTime,
    }),
  ),
  priorities: Schema.Array(StudioPriority),
  series: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        ...StudioSeries.fields,
        campaignId: StudioId,
        campaignName: Schema.String,
        threadId: Schema.NullOr(ThreadId),
        timezone: Schema.String,
        modelName: Schema.NullOr(Schema.String),
        lastRoundId: NullableId,
      }),
    ),
  ),
  schedule: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      campaignId: StudioId,
      campaignName: Schema.String,
      threadId: Schema.NullOr(ThreadId),
      title: Schema.String,
      kind: Schema.Literals(["release", "measure", "task", "episode"]),
      channel: Schema.optionalKey(StudioChannel),
      accountId: Schema.optionalKey(Schema.String),
      at: IsoDateTime,
      status: Schema.String,
      done: Schema.Boolean,
      posterAssetId: NullableId,
    }),
  ),
  connections: Schema.Array(StudioConnection),
  imageModels: Schema.optionalKey(Schema.Array(StudioModel)),
  videoModels: Schema.optionalKey(Schema.Array(StudioModel)),
  creditDays: Schema.optionalKey(Schema.Array(StudioCreditDay)),
  renderer: Schema.Struct({ available: Schema.Boolean, detail: Schema.String }),
});
export type StudioOverview = typeof StudioOverview.Type;

export const StudioCsvKind = Schema.Literals(["ads_csv", "orders_csv", "posts_csv"]);
export type StudioCsvKind = typeof StudioCsvKind.Type;

export const StudioImportPreview = Schema.Struct({
  /** No rows may be saved while this error is present. */
  blocked: Schema.optionalKey(Schema.String),
  linked: Schema.optionalKey(Schema.Int),
  replacements: Schema.optionalKey(Schema.Int),
  unlinkedAds: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        from: Schema.String,
        accountId: Schema.String,
      }),
    ),
  ),
  rows: Schema.Int,
  from: Schema.NullOr(Schema.String),
  to: Schema.NullOr(Schema.String),
  totals: Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String })),
  problems: Schema.Array(Schema.String),
  /** External ids no release claims yet. */
  unmatched: Schema.Array(Schema.String),
  conflicts: Schema.Int,
});
export type StudioImportPreview = typeof StudioImportPreview.Type;

/** What a change to some of a campaign's videos would do, before any of it happens. */
export const StudioRevisionPlan = Schema.Struct({
  videos: Schema.Array(
    Schema.Struct({
      versionId: StudioId,
      changes: Schema.Array(StudioChange),
      /** It keeps running as it is until someone replaces the ad. */
      live: Schema.Boolean,
      clientApproved: Schema.Boolean,
    }),
  ),
  /** Chosen videos the change does not reach. */
  unchanged: Schema.Array(StudioId),
  /** Current videos left alone, and how many of those the client approved. */
  kept: Schema.Int,
  keptApprovals: Schema.Int,
  /** Graphics to draw again on this computer, one for each layout. */
  layouts: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      name: Schema.String,
      width: Schema.Int,
      height: Schema.Int,
      assetId: NullableId,
    }),
  ),
  /** Old words that would still be heard or read somewhere, or could not be checked. */
  checks: Schema.Array(
    Schema.Struct({
      place: Schema.Literals([
        "speech",
        "unheard",
        "footage",
        "screen",
        "captions",
        "post",
        "template",
      ]),
      names: Schema.Array(Schema.String),
      text: Schema.String,
    }),
  ),
  problems: Schema.Array(Schema.Struct({ versionId: StudioId, message: Schema.String })),
});
export type StudioRevisionPlan = typeof StudioRevisionPlan.Type;

/** Pictures and videos the project's chat made, in the folders it put them in. */
export const StudioChatGroup = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  /** Drawn by the chat's own image tool, which gives its files no names. */
  drawn: Schema.Boolean,
  at: Schema.Number,
  items: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      name: Schema.String,
      kind: Schema.Literals(["image", "video"]),
      /** Its key in `chatFiles`, which changes each time the chat saves over it. */
      key: Schema.String,
    }),
  ),
});
export type StudioChatGroup = typeof StudioChatGroup.Type;

const CampaignRef = { campaignId: StudioId, expectedRevision: Schema.optional(Schema.Int) };
const MediaSource = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("attachment"),
    attachmentId: Schema.String,
    name: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("path"), path: Schema.String }),
]);
const FootageRange = {
  ...CampaignRef,
  assetId: StudioId,
  fps: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
  sourceInFrame: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  durationFrames: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 36000 })),
};

/** What an account offers and holds. None of these can make, change or spend anything. */
export const StudioLook = Schema.Union([
  ...StudioShopLook,
  ...StudioFileLook,
  ...StudioChannelLook,
  Schema.Struct({ type: Schema.Literal("files.list"), clientId: StudioId }),
  Schema.Struct({ type: Schema.Literal("client.cast"), clientId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("connection.estimate"),
    connectionId: StudioId,
    modelId: StudioId,
    params: StudioParams,
  }),
  Schema.Struct({
    type: Schema.Literal("tool.catalog"),
    ...CampaignRef,
    accountId: StudioId,
    /** The revision being asked about, so a remembered answer belongs to it. */
    capabilityRevision: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("tool.describe"),
    ...CampaignRef,
    accountId: StudioId,
    capabilityRevision: Schema.optionalKey(Schema.String),
    tool: TrimmedNonEmptyString,
  }),
  /** Shows what a listing tool answers. Refused for anything that could make or change something. */
  Schema.Struct({
    type: Schema.Literal("tool.browse"),
    ...CampaignRef,
    accountId: StudioId,
    tool: TrimmedNonEmptyString,
    args: ToolFields.args,
  }),
]);
export type StudioLook = typeof StudioLook.Type;

export const StudioCommand = Schema.Union([
  ...StudioShopCommand,
  ...StudioChannelCommand,
  ...StudioFileCommand,
  /** Someone new for a company's videos, from one picture and without a project open. */
  Schema.Struct({
    type: Schema.Literal("person.create"),
    clientId: StudioId,
    name: TrimmedNonEmptyString,
    kind: Schema.Literals(["character", "actor"]),
    description: Schema.String,
    from: Schema.Union([
      Schema.Struct({
        type: Schema.Literal("attachment"),
        attachmentId: Schema.String,
        name: Schema.String,
      }),
      Schema.Struct({ type: Schema.Literal("asset"), assetId: StudioId }),
    ]),
    /** What the main picture shows, named like a view of a sheet. */
    role: Schema.optionalKey(Schema.String),
    /** More sides of the same person, saved together with them or not at all. */
    views: Schema.optionalKey(
      Schema.Array(
        Schema.Struct({ attachmentId: Schema.String, name: Schema.String, role: Schema.String }),
      ).check(Schema.isMaxLength(12)),
    ),
    size: Schema.optionalKey(StudioSize),
    rights: StudioRights,
  }),
  Schema.Struct({ type: Schema.Literal("library.decisions"), ...CampaignRef }),
  Schema.Struct({
    type: Schema.Literal("library.reuse"),
    ...CampaignRef,
    sourceCampaignId: StudioId,
    versionId: StudioId,
    shotId: StudioId,
  }),
  Schema.Struct({
    type: Schema.Literal("workflow.save"),
    ...CampaignRef,
    shotId: StudioId,
    name: TrimmedNonEmptyString,
    previousId: Schema.optionalKey(StudioId),
    inputs: Schema.Array(StudioWorkflowInput),
  }),
  Schema.Struct({
    type: Schema.Literal("workflow.archive"),
    ...CampaignRef,
    workflowId: StudioId,
    archived: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("workflow.use"),
    ...CampaignRef,
    workflowId: StudioId,
    values: Schema.Array(StudioWorkflowValue),
  }),
  Schema.Struct({ type: Schema.Literal("tool.propose"), ...CampaignRef, ...ToolFields }),
  Schema.Struct({ type: Schema.Literal("tool.dismiss"), ...CampaignRef, proposalId: StudioId }),
  ...StudioLook.members,
  Schema.Struct({
    type: Schema.Literal("tool.review"),
    ...CampaignRef,
    accountId: StudioId,
    tool: TrimmedNonEmptyString,
    args: ToolFields.args,
    shotId: ToolFields.shotId,
    nodeId: ToolFields.nodeId,
    proposalId: Schema.optionalKey(StudioId),
    /** Send the files now, because the account prices this only once it has them. */
    sendFiles: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({ type: Schema.Literal("tool.confirm"), ...CampaignRef, reviewId: StudioId }),
  Schema.Struct({ type: Schema.Literal("tool.check"), ...CampaignRef, callId: StudioId }),
  /** The person looked, and it never ran. */
  Schema.Struct({ type: Schema.Literal("tool.settle"), ...CampaignRef, callId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("tool.import"),
    ...CampaignRef,
    /** The answer the file was listed in, and its place there. */
    listId: StudioId,
    index: Schema.Int,
    target: Schema.optionalKey(Schema.Struct({ shotId: StudioId, nodeId: StudioId })),
  }),
  Schema.Struct({
    type: Schema.Literal("client.propose"),
    threadId: ThreadId,
    runId: Schema.NullOr(Schema.String),
    proposal: StudioCompanyProposal,
  }),
  Schema.Struct({ type: Schema.Literal("preset.save"), clientId: StudioId, preset: StudioPreset }),
  Schema.Struct({
    type: Schema.Literal("preset.remove"),
    clientId: StudioId,
    name: TrimmedNonEmptyString,
  }),
  Schema.Struct({ type: Schema.Literal("client.proposal"), threadId: ThreadId }),
  Schema.Struct({
    type: Schema.Literal("client.save"),
    setupThreadId: Schema.optionalKey(ThreadId),
    profile: Schema.optionalKey(StudioBrandProfile),
    clientId: Schema.optional(StudioId),
    name: TrimmedNonEmptyString,
    timezone: Schema.String,
    currency: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("campaign.create"),
    openingShot: Schema.optionalKey(
      Schema.Struct({
        kind: StudioFirstProject.fields.kind,
        shotId: Schema.optionalKey(StudioId),
        look: Schema.optionalKey(StudioLookFields),
        /** Explicit shot list pasted by the creator. An ordinary multiline prompt stays one shot. */
        sequence: Schema.optionalKey(
          Schema.Array(
            Schema.Struct({
              title: TrimmedNonEmptyString,
              prompt: TrimmedNonEmptyString,
            }),
          ).check(Schema.isMinLength(2), Schema.isMaxLength(48)),
        ),
        video: Schema.optionalKey(
          Schema.Struct({ connectionId: StudioId, modelId: StudioId, params: StudioParams }),
        ),
      }),
    ),
    goal: Schema.optionalKey(StudioDraft.fields.primaryMetric),
    clientId: StudioId,
    name: TrimmedNonEmptyString,
    brief: Schema.String,
    threadId: Schema.optional(ThreadId),
    projectId: Schema.optional(ProjectId),
  }),
  Schema.Struct({
    type: Schema.Literal("campaign.link"),
    ...CampaignRef,
    threadId: Schema.NullOr(ThreadId),
    projectId: Schema.NullOr(ProjectId),
  }),
  Schema.Struct({
    type: Schema.Literal("demo.create"),
    threadId: Schema.optional(ThreadId),
    projectId: Schema.optional(ProjectId),
  }),
  Schema.Struct({
    type: Schema.Literal("edit"),
    ...CampaignRef,
    edits: Schema.Array(StudioEdit),
    label: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("view"),
    ...CampaignRef,
    shotId: Schema.optional(NullableId),
    nodeId: Schema.optional(NullableId),
    task: Schema.optional(StudioViewState.fields.task),
    positions: Schema.optional(StudioViewState.fields.positions),
  }),
  /** Lists what the chat made, and fills empty shots that share a file's name. */
  Schema.Struct({ type: Schema.Literal("chat.sync"), ...CampaignRef }),
  Schema.Struct({
    type: Schema.Literal("board.put"),
    ...CampaignRef,
    media: Schema.Array(
      Schema.Union([
        Schema.Struct({ assetId: StudioId }),
        Schema.Struct({ chatPath: Schema.String }),
      ]),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(60)),
    to: Schema.Union([
      Schema.Struct({ shotId: StudioId }),
      Schema.Struct({
        directionId: StudioId,
        /** Starts a new direction with this name when there is none with that id. */
        name: Schema.optional(TrimmedNonEmptyString),
        index: Schema.optional(Schema.Int),
      }),
    ]),
  }),
  Schema.Struct({ type: Schema.Literal("undo"), ...CampaignRef }),
  Schema.Struct({ type: Schema.Literal("redo"), ...CampaignRef }),
  Schema.Struct({ type: Schema.Literal("instruct"), ...CampaignRef, text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("media.import"),
    ...CampaignRef,
    from: MediaSource,
    /** The model that made this file somewhere else. */
    madeWith: Schema.optional(TrimmedNonEmptyString),
    /** Put the file straight into a step's input, or save it as that step's take. */
    use: Schema.optional(
      Schema.Struct({
        shotId: StudioId,
        nodeId: StudioId,
        as: Schema.Union([StudioPort, Schema.Literal("take")]),
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("media.rights"),
    ...CampaignRef,
    assetId: StudioId,
    rights: StudioRights,
  }),
  Schema.Struct({
    type: Schema.Literal("character.save"),
    ...CampaignRef,
    characterId: Schema.optional(StudioId),
    name: TrimmedNonEmptyString,
    kind: StudioCharacter.fields.kind,
    description: Schema.String,
    references: StudioCharacter.fields.references,
    primaryAssetId: NullableId,
    rights: StudioRights,
    /** Takes the place of the whole saved profile. Left out, the saved one stays. */
    profile: Schema.optionalKey(StudioProfile),
  }),
  Schema.Struct({
    type: Schema.Literal("character.keep"),
    ...CampaignRef,
    characterId: StudioId,
    accountId: StudioId,
    /** The tool that lists it. */
    tool: Schema.String,
    /** Takes the place of what the same tool gave before. Null forgets it. */
    item: Schema.NullOr(StudioToolItem),
  }),
  Schema.Struct({
    type: Schema.Literal("character.remove"),
    ...CampaignRef,
    characterId: StudioId,
  }),
  Schema.Struct({
    type: Schema.Literal("connection.create"),
    provider: StudioProvider,
    clientId: Schema.optionalKey(TrimmedNonEmptyString),
    /** Stored on the server and never sent back. */
    apiKey: Schema.optionalKey(TrimmedNonEmptyString),
    mode: StudioConnection.fields.mode,
    label: Schema.optional(TrimmedNonEmptyString),
  }),
  Schema.Struct({
    type: Schema.Literal("connection.authorize"),
    connectionId: StudioId,
  }),
  Schema.Struct({
    type: Schema.Literal("connection.complete"),
    connectionId: StudioId,
    /** The address the browser landed on, for when the callback cannot reach this server. */
    callbackUrl: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("connection.balance"), connectionId: StudioId }),
  Schema.Struct({ type: Schema.Literal("connection.refresh"), connectionId: StudioId }),
  Schema.Struct({ type: Schema.Literal("connection.disconnect"), connectionId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("connection.workspace"),
    connectionId: StudioId,
    workspaceId: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("connection.remove"), connectionId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("run.review"),
    ...CampaignRef,
    shotId: StudioId,
    nodeId: StudioId,
  }),
  Schema.Struct({
    type: Schema.Literal("run.approve"),
    ...CampaignRef,
    reviewId: StudioId,
    acceptUnknownCost: Schema.optional(Schema.Boolean),
  }),
  /** Prices every version of a round that still has to be made. Nothing runs. */
  Schema.Struct({ type: Schema.Literal("round.quote"), ...CampaignRef, roundId: StudioId }),
  /** Runs exactly these priced versions, or none when together they cost more than the limit. */
  Schema.Struct({
    type: Schema.Literal("round.approve"),
    ...CampaignRef,
    roundId: StudioId,
    reviewIds: Schema.Array(StudioId).check(Schema.isMinLength(1), Schema.isMaxLength(48)),
    maxCredits: Schema.Number.check(Schema.isFinite(), Schema.isGreaterThanOrEqualTo(0)),
  }),
  Schema.Struct({
    type: Schema.Literal("series.save"),
    ...CampaignRef,
    seriesId: Schema.optionalKey(StudioId),
    name: StudioSeries.fields.name,
    shotId: StudioId,
    nodeId: StudioId,
    variable: StudioSeries.fields.variable,
    model: StudioSeries.fields.model,
    ideas: StudioSeries.fields.ideas,
    perEpisode: StudioSeries.fields.perEpisode,
    weekdays: StudioSeries.fields.weekdays,
    timeOfDay: StudioSeries.fields.timeOfDay,
    autoCredits: StudioSeries.fields.autoCredits,
    paused: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("series.ideas"),
    ...CampaignRef,
    seriesId: StudioId,
    ideas: Schema.Array(Schema.String).check(Schema.isMinLength(1), Schema.isMaxLength(60)),
  }),
  Schema.Struct({
    type: Schema.Literal("series.pause"),
    ...CampaignRef,
    seriesId: StudioId,
    paused: Schema.Boolean,
  }),
  /** Makes the next episode now and leaves the schedule as it is. */
  Schema.Struct({ type: Schema.Literal("series.run"), ...CampaignRef, seriesId: StudioId }),
  Schema.Struct({ type: Schema.Literal("series.remove"), ...CampaignRef, seriesId: StudioId }),
  Schema.Struct({ type: Schema.Literal("run.cancel"), ...CampaignRef, runId: StudioId }),
  Schema.Struct({ type: Schema.Literal("run.reconcile"), ...CampaignRef, runId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("run.settle"),
    ...CampaignRef,
    runId: StudioId,
    /** What the person saw on the provider's side for a run whose answer was lost. */
    outcome: Schema.Union([
      Schema.Struct({ type: Schema.Literal("not_started") }),
      Schema.Struct({ type: Schema.Literal("job"), providerJobId: TrimmedNonEmptyString }),
    ]),
  }),
  /** Puts a library file on a step as its take. */
  Schema.Struct({
    type: Schema.Literal("take.add"),
    /** Add this video as the only shot on an empty board in the same undo step. */
    startBoard: Schema.optionalKey(Schema.Boolean),
    ...CampaignRef,
    shotId: StudioId,
    nodeId: StudioId,
    assetId: StudioId,
  }),
  Schema.Struct({
    type: Schema.Literal("take.approve"),
    ...CampaignRef,
    takeId: StudioId,
    approval: StudioTake.fields.approval,
  }),
  Schema.Struct({
    type: Schema.Literal("component.render"),
    ...CampaignRef,
    shotId: StudioId,
    nodeId: StudioId,
  }),
  /** Import a Fieldwork Editor.zip as an independent, unapproved cut. */
  Schema.Struct({
    type: Schema.Literal("version.import"),
    ...CampaignRef,
    from: MediaSource,
  }),
  Schema.Struct({
    type: Schema.Literal("version.assemble"),
    ...CampaignRef,
    name: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
    timeline: StudioTimeline,
    variants: Schema.optionalKey(StudioCutVariants),
    render: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("footage.scan"),
    ...FootageRange,
    transcribe: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("footage.playback"),
    ...FootageRange,
  }),
  /** Exercise the host's video tools using a small disposable test pattern. */
  Schema.Struct({ type: Schema.Literal("footage.check"), ...CampaignRef }),
  Schema.Struct({
    type: Schema.Literal("footage.model"),
    ...CampaignRef,
    install: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("version.create"),
    ...CampaignRef,
    name: Schema.optional(TrimmedNonEmptyString),
    render: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("version.variations"),
    /** One selected output per opening, sharing every other shot. */
    openingNodeIds: Schema.optionalKey(Schema.Array(StudioId)),
    ...CampaignRef,
    shotId: StudioId,
    assetIds: Schema.Array(StudioId),
    render: Schema.Boolean,
  }),
  /** Brings a movie finished somewhere else straight in as a video. */
  Schema.Struct({
    type: Schema.Literal("version.add"),
    ...CampaignRef,
    assetId: StudioId,
    name: TrimmedNonEmptyString,
    market: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("version.label"),
    ...CampaignRef,
    versionId: StudioId,
    name: TrimmedNonEmptyString,
    market: Schema.String,
  }),
  /** Makes changed copies of the chosen videos. Nothing else moves, and no model runs. */
  Schema.Struct({
    type: Schema.Literal("version.revise"),
    ...CampaignRef,
    versionIds: Schema.Array(StudioId),
    words: Schema.Array(
      Schema.Struct({
        place: Schema.Literals(["screen", "captions"]),
        from: Schema.String,
        to: Schema.String,
      }),
    ),
    size: Schema.optionalKey(Schema.Struct({ width: Schema.Int, height: Schema.Int })),
    /** Covers the end of a finished file with a drawn card. */
    ending: Schema.optionalKey(
      Schema.Struct({
        componentId: Schema.String,
        fields: StudioParams,
        seconds: Schema.Number.check(Schema.isFinite(), Schema.isGreaterThan(0)),
      }),
    ),
    /** Take the place of the originals, or stand beside them for this market or shape. */
    replace: Schema.Boolean,
    market: Schema.optionalKey(Schema.String),
    /** `plan` changes nothing. `draw` makes the new graphics to look at. `make` saves the videos. */
    stage: Schema.Literals(["plan", "draw", "make"]),
    /** Someone read the checks and wants it anyway. */
    acceptChecks: Schema.optionalKey(Schema.Boolean),
  }),
  ...StudioReviewCommand.members,
  Schema.Struct({ type: Schema.Literal("version.render"), ...CampaignRef, versionId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("version.cover"),
    ...CampaignRef,
    versionId: StudioId,
    assetId: StudioId,
    frame: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 86400 * 60 })),
  }),
  Schema.Struct({
    type: Schema.Literal("version.approve"),
    ...CampaignRef,
    versionId: StudioId,
    approved: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("version.open"),
    ...CampaignRef,
    versionId: StudioId,
    followUp: Schema.optionalKey(
      Schema.Struct({
        releaseId: StudioId,
        hypothesis: TrimmedNonEmptyString,
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("version.master"),
    ...CampaignRef,
    versionId: StudioId,
    assetId: StudioId,
    mappingConfirmed: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("version.export"),
    ...CampaignRef,
    versionId: StudioId,
    directory: Schema.optional(Schema.String),
    blender: Schema.optionalKey(Schema.Boolean),
    motion: Schema.optionalKey(Schema.Boolean),
    motionStyle: Schema.optionalKey(StudioMotionStyle),
    transfer: Schema.optionalKey(Schema.Boolean),
    handles: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("release.save"),
    ...CampaignRef,
    releaseId: Schema.optional(StudioId),
    versionId: StudioId,
    name: Schema.String,
    channel: StudioChannel,
    accountId: Schema.String,
    caption: Schema.String,
    offer: Schema.String,
    landingUrl: Schema.String,
    scheduledAt: Schema.NullOr(IsoDateTime),
    checkpointDays: Schema.Int,
    publisher: StudioRelease.fields.publisher,
    post: Schema.optionalKey(StudioPostSettings),
    controlReleaseId: NullableId,
    hypothesis: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("release.approve"),
    ...CampaignRef,
    releaseId: StudioId,
    /** Go ahead although the client has not approved this exact file and these words. */
    withoutClient: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("release.publish"),
    ...CampaignRef,
    releaseId: StudioId,
    /** Post it by hand, whatever publisher the release was saved with. */
    manual: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    type: Schema.Literal("release.confirm"),
    ...CampaignRef,
    releaseId: StudioId,
    accountId: Schema.String,
    externalId: TrimmedNonEmptyString,
    effectiveFrom: Schema.String,
    finalUrl: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("release.end"),
    ...CampaignRef,
    releaseId: StudioId,
    effectiveTo: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("release.remove"), ...CampaignRef, releaseId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("plan.save"),
    ...CampaignRef,
    itemId: Schema.optional(StudioId),
    title: TrimmedNonEmptyString,
    kind: StudioPlanItem.fields.kind,
    dueAt: IsoDateTime,
    done: Schema.Boolean,
  }),
  Schema.Struct({ type: Schema.Literal("plan.remove"), ...CampaignRef, itemId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("source.save"),
    ...CampaignRef,
    sourceId: Schema.optional(StudioId),
    kind: StudioSourceKind,
    name: TrimmedNonEmptyString,
    accountId: TrimmedNonEmptyString,
    purchaseAction: Schema.String,
    pageId: Schema.NullOr(Schema.String),
    adSetId: Schema.NullOr(Schema.String),
    /** Written to the secret store and never sent back. */
    token: Schema.optional(Schema.String),
    /** Uses the token of this connected Instagram profile instead of a new one. */
    channelId: Schema.optionalKey(StudioId),
  }),
  /** The Meta accounts a token reaches, so nobody has to look up their numbers. */
  Schema.Struct({
    type: Schema.Literal("source.choices"),
    clientId: StudioId,
    token: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(4000))),
    channelId: Schema.optionalKey(StudioId),
    /** Also lists this ad account's ad sets. */
    accountId: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("source.remove"), ...CampaignRef, sourceId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("source.sync"),
    ...CampaignRef,
    sourceId: StudioId,
    window: StudioWindow,
  }),
  Schema.Struct({
    type: Schema.Literal("results.retention"),
    ...CampaignRef,
    releaseId: StudioId,
    sha256: Schema.String,
    window: StudioWindow,
    text: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal("results.import"),
    ...CampaignRef,
    kind: StudioCsvKind,
    ad: Schema.optionalKey(StudioAdImport),
    linkAds: Schema.optionalKey(Schema.Array(AdLink).check(Schema.isMaxLength(50))),
    /** Only claim complete store coverage for explicitly confirmed dates. */
    completeWindow: Schema.optional(StudioWindow),
    name: Schema.String,
    text: Schema.String,
    accountId: Schema.String,
    /** Only read the file and say what it holds. */
    preview: Schema.Boolean,
  }),
  Schema.Struct({
    type: Schema.Literal("finding.create"),
    ...CampaignRef,
    window: StudioWindow,
  }),
  Schema.Struct({ type: Schema.Literal("finding.dismiss"), ...CampaignRef, findingId: StudioId }),
  Schema.Struct({
    type: Schema.Literal("finding.try"),
    ...CampaignRef,
    findingId: StudioId,
    /** The shot to change; every other shot is locked. */
    shotId: Schema.optional(StudioId),
    hypothesis: Schema.optional(Schema.String),
  }),
]);
export type StudioCommand = typeof StudioCommand.Type;

const SpeechStatus = Schema.Literals(["ready", "model", "cli", "configuration"]);
export const StudioVideoTools = Schema.Struct({
  video: Schema.Boolean,
  speech: SpeechStatus,
  blender: Schema.NullOr(Schema.Boolean),
  motion: Schema.NullOr(Schema.Boolean),
  zip: Schema.NullOr(Schema.Boolean),
});
export type StudioVideoTools = typeof StudioVideoTools.Type;

export const StudioCommandResult = Schema.Struct({
  createdVersionIds: Schema.optionalKey(Schema.Array(StudioId)),
  renderFailures: Schema.optionalKey(Schema.Array(Schema.String)),
  editorFolder: Schema.optionalKey(Schema.String),
  editorWarnings: Schema.optionalKey(Schema.Array(Schema.String)),
  editorFiles: Schema.optionalKey(Schema.Array(Schema.String)),
  motionAssetId: Schema.optionalKey(StudioId),
  imported: Schema.optionalKey(StudioAsset),
  importedFiles: Schema.optionalKey(Schema.Array(StudioAsset)),
  ...StudioFileResult,
  footage: Schema.optionalKey(StudioFootage),
  playback: Schema.optionalKey(Schema.String),
  speech: Schema.optionalKey(SpeechStatus),
  videoTools: Schema.optionalKey(StudioVideoTools),
  ...StudioShopResult,
  ...StudioChannelResult,
  /** The company's saved people, products and places, with the pictures that show them. */
  cast: Schema.optionalKey(
    Schema.Struct({
      characters: Schema.Array(StudioCharacter),
      assets: Schema.Array(StudioAsset),
    }),
  ),
  chat: Schema.optionalKey(Schema.Array(StudioChatGroup)),
  metaChoices: Schema.optionalKey(StudioMetaChoices),
  estimate: Schema.optionalKey(StudioQuote),
  proposal: Schema.optionalKey(StudioCompanyProposal),
  proposalRunId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  decisions: Schema.optionalKey(Schema.Array(StudioDecision)),
  message: Schema.String,
  campaignId: NullableId,
  /** The record the command made or changed. */
  id: NullableId,
  /** The campaign's revision once the command was saved, so a follow-up command can build on it. */
  revision: Schema.NullOr(Schema.Int),
  /** False when an instruction was not understood and should go to the agent. */
  handled: Schema.Boolean,
  url: Schema.NullOr(Schema.String),
  preview: Schema.NullOr(StudioImportPreview),
  plan: Schema.optionalKey(StudioRevisionPlan),
  spec: Schema.optionalKey(StudioToolSpec),
  catalog: Schema.optionalKey(
    Schema.Struct({
      tools: Schema.Array(StudioToolEntry),
      /** Tools that belong in the provider's own app. */
      elsewhere: Schema.Int,
      /** Library files can be sent to this account. */
      takesFiles: Schema.Boolean,
    }),
  ),
  toolReview: Schema.optionalKey(
    Schema.Struct({
      estimate: Schema.NullOr(Schema.Number),
      /** The account states a price, but only after it has the files. */
      priceNeedsFiles: Schema.Boolean,
      spends: Schema.Boolean,
      effect: StudioToolEntry.fields.effect,
      /** Files that leave this machine when this is approved. */
      sends: Schema.Array(StudioId),
    }),
  ),
  listing: Schema.optionalKey(
    Schema.Struct({
      items: Schema.Array(StudioToolItem),
      next: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
      text: Schema.String,
      facts: StudioToolCall.fields.facts,
      links: Schema.Array(Schema.String),
    }),
  ),
});
export type StudioCommandResult = typeof StudioCommandResult.Type;

export const StudioCampaignInput = Schema.Union([
  Schema.Struct({ campaignId: StudioId }),
  Schema.Struct({ threadId: ThreadId }),
]);
export type StudioCampaignInput = typeof StudioCampaignInput.Type;

export const StudioReportInput = Schema.Struct({ campaignId: StudioId, window: StudioWindow });
export type StudioReportInput = typeof StudioReportInput.Type;

/** Asks for a prompt, or for a list of lines, from what the step already shows. Saves nothing. */
export const StudioPromptInput = Schema.Struct({
  campaignId: StudioId,
  shotId: StudioId,
  nodeId: StudioId,
  /** What the person has in mind, in their own words. */
  idea: Schema.String.check(Schema.isMaxLength(12_000)),
  /** The UGC composer asks for creator-led footage and dialogue. */
  ugc: Schema.optionalKey(Schema.Boolean),
  style: Schema.optionalKey(
    Schema.Literals(["show", "closeup", "unbox", "review", "problem", "routine", "question"]),
  ),
  /** Name the creator chose to replace while keeping the rest of the brief. */
  replacing: Schema.optionalKey(TrimmedNonEmptyString),
  /** What varies in a UGC batch. Older clients request spoken lines. */
  variation: Schema.optionalKey(Schema.Literals(["line", "action"])),
  /** A subject swap can touch every version in a round. */
  lines: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 48 }))),
  /** Who writes it. Without one, the model this environment writes short texts with. */
  modelSelection: Schema.optionalKey(ModelSelection),
});
export type StudioPromptInput = typeof StudioPromptInput.Type;
export const StudioCutInput = Schema.Struct({
  campaignId: StudioId,
  timeline: StudioTimeline,
  idea: Schema.String.check(Schema.isMaxLength(2000)),
  goal: Schema.Literals(["demo", "creator", "ad", "story"]),
  pacing: Schema.optionalKey(Schema.Literals(["even", "hook", "whole"])),
  keepOrder: Schema.optionalKey(Schema.Boolean),
  /** Include one low-resolution still of each clip in this suggestion only. */
  includeFrames: Schema.optionalKey(Schema.Boolean),
  seconds: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 600 })),
  modelSelection: Schema.optionalKey(ModelSelection),
});
export type StudioCutInput = typeof StudioCutInput.Type;
export const StudioWriteInput = Schema.Union([StudioCutInput, StudioPromptInput]);
export type StudioWriteInput = typeof StudioWriteInput.Type;
export const StudioWriteResult = Schema.Struct({
  text: Schema.String,
  selection: Schema.optionalKey(StudioEditPlan),
  /** How many posts with results it learned from. */
  learned: Schema.optionalKey(Schema.Int),
});
export type StudioWriteResult = typeof StudioWriteResult.Type;

/** `code` drives what the client offers next; `message` is safe to show. */
export class StudioError extends Schema.TaggedError<StudioError>()("StudioError", {
  code: Schema.Literals([
    "not_found",
    "invalid",
    "locked",
    "needs_confirmation",
    "stale",
    "blocked",
    "unavailable",
    "internal",
  ]),
  message: Schema.String,
}) {}
