import type { StudioAsset, StudioDraft, StudioEdit } from "@t3tools/contracts";

import type { StudioLibrary } from "./graph.ts";
import { clipsOf } from "./versions.ts";

/** Lays speech over a shot. A still holds long enough to hear it; footage keeps its own length. */
export const voiceEdit = (
  draft: StudioDraft,
  library: StudioLibrary,
  shotId: string,
  asset: Pick<StudioAsset, "id" | "durationSeconds">,
): StudioEdit => {
  const clip = clipsOf(draft, library).find((item) => item.shotId === shotId);
  const picture = library.assets.find((item) => item.id === clip?.assetId);
  const needed = Math.ceil((asset.durationSeconds ?? 0) * draft.format.fps);
  return {
    type: "shot.update",
    shotId,
    patch: {
      voiceAssetId: asset.id,
      ...(clip && picture?.kind !== "video" && needed > clip.durationFrames
        ? { durationFrames: needed }
        : {}),
    },
  };
};
