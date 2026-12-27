import type { StudioReview, StudioRun } from "@t3tools/contracts";
import { modelOf } from "@t3tools/shared/studio/graph";
import { paramLabel } from "@t3tools/shared/studio/models";
import { useGT } from "gt-react";
import { CircleAlertIcon, CoinsIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Activity } from "./StudioLoading";
import { BrandLogo, makerOf } from "./BrandLogo";
import { IconAction } from "./IconAction";
import { Frame } from "./StudioMedia";
import type { Session } from "./useStudio";

/** The one place a paid run is approved: what is sent, who pays, and what it costs. */
export function RunReview({
  session,
  review,
  close,
}: {
  session: Session;
  review: StudioReview;
  close: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy, environmentId } = session;
  const [accepted, setAccepted] = useState(false);
  const { snapshot, quote } = review;
  const settings = modelOf(c.models, snapshot)?.params.flatMap((spec) => {
    const value = snapshot.params[spec.id] ?? spec.default;
    return value === "" ? [] : [paramLabel(spec, value)];
  });
  const unknown = quote.type === "unknown";
  const stale = review.status === "stale";
  const uploads = review.simulated ? 0 : snapshot.inputs.filter((item) => item.transfers).length;
  const approve = async () => {
    const result = await run({
      type: "run.approve",
      campaignId: c.id,
      reviewId: review.id,
      ...(unknown ? { acceptUnknownCost: accepted } : {}),
    });
    if (result) close();
  };
  const again = async () => {
    const result = await run({
      type: "run.review",
      campaignId: c.id,
      shotId: review.shotId,
      nodeId: review.nodeId,
    });
    if (result) close();
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-2">
              <BrandLogo brand={makerOf(snapshot.modelName)} className="size-5" />
              {snapshot.modelName}
            </span>
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 text-sm">
            {snapshot.inputs.length > 0 ? (
              <div className="flex gap-2 overflow-x-auto">
                {snapshot.inputs.map((item) => (
                  <span
                    key={item.port + item.assetId}
                    role="img"
                    aria-label={item.label}
                    className="size-14 shrink-0 overflow-hidden rounded-md bg-muted"
                  >
                    <Frame
                      environmentId={environmentId}
                      asset={c.assets.find((a) => a.id === item.assetId)}
                      thumbnail
                    />
                  </span>
                ))}
              </div>
            ) : null}
            <p className="max-h-44 overflow-auto whitespace-pre-wrap" dir="auto">
              {snapshot.prompt}
            </p>
            {settings?.length ? (
              <p className="text-muted-foreground">{settings.join(" · ")}</p>
            ) : null}
            <div className="flex items-end justify-between gap-3">
              <span className="flex items-center gap-2 text-2xl font-medium tabular-nums">
                <CoinsIcon className="size-5 text-muted-foreground" />
                {review.simulated
                  ? gt`Free sample`
                  : unknown
                    ? gt`Unknown cost`
                    : (quote.guessed ? "≈ " : "") + gt`${{ credits: quote.credits }} credits`}
              </span>
              <span className="flex items-center gap-1.5 text-end text-muted-foreground">
                <BrandLogo brand={snapshot.provider} />
                <bdi>{snapshot.payer}</bdi>
                {review.credits === null ? null : " · " + gt`${{ credits: review.credits }} left`}
              </span>
            </div>
            {uploads > 0 ? (
              <p>{gt`Sends ${{ count: uploads }} of your files to ${{ provider: snapshot.payer }}.`}</p>
            ) : null}
            {review.warnings.map((text) => (
              <p key={text}>{text}</p>
            ))}
            {review.blockers.map((text) => (
              <p key={text} role="alert" className="text-destructive-foreground">
                {text}
              </p>
            ))}
            {stale ? (
              <p role="alert">{gt`Something changed. Check the price again.`}</p>
            ) : unknown && !review.simulated && review.blockers.length === 0 ? (
              <label className="flex items-center gap-2">
                <Checkbox checked={accepted} onCheckedChange={(next) => setAccepted(next)} />
                {gt`Go ahead without a price`}
              </label>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{gt`Not now`}</Button>
          {stale ? (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => void again()}
            >{gt`Check again`}</Button>
          ) : (
            <Button
              size="sm"
              variant="glass"
              disabled={
                busy ||
                review.status !== "open" ||
                review.blockers.length > 0 ||
                (unknown && !review.simulated && !accepted)
              }
              onClick={() => void approve()}
            >{gt`Generate`}</Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** A run in progress, or one that needs someone to say what happened to it. */
export function RunStatus({ session, item }: { session: Session; item: StudioRun }) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const [job, setJob] = useState("");
  const ref = { campaignId: c.id, runId: item.id };
  const model = c.reviews.find((r) => r.id === item.reviewId)?.snapshot.modelName ?? "";
  const uncertain = item.status === "uncertain";
  const failed = item.status === "failed";
  const url = item.providerUrl;
  return (
    <div className="grid gap-1.5 text-xs" role={uncertain || failed ? "alert" : "status"}>
      <div className="flex min-h-7 flex-wrap items-center gap-2">
        {uncertain || failed ? (
          <CircleAlertIcon className="size-3.5 text-warning-foreground" />
        ) : (
          <Activity />
        )}
        <span className="min-w-0 flex-1">
          {uncertain
            ? (item.detail ?? gt`Did this start?`)
            : failed
              ? (item.detail ?? gt`This did not finish.`)
              : item.status === "queued"
                ? gt`Queued`
                : item.status === "submitting"
                  ? gt`Sending…`
                  : gt`Making it with ${{ model }}…`}
        </span>
        {url ? (
          <IconAction
            size="icon-xs"
            label={gt`Open at the source`}
            onClick={() => void ensureLocalApi().shell.openExternal(url)}
          >
            <ExternalLinkIcon />
          </IconAction>
        ) : null}
        {item.status === "running" ? (
          <IconAction
            size="icon-xs"
            label={gt`Cancel`}
            disabled={busy}
            onClick={() => void run({ type: "run.cancel", ...ref })}
          >
            <XIcon />
          </IconAction>
        ) : null}
        {uncertain ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void run({ type: "run.reconcile", ...ref })}
          >{gt`Check`}</Button>
        ) : null}
      </div>
      {uncertain && item.providerJobId === null ? (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run({
              type: "run.settle",
              ...ref,
              outcome: { type: "job", providerJobId: job.trim() },
            });
          }}
        >
          <Button
            size="xs"
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run({ type: "run.settle", ...ref, outcome: { type: "not_started" } })
            }
          >{gt`It never started`}</Button>
          <span className="w-32">
            <Input
              size="sm"
              aria-label={gt`Job ID`}
              placeholder={gt`Job ID`}
              value={job}
              onChange={(event) => setJob(event.target.value)}
            />
          </span>
          {job.trim() ? (
            <Button size="xs" type="submit" variant="outline" disabled={busy}>
              {gt`Follow it`}
            </Button>
          ) : null}
        </form>
      ) : null}
    </div>
  );
}
