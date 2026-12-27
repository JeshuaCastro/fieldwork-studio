import type { StudioClip } from "@t3tools/contracts";
import { captionArt } from "@t3tools/shared/studio/titles";
import type { EditorProject } from "./editorProjects.ts";

const escapeText = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

/** Static, local media only. Never run editor-supplied code in Studio. */
export function hyperframesProject(
  project: EditorProject,
  originals?: {
    clips: readonly StudioClip[];
    sources: readonly { name: string; still: boolean }[];
    mix: string | null;
  },
) {
  const { width, height, fps } = project.format;
  const seconds = (frames: number) => Number((frames / fps).toFixed(8));
  const duration = seconds(project.duration);
  const clips = project.clips.map((item, i) => {
    const file = originals?.sources[i];
    const clip = originals?.clips[i];
    const src = file ? "Media/" + encodeURIComponent(file.name) : item.file;
    const focus = clip?.crop
      ? ` style="object-fit:cover;object-position:${clip.crop.x * 100}% ${clip.crop.y * 100}%"`
      : "";
    const attrs = `id="shot-${i + 1}" class="clip" data-track-index="0" data-start="${seconds(item.at)}" data-duration="${seconds(item.duration)}" src="${src}"${focus}`;
    return file?.still
      ? `<img ${attrs} alt="">`
      : `<video ${attrs} data-media-start="${seconds(clip?.sourceInFrame ?? item.in)}" muted playsinline></video>`;
  });
  const sound = originals?.mix
    ? [encodeURIComponent(originals.mix)]
    : project.audio.map((item) => item.file);
  const tracks = sound.map(
    (file, i) =>
      `<audio id="sound-${i + 1}" class="clip" data-track-index="${i + 1}" data-start="0" data-duration="${duration}" data-volume="1" src="${file}"></audio>`,
  );
  const titles = project.titles.map(
    (item, i) =>
      `<img id="title-${i + 1}" class="clip" data-track-index="${sound.length + 1}" data-start="${seconds(item.at)}" data-duration="${seconds(item.duration)}" src="${item.file}" alt="${escapeText(item.overlay.text)}">`,
  );
  const lines = project.captions.map((caption, i) => {
    const { lines, fg, bg, y, size } = captionArt(project.format, caption);
    const outlined = !caption.appearance || caption.appearance.style === "outline";
    const style = `top:${y * 100}%;font-size:${size}px;color:${fg};${outlined ? "text-shadow:0 1px 5px #080808,0 0 5px #080808" : "background:" + bg}`;
    return `<div id="line-${i + 1}" class="clip caption" style="${style}" data-track-index="${sound.length + (titles.length ? 2 : 1)}" data-start="${seconds(caption.startFrame)}" data-duration="${seconds(caption.endFrame - caption.startFrame)}">${escapeText(lines.join("\n"))}</div>`;
  });
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Fieldwork</title>
<style>
body {margin:0;background:black}
#fieldwork {position:relative;width:${width}px;height:${height}px;overflow:hidden;background:black}
video,img {position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
${
  lines.length
    ? `@font-face {font-family:"DM Sans";font-weight:700;src:url("Fonts/DMSans-Bold.ttf") format("truetype")}
.caption {position:absolute;z-index:1;left:50%;transform:translate(-50%,-50%);font:bold 1em/1.16 "DM Sans",sans-serif;width:max-content;max-width:80%;border-radius:.22em;padding:.275em .49em;white-space:pre-wrap;overflow-wrap:anywhere;text-align:center}`
    : ""
}
</style></head>
<body>
<div id="fieldwork" data-composition-id="fieldwork" data-no-timeline data-start="0" data-duration="${duration}" data-width="${width}" data-height="${height}">
${[...clips, ...tracks, ...titles, ...lines].join("\n")}
</div>
</body></html>
`;
}
