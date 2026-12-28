import { useGT } from "gt-react";
import run from "./campaigns/s-run1.webp";
import face from "./campaigns/s-face.webp";
import zip from "./campaigns/s-zip.webp";
import shoe from "./campaigns/s-shoe.webp";
import wide from "./campaigns/run-0.webp";
import sprint from "./campaigns/run-3.webp";
import stride from "./campaigns/s-sprint.webp";
import billboard from "./campaigns/salt-billboard.webp";
import can from "./campaigns/f-apricot-can.webp";
import pour from "./campaigns/f-apricot-pour.webp";
import peach from "./campaigns/f-peach-can.webp";
import juice from "./campaigns/f-peach-pour.webp";
import cream from "./campaigns/f-cream-can.webp";
import ice from "./campaigns/f-cream-pour.webp";
import mirror from "./campaigns/rotation-mirror.webp";
import flat from "./campaigns/rotation-flat.webp";
import cab from "./campaigns/rotation-cab.webp";
import store from "./campaigns/rotation-store.webp";
import bag from "./campaigns/hero-bag.webp";
import creator from "./campaigns/creator-first.webp";
import matcha from "./campaigns/r-matcha.webp";
import cheers from "./campaigns/r-cheers.webp";
import compact from "./campaigns/r-compact.webp";
import bloom from "./campaigns/bloom-1.webp";
import leap from "./campaigns/leap-1.webp";
import wave from "./campaigns/tide-1.webp";
import coast from "../studio/photos/coast.webp";
import dive from "../studio/photos/dive.webp";
import camera from "../studio/photos/camera.webp";
import set from "../studio/photos/set.webp";

export const inspiration = [face, can, leap, coast, mirror, wave, bloom, bag];
export const production = [camera, coast, wide, set, creator, compact, bag, leap];
export const location = [dive, mirror, run, leap, coast, ice, bloom, wave];

export function useCampaignExamples() {
  const gt = useGT();
  return [
    {
      brand: "Salt Run",
      welcome: inspiration,
      brief: gt`Launch Salt Run, our rain jacket.`,
      reply: gt`Start on the zipper, follow the runner, then cut to the splash.`,
      caption: gt`Go anyway.`,
      shots: [zip, run, shoe],
      wide,
      wall: [stride, shoe, wide, billboard, face, zip, sprint, run],
    },
    {
      brand: "Fuzz",
      welcome: null,
      brief: gt`Give Fuzz a summer campaign.`,
      reply: gt`Open on the pool, bring in the can, then pour over ice.`,
      caption: gt`Drink the sun.`,
      shots: [dive, can, pour],
      wide: juice,
      wall: [can, juice, ice, dive, peach, pour, coast, cream],
    },
    {
      brand: "In Rotation",
      welcome: null,
      brief: gt`Make a Reel for The Eye Set.`,
      reply: gt`Follow a night out from the mirror to the cab to the first toast.`,
      caption: gt`In Rotation`,
      shots: [mirror, cab, cheers],
      wide: bag,
      wall: [creator, flat, bag, cab, mirror, compact, store, matcha],
    },
  ] as const;
}
export type CampaignExample = ReturnType<typeof useCampaignExamples>[number];
