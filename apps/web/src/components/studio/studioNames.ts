import type {
  StudioChannel,
  StudioRelease,
  StudioReviewChange,
  StudioSourceKind,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { adNetworks } from "@t3tools/shared/studio/csv";

export const useReleaseStatusNames = (): Record<StudioRelease["status"], string> => {
  const gt = useGT();
  return {
    draft: gt`Draft`,
    approved: gt`Ready`,
    publishing: gt`Uploading`,
    awaiting_confirmation: gt`Ready to post`,
    live: gt`Live`,
    ended: gt`Ended`,
    failed: gt`Not posted`,
  };
};

export const useChannels = (): ReadonlyArray<{ id: StudioChannel; name: string }> => {
  const gt = useGT();
  return [
    { id: "meta_ads", name: "Meta Ads" },
    { id: "tiktok_ads", name: adNetworks.tiktok_ads },
    { id: "google_ads", name: adNetworks.google_ads },
    { id: "instagram", name: "Instagram" },
    { id: "facebook", name: "Facebook" },
    { id: "tiktok", name: "TikTok" },
    { id: "youtube", name: "YouTube" },
    { id: "other", name: gt`Other` },
  ];
};

export const SOURCE_NAMES: Record<StudioSourceKind, string> = {
  meta_ads: "Meta Ads",
  shopify: "Shopify",
};

type Difference = Pick<StudioReviewChange, "field" | "from" | "to">;

/** One difference between two videos, in words. Only text people can read is quoted. */
export const useDifferenceText = () => {
  const gt = useGT();
  const names: Record<string, string> = {
    footage: gt`New footage`,
    voice: gt`New voice`,
    music: gt`New music`,
    template: gt`Template updated`,
    style: gt`New look`,
    "caption timing": gt`Captions moved`,
    "finished file": gt`Edited in another app`,
    length: gt`Length`,
    "in point": gt`Start of the clip`,
    position: gt`Order`,
    size: gt`Size`,
    "frame rate": gt`Frame rate`,
    captions: gt`Captions`,
    caption: gt`Post text`,
    link: gt`Link`,
    offer: gt`Offer`,
  };
  const wordless = new Set([
    "footage",
    "voice",
    "music",
    "template",
    "style",
    "caption timing",
    "finished file",
  ]);
  return ({ field, from, to }: Difference) => {
    if (field === "shot") return to === "Removed" ? gt`Shot removed` : gt`Shot added`;
    const name = names[field] ?? "";
    if (wordless.has(field)) return name;
    const words = [from, to].map((text) => text.trim() || gt`nothing`).join(" → ");
    return name ? `${name}: ${words}` : words;
  };
};
