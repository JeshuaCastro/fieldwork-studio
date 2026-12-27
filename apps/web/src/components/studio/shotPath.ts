import type { StudioCampaignView, StudioShot } from "@t3tools/contracts";
import { outputOf } from "@t3tools/shared/studio/graph";

/** A shot whose chosen take can play in the finished video. */
export const shotReady = (c: StudioCampaignView, shot: StudioShot) =>
  shot.outputNodeId !== null && outputOf(shot, shot.outputNodeId, c).ok;
