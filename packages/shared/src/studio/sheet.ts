import type { StudioAsset, StudioCharacter, StudioNode, StudioShot } from "@t3tools/contracts";
import { castOnStep, LEGEND } from "./graph.ts";
import { approvedPhotos } from "./profile.ts";

export interface SheetView {
  /** Saved as the picture's role. */
  readonly role: string;
  /** What to draw, for whoever draws it. */
  readonly ask: string;
  /** Goes to a model beside the main picture. The rest are used when someone picks them. */
  readonly always: boolean;
}

const PERSON: ReadonlyArray<SheetView> = [
  { role: "Front", ask: "Front, facing the camera, waist up", always: true },
  { role: "Three-quarter", ask: "Three-quarter view, waist up", always: true },
  { role: "Side", ask: "Side profile, waist up", always: true },
  { role: "Back", ask: "Seen from behind, waist up", always: false },
  { role: "Full body", ask: "Full body, standing, head to shoes in frame", always: true },
  { role: "Smiling", ask: "Waist up, a relaxed open smile", always: false },
  {
    role: "Face",
    ask: "Close-up of the face filling the frame, straight to the camera, eyes sharp",
    always: true,
  },
  {
    role: "Face turned",
    ask: "Close-up of the face filling the frame, turned three-quarters, both eyes visible",
    always: true,
  },
  { role: "Face side", ask: "Close-up of the face filling the frame, side profile", always: false },
  { role: "Hands", ask: "Close-up of both hands, palms and backs", always: false },
];
const PRODUCT: ReadonlyArray<SheetView> = [
  { role: "Front", ask: "Front, straight on", always: true },
  { role: "Three-quarter", ask: "Three-quarter view", always: true },
  { role: "Side", ask: "Side, straight on", always: true },
  { role: "Back", ask: "Back, straight on", always: true },
  { role: "Top", ask: "From directly above", always: false },
  { role: "Detail", ask: "Close-up of the finest detail and any words on it", always: true },
  {
    role: "Texture",
    ask: "Very close on the surface, so the material and finish are clear",
    always: false,
  },
  { role: "Open", ask: "Open or in use, showing what is inside", always: false },
  {
    role: "In hand",
    ask: "Held in one adult hand at its true size, only the hand shown",
    always: true,
  },
];
const PLACE: ReadonlyArray<SheetView> = [
  { role: "Wide", ask: "The whole place from the doorway", always: true },
  { role: "Reverse", ask: "The same place from the opposite side", always: true },
  { role: "Detail", ask: "One corner of the place, close", always: false },
  { role: "Evening", ask: "The same place and camera position in the evening", always: false },
];

export const isPerson = ({ kind }: Pick<StudioCharacter, "kind">) =>
  kind === "actor" || kind === "character";

export const sheetViews = (kind: StudioCharacter["kind"]) =>
  kind === "product" ? PRODUCT : kind === "location" ? PLACE : PERSON;

/** Models smooth and light people like adverts unless they are told what a photograph has. */
const REAL_SKIN =
  "Unretouched photograph taken at eye level in soft daylight, 50mm lens, sharp eyes. Real skin with visible pores, fine hairs, small marks and slight asymmetry. No smoothing, no glow, never an illustration or a 3D render.";

/** What stays the same in every view of someone or something. */
export const sheetPrompt = (kind: StudioCharacter["kind"]) =>
  kind === "location"
    ? "The place in the reference, unchanged: same layout, furniture, materials and light. No people."
    : kind === "product"
      ? "The product in the reference, unchanged: same shape, proportions, materials, colours and every word on it. Plain light grey background, soft even light, sharp focus."
      : `The person in the reference, unchanged: same face, hair, body and clothes. Plain light grey background. ${REAL_SKIN}`;

/** Somebody who does not exist, as the picture everything else is drawn from. */
export const portraitPrompt = (about: string) =>
  `Photograph of one person who does not exist: ${about.trim()}. Waist up, facing the camera, relaxed expression, plain light grey background. ${REAL_SKIN} One picture of one person, no text.`;

/** One sheet fits only so much: full length, then waist up, then faces large enough to recognise. */
export type MidjourneyPart = "body" | "portraits" | "faces";

/** The sheet that is still missing, starting from the whole person. */
export const nextMidjourneyPart = (roles: ReadonlyArray<string>): MidjourneyPart =>
  !roles.includes("Full body") ? "body" : !roles.includes("Smiling") ? "portraits" : "faces";

/**
 * What to paste into Midjourney for a sheet that can be cut into views again: apart from each other,
 * in the order the cutter names them, on a backdrop with nothing on it.
 */
