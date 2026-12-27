import type { useGT } from "gt-react";
import type { BoardClip, BoardRow } from "./boardClips";

type GT = ReturnType<typeof useGT>;

const listed = (clips: ReadonlyArray<BoardClip>) => {
  const shots = clips.flatMap((clip) => (clip.shot ? [clip.shot.id] : []));
  const files = clips.flatMap((clip) => (clip.path ? [clip.path] : []));
  return { shots: shots.join(", "), files: files.join("\n") };
};
const namesOf = (clips: ReadonlyArray<BoardClip>) =>
  clips.map((clip) => `“${clip.name}”`).join(", ");

/** Asks for ideas to sit beside this one, and for the pictures to go with them. */
export const askForDirections = (gt: GT, text: string, beside: BoardRow | null) =>
  text +
  "\n\n" +
  (beside && beside.clips.length
    ? gt`Add each idea to the Studio board as its own direction beside “${{ name: beside.name }}”, and keep that one as it is. Draw every frame and put it on the board as soon as it is ready.`
    : gt`Add each idea to the Studio board as its own direction. Draw every frame and put it on the board as soon as it is ready.`);

export function askAboutFrames(
  gt: GT,
  text: string,
  row: BoardRow,
  clips: ReadonlyArray<BoardClip>,
) {
  const { shots, files } = listed(clips);
  const about = shots
    ? gt`This is about ${{ names: namesOf(clips) }} in “${{ name: row.name }}” on the Studio board (shots ${{ shots }}). Put the new pictures on those shots.`
    : gt`This is about these files from this chat. Put what you make on the Studio board.` +
      "\n" +
      files;
  return text + "\n\n" + about;
}

export const askToDraw = (gt: GT, row: BoardRow, clips: ReadonlyArray<BoardClip>) =>
  gt`Draw the missing pictures for “${{ name: row.name }}” on the Studio board: ${{ names: namesOf(clips) }} (shots ${{ shots: listed(clips).shots }}). Keep people, places and light the same from frame to frame, and put each picture on its shot as soon as it is ready.`;
