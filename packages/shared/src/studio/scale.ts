import type { StudioCharacter, StudioSize } from "@t3tools/contracts";

/** Used for someone whose height nobody recorded. */
export const USUAL_HEIGHT = 168;
/** Average adult proportions, as shares of standing height. */
const HAND = 0.108;

const cm = (value: number) => `${Math.round(value * 10) / 10} cm`;

export const sizeText = ({ height, width, depth }: StudioSize) =>
  [`${cm(height)} tall`, width && `${cm(width)} wide`, depth && `${cm(depth)} deep`]
    .filter(Boolean)
    .join(", ");

const near = (ratio: number) => {
  const rounded = ratio < 1 ? Math.round(ratio * 10) / 10 : Math.round(ratio * 4) / 4;
  return rounded === 1 ? "as long as" : `${rounded} times the length of`;
};

export type Hold = "fingers" | "hand" | "hands" | "arms" | "stands";

/** How an adult would hold something this size. */
export const holdOf = ({ height, width = height / 3, depth = width }: StudioSize): Hold => {
  const [thin = 0, , long = 0] = [height, width, depth].toSorted((a, b) => a - b);
  if (long <= 7) return "fingers";
  if (thin <= 9 && long <= 32) return "hand";
  if (long <= 45) return "hands";
  return long <= 80 ? "arms" : "stands";
};

const HELD: Readonly<Record<Hold, string>> = {
  fingers: "held between the fingertips",
  hand: "held in one hand with the fingers around it",
  hands: "held in two hands",
  arms: "carried in both arms",
  stands: "too big to hold, so it stands on its own",
};

/** What a model has to keep true about how big things are beside each other. */
export const scaleDirection = (cast: ReadonlyArray<StudioCharacter>): string => {
  const people = cast.filter(({ kind }) => kind === "actor" || kind === "character");
  const [first] = people;
  const height = first?.profile?.size?.height ?? USUAL_HEIGHT;
  const products = cast.flatMap(({ kind, name, profile }) => {
    const size = kind === "product" ? profile?.size : undefined;
    if (!size) return [];
    const beside =
      size.height > height * 0.45
        ? `it stands ${Math.round((size.height / height) * 100)}% as tall as ${first?.name ?? "an adult"}`
        : `it is ${near(size.height / (height * HAND))} ${first ? `${first.name}’s` : "an adult’s"} hand`;
    return [`${name} is ${sizeText(size)}: ${beside}, ${HELD[holdOf(size)]}.`];
  });
  const statures = people.flatMap(({ name, profile }) =>
    profile?.size ? [`${name} is ${cm(profile.size.height)} tall.`] : [],
  );
  if (products.length === 0 && statures.length < 2) return "";
  return [
    "Keep true sizes in every frame:",
    ...statures,
    ...products,
    ...(products.length > 0 ? ["Never enlarge a product to show it off."] : []),
  ].join(" ");
};

const INCH = 2.54;

/** Reads a length the way people write one: 14, 14cm, 5.5 in, 1.7 m, 5'7", 5 ft 7. */
export const readLength = (
  text: string,
  { imperial, person }: { readonly imperial: boolean; readonly person: boolean },
): number | null => {
  const said = text
    .toLowerCase()
    .replace(/,(?=\d)/gu, ".")
    .replace(/[’′]/gu, "'")
    .replace(/[”″]|''/gu, '"')
    .trim();
  const feet =
    /^(\d+(?:\.\d+)?)\s*(?:'|ft|feet|foot)\s*(?:(\d+(?:\.\d+)?)\s*(?:"|in(?:ches)?)?)?$/u.exec(
      said,
    );
  if (feet) return (Number(feet[1]) * 12 + Number(feet[2] ?? 0)) * INCH;
  const plain = /^(\d+(?:\.\d+)?)\s*(mm|cm|m|"|in|inch|inches)?$/u.exec(said);
  const value = Number(plain?.[1]);
  if (!plain || !(value > 0)) return null;
  switch (plain[2]) {
    case "mm":
      return value / 10;
    case "cm":
      return value;
    case "m":
      return value * 100;
    case undefined:
      // Nobody is 170 inches or 1.7 centimetres tall, whatever their country measures in.
      if (person) return value < 3 ? value * 100 : value < 9 ? value * 12 * INCH : value;
      return imperial ? value * INCH : value;
    default:
      return value * INCH;
  }
};

export const writeLength = (
  value: number,
  { imperial, person }: { readonly imperial: boolean; readonly person: boolean },
) => {
  if (!imperial) return cm(value);
  const inches = value / INCH;
  if (!person) return `${Math.round(inches * 10) / 10} in`;
  const whole = Math.round(inches);
  return `${Math.floor(whole / 12)}′${whole % 12}″`;
};
