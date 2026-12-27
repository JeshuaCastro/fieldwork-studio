import {
  StudioScene,
  type StudioDraft,
  type StudioNode,
  type StudioShot,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

// Performance is local creative direction. Only its plain-language instructions go to a model,
// never the fields as unsupported API parameters.
const isScene = Schema.is(StudioScene);
export const sceneOf = (node: StudioNode | undefined) =>
  node?.kind === "video" && isScene(node.fields) ? node.fields : null;

/** A camera chosen for the whole look wins, so a model is never told two. */
export function performanceText(d: StudioScene, framed = false) {
  return [
    d.line.trim() ? `Spoken line, verbatim: “${d.line.trim()}”` : "No spoken line.",
    `Delivery: ${d.delivery}. ${d.pace}. ${d.pause}.`,
    `Eyes: ${d.gaze}. Hands: ${d.hands}.`,
    `${framed ? "" : `Camera: ${d.camera}. `}Focus: ${d.focus}. Sound: ${d.sound}.`,
    "Keep identity, wardrobe, light, packaging and room continuous with the first frame. Leave captions for the edit.",
  ].join("\n");
}

export const selectedScene = (shot: StudioShot) =>
  sceneOf(shot.nodes.find((n) => n.id === shot.outputNodeId));

function cues(draft: StudioDraft) {
  let cursor = 0;
  return draft.shots.flatMap((shot) => {
    const startFrame = cursor;
    cursor += shot.durationFrames;
    const d = selectedScene(shot);
    const text = (d ? d.subtitles && d.line : shot.line) || "";
    return text.trim() ? [{ startFrame, endFrame: cursor, text: text.trim() }] : [];
  });
}

/** A manual caption track wins. Only update an exact match for our previous script. */
export function syncScript(before: StudioDraft, after: StudioDraft) {
  if (before === after || before.captions !== after.captions) return after;
  const old = cues(before);
  const next = cues(after);
  if (!old.length && !next.length) return after;
  const matches = (track: StudioDraft["captions"]) =>
    track.length === before.captions.length &&
    track.every(
      (v, i) =>
        v.text === before.captions[i]?.text &&
        v.startFrame === before.captions[i]?.startFrame &&
        v.endFrame === before.captions[i]?.endFrame,
    );
  return matches(old) && !matches(next) ? { ...after, captions: next } : after;
}
