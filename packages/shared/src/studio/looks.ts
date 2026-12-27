import type { StudioNode } from "@t3tools/contracts";

/**
 * How a shot should look, one choice for each part of it. A step holds the id of a choice here or
 * the person's own words, and only plain language goes to a model.
 */
export const LOOKS = {
  lookStyle: {
    says: "Style",
    choices: {
      phone: "unpolished phone footage, natural skin, slight sensor noise, no grading",
      film: "35 mm film, fine grain, soft highlight roll-off, muted contrast",
      studio: "clean commercial photography, crisp detail, controlled reflections",
      documentary: "observational documentary, available light, unposed",
      editorial: "fashion editorial, deliberate composition, strong shapes",
      nineties: "1990s camcorder, interlaced softness, blown highlights, date-stamp era colour",
    },
  },
  lookCamera: {
    says: "Camera",
    choices: {
      selfie: "handheld at arm’s length, 28 mm, small natural movements",
      closeup: "85 mm close-up, shallow focus, slow push in",
      tracking: "50 mm, tracking beside the subject at the same speed",
      low: "24 mm just above the ground, camera still, subject moves past",
      overhead: "top-down on a fixed stand, whole action in frame",
      locked: "35 mm wide on a tripod, locked frame, action crosses it",
    },
  },
  lookColor: {
    says: "Colour",
    choices: {
      natural: "true-to-life colour, neutral whites",
      warm: "warm amber and cream, soft brown shadows",
      cool: "cool teal and slate, clean whites",
      vivid: "saturated primaries, high separation",
      pastel: "pale pastels, low contrast",
      mono: "black and white, rich midtones",
    },
  },
  lookLight: {
    says: "Light",
    choices: {
      window: "soft daylight from one window at the side",
      golden: "low golden-hour sun from behind, gentle flare",
      overcast: "even overcast daylight, no hard shadows",
      flash: "direct on-camera flash, dark falloff behind",
      neon: "mixed neon and street light at night",
      hard: "one hard side light, deep defined shadow",
    },
  },
} as const satisfies Record<string, { says: string; choices: Record<string, string> }>;

export type LookPart = keyof typeof LOOKS;
export const LOOK_PARTS = Object.keys(LOOKS) as ReadonlyArray<LookPart>;

export const lookOf = (node: Pick<StudioNode, "fields">, part: LookPart) => {
  const value = node.fields[part];
  return typeof value === "string" ? value.trim() : "";
};

/** Fields merge when they are saved, so a part this step has and the next look lacks is emptied. */
export const emptyLook = (node: Pick<StudioNode, "fields">): Partial<Record<LookPart, string>> =>
  Object.fromEntries(LOOK_PARTS.filter((part) => part in node.fields).map((part) => [part, ""]));

export const lookText = (node: Pick<StudioNode, "fields">) =>
  LOOK_PARTS.flatMap((part) => {
    const chosen = lookOf(node, part);
    if (!chosen) return [];
    const { says, choices } = LOOKS[part];
    const words = Object.entries(choices).find(([id]) => id === chosen)?.[1] ?? chosen;
    return [`${says}: ${words.replace(/[.\s]+$/u, "")}.`];
  }).join("\n");
