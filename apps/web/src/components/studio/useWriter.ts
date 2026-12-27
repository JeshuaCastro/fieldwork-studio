import type { StudioPromptInput } from "@t3tools/contracts";
import { useLayoutEffect, useRef, useState } from "react";
import type { useWriterModel } from "./WriterModel";
import type { StepProps, useStepPrompt } from "./StepControls";

export type VideoStyle = NonNullable<StudioPromptInput["style"]>;

/** Ignore pending replies after the input changes or the composer unmounts. */
export function useWriteGuard<T>(context: T) {
  const revision = useRef<{ context: T } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Invalidate provider replies when their originating editor unmounts or switches context.
  useLayoutEffect(() => {
    revision.current = { context };
    return () => {
      revision.current = null;
    };
  }, [context]);
  return () => {
    const atStart = revision.current;
    return () => atStart !== null && revision.current === atStart;
  };
}

/** Writes the prompt in place. What somebody typed is what it works from, and never lost. */
export function useWriter(
  { session, shot, step }: StepProps,
  prompt: ReturnType<typeof useStepPrompt>,
  model: ReturnType<typeof useWriterModel>,
  ugc: boolean,
) {
  const [made, setMade] = useState<{
    text: string;
    before: string;
    idea: string;
    style: VideoStyle | null;
    learned: number;
  } | null>(null);
  const [writing, setWriting] = useState(false);
  const [problem, setProblem] = useState<{ text: string; from: string } | null>(null);
  // What went wrong stops mattering once the words or the cast are different.
  const context = JSON.stringify([
    shot.id,
    shot.locked,
    step.id,
    step.references,
    step.source,
    step.startFrame,
    step.endFrame,
    step.modelId,
    step.connectionId,
    step.params,
    ugc,
  ]);
  const from = JSON.stringify([prompt.text, context]);
  const capture = useWriteGuard(from);
  const report = (text: string) => setProblem(text ? { text, from } : null);
  const current = made?.text === prompt.text ? made : null;
  const write = async (style: VideoStyle | null = current?.style ?? null, replacing?: string) => {
    if (writing || shot.locked) return;
    report("");
    setWriting(true);
    const currentRequest = capture();
    try {
      // Another try starts from the person's own words again, not from the last answer.
      const swap = replacing && ugc && step.kind === "video" ? replacing : undefined;
      const idea = replacing ? (swap ? prompt.text : "") : (current?.idea ?? prompt.text);
      const answer = await session.write({
        shotId: shot.id,
        nodeId: step.id,
        idea,
        ugc,
        ...(swap ? { replacing: swap } : {}),
        ...(style ? { style } : {}),
        ...model.input,
      });
      if (!currentRequest()) return false;
      if ("problem" in answer) {
        report(answer.problem);
        return false;
      }
      const saved = await prompt.replace(answer.text);
      if (saved)
        setMade({
          text: answer.text,
          before: prompt.text,
          idea: swap ? answer.text : idea,
          style,
          learned: answer.learned ?? 0,
        });
      return saved;
    } finally {
      setWriting(false);
    }
  };
  return {
    write,
    context,
    capture,
    writing,
    problem: problem?.from === from ? problem.text : "",
    style: current?.style ?? null,
    learned: current?.learned ?? 0,
    /** Puts back what was there before, while the answer is still untouched. */
    undo: current && !writing ? () => void prompt.replace(current.before) : null,
  };
}