export const midjourneyPrompt = (
  { kind, description }: Pick<StudioCharacter, "kind" | "description">,
  part: MidjourneyPart = "body",
) => {
  const about = description
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/[.,;]+$/u, "")
    .slice(0, 400);
  const row = "side by side in one row, evenly spaced with clear gaps";
  const plain =
    "one flat evenly lit light grey seamless backdrop, no floor line, no cast shadows, soft even daylight";
  const ask =
    kind === "location"
      ? `Wide photograph of ${about || "the place in the attached picture"}, seen from the doorway, no people, natural light`
      : kind === "product"
        ? `Product turnaround sheet, four photographs of ${about || "the product in the attached picture"}, ${row}: front, three-quarter view, side, back, the same size in each, ${plain}, sharp focus`
        : part === "faces"
          ? `Casting sheet, three equal panels side by side with one tight head shot each of the same person, ${about || "the person in the attached picture"}, each filling the height of the frame with chin and hair visible: face straight to the camera, face in three-quarter view, face in side profile, ${plain}, visible pores, fine hairs, unretouched photography, sharp eyes`
          : part === "portraits"
            ? `Casting sheet, four waist-up portraits of the same person, ${about || "the person in the attached picture"}, ${row}: facing the camera with a relaxed expression, three-quarter view, side profile, facing the camera with an open natural smile, ${plain}, real skin texture`
            : `Casting turnaround sheet, four full length photographs of the same person, ${about || "the person in the attached picture"}, standing ${row}: front view, three-quarter view, side profile, back view, arms relaxed, head to toe visible, ${plain}, real skin texture, unretouched photography`;
  return `${ask} --ar 3:2 --raw --stylize 50 --no text, labels, borders, props`;
};

/** Roles a picture had before sheets had names. They show the same subject, so they still count. */
const ALWAYS = new Set(["", "Reference", "Packaging"]);

/** Likeness is lost first in small faces and small print, so these go before the other sides. */
const CLOSE = new Set(["Face", "Detail"]);

/** The pictures of one subject a model gets when there is room, the main one first. */
export const viewsFor = (
  character: Pick<StudioCharacter, "kind" | "references" | "primaryAssetId">,
  only?: ReadonlyArray<string>,
) => {
  const approved = approvedPhotos(character);
  if (only?.length) {
    const picked = only.flatMap((id) => approved.find((photo) => photo.assetId === id) ?? []);
    if (picked.length > 0) return picked;
  }
  const always = new Set(
    sheetViews(character.kind).flatMap(({ role, always }) => (always ? [role] : [])),
  );
  const [main, ...others] = approved;
  if (!main) return [];
  const sent = others.filter(({ role }) => ALWAYS.has(role) || always.has(role));
  return [
    main,
    ...sent.filter(({ role }) => CLOSE.has(role)),
    ...sent.filter(({ role }) => !CLOSE.has(role)),
  ];
};

export interface ExtraView {
  readonly asset: StudioAsset;
  readonly name: string;
  readonly role: string;
}

const usable = ({ rights }: StudioAsset, today: string) =>
  rights.status !== "restricted" &&
  (rights.expiresAt === null || rights.expiresAt.slice(0, 10) >= today);

/**
 * More pictures of whoever is on a step, taking turns until the model's places are full. One view of
 * a face or a bottle leaves the model to invent the rest of it.
 */
export const extraViews = (
  shot: StudioShot,
  node: StudioNode,
  library: {
    readonly assets: ReadonlyArray<StudioAsset>;
    readonly characters: ReadonlyArray<StudioCharacter>;
  },
  sent: ReadonlyArray<string>,
  room: number,
  today: string,
): ReadonlyArray<ExtraView> => {
  const taken = new Set(sent);
  const queues = castOnStep(shot, node).flatMap(({ characterId, assetIds }) => {
    const who = library.characters.find((item) => item.id === characterId);
    if (!who) return [];
    return [
      viewsFor(who, assetIds).flatMap(({ assetId, role }): ExtraView[] => {
        const asset = library.assets.find((item) => item.id === assetId);
        return asset?.kind === "image" && !asset.simulated && usable(asset, today)
          ? [{ asset, name: who.name, role }]
          : [];
      }),
    ];
  });
  const extras: ExtraView[] = [];
  for (let turn = 0; extras.length < room && queues.some((queue) => queue.length > turn); turn += 1)
    for (const queue of queues) {
      const view = queue[turn];
      if (!view || taken.has(view.asset.id) || extras.length >= room) continue;
      taken.add(view.asset.id);
      extras.push(view);
    }
  return extras;
};

const LAYOUT =
  "a layout guide. Follow its framing, positions and relative sizes only. Take every face, product and place from the other pictures, and make one natural photograph with real light, shadows and contact, never a collage";

const BACKDROP =
  "Take only the person or product from their pictures, never the backdrop behind them. Everyone is in the place the prompt describes, in its light.";

/**
 * The prompt with its pictures named, once there are several that belong together or show someone
 * cut off from where the prompt puts them.
 */
export const withLegend = (
  prompt: string,
  pictures: ReadonlyArray<{
    readonly assetId: string;
    readonly label: string;
    readonly role?: string;
  }>,
  layoutId: string | null | undefined,
  /** A person or product is among them. */
  subjects = false,
) => {
  if (
    !subjects &&
    !pictures.some(({ assetId, role }) => role !== undefined || assetId === layoutId)
  )
    return prompt;
  const lines = pictures.map(
    ({ assetId, label, role }, index) =>
      `${index + 1}. ${assetId === layoutId ? LAYOUT : role ? `${label}, ${role.toLowerCase()}` : label}`,
  );
  return prompt + LEGEND + [...lines, ...(subjects ? [BACKDROP] : [])].join("\n");
};
