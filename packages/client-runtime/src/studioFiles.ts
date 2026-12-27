import type { StudioFileChoice, StudioFileService } from "@t3tools/contracts";

export const serviceNames = {
  commons: "Wikimedia Commons",
  printful: "Printful",
  drive: "Google Drive",
  dropbox: "Dropbox",
  pexels: "Pexels",
  pixabay: "Pixabay",
} satisfies Record<StudioFileService, string>;
export const shortServiceNames = { ...serviceNames, commons: "Commons", drive: "Drive" };
export const stockServices = ["commons", "pexels", "pixabay"] as const;
export const cloudServices = ["drive", "dropbox"] as const;
export const linkedServices = ["drive", "dropbox", "printful", "pexels", "pixabay"] as const;
export type LinkedService = (typeof linkedServices)[number];

export function importOptions(
  files: readonly StudioFileChoice[],
  timeline?: { length: number; hasSoundtrack: boolean },
) {
  const bytes = files.reduce((sum, f) => sum + (f.bytes ?? 0), 0);
  const edit = files.some((f) => f.kind === "edit");
  const audio = files.filter((f) => f.kind === "audio").length;
  return {
    bytes,
    edit,
    tooLarge: bytes > 2 * 1024 ** 3,
    completeSize: files.every((f) => !!f.bytes),
    replaceAudio: audio > 0 && !!timeline?.hasSoundtrack,
    canAppend:
      !edit && timeline !== undefined && audio < 2 && timeline.length + files.length - audio <= 100,
  };
}
export function selectFile(picks: readonly StudioFileChoice[], file: StudioFileChoice) {
  if (picks.some((p) => p.pick === file.pick)) return picks.filter((p) => p.pick !== file.pick);
  if (
    picks.length >= 12 ||
    file.kind === "folder" ||
    (file.kind === "edit" && picks.length > 0) ||
    picks.some((p) => p.kind === "edit")
  )
    return picks;
  return [...picks, file];
}
