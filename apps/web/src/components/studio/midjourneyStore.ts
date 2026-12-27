import { create } from "zustand";

/** One thing to ask Midjourney for. A sheet takes several, one after another. */
export interface MidjourneyAsk {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
}

export interface MidjourneyPicture {
  readonly file: File;
  readonly url: string;
  /** The ask that was open when it was downloaded. */
  readonly ask: string;
}

export interface MidjourneyVisit {
  readonly asks: ReadonlyArray<MidjourneyAsk>;
  readonly first?: string | undefined;
  /** Where the pictures go. Without it someone only came to sign in or look around. */
  readonly take?: ((pictures: ReadonlyArray<MidjourneyPicture>) => void) | undefined;
}

/** Downloads stay here until they are used, so closing the page never loses one. */
export const useMidjourneyStore = create<{
  visit: MidjourneyVisit | null;
  pictures: ReadonlyArray<MidjourneyPicture>;
  show: (visit: MidjourneyVisit) => void;
  close: () => void;
  add: (file: File, ask: string) => void;
  remove: (picture: MidjourneyPicture) => void;
  /** Hands over what was downloaded and closes. The files outlive their previews. */
  use: () => void;
}>((set, get) => ({
  visit: null,
  pictures: [],
  show: (visit) => set({ visit }),
  close: () => set({ visit: null }),
  add: (file, ask) =>
    set(({ pictures }) => ({
      pictures: [...pictures, { file, ask, url: URL.createObjectURL(file) }],
    })),
  remove: (picture) => {
    URL.revokeObjectURL(picture.url);
    set(({ pictures }) => ({ pictures: pictures.filter((item) => item !== picture) }));
  },
  use: () => {
    const { visit, pictures } = get();
    if (!visit?.take || pictures.length === 0) return;
    set({ visit: null, pictures: [] });
    visit.take(pictures);
    for (const { url } of pictures) URL.revokeObjectURL(url);
  },
}));
