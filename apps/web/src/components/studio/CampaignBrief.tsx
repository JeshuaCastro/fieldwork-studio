import { postedOpening } from "@t3tools/shared/studio/clientReview";
import { useGT } from "gt-react";
import { FileTextIcon, FlaskConicalIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import type { Session } from "./useStudio";

export function CampaignBrief({ session }: { session: Session }) {
  const gt = useGT();
  const [open, show] = useState(false);
  return (
    <>
      <Button variant="ghost" size="sm" aria-label={gt`Campaign brief`} onClick={() => show(true)}>
        <FileTextIcon />
        <span className="max-xl:sr-only">{gt`Brief`}</span>
      </Button>
      {open ? <EditBrief session={session} close={() => show(false)} /> : null}
    </>
  );
}

function EditBrief({ session, close }: { session: Session; close: () => void }) {
  const gt = useGT();
  const {
    campaign: { draft },
    busy,
    edit,
  } = session;
  const [base] = useState(draft);
  const [fields, set] = useState({
    name: base.name,
    objective: base.objective,
    audience: base.audience,
    brief: base.brief,
    offer: base.offer,
    landingUrl: base.landingUrl,
  });
  const labels = {
    name: gt`Project name`,
    objective: gt`What should people do?`,
    audience: gt`Audience`,
    brief: gt`Creative brief`,
    offer: gt`Offer`,
    landingUrl: gt`Destination URL`,
  };
  const keys = Object.keys(fields) as (keyof typeof fields)[];
  const stale = keys.some((key) => base[key] !== draft[key]);
  const validUrl =
    !fields.landingUrl.trim() ||
    (URL.canParse(fields.landingUrl.trim()) && /^https?:\/\//iu.test(fields.landingUrl.trim()));
  const save = async () => {
    if (
      await edit({
        type: "campaign.update",
        patch: { ...fields, name: fields.name.trim(), landingUrl: fields.landingUrl.trim() },
      })
    )
      close();
  };
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{gt`Campaign brief`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-3 text-sm">
            <p className="text-muted-foreground">{gt`Guides new writing for this project. Existing prompts and published posts stay as they are.`}</p>
            {keys.map((key) => {
              const Control = key === "brief" ? Textarea : Input;
              return (
                <label key={key} className="grid gap-1.5">
                  {labels[key]}
                  <Control
                    value={fields[key]}
                    onChange={(event) => set({ ...fields, [key]: event.target.value })}
                  />
                </label>
              );
            })}
            {stale || !validUrl || session.error ? (
              <p role="alert">
                {stale
                  ? gt`The brief changed elsewhere. Reopen it to get the latest version.`
                  : !validUrl
                    ? gt`Use a full web address including https://.`
                    : session.error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{gt`Cancel`}</Button>
          <Button
            variant="send"
            disabled={busy || stale || !validUrl || !fields.name.trim()}
            onClick={() => void save()}
          >{gt`Save brief`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function OpeningTest({
  session,
  releaseId,
  back,
  start,
}: {
  session: Session;
  releaseId: string;
  back: () => void;
  start: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const post = c.releases.find((r) => r.id === releaseId);
  const version = c.versions.find((v) => v.id === post?.versionId);
  const [hypothesis, set] = useState(
    gt`A different opening will improve the current campaign goal.`,
  );
  const supported = postedOpening(c, post, version);
  const test = async () => {
    if (!version || !post || !supported) return;
    const result = await run({
      type: "version.open",
      campaignId: c.id,
      versionId: version.id,
      followUp: { releaseId, hypothesis: hypothesis.trim() },
    });
    if (result) start();
  };
  return (
    <div className="flex min-h-0 flex-1 scrollbar-gutter-both overflow-y-auto p-4">
      <section className="m-auto grid w-full max-w-md gap-4 rounded-2xl border bg-card p-6 text-sm">
        <div className="flex items-center gap-2 text-muted-foreground">
          <FlaskConicalIcon className="size-4" />
          {gt`Opening test`}
        </div>
        <h2 className="text-xl font-semibold" dir="auto">
          {post?.name || version?.name || gt`Original post unavailable`}
        </h2>
        {supported ? (
          <>
            <p>{gt`Restore the posted opening and keep the remaining shots fixed. Your current work stays in Videos. Compare the posts seven days after the new one goes live.`}</p>
            <label className="grid gap-2">
              {gt`What do you want to test?`}
              <Textarea value={hypothesis} onChange={(e) => set(e.target.value)} />
            </label>
          </>
        ) : (
          <p>{gt`This post has no verified opening to reuse. Check the video or start a new direction on the Board.`}</p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy} onClick={back}>{gt`View video`}</Button>
          {supported ? (
            <Button
              variant="send"
              disabled={busy || !hypothesis.trim()}
              onClick={() => void test()}
            >{gt`Draft new lines`}</Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
