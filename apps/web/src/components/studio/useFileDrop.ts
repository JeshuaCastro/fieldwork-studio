import { useState, type DragEvent } from "react";

const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/** Takes files dropped on one element, and keeps them from the chat behind it. */
export function useFileDrop(onFiles: (files: ReadonlyArray<File>) => void) {
  const [over, setOver] = useState(false);
  const claim = (event: DragEvent, next: boolean) => {
    if (!hasFiles(event)) return false;
    event.preventDefault();
    event.stopPropagation();
    setOver(next);
    return true;
  };
  return {
    over,
    handlers: {
      onDragEnter: (event: DragEvent) => void claim(event, true),
      onDragOver: (event: DragEvent) => {
        if (claim(event, true)) event.dataTransfer.dropEffect = "copy";
      },
      onDragLeave: (event: DragEvent<Element>) => {
        const { relatedTarget, currentTarget } = event;
        claim(event, relatedTarget !== null && currentTarget.contains(relatedTarget as Node));
      },
      onDrop: (event: DragEvent) => {
        if (!claim(event, false)) return;
        const files = [...event.dataTransfer.files];
        if (files.length > 0) onFiles(files);
      },
    },
  };
}
