import type { StudioCharacter, StudioLayout } from "@t3tools/contracts";
import { USUAL_HEIGHT } from "@t3tools/shared/studio/scale";
import { isPerson } from "@t3tools/shared/studio/sheet";

export type SceneItem = StudioLayout["items"][number];
export interface Shape {
  readonly width: number;
  readonly height: number;
}

export const whoIs = (item: SceneItem, characters: ReadonlyArray<StudioCharacter>) => {
  const { input } = item;
  return input.type === "character"
    ? (characters.find((who) => who.id === input.characterId) ?? null)
    : null;
};

/** Which of someone's pictures stands in the scene. */
export const pictureOf = (item: SceneItem, who: StudioCharacter | null) => {
  if (item.input.type === "asset") return item.input.assetId;
  const approved = who?.references.filter((ref) => ref.approval === "approved") ?? [];
  return (
    approved.find((ref) => ref.assetId === item.assetId) ??
    approved.find((ref) => ref.assetId === who?.primaryAssetId) ??
    approved[0]
  )?.assetId;
};

/** How much of a person a picture shows, going by what it was saved as and then by its shape. */
export const guessShows = (role: string | undefined, shape: Shape | undefined) => {
  if (role === "Face") return 0.17;
  if (role === "Full body") return 1;
  if (shape && shape.width / shape.height < 0.46) return 1;
  return 0.5;
};

const roleOf = (item: SceneItem, who: StudioCharacter | null) => {
  const picture = pictureOf(item, who);
  return who?.references.find((ref) => ref.assetId === picture)?.role;
};

/** Real centimetres from top to bottom of what an item shows, when anyone knows them. */
export const centimetresOf = (
  item: SceneItem,
  who: StudioCharacter | null,
  shape: Shape | undefined,
): number | null => {
  if (!who) return null;
  if (!isPerson(who)) return who.profile?.size?.height ?? null;
  return (
    (who.profile?.size?.height ?? USUAL_HEIGHT) *
    (item.shows ?? guessShows(roleOf(item, who), shape))
  );
};

/**
 * Height of every item as a share of the frame. The first person sets the scale by standing where
 * someone put them, and everything measured follows from that unless it was sized by hand.
 */
export const heightsOf = (
  items: ReadonlyArray<SceneItem>,
  characters: ReadonlyArray<StudioCharacter>,
  shapes: ReadonlyMap<string, Shape>,
) => {
  const known = items.map((item) => {
    const who = whoIs(item, characters);
    return { item, who, cm: centimetresOf(item, who, shapes.get(item.id)) };
  });
  const anchor = known.find(({ who, cm }) => who && isPerson(who) && cm !== null);
  const each = anchor?.cm ? anchor.item.height / anchor.cm : null;
  return new Map(
    known.map(({ item, cm }) => {
      const real = each !== null && cm !== null && !item.loose && item !== anchor?.item;
      return [
        item.id,
        {
          height: real ? cm * each * (item.near ?? 1) : item.height,
          real,
          anchor: item === anchor?.item,
        },
      ] as const;
    }),
  );
};

/** Draws the arrangement as one picture for a model to take positions from. */
export const drawScene = (
  items: ReadonlyArray<SceneItem>,
  heights: ReadonlyMap<string, { readonly height: number }>,
  pictures: ReadonlyMap<string, { readonly canvas: HTMLCanvasElement }>,
  format: Shape,
): Promise<Blob | null> => {
  const scale = 1280 / Math.max(format.width, format.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(format.width * scale);
  canvas.height = Math.round(format.height * scale);
  const context = canvas.getContext("2d");
  if (!context) return Promise.resolve(null);
  context.fillStyle = "#d8d8d6";
  context.fillRect(0, 0, canvas.width, canvas.height);
  for (const item of items) {
    const picture = pictures.get(item.id)?.canvas;
    if (!picture) continue;
    context.save();
    if (item.backdrop) {
      const cover = Math.max(canvas.width / picture.width, canvas.height / picture.height);
      context.translate(canvas.width / 2, canvas.height / 2);
      context.scale(item.flip ? -cover : cover, cover);
    } else {
      const tall = (heights.get(item.id)?.height ?? item.height) * canvas.height;
      const size = tall / picture.height;
      context.translate(item.x * canvas.width, item.y * canvas.height);
      context.rotate((item.turn * Math.PI) / 180);
      context.scale(item.flip ? -size : size, size);
    }
    context.drawImage(picture, -picture.width / 2, -picture.height / 2);
    context.restore();
  }
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
};
