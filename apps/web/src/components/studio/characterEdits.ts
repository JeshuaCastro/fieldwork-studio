import type { StudioCharacter, StudioSize } from "@t3tools/contracts";
import type { Session } from "./useStudio";

export type View = StudioCharacter["references"][number];

/** Saves one change to someone in the library and leaves the rest of them as it was. */
export const saveCharacter = (
  { run, campaign }: Pick<Session, "run" | "campaign">,
  who: StudioCharacter,
  patch: Partial<Pick<StudioCharacter, "name" | "references" | "primaryAssetId">> & {
    size?: StudioSize | null;
  },
) => {
  const { size, ...change } = patch;
  const next = { ...who, ...change };
  const { size: before, ...profile } = who.profile ?? {};
  const measured = size === undefined ? before : size;
  const primary = next.references.find(
    (ref) => ref.approval === "approved" && ref.assetId === next.primaryAssetId,
  );
  return run({
    type: "character.save",
    campaignId: campaign.id,
    characterId: who.id,
    name: next.name.trim() || who.name,
    kind: who.kind,
    description: who.description,
    references: next.references,
    primaryAssetId:
      (primary ?? next.references.find((ref) => ref.approval === "approved"))?.assetId ?? null,
    rights: who.rights,
    profile: { ...profile, ...(measured ? { size: measured } : {}) },
  });
};
