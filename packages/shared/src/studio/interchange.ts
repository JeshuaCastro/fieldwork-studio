import type { StudioCaption } from "@t3tools/contracts";

const pad = (value: number, length = 2) => String(value).padStart(length, "0");

/** Non-drop timecode at a whole frame rate. Studio sequences are always whole-rate. */
export const timecode = (frame: number, fps: number): string => {
  const total = Math.max(0, Math.round(frame));
  const seconds = Math.floor(total / fps);
  return [
    pad(Math.floor(seconds / 3600)),
    pad(Math.floor(seconds / 60) % 60),
    pad(seconds % 60),
    pad(total % fps),
  ].join(":");
};

export const parseTimecode = (value: string, fps: number): number | null => {
  const match = /^(\d{2}):(\d{2}):(\d{2}):(\d{2})$/u.exec(value);
  if (match === null) return null;
  const [hours = 0, minutes = 0, seconds = 0, frames = 0] = match.slice(1).map(Number);
  if (
    !Number.isInteger(fps) ||
    fps <= 0 ||
    hours > 23 ||
    minutes > 59 ||
    seconds > 59 ||
    frames >= fps
  )
    return null;
  return ((hours * 60 + minutes) * 60 + seconds) * fps + frames;
};

export interface InterchangeClip {
  readonly name: string;
  readonly fileName: string;
  /** Eight characters or fewer and unique in the list; editors relink by it. */
  readonly reel: string;
  /** Timecode of the file's first frame. */
  readonly sourceStartFrame: number;
  /** First used frame, counted from the file's first frame. */
  readonly sourceInFrame: number;
  readonly durationFrames: number;
}

/** Cuts-only CMX 3600, one video track, one whole frame rate. Out points are exclusive. */
export const toEdl = (
  title: string,
  clips: ReadonlyArray<InterchangeClip>,
  fps: number,
  recordStartFrame: number,
): string => {
  const lines = [
    `TITLE: ${title.replace(/[^\x20-\x7E]/gu, "").slice(0, 70)}`,
    "FCM: NON-DROP FRAME",
    "",
  ];
  let record = recordStartFrame;
  for (const [index, clip] of clips.entries()) {
    const sourceIn = clip.sourceStartFrame + clip.sourceInFrame;
    lines.push(
      [
        pad(index + 1, 3),
        "  ",
        clip.reel.padEnd(8),
        " V     C        ",
        timecode(sourceIn, fps),
        " ",
        timecode(sourceIn + clip.durationFrames, fps),
        " ",
        timecode(record, fps),
        " ",
        timecode(record + clip.durationFrames, fps),
      ].join(""),
      `* FROM CLIP NAME: ${clip.fileName}`,
      `* COMMENT: ${clip.name.replace(/[^\x20-\x7E]/gu, "")}`,
      "",
    );
    record += clip.durationFrames;
  }
  return lines.join("\r\n");
};

const csvCell = (value: string | number | null) => {
  const raw = value === null ? "" : String(value);
  const text = typeof value === "string" && /^\s*[=+@-]/u.test(raw) ? "'" + raw : raw;
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const toCsv = (
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string | number | null>>,
): string => [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") + "\r\n";

const srtTime = (frame: number, fps: number) => {
  const milliseconds = Math.round((frame * 1000) / fps);
  const seconds = Math.floor(milliseconds / 1000);
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)},${pad(milliseconds % 1000, 3)}`;
};

export const toSrt = (captions: ReadonlyArray<StudioCaption>, fps: number): string =>
  captions
    .toSorted((a, b) => a.startFrame - b.startFrame)
    .map(
      (caption, index) =>
        `${index + 1}\r\n${srtTime(caption.startFrame, fps)} --> ${srtTime(caption.endFrame, fps)}\r\n${caption.text}\r\n`,
    )
    .join("\r\n");

/** Web players parse cue payloads as markup. Keep typed text literal, including arrows,
 * and prevent an empty line inside a caption from ending the cue early. */
export const toWebVtt = (captions: ReadonlyArray<StudioCaption>, fps: number): string => {
  const stamp = (frame: number) => srtTime(frame, fps).replace(",", ".");
  const payload = (text: string) =>
    text
      .trim()
      .replace(/\r\n?/gu, "\n")
      .replace(/\n(?:[ \t]*\n)+/gu, "\n")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;");
  const cues = captions
    .toSorted((a, b) => a.startFrame - b.startFrame)
    .map(
      (caption) =>
        `${stamp(caption.startFrame)} --> ${stamp(caption.endFrame)}\n${payload(caption.text)}\n`,
    );
  return "WEBVTT\n\n" + cues.join("\n");
};

/** A file name every editor and operating system accepts, unique within `used`. */
export const safeFileName = (name: string, extension: string, used: Set<string>): string => {
  const stem =
    name
      .normalize("NFKD")
      .replace(/[^\w.-]+/gu, "_")
      .replace(/^[_.]+|[_.]+$/gu, "")
      .slice(0, 60) || "clip";
  let candidate = `${stem}${extension}`;
  for (let copy = 2; used.has(candidate.toLowerCase()); copy += 1) {
    candidate = `${stem}_${copy}${extension}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
};
