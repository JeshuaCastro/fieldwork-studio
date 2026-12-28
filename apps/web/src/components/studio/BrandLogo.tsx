import type { StudioChannel, StudioProvider, StudioSourceKind } from "@t3tools/contracts";
import { cn } from "../../lib/utils";

const files = import.meta.glob<string>("./logos/*.svg", {
  eager: true,
  query: "?url",
  import: "default",
});

/** Single-color marks take the text color, so they stay readable on a dark theme. */
const PLAIN = new Set([
  "elevenlabs",
  "blackforestlabs",
  "facebook",
  "fuser",
  "ideogram",
  "instagram",
  "krea",
  "lightricks",
  "midjourney",
  "openai",
  "pika",
  "recraft",
  "runway",
  "shopify",
  "tiktok",
  "topaz",
  "xai",
  "youtube",
]);

const MAKERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:soul|cinema(?:tic)? studio|marketing studio|genjutsu|higgsfield)\b/iu, "higgsfield"],
  [/\b(?:seedance|seedream|bytedance|omnihuman)\b/iu, "bytedance"],
  [/\bkling\b/iu, "kling"],
  [/\b(?:nano ?banana|veo|gemini|imagen|google)\b/iu, "google"],
  [/\b(?:gpt|sora|dall|openai)/iu, "openai"],
  [/\b(?:muse|meta)\b/iu, "meta"],
  [/\b(?:happy ?wan|wan|qwen|z[- ]image|alibaba)\b/iu, "alibaba"],
  [/\b(?:minimax|hailuo)\b/iu, "minimax"],
  [/\bflux/iu, "blackforestlabs"],
  [/\b(?:runway|gen[- ]?\d)\b/iu, "runway"],
  [/\b(?:luma|ray|photon)\b/iu, "luma"],
  [/\b(?:grok|xai)\b/iu, "xai"],
  [/\brecraft\b/iu, "recraft"],
  [/\bideogram\b/iu, "ideogram"],
  [/\bpika\b/iu, "pika"],
  [/\bvidu\b/iu, "vidu"],
  [/\b(?:stable|stability)\b/iu, "stability"],
  [/\bkrea\b/iu, "krea"],
  [/\btopaz\b/iu, "topaz"],
  [/\b(?:ltx|lightricks)\b/iu, "lightricks"],
  [/\bhunyuan/iu, "tencent"],
  [/\bpixverse\b/iu, "pixverse"],
  [/\bmidjourney\b/iu, "midjourney"],
];

/** Who makes a model, read from its name because no account states it the same way. */
export const makerOf = (modelName: string) =>
  MAKERS.find(([pattern]) => pattern.test(modelName.replace(/(\D)(\d)/gu, "$1 $2")))?.[1];

type Brand = StudioProvider | StudioChannel | StudioSourceKind | (string & {});

/** A company's own mark beside its name. Renders nothing for one we have no mark for. */
export function BrandLogo({
  brand,
  className,
}: {
  brand: Brand | undefined;
  className?: string | undefined;
}) {
  const name =
    brand === "meta_ads"
      ? "meta"
      : brand === "google_ads"
        ? "google"
        : brand === "tiktok_ads"
          ? "tiktok"
          : brand;
  const url = name === undefined ? undefined : files[`./logos/${name}.svg`];
  if (name === undefined || url === undefined) return null;
  return PLAIN.has(name) ? (
    <span
      aria-hidden
      className={cn("size-4 shrink-0 bg-current", className)}
      style={{ mask: `url("${url}") center / contain no-repeat` }}
    />
  ) : (
    <img alt="" src={url} draggable={false} className={cn("size-4 shrink-0", className)} />
  );
}

/** A provider's mark, or its initial where we have no mark we may use. */
export function ProviderMark({
  provider,
  className,
}: {
  provider: StudioProvider;
  className?: string;
}) {
  return files[`./logos/${provider}.svg`] ? (
    <BrandLogo brand={provider} className={className} />
  ) : (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className={cn("size-4 shrink-0 fill-foreground", className)}
    >
      <rect width="24" height="24" rx="6" />
      <text
        x="12"
        y="17.5"
        textAnchor="middle"
        className="fill-background font-semibold"
        style={{ fontSize: 15 }}
      >
        {provider.charAt(0).toUpperCase()}
      </text>
    </svg>
  );
}
