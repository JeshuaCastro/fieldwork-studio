import type { EnvironmentId, ModelSelection, StudioPreset } from "@t3tools/contracts";

export type Draft = {
  mode: "image" | "video" | "agent";
  excluded?: readonly string[];
  look?: StudioPreset["look"];
  split?: boolean;
  settings?: Record<string, NonNullable<StudioPreset["params"]>>;
  frame?: boolean;

  text: string;
  files: readonly File[];
  /** The store product this is about, so the project links to it. */
  product?: { title: string; url: string } | undefined;

  video?: string;
  image?: string;
  campaignId?: string;
  selection?: ModelSelection | undefined;
  workspace?: string;
};

// Keep unfinished work (including local files) in this window when visiting Settings or Today.
export const drafts = new Map<string, Draft>();

export const composerKey = (environmentId: EnvironmentId, companyId: string | null | undefined) =>
  JSON.stringify([environmentId, companyId]);

/** Hands work to the composer after whatever is already written there. */
export function addToComposer(
  environmentId: EnvironmentId,
  companyId: string,
  { files, text, ...work }: Pick<Draft, "mode" | "text" | "files" | "product">,
) {
  const key = composerKey(environmentId, companyId);
  const kept = drafts.get(key);
  drafts.set(key, {
    ...kept,
    ...work,
    campaignId: "",
    text: [kept?.text.trim(), text].filter(Boolean).join("\n\n"),
    files: [...(kept?.files ?? []), ...files].slice(0, 8),
  });
}
