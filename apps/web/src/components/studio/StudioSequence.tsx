import type { StudioCampaignView, StudioShot } from "@t3tools/contracts";
import { outputOf } from "@t3tools/shared/studio/graph";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { cn } from "../../lib/utils";

import { shotReady } from "./shotPath";
import { Poster } from "./StudioMedia";
import type { Session } from "./useStudio";

const wordsOf = (shot: StudioShot) => {
  const output = shot.nodes.find((n) => n.id === shot.outputNodeId);
  return output?.prompt.trim() || shot.nodes.map((n) => n.prompt.trim()).find((text) => text) || "";
};

/** Nothing has been made or asked for yet, so what is written is all there is to look at. */
export const onlyPlanned = (c: StudioCampaignView) =>
  c.draft.shots.length > 1 &&
  !c.takes.length &&
  !c.runs.length &&
  !c.draft.rounds?.length &&
  !c.draft.shots.some((shot) => shotReady(c, shot)) &&
  c.draft.shots.some((shot) => wordsOf(shot));

interface SequenceProps {
  session: Session;
  shot: StudioShot;
  choose: (shotId: string) => void;
}

/** The shots in the order they play, each with its chosen take once it has one. */
export function Sequence({ session, shot, choose }: SequenceProps) {
  const gt = useGT();
  const { campaign: c, environmentId } = session;
  return (
    <ol aria-label={gt`Shots`} className="flex min-w-0 gap-1 overflow-x-auto">
      {c.draft.shots.map((item, index) => {
        const output = item.outputNodeId ? outputOf(item, item.outputNodeId, c) : null;
        const current = item.id === shot.id;
        return (
          <li key={item.id} className="shrink-0">
            <button
              type="button"
              aria-pressed={current}
              data-shot={item.id}
              onClick={() => choose(item.id)}
              className={cn(
                "flex max-w-52 cursor-pointer items-center gap-2 rounded-lg p-1 pe-2.5 text-start text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                current ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60",
              )}
            >
              <span className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-md bg-muted font-medium tabular-nums">
                {output?.ok ? (
                  <Poster environmentId={environmentId} assetId={output.assetId} />
                ) : (
                  index + 1
                )}
              </span>
              <span className="truncate font-medium" dir="auto">
                {item.name}
              </span>
              {output?.ok ? (
                <CheckIcon role="img" aria-label={gt`Ready`} className="size-3.5 shrink-0" />
              ) : null}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** The whole video as it is written, before any of it exists. */
export function ShotPlan({ session, shot, choose }: SequenceProps) {
  const gt = useGT();
  const { campaign: c } = session;
  return (
    <ol
      aria-label={gt`Shots`}
      className="grid w-full gap-1 rounded-2xl border bg-card/90 p-1.5 shadow-sm"
    >
      {c.draft.shots.map((item, index) => {
        const current = item.id === shot.id;
        const prompt = wordsOf(item);
        const usePrompt = !!item.name && prompt.startsWith(item.name);
        return (
          <li key={item.id}>
            <button
              type="button"
              aria-pressed={current}
              data-shot={item.id}
              onClick={() => choose(item.id)}
              className="group grid w-full cursor-pointer grid-cols-[1.75rem_minmax(0,1fr)] items-center gap-x-3 rounded-xl px-3 py-3 text-start outline-none motion-safe:transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-pressed:bg-accent"
            >
              <span className="grid size-7 place-items-center rounded-lg border bg-card text-sm font-medium text-muted-foreground tabular-nums motion-safe:transition-colors group-aria-pressed:bg-foreground group-aria-pressed:text-background">
                {index + 1}
              </span>
              <span className="grid min-w-0 gap-1">
                <span
                  className="line-clamp-3 text-base font-medium leading-snug break-words"
                  dir="auto"
                >
                  {usePrompt ? prompt : item.name}
                </span>
                {!usePrompt ? (
                  <span
                    className="line-clamp-2 text-sm leading-relaxed text-muted-foreground"
                    dir="auto"
                  >
                    {prompt || gt`Nothing written yet`}
                  </span>
                ) : null}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** What the brand asked to keep in mind. It is a reminder: a written prompt goes out as it reads. */
export function BriefContext({ campaign: c }: { campaign: StudioCampaignView }) {
  const gt = useGT();
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the brand record.
  const { profile } = c.client;
  const audience = c.draft.audience.trim() || profile?.audience?.trim();
  const limits = profile?.guardrails?.trim();
  if (!audience && !limits) return null;
  return (
    <dl className="grid w-full grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-start text-sm">
      {audience ? (
        <>
          <dt className="text-muted-foreground">{gt`Audience`}</dt>
          <dd className="break-words">{audience}</dd>
        </>
      ) : null}
      {limits ? (
        <>
          <dt className="text-muted-foreground">{gt`Check before posting`}</dt>
          <dd className="break-words">{limits}</dd>
        </>
      ) : null}
    </dl>
  );
}
