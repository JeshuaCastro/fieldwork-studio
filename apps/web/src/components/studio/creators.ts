import type { StudioCharacter, StudioSize } from "@t3tools/contracts";
import { useGT } from "gt-react";
import type { NewPersonInput } from "./useStudio";

const files = import.meta.glob<string>("./creators/*/*.webp", {
  eager: true,
  import: "default",
  query: "?url",
});
const VIEWS = [
  ["front", "Front"],
  ["three-quarter", "Three-quarter"],
  ["side", "Side"],
  ["smiling", "Smiling"],
  ["full-body", "Full body"],
  ["back", "Back"],
  ["face", "Face"],
  ["face-turned", "Face turned"],
  ["face-side", "Face side"],
] as const;
type ViewFile = (typeof VIEWS)[number][0];

export interface Creator {
  readonly id: string;
  readonly name: string;
  readonly age: number;
  readonly size: StudioSize;
  /** Goes into prompts, so it stays in English. */
  readonly about: string;
}

/** People who do not exist, drawn with Midjourney, ready to appear in anything. */
export const CREATORS: ReadonlyArray<Creator> = [
  {
    id: "sienna",
    name: "Sienna",
    age: 27,
    size: { height: 175 },
    about:
      "27 year old woman, long softly waved honey brown hair, hazel eyes, sun-kissed skin, light natural makeup, fitted brown t-shirt, cream high-waisted trousers, delicate gold necklace",
  },
  {
    id: "imani",
    name: "Imani",
    age: 29,
    size: { height: 168 },
    about:
      "29 year old woman, warm brown skin, dark curly shoulder-length hair, faint freckles, relaxed oatmeal knit sweater, straight blue jeans",
  },
  {
    id: "marco",
    name: "Marco",
    age: 34,
    size: { height: 180 },
    about:
      "34 year old man, light olive skin, short dark brown hair, trimmed beard, washed navy t-shirt, khaki chinos",
  },
  {
    id: "mei",
    name: "Mei",
    age: 58,
    size: { height: 160 },
    about:
      "58 year old East Asian woman, silver bobbed hair, thin round glasses, sage green linen shirt, dark loose trousers",
  },
];

export const creatorPicture = ({ id }: Creator, view: ViewFile = "front") =>
  files[`./creators/${id}/${view}.webp`] ?? "";

export const readyMade = ({ name, description }: Pick<StudioCharacter, "name" | "description">) =>
  CREATORS.find((creator) => creator.name === name && creator.about === description);

/** Pictures a ready-made person comes with, apart from the ones already there. */
export const creatorViews = (creator: Creator, except: ReadonlyArray<string> = []) =>
  Promise.all(
    VIEWS.filter(([, role]) => !except.includes(role)).map(async ([view, role]) => {
      const response = await fetch(creatorPicture(creator, view));
      return {
        role,
        file: new File([await response.blob()], `${creator.name} ${role}.webp`, {
          type: "image/webp",
        }),
      };
    }),
  );

/** How many pictures {@link creatorViews} would add. */
export const missingViews = (roles: ReadonlyArray<string>) =>
  VIEWS.filter(([, role]) => !roles.includes(role)).length;

/** Their whole sheet, in the shape a new person is saved in. */
export function useCreatorPerson() {
  const gt = useGT();
  return async (
    creator: Creator,
    clientId: string,
    name = creator.name,
  ): Promise<NewPersonInput | null> => {
    const [main, ...others] = await creatorViews(creator);
    if (!main) return null;
    return {
      clientId,
      name,
      kind: "character",
      description: creator.about,
      picture: main.file,
      role: main.role,
      views: others,
      size: creator.size,
      note: gt`Ready-made in Fieldwork, drawn with Midjourney. Not a real person.`,
    };
  };
}
