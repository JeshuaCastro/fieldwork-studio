import type { StudioCaption, StudioMotionStyle } from "@t3tools/contracts";
import { captionArt } from "@t3tools/shared/studio/titles";
import type { EditorProject } from "./editorProjects.ts";

const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/** The project format needs explicit line breaks. Keep the verbatim SRT alongside it. */
function title(cue: StudioCaption, width: number, height: number) {
  const graphic = captionArt({ width, height }, cue);
  const { lines, fg, bg, y } = graphic;
  const content = lines.join("\n");
  const size = Math.max(6, Math.round(graphic.size * 0.89));
  const w = Math.min(width, Math.max(16, even(graphic.w + size * 0.6)));
  const h = Math.max(16, even(size * (lines.length * 1.32 + 0.6)));
  if (
    !content ||
    lines.length > 16 ||
    h > height ||
    new TextEncoder().encode(content).length > 2048 ||
    /[\p{Cc}]/u.test(content.replaceAll("\n", ""))
  )
    return null;
  const left = Math.max(0, Math.round((width - w) / 4) * 2);
  const top = Math.min(height - h, Math.max(0, Math.round((height * y - h / 2) / 2) * 2));
  return { text: content, rect: [left, top, w, h], size, fg, bg };
}

/** Bloodshot v0.1.1. Only data and relative references to our own conform files. */
export function bloodshotProject(project: EditorProject, style?: StudioMotionStyle) {
  const {
    format: { width, height, fps },
  } = project;
  const media: Record<string, string | object> = {};
  const markers: Record<string, number> = {};
  const clips: object[] = [];
  for (const [i, item] of project.clips.entries()) {
    const id = "shot" + (i + 1);
    const src = "plate" + (i + 1);
    media[src] = item.file;
    markers[id] = item.at;
    // Keyframes are relative to the visible edit, independently of extra trim handles.
    // Never animate captions, titles, very short inserts or the clean project.
    const move = style && item.duration >= fps / 2 && item.duration > 1;
    const pull = style === "focus" || (style !== "product" && i % 2 === 1);
    const zoom = style === "focus" ? 1.075 : style === "product" ? 1.05 : 1.04;
    const scale = [
      { at: 0, value: pull ? zoom : 1, ease: "smooth" },
      { at: item.duration - 1, value: pull ? 1 : zoom },
    ];
    const effects: object[] = [];
    if (style === "editorial" || style === "mono") {
      const mono = style === "mono";
      effects.push(
        { type: "grade", contrast: mono ? 1.1 : 1.045, saturation: mono ? 0 : 0.97 },
        {
          type: "film_grain",
          amount: mono ? 0.34 : 0.24,
          size: 1.1,
          seed: i + 1,
          ...(mono ? { chroma: 0 } : {}),
        },
      );
    }
    if (move && style === "focus" && item.duration >= fps) {
      effects.push({
        type: "blur",
        radius: [
          {
            at: 0,
            value: Math.max(2, Math.round(Math.min(width, height) * 0.012)),
            ease: "smooth",
          },
          { at: Math.max(1, Math.round(fps * 0.23)), value: 0 },
        ],
      });
    }
    clips.push({
      id,
      track: 0,
      src,
      at: item.at,
      in: item.in,
      duration: item.duration,
      audio: false,
      ...(move ? { transform: { scale_x: scale, scale_y: scale } } : {}),
      ...(effects.length ? { effects } : {}),
    });
  }
  for (const [i, item] of project.audio.entries()) {
    const src = "sound" + (i + 1);
    media[src] = item.file;
    clips.push({
      id: "stem" + (i + 1),
      track: i + 1,
      src,
      at: item.at,
      in: item.in,
      duration: item.duration,
      video: false,
    });
  }
  const titleTrack = project.audio.length + 1;
  for (const [index, item] of project.titles.entries()) {
    const src = "art" + (index + 1);
    media[src] = item.file;
    clips.push({
      id: "label" + (index + 1),
      track: titleTrack,
      src,
      at: item.at,
      in: 0,
      duration: item.duration,
      audio: false,
    });
  }
  const track = titleTrack + (project.titles.length ? 1 : 0);
  let skipped = 0;
  for (const [i, cue] of project.captions.entries()) {
    const overlay = title(cue, width, height);
    if (!overlay) {
      skipped++;
      continue;
    }
    const src = "line" + (i + 1);
    media[src] = {
      type: "text",
      text: overlay.text,
      size: overlay.size,
      color: overlay.fg,
      weight: "bold",
      align: "center",
      valign: "center",
    };
    const matte = "mat" + (i + 1);
    media[matte] = {
      type: "solid",
      color: overlay.bg,
      alpha: 0.86,
      radius: Math.round(overlay.size / 5),
    };
    const range = {
      at: cue.startFrame,
      in: 0,
      duration: cue.endFrame - cue.startFrame,
      rect: overlay.rect,
      audio: false,
    };
    clips.push(
      { id: "shade" + (i + 1), track, src: matte, ...range },
      { id: "caption" + (i + 1), track: track + 1, src, ...range },
    );
  }
  return {
    skipped,
    body: JSON.stringify(
      { version: 1, rate: String(fps), size: [width, height], media, markers, clips },
      null,
      2,
    ),
  };
}
