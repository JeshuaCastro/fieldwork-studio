import type { StudioPageReview, StudioSitePage } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import { Activity } from "../studio/StudioLoading";
import type { RunStudio } from "../studio/newProject";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";

type Step =
  | { readonly type: "reading" }
  | { readonly type: "failed" }
  | { readonly type: "review"; readonly review: StudioPageReview }
  | { readonly type: "sending"; readonly review: StudioPageReview }
  | {
      readonly type: "sent";
      readonly message: string;
      readonly url: string | null;
      readonly live: boolean;
    };

/** Shows exactly what would reach the store, and sends only that. */
export function SendPage({
  siteId,
  page,
  run,
  error,
  makeContent,
}: {
  siteId: string;
  /** What to do once customers can open the page. */
  makeContent?: () => void;
  page: StudioSitePage;
  run: RunStudio;
  error: string | null;
}) {
  const gt = useGT();
  const [step, go] = useState<Step | null>(null);
  const [agreed, agree] = useState(false);
  const read = async () => {
    agree(false);
    go({ type: "reading" });
    const answer = await run({ type: "page.review", siteId, pageId: page.id });
    go(answer?.pageReview ? { type: "review", review: answer.pageReview } : { type: "failed" });
  };
  const send = async (review: StudioPageReview) => {
    go({ type: "sending", review });
    const answer = await run({
      type: "page.send",
      reviewId: review.id,
      changesLivePage: review.live && agreed,
    });
    go(
      answer
        ? { type: "sent", message: answer.message, url: answer.url, live: review.live }
        : { type: "failed" },
    );
  };
  const [publishing, setPublishing] = useState(false);
  const publish = async () => {
    setPublishing(true);
    const answer = await run({ type: "page.publish", siteId, pageId: page.id, live: true });
    setPublishing(false);
    go(
      answer
        ? { type: "sent", message: answer.message, url: answer.url, live: true }
        : { type: "failed" },
    );
  };
  const notes = {
    edited_in_shopify: gt`Someone edited this page in Shopify since you last sent it. Sending replaces their changes.`,
    price_changed: gt`The price or stock changed in the store. This page now shows the current one.`,
    scripts: gt`This page holds scripts or embeds that came from its markup.`,
    handle_changed: gt`Its address changes. Shopify will lead the old address to the new one.`,
  } satisfies Record<StudioPageReview["notes"][number], string>;
  const review = step?.type === "review" || step?.type === "sending" ? step.review : null;
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => void read()}>
        {gt`Send page`}
      </Button>
      <Dialog
        open={step !== null}
        onOpenChange={(open) => {
          if (!open && step?.type !== "sending" && !publishing) go(null);
        }}
      >
        <DialogPopup data-studio-paper="" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {step?.type === "sent"
                ? step.message
                : review
                  ? review.action === "create"
                    ? gt`Add a page to ${{ name: review.shopName }}`
                    : gt`Update a page in ${{ name: review.shopName }}`
                  : gt`Send to Shopify`}
            </DialogTitle>
            <DialogDescription>
              {step?.type === "sent"
                ? step.live
                  ? gt`Your page is live. Make the content that leads to it.`
                  : gt`Check it in Shopify with your theme, then publish it so customers can open it.`
                : review?.live
                  ? gt`Customers can see this page now. Sending changes it right away.`
                  : review
                    ? gt`It stays hidden from customers until you publish it.`
                    : step?.type === "failed"
                      ? null
                      : gt`Checking the store and current prices. Nothing is sent yet.`}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {step?.type === "reading" ? (
              <div className="grid min-h-24 place-content-center">
                <Activity />
              </div>
            ) : null}
            {step?.type === "failed" ? (
              <p role="alert" className="text-sm text-destructive-foreground">
                {error ?? gt`The page could not be sent.`}
              </p>
            ) : null}
            {review ? (
              <>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-sm">
                  <dt className="text-muted-foreground">{gt`Title`}</dt>
                  <dd dir="auto">{review.title}</dd>
                  <dt className="text-muted-foreground">{gt`Address`}</dt>
                  <dd className="break-all" dir="ltr">
                    /pages/{review.handle}
                  </dd>
                </dl>
                {review.notes.length ? (
                  <ul className="grid gap-1.5 rounded-xl bg-muted/60 p-3 text-sm">
                    {review.notes.map((note) => (
                      <li key={note}>{notes[note]}</li>
                    ))}
                  </ul>
                ) : null}
                <p className="text-sm text-muted-foreground">
                  {gt`Prices on this page are text. Send it again when they change. Your theme adds its own header, title and footer.`}
                </p>
                <details className="text-sm">
                  <summary className="cursor-pointer">{gt`See exactly what is sent`}</summary>
                  <pre
                    dir="ltr"
                    className="mt-2 max-h-60 overflow-auto rounded-lg bg-muted p-3 text-xs whitespace-pre-wrap break-all"
                  >
                    {review.html}
                  </pre>
                </details>
                {review.live ? (
                  <label className="flex items-start gap-2 text-sm">
                    <Checkbox checked={agreed} onCheckedChange={(next) => agree(next)} />
                    {gt`Change the page customers see now`}
                  </label>
                ) : null}
              </>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={step?.type === "sending" || publishing}
              onClick={() => go(null)}
            >
              {step?.type === "sent" ? gt`Done` : gt`Cancel`}
            </Button>
            {step?.type === "failed" ? (
              <Button variant="outline" onClick={() => void read()}>{gt`Review again`}</Button>
            ) : null}
            {review ? (
              <Button
                variant="send"
                disabled={step?.type === "sending" || (review.live && !agreed)}
                onClick={() => void send(review)}
              >
                {step?.type === "sending" ? <Activity /> : null}
                {review.live
                  ? gt`Update live page`
                  : review.action === "create"
                    ? gt`Add hidden page`
                    : gt`Update hidden page`}
              </Button>
            ) : null}
            {step?.type === "sent" && step.url ? (
              <Button
                variant="outline"
                render={<a href={step.url} target="_blank" rel="noreferrer noopener" />}
              >
                <ExternalLinkIcon />
                {step.live ? gt`View page` : gt`Check in Shopify`}
              </Button>
            ) : null}
            {step?.type === "sent" && !step.live ? (
              <Button variant="send" disabled={publishing} onClick={() => void publish()}>
                {publishing ? <Activity /> : null}
                {gt`Publish page`}
              </Button>
            ) : null}
            {step?.type === "sent" && step.live && makeContent ? (
              <Button
                variant="send"
                onClick={() => {
                  go(null);
                  makeContent();
                }}
              >{gt`Make UGC`}</Button>
            ) : null}
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}
