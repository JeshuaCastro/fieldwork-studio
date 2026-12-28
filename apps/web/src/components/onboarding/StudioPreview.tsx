import { useGT } from "gt-react";
import { CheckIcon, MessageCircleIcon, LayoutPanelTopIcon, ScissorsIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { cn } from "../../lib/utils";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import type { CampaignExample } from "./campaignExamples";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import styles from "./onboarding.module.css";

const TURN_MS = 3_200;

type Props = { readonly example: CampaignExample };
function Frames({ example }: { readonly example: CampaignExample }) {
  return (
    <>
      {example.shots.map((src) => (
        <img key={src} src={src} alt="" draggable={false} className={styles.frame} />
      ))}
    </>
  );
}

function ChatView({ example }: Props) {
  return (
    <div className={styles.chat}>
      <p>{example.brief}</p>
      <p>{example.reply}</p>
      <div className="grid grid-cols-3 gap-1.5">
        <Frames example={example} />
      </div>
    </div>
  );
}

function BoardView({ example }: Props) {
  const gt = useGT();
  return (
    <div className="grid h-full content-center gap-4 text-xs">
      <div className="grid gap-1.5">
        <span className="flex items-center gap-1.5 font-medium">
          {gt`Three shots`}
          <span className="inline-flex items-center gap-1 rounded-full bg-white/12 px-2 py-0.5 font-normal">
            <CheckIcon className="size-3" />
            {gt`Picked`}
          </span>
        </span>
        <div className="grid grid-cols-3 gap-1.5">
          <Frames example={example} />
        </div>
      </div>
      <div className="grid gap-1.5">
        <span className="font-medium text-muted-foreground">{gt`Alternate take`}</span>
        <img
          src={example.wide}
          alt=""
          draggable={false}
          className="h-20 w-full rounded-md object-cover opacity-90"
        />
      </div>
    </div>
  );
}

function EditView({ example }: Props) {
  const gt = useGT();
  return (
    <div className="grid h-full content-center gap-3 text-2xs">
      <div className={styles.monitor}>
        {example.shots.map((src) => (
          <img key={src} src={src} alt="" draggable={false} />
        ))}
        <span className="absolute inset-x-0 bottom-3 text-center text-sm font-semibold text-white">
          {example.caption}
        </span>
      </div>
      <div className="relative grid gap-1">
        <div className={styles.timeline}>
          <Frames example={example} />
        </div>
        <span className={cn(styles.lane, "ms-[24%] w-[52%] px-2 py-0.5 text-muted-foreground")}>
          {gt`Caption`}
        </span>
        <span className={cn(styles.lane, "px-2 py-0.5 text-muted-foreground")}>{gt`Music`}</span>
        <span className={styles.playhead} />
      </div>
    </div>
  );
}

/** One small campaign seen in the three places it passes through. An example, not live data. */
export function StudioPreview({ example }: Props) {
  const gt = useGT();
  const still = useMediaQuery("(prefers-reduced-motion: reduce)");
  const [view, show] = useState<"chat" | "board" | "edit">("chat");
  const [touched, touch] = useState(false);
  const next = view === "chat" ? "board" : view === "board" ? "edit" : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer plays the three views once, until someone picks one
  useEffect(() => {
    if (touched || still || next === null) return;
    const timer = window.setTimeout(() => show(next), TURN_MS);
    return () => window.clearTimeout(timer);
  }, [next, still, touched]);
  const caption = {
    chat: gt`Say what you want. Your agent plans the shots.`,
    board: gt`See ideas side by side and keep the best frames.`,
    edit: gt`Cut, caption and export on this computer.`,
  }[view];
  return (
    <div className={styles.preview}>
      <div role="img" aria-label={gt`Example project: ${{ caption }}`} className={styles.window}>
        <div key={view} className={cn(styles.view, "h-full")}>
          {view === "chat" ? (
            <ChatView example={example} />
          ) : view === "board" ? (
            <BoardView example={example} />
          ) : (
            <EditView example={example} />
          )}
        </div>
      </div>
      <ToggleGroup
        aria-label={gt`Preview`}
        value={[view]}
        onValueChange={([picked]) => {
          touch(true);
          if (picked === "chat" || picked === "board" || picked === "edit") show(picked);
        }}
      >
        <Toggle value="chat">
          <MessageCircleIcon />
          {gt`Chat`}
        </Toggle>
        <Toggle value="board">
          <LayoutPanelTopIcon />
          {gt`Board`}
        </Toggle>
        <Toggle value="edit">
          <ScissorsIcon />
          {gt`Edit`}
        </Toggle>
      </ToggleGroup>
      <p className="text-center text-sm text-muted-foreground">{caption}</p>
    </div>
  );
}
