import { paceSelections, wholeClip } from "@t3tools/shared/studio/timeline";
import { totalFrames } from "@t3tools/shared/studio/versions";
import { timecode } from "@t3tools/shared/studio/interchange";
import { useGT } from "gt-react";
import { CheckIcon, ListVideoIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Choice } from "./Choice";
import type { CutEditor } from "./useCutEditor";
import { useWriterModel, WriterModel } from "./WriterModel";

export function CutAssistant({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const { session, timeline, fps, length, locked, issue } = edit;
  const writer = useWriterModel(session.environmentId);
  const [consent, allow] = useState<{ model: string; timeline: typeof timeline } | null>(null);
  const model = JSON.stringify([writer.selection.instanceId, writer.selection.model]);
  const includeFrames = consent?.model === model && consent.timeline === timeline;
  const { direction, direct } = edit;
  const { goal, time, idea, pacing, keepOrder } = direction;
  const standard = Math.max(1, Math.min(15, Math.ceil(length / fps)));
  const seconds = time ? Number(time) : standard;
  const valid = seconds >= 1 && seconds <= 600 && Number.isInteger(seconds);
  const fitAll = () => {
    const selection = paceSelections(timeline, timeline.clips.map(wholeClip), seconds, pacing);
    if (!selection)
      return edit.inform(gt`Allow more time for speech, captions and untrimmed clips.`);
    edit.propose(
      edit.select(selection),
      gt`Kept every shot in order and preserved voiceovers and captioned sections. No model was used.`,
    );
  };
  const suggest = async () => {
    if (locked || !valid || !length || issue) return;
    const current = edit.capture();
    edit.play(false);
    edit.inform("");
    edit.working(includeFrames ? gt`Preparing stills and planning a cut…` : gt`Planning a cut…`);
    try {
      const result = await session.write({
        timeline,
        goal,
        idea,
        seconds,
        pacing,
        keepOrder,
        includeFrames,
        modelSelection: writer.selection,
      });
      if (!current()) return;
      if ("problem" in result) return edit.inform(result.problem);
      if (!result.selection) return edit.inform(gt`The model did not return any usable edits.`);
      const detail = result.learned
        ? gt`Considered results from ${{ count: result.learned }} posts.`
        : "";
      const next = edit.select(result.selection);
      const opener = next.clips[0]?.name ?? "";
      edit.propose(
        next,
        [
          gt`Opens with “${{ opener }}”. Check the sequence and the speaker’s meaning before keeping the cut.`,
          detail,
        ]
          .filter(Boolean)
          .join(" "),
      );
    } finally {
      if (current()) edit.working("");
    }
  };
  return (
    <fieldset disabled={locked} className="grid min-w-0 gap-3">
      <div className="flex min-w-0 items-center justify-between gap-1">
        <span className="text-muted-foreground">{gt`Goal`}</span>
        <Choice
          label={gt`Editing goal`}
          value={goal}
          options={[
            { id: "demo", name: gt`Product demo` },
            { id: "creator", name: gt`Creator story` },
            { id: "ad", name: gt`Direct response` },
            { id: "story", name: gt`Visual story` },
          ]}
          onChange={(goal) => direct({ ...direction, goal })}
        />
      </div>
      <label className="flex items-center justify-between gap-3 text-muted-foreground">
        {gt`Max seconds`}
        <span className="w-20">
          <Input
            size="sm"
            aria-label={gt`Max seconds`}
            font="mono"
            type="number"
            min={1}
            max={600}
            step={1}
            placeholder={String(standard)}
            value={time}
            onChange={(e) => direct({ ...direction, time: e.target.value })}
          />
        </span>
      </label>
      <div className="flex min-w-0 items-center justify-between gap-1">
        <span className="text-muted-foreground">{gt`Pacing`}</span>
        <Choice
          label={gt`Pacing`}
          value={pacing}
          options={[
            { id: "even", name: gt`Even timing` },
            { id: "hook", name: gt`Quick opening` },
            { id: "whole", name: gt`Whole shots` },
          ]}
          onChange={(pacing) => direct({ ...direction, pacing })}
        />
      </div>
      <label className="flex items-center gap-2">
        <Checkbox
          checked={keepOrder}
          onCheckedChange={(keepOrder) => direct({ ...direction, keepOrder })}
        />
        {gt`Keep timeline order`}
      </label>
      <Textarea
        maxLength={2000}
        aria-label={gt`Editing direction`}
        className="min-h-28"
        value={idea}
        onChange={(e) => direct({ ...direction, idea: e.target.value })}
        placeholder={
          goal === "demo"
            ? gt`Open with the bag in use, show what fits, then hold on the buckle.`
            : goal === "creator"
              ? gt`Start with the strongest complete thought. Keep the speaker’s caveats.`
              : goal === "ad"
                ? gt`Show the result first. Keep the offer and its terms together.`
                : gt`Start on a detail, reveal the setting, then return to the detail.`
        }
      />
      {timeline.clips.length > 12 ? (
        <span className="text-2xs text-muted-foreground">{gt`Visual suggestions are available for up to 12 clips.`}</span>
      ) : (
        <label className="flex items-start gap-2 leading-relaxed">
          <Checkbox
            disabled={locked || !length}
            checked={includeFrames}
            onCheckedChange={(checked) => allow(checked ? { model, timeline } : null)}
          />
          {gt`Send one still per clip to this model`}
        </label>
      )}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
        <WriterModel writer={writer} disabled={locked} />
        <Button
          variant="send"
          size="sm"
          disabled={!valid || !length || !!issue || locked}
          onClick={() => void suggest()}
        >
          <ListVideoIcon />
          {gt`Suggest cut`}
        </Button>
      </div>
      <p className="text-2xs leading-relaxed text-muted-foreground">
        {gt`The selected model gets your direction, project brief, clip names, notes, timings, titles, captions and relevant post results. Video and audio stay on the Fieldwork host.`}
        {includeFrames
          ? " " +
            gt`It also gets the middle frame of each clip, up to 512 px. Use a model with vision.`
          : null}
      </p>
      {!timeline.captions.length &&
      timeline.clips.some(
        (item) =>
          item.voiceAssetId ||
          session.campaign.assets.some((a) => a.id === item.assetId && a.hasAudio),
      ) ? (
        <Button
          variant="ghost-muted"
          size="xs"
          onClick={() => edit.inspect("captions")}
        >{gt`Add speech context first`}</Button>
      ) : null}
      <Button
        variant="outline"
        size="sm"
        disabled={
          !valid || !!issue || !length || locked || seconds * fps >= length || pacing === "whole"
        }
        onClick={fitAll}
      >{gt`Time all clips locally`}</Button>
    </fieldset>
  );
}

export function CutReview({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const { proposal, timeline, comparing, placed, current, decide, fps } = edit;
  if (!proposal) return null;
  const captionsOnly = proposal.timeline.clips === timeline.clips;
  const seconds = (frames: number) => Number((frames / fps).toFixed(2));
  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-1">
        <h3 className="font-medium">{gt`Review edit`}</h3>
        <span dir="ltr" className="font-mono text-2xs text-muted-foreground">
          {captionsOnly ? (
            gt`${{ before: timeline.captions.length }} → ${{ after: proposal.timeline.captions.length }} captions`
          ) : (
            <>
              {seconds(totalFrames(timeline.clips))}s →{" "}
              {seconds(totalFrames(proposal.timeline.clips))}s
            </>
          )}
        </span>
      </div>
      <p className="text-pretty leading-relaxed break-words text-muted-foreground" dir="auto">
        {proposal.reason}
      </p>
      <div className="grid grid-cols-2 gap-0.5 rounded-lg bg-muted p-0.5">
        {[true, false].map((original) => (
          <Button
            key={String(original)}
            size="xs"
            variant={comparing === original ? "outline" : "ghost-muted"}
            aria-pressed={comparing === original}
            onClick={() => {
              edit.seek(proposal.preview);
              edit.compare(original);
            }}
          >
            {original ? gt`Original` : gt`Proposed`}
          </Button>
        ))}
      </div>
      <div className="flex flex-wrap justify-between gap-2">
        <Button size="sm" variant="ghost-muted" onClick={() => decide(false)}>{gt`Discard`}</Button>
        <Button size="sm" variant="send" disabled={edit.busy} onClick={() => decide(true)}>
          <CheckIcon />
          {gt`Keep edit`}
        </Button>
      </div>
      <div className="grid gap-0.5 border-t pt-2">
        {captionsOnly
          ? edit.sequence.captions.map((cue) => (
              <button
                key={cue.startFrame}
                type="button"
                className={`grid cursor-pointer gap-0.5 rounded-md px-2 py-1.5 text-start hover:bg-muted ${cue.startFrame <= edit.frame && cue.endFrame > edit.frame ? "bg-muted" : ""}`}
                onClick={() => edit.seek(cue.startFrame)}
              >
                <span className="font-mono text-2xs text-muted-foreground">
                  {timecode(cue.startFrame, fps)}
                </span>
                <span className="text-xs leading-relaxed break-words" dir="auto">
                  {cue.text}
                </span>
              </button>
            ))
          : placed.map((clip, index) => (
              <Button
                key={clip.id}
                variant={current === index ? "outline" : "ghost-muted"}
                size="sm"
                className="justify-start"
                onClick={() => edit.seek(clip.startFrame)}
              >
                <span className="font-mono text-2xs text-muted-foreground">
                  {timecode(clip.startFrame, fps)}
                </span>
                <span className="min-w-0 flex-1 truncate text-start text-xs" dir="auto">
                  {clip.name}
                </span>
                <span className="font-mono text-2xs text-muted-foreground">
                  {seconds(clip.durationFrames)}s
                </span>
              </Button>
            ))}
      </div>
    </div>
  );
}
