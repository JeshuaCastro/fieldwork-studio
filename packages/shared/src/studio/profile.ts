import type { StudioCharacter } from "@t3tools/contracts";
import { sizeText } from "./scale.ts";

/** The pictures someone may be drawn from, the main one first. */
export const approvedPhotos = ({
  references,
  primaryAssetId,
}: Pick<StudioCharacter, "references" | "primaryAssetId">) =>
  references
    .filter((reference) => reference.approval === "approved")
    .toSorted(
      (a, b) => Number(b.assetId === primaryAssetId) - Number(a.assetId === primaryAssetId),
    );

const isPerson = ({ kind }: StudioCharacter) => kind === "actor" || kind === "character";

const PACES = {
  slow: "slow, unhurried pace",
  natural: "natural conversational pace",
  fast: "fast, energetic pace",
} as const;

const tidy = (text: string | undefined) => (text ?? "").replace(/\s+/gu, " ").trim();

const line = (label: string, ...parts: ReadonlyArray<string | undefined>) => {
  const said = parts.map(tidy).filter((part) => part !== "");
  return said.length === 0 ? [] : [`${label}: ${said.join("; ")}`];
};

/**
 * Who or what this is, as prompt lines for a scene. It opens with the name and look, so it stands
 * alone. Permission terms stay out: they are for people to follow, not for a model to act out.
 */
export const profileDirection = (person: StudioCharacter): string => {
  const { profile = {} } = person;
  const about = tidy(person.description);
  const accent = tidy(profile.accent);
  return [
    about === "" ? person.name : `${person.name}: ${about}`,
    ...(isPerson(person)
      ? [
          ...line(
            "Voice",
            profile.voice,
            accent && (/accent/iu.test(accent) ? accent : `${accent} accent`),
            profile.pace && PACES[profile.pace],
          ),
          ...line("Speech habits", profile.speech),
          ...line("Personality", profile.personality),
          ...line("Wears", profile.wardrobe),
          ...line("Setting", profile.environments),
          ...line("Filmed", profile.filming),
        ]
      : []),
    ...(person.kind === "product"
      ? [
          ...line("Real size", profile.size && sizeText(profile.size)),
          ...line("Packaging", profile.packaging),
          ...line("How it is used", profile.usage),
          ...line("Make only these claims", ...(profile.claims ?? [])),
          ...line("Avoid", ...(profile.avoid ?? [])),
        ]
      : []),
  ].join("\n");
};

/** What people used together agreed to that this would step outside of. */
export const profileWarnings = (cast: ReadonlyArray<StudioCharacter>): ReadonlyArray<string> =>
  cast.filter(isPerson).flatMap(({ name, profile }) => {
    const approved = profile?.approvedProductIds;
    const terms = tidy(profile?.terms);
    return [
      ...cast
        .filter((item) => item.kind === "product" && approved?.includes(item.id) === false)
        .map((product) => `${product.name} is not one of ${name}’s approved products.`),
      ...(terms === "" ? [] : [`${name}’s permission has terms: ${terms}`]),
    ];
  });
