import type { StudioCharacter } from "@t3tools/contracts";
import { isPerson, midjourneyPrompt, type MidjourneyPart } from "@t3tools/shared/studio/sheet";
import { useGT } from "gt-react";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { ensureLocalApi } from "../../localApi";
import { toastManager } from "../ui/toast";
import { useMidjourneyStore, type MidjourneyVisit } from "./midjourneyStore";

/**
 * Midjourney has no API and forbids other apps from driving it, so a person draws there and the
 * picture comes back. The desktop app opens it inside, a browser in a tab of its own.
 */
export function useMidjourney() {
  const gt = useGT();
  const show = useMidjourneyStore((state) => state.show);
  return async (visit: MidjourneyVisit) => {
    if (window.desktopBridge?.midjourney) return show(visit);
    const ask = visit.asks.find(({ id }) => id === visit.first) ?? visit.asks[0];
    const copied = ask && (await writeTextToClipboard(ask.prompt).catch(() => false));
    if (ask)
      toastManager.add(
        copied
          ? {
              type: "success",
              title: gt`Prompt copied`,
              description: gt`Paste it in Midjourney, then drop the picture you like back here.`,
            }
          : { type: "error", title: gt`Could not copy the prompt` },
      );
    if (copied || !ask)
      await ensureLocalApi().shell.openExternal("https://www.midjourney.com/imagine");
  };
}

/** What to ask for so someone or something is seen from every side. */
export function useSheetAsks() {
  const gt = useGT();
  const parts: ReadonlyArray<{ id: MidjourneyPart; name: string }> = [
    { id: "body", name: gt`Full length` },
    { id: "portraits", name: gt`Portraits` },
    { id: "faces", name: gt`Close-ups` },
  ];
  return (who: Pick<StudioCharacter, "kind" | "description">) =>
    isPerson(who)
      ? parts.map((part) => ({ ...part, prompt: midjourneyPrompt(who, part.id) }))
      : [{ id: "body", name: gt`Sheet`, prompt: midjourneyPrompt(who) }];
}
