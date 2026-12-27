import { useGT } from "gt-react";

/** What a view of a sheet is called. Saved roles are English, and people may write their own. */
export function useViewNames() {
  const gt = useGT();
  const names: Readonly<Record<string, string>> = {
    Front: gt`Front`,
    "Three-quarter": gt`Three-quarter`,
    Side: gt`Side`,
    Back: gt`Back`,
    "Full body": gt`Full body`,
    Face: gt`Face`,
    "Face turned": gt`Face, turned`,
    "Face side": gt`Face, side`,
    Texture: gt`Texture`,
    Smiling: gt`Smiling`,
    Hands: gt`Hands`,
    Top: gt`Top`,
    Detail: gt`Detail`,
    Open: gt`Open`,
    "In hand": gt`In hand`,
    Wide: gt`Wide`,
    Reverse: gt`Opposite side`,
    Evening: gt`Evening`,
    Outfit: gt`Outfit`,
    Setting: gt`Setting`,
    Packaging: gt`Packaging`,
    "In use": gt`In use`,
  };
  return (role: string) => names[role] ?? (role && role !== "Reference" ? role : gt`Picture`);
}
