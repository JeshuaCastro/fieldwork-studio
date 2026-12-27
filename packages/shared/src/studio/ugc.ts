import type {
  StudioCampaignView,
  StudioEdit,
  StudioModel,
  StudioParams,
  StudioInput,
  StudioScene,
  StudioShot,
  StudioNode,
  StudioReport,
  StudioWindow,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { parseCsv } from "./csv.ts";
export { sceneOf, selectedScene, performanceText } from "./performance.ts";

export const styles = {
  delivery: [
    "Talking to a friend",
    "Quietly curious",
    "Dry and matter-of-fact",
    "Excited but understated",
    "Initially skeptical",
  ],
  pace: ["Conversational pace", "Slow, leave space", "Short, quick phrases"],
  pause: [
    "Breathe at the turn",
    "Half beat before the reveal",
    "Start mid-thought",
    "One uninterrupted sentence",
  ],
  gaze: [
    "Look down at the product, then back",
    "Hold eye contact",
    "Watch the action",
    "Look just past the lens",
  ],
  hands: [
    "One deliberate action",
    "Keep the label visible",
    "Use both hands",
    "Leave the product where it is",
  ],
  camera: [
    "Handheld at arm’s length",
    "Phone propped at eye level",
    "Over the shoulder",
    "Handheld close-up",
    "Top-down on a stand",
  ],
  focus: [
    "Let focus follow the hands",
    "Lock on the face",
    "Settle on the label",
    "Keep the whole action sharp",
  ],
  sound: [
    "Room tone and close speech",
    "Keep small handling noises",
    "Outside ambience",
    "Quiet room, clean speech",
    "Silent plate for voice-over",
  ],
};
export const beats = ["Opening", "Demonstration", "Reaction", "Close"] as const;
export const baseDirection = () => ({
  delivery: styles.delivery[0]!,
  pace: styles.pace[0]!,
  pause: styles.pause[0]!,
  gaze: styles.gaze[0]!,
  hands: styles.hands[0]!,
  camera: styles.camera[0]!,
  focus: styles.focus[0]!,
  sound: styles.sound[0]!,
  location: "",
});
export type Performance = ReturnType<typeof baseDirection>;
export const roles = ["Product", "Model", "Background"] as const;
export type Role = (typeof roles)[number];
export type Photo = Exclude<StudioInput, { type: "follow" }>;
export type ScenePlan = {
  beat: StudioScene["beat"];
  title: string;
  brief: string;
  seconds: number;
  photos: Record<Role, Photo>;
  directions: Performance;
  lines: readonly string[];
  subtitles: boolean;
  image?: StudioModel | undefined;
  video?: StudioModel | undefined;
  videoParams?: StudioParams | undefined;
};

export function scenePhoto(shot: StudioShot | undefined, role: Role) {
  const input = shot?.nodes.find((n) => n.kind === "reference" && n.name === role)?.source;
  return input && input.type !== "follow" ? input : null;
}

export function activateHook(shot: StudioShot, node: StudioNode): StudioEdit {
  return { type: "shot.update", shotId: shot.id, patch: { outputNodeId: node.id } };
}
export const scriptLength = (line: string) => (line.trim() ? line.trim().split(/\s+/u).length : 0);
export function sceneRows(
  c: Pick<StudioCampaignView, "versions" | "releases">,
  report: StudioReport,
) {
  return report.rows.flatMap((row) => {
    const release = c.releases.find((r) => r.id === row.releaseId);
    const version = c.versions.find((v) => v.id === release?.versionId);
    if (!version || version.shotMapping === "unverified" || !release) return [];
    return version.clips.flatMap((clip, index) =>
      clip.scene ? [{ row, clip, scene: clip.scene, index, release, version }] : [],
    );
  });
}

/** Exact samples only. Missing boundaries stay unknown, even when a neighbouring point exists. */
export function parseRetention(text: string, window: StudioWindow, duration: number) {
  const day = (date: string) =>
    /^\d{4}-\d\d-\d\d$/u.test(date) &&
    Number.isFinite(Date.parse(date)) &&
    DateTime.formatIsoDateUtc(DateTime.makeUnsafe(Date.parse(date))) === date;
  if (!day(window.from) || !day(window.to) || window.from > window.to || window.match)
    return "Use a calendar date range for a retention report.";
  if (text.length > 64000) return "Use a report smaller than 64 KB.";
  const [head, ...rows] = parseCsv(text);
  if (
    head?.map((v) => v.trim().toLowerCase()).join(",") !== "second,percent" ||
    rows.length < 2 ||
    rows.length > 1201
  )
    return "Include second,percent and 2–1201 samples.";
  const points: Array<{ second: number; percent: number }> = [];
  for (const row of rows) {
    const [at, value] = row.map((v) => v.trim());
    const second = Number(at),
      percent = Number(value);
    if (
      row.length !== 2 ||
      !row.every((v) => /^\d+(?:\.\d+)?$/u.test(v.trim())) ||
      second < 0 ||
      second > duration ||
      percent < 0 ||
      percent > 100 ||
      second <= (points.at(-1)?.second ?? -1)
    )
      return (
        "Check row " +
        (points.length + 2) +
        ". Use increasing seconds inside the cut and percentages from 0 to 100."
      );
    points.push({ second, percent });
  }
  return points;
}
export function retained(
  points: readonly { second: number; percent: number }[],
  frame: number,
  fps: number,
) {
  return points.find((point) => Math.abs(point.second * fps - frame) < 0.0001)?.percent ?? null;
}
