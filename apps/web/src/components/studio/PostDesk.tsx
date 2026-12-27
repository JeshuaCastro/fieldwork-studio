import type { EnvironmentId, StudioVersion } from "@t3tools/contracts";
import { fileIdOf, isReplaced } from "@t3tools/shared/studio/clientReview";
import { unclearedFiles } from "@t3tools/shared/studio/rights";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, CheckIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Dialog, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { useOpenProject } from "./openStudio";
import { ClearRights, PostForm, PostRow } from "./PostVideo";
import { Activity, StudioLoading } from "./StudioLoading";
import { Frame, PictureButton, shapeOf } from "./StudioMedia";
import { useStudio, type Session } from "./useStudio";

/** Finished videos nobody has posted yet, newest last. */
const waitingIn = ({ campaign: c }: Session) =>
  c.versions.filter(
    (v) =>
      (v.masterAssetId ?? v.renderAssetId) !== null &&
      !isReplaced(v, c.versions) &&
      !c.releases.some((r) => r.versionId === v.id),
  );

/** One finished video or post, watched and decided on in place. */
export function PostDesk({
  session,
  refId,
  done,
}: {
  session: Session;
  /** The video or post someone came for. */
  refId: string | null;
  done?: (() => void) | undefined;
}) {
  const gt = useGT();
  const { campaign: c, run, busy, environmentId } = session;
  const open = useOpenProject(environmentId);
  /** The video just posted from here, so its upload or missing link stays in view. */
  const [sent, send] = useState<string | null>(null);
  const release = sent
    ? c.releases.findLast((r) => r.versionId === sent)
    : c.releases.find((r) => r.id === refId);
  const others = waitingIn(session);
  const waiting = release ? [] : others;
  const [chosen, choose] = useState(refId);
  const [posting, post] = useState(false);
  const [now] = useState(() => Date.now());
  // Once posted, the next one waiting takes its place.
  const version: StudioVersion | undefined = release
    ? c.versions.find((v) => v.id === release.versionId)
    : (waiting.find((v) => v.id === chosen) ??
      waiting.find((v) => v.approval === "none") ??
      waiting[0]);
  if (sent && !release) return <Activity />;
  if (!version)
    return (
      <p className="flex items-center gap-2 p-6 text-sm">
        <CheckIcon className="size-4" />
        {gt`Every video here is posted or scheduled.`}
      </p>
    );
  const file = c.assets.find((a) => a.id === fileIdOf(version));
  const uncleared = file ? unclearedFiles(file, c.assets, now) : [];
  const approved = version.approval === "approved";
  return (
    <div className="grid min-w-0 gap-5 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:items-start">
      <div
        className="mx-auto h-80 max-w-full overflow-hidden rounded-2xl bg-black sm:h-96"
        style={shapeOf(c, file)}
      >
        <Frame environmentId={environmentId} asset={file} />
      </div>
      <div className="grid min-w-0 content-start gap-4">
        <div className="grid justify-items-start gap-0.5 pe-6">
          <h3 className="max-w-full truncate text-xl font-semibold tracking-tight" dir="auto">
            {release?.name ?? version.name}
          </h3>
          <button
            type="button"
            className="flex max-w-full cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground"
            onClick={() => open(c.id, { target: "release", refId: release?.id ?? version.id })}
          >
            <span className="truncate" dir="auto">
              {c.draft.name}
            </span>
            <ArrowUpRightIcon className="size-3.5 shrink-0" />
          </button>
        </div>
        {waiting.length > 1 && !posting ? (
          <div
            className="flex gap-1.5 overflow-x-auto"
            role="group"
            aria-label={gt`Videos waiting`}
          >
            {waiting.slice(-10).map((v) => (
              <PictureButton
                key={v.id}
                label={v.name}
                picked={v === version}
                onClick={() => choose(v.id)}
                className="aspect-[9/16] w-11 shrink-0"
              >
                <Frame
                  environmentId={environmentId}
                  asset={c.assets.find((a) => a.id === fileIdOf(v))}
                  thumbnail
                />
              </PictureButton>
            ))}
          </div>
        ) : null}
        {release ? (
          <>
            <PostRow session={session} item={release} />
            {sent ? (
              <div className="flex gap-2">
                {others.length ? (
                  <Button variant="outline" onClick={() => send(null)}>{gt`Next video`}</Button>
                ) : null}
                {done ? <Button variant="ghost" onClick={done}>{gt`Done`}</Button> : null}
              </div>
            ) : null}
          </>
        ) : !approved ? (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="send"
              disabled={busy}
              onClick={() =>
                void run({
                  type: "version.approve",
                  campaignId: c.id,
                  versionId: version.id,
                  approved: true,
                }).then((result) => {
                  if (!result) return;
                  choose(version.id);
                  post(true);
                })
              }
            >
              <CheckIcon />
              {gt`Approve and post`}
            </Button>
            <Button
              variant="outline"
              onClick={() => open(c.id, { target: "versions" })}
            >{gt`Change something`}</Button>
          </div>
        ) : uncleared.length ? (
          <ClearRights
            session={session}
            files={uncleared}
            cancel={() => (done ? done() : post(false))}
          />
        ) : posting || done ? (
          <PostForm
            key={version.id}
            session={session}
            versions={[version]}
            done={(posted) => {
              post(false);
              if (posted) send(version.id);
              else done?.();
            }}
          />
        ) : (
          <div>
            <Button variant="send" onClick={() => post(true)}>{gt`Post or schedule`}</Button>
          </div>
        )}
        {session.error ? (
          <p role="alert" className="text-destructive-foreground">
            {session.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** Loads one project only while something in it is being decided. */
export function LoadedDesk({
  environmentId,
  campaignId,
  className,
  ...desk
}: {
  environmentId: EnvironmentId;
  campaignId: string;
  refId: string | null;
  done?: () => void;
  className?: string;
}) {
  const gt = useGT();
  const { session, error } = useStudio(environmentId, { campaignId });
  return (
    <div className={cn("min-w-0", className)}>
      {session ? (
        <PostDesk key={desk.refId} session={session} {...desk} />
      ) : error ? (
        <p role="alert">{error}</p>
      ) : (
        <StudioLoading view="results" label={gt`Loading the video…`} />
      )}
    </div>
  );
}

export function PostDialog({
  close,
  ...props
}: {
  environmentId: EnvironmentId;
  campaignId: string;
  refId: string | null;
  close: () => void;
}) {
  const gt = useGT();
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-3xl">
        <DialogPanel>
          <DialogTitle className="sr-only">{gt`Post a video`}</DialogTitle>
          <LoadedDesk {...props} done={close} />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
