import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { SceneFrame } from "./SceneDirection";
import { clipsOf } from "@t3tools/shared/studio/versions";
import { currentFinding } from "@t3tools/shared/studio/metrics";
import { useGT } from "gt-react";
import { CheckIcon, CoinsIcon, VideoIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { IconAction } from "./IconAction";
import { useOpenProject } from "./openStudio";
import { RunReview, RunStatus } from "./RunReview";
import { Frame, shapeOf } from "./StudioMedia";
import { NextVersion } from "./StudioResults";
import { animate, chooseTake, takeOptionsOf } from "./StudioTakes";
import { AssetActions } from "./AssetActions";
import { ToolActivity } from "./ToolCards";
import { useStudio, type Session } from "./useStudio";

function Takes({ session }: { session: Session }) {
  const gt = useGT();
  const { campaign: c, busy } = session;
  const take = c.takes.findLast((t) => t.runId !== null);
  const shot = c.draft.shots.find((s) => s.id === take?.shotId);
  const step = shot?.nodes.find((n) => n.id === take?.nodeId);
  if (!take || !shot || !step) return null;
  const props = { session, shot, step };
  const options = takeOptionsOf(props, (number) => gt`Take ${{ number }}`).filter(
    (o) => o.take.id === take.id,
  );
  return (
    <section className="flex flex-wrap gap-3" aria-label={gt`Latest from ${{ name: shot.name }}`}>
      {options.map((option) => {
        const used = step.selected?.assetId === option.id;
        return (
          <div
            key={option.id}
            className="relative max-h-80 min-w-0 max-w-full overflow-hidden rounded-xl bg-black"
            style={{
              ...shapeOf(c, option.asset),
              width: options.length > 1 ? "calc(50% - 0.375rem)" : "20rem",
            }}
          >
            <Frame environmentId={session.environmentId} asset={option.asset} />
            <span className="absolute end-2 top-2 flex gap-1">
              <IconAction
                label={used ? gt`In use` : gt`Use this`}
                variant="media-close"
                pressed={used}
                disabled={busy || shot.locked}
                onClick={() => {
                  if (!used) void chooseTake(props, option);
                }}
              >
                <CheckIcon className={used ? "text-success" : undefined} />
              </IconAction>
              {step.kind === "image" ? (
                <IconAction
                  label={gt`Animate`}
                  variant="media-close"
                  disabled={busy || shot.locked}
                  onClick={() => void animate(props, option)}
                >
                  <VideoIcon />
                </IconAction>
              ) : null}
              <AssetActions session={session} asset={option.asset} variant="media-close" />
            </span>
          </div>
        );
      })}
    </section>
  );
}

function DraftPreview({
  session,
  focusShot,
}: {
  session: Session;
  focusShot: (id: string) => void;
}) {
  const gt = useGT();
  const c = session.campaign;
  const shots = c.draft.shots;
  const shot = shots.find((s) => s.id === c.view.shotId) ?? shots[0];
  if (!shot) return null;
  const clip = clipsOf(c.draft, c).find((x) => x.shotId === shot.id);
  const file = c.assets.find((a) => a.id === clip?.assetId);
  const summary =
    clip?.scene?.direction.line ||
    shot.nodes.find((n) => n.kind === "image")?.prompt ||
    shot.nodes.find((n) => n.kind === "video")?.prompt;
  return (
    <section className="flex flex-wrap items-center gap-5" aria-label={gt`Current shot`}>
      {!file && clip?.scene ? (
        <div className="aspect-[9/16] w-40 overflow-hidden rounded-xl">
          <SceneFrame session={session} shot={shot} />
        </div>
      ) : null}
      {file && (
        <div
          className="max-h-80 max-w-full overflow-hidden rounded-xl bg-black"
          style={{
            ...shapeOf(c, file),
            width:
              file.height && file.width && file.height > file.width ? "11rem" : "min(100%,21rem)",
          }}
        >
          <Frame environmentId={session.environmentId} asset={file} />
        </div>
      )}
      <div className="grid min-w-0 flex-1 basis-44 justify-items-start gap-2">
        <p className="text-xs text-muted-foreground">
          {gt`Shot ${{ number: shots.indexOf(shot) + 1 }} of ${{ total: shots.length }}`} ·{" "}
          {Number((shot.durationFrames / c.draft.format.fps).toFixed(2))}s
        </p>
        <h3 className="max-w-full truncate font-medium" dir="auto">
          {shot.name}
        </h3>
        {summary && (
          <p className="line-clamp-3 max-w-md text-muted-foreground" dir="auto">
            {summary}
          </p>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={() => focusShot(shot.id)}
        >{gt`Open in Studio`}</Button>
      </div>
    </section>
  );
}

/** The campaign's newest result, at the end of the conversation it belongs to. */
export default function StudioFeed({
  showDraft,
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  showDraft: boolean;
}) {
  const gt = useGT();
  const open = useOpenProject(environmentId);
  const { session, error } = useStudio(environmentId, { threadId });
  const [reviewing, setReviewing] = useState<string | null>(null);
  if (!session) return null;
  const { campaign: c } = session;
  const running = c.runs.findLast((r) =>
    ["queued", "submitting", "running", "uncertain"].includes(r.status),
  );
  // A confirmed price above the approved one waits for a new decision.
  const waiting = c.reviews.findLast((r) => r.status === "open" && r.blockers.length === 0);
  const review = c.reviews.find((r) => r.id === reviewing);
  const finding = c.findings.findLast((f) => f.status === "open" && currentFinding(c, f));
  const hasTake = c.takes.some((t) => t.runId !== null);
  const tools = (c.toolCalls?.length ?? 0) + (c.toolProposals?.length ?? 0) > 0;
  const draft = showDraft && !running && !waiting && !finding && !tools && c.draft.shots.length > 0;
  if (!running && !waiting && !finding && !hasTake && !tools && !draft) return null;
  const openShot = (refId: string) => open(c.id, { target: "canvas", refId });
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane grid gap-4 py-4 text-sm">
        {draft ? (
          <DraftPreview session={session} focusShot={openShot} />
        ) : (
          <Takes session={session} />
        )}
        <ToolActivity session={session} results={3} />
        {running ? <RunStatus key={running.id} session={session} item={running} /> : null}
        {waiting && !running ? (
          <div>
            <Button variant="outline" onClick={() => setReviewing(waiting.id)}>
              {gt`Generate`}
              {waiting.quote.type === "estimate" ? (
                <span className="flex items-center gap-1 text-muted-foreground tabular-nums">
                  <CoinsIcon className="size-3.5" />
                  {waiting.quote.credits}
                </span>
              ) : null}
            </Button>
          </div>
        ) : null}
        {finding ? (
          <NextVersion
            key={finding.id}
            session={session}
            finding={finding}
            openMake={openShot}
            alone
          />
        ) : null}
        {error ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            {error}
          </p>
        ) : null}
      </div>
      {review ? (
        <RunReview session={session} review={review} close={() => setReviewing(null)} />
      ) : null}
    </div>
  );
}
