import type { StudioCommandResult, StudioConnection } from "@t3tools/contracts";
import type { ToolObject } from "@t3tools/shared/studio/toolCatalog";
import { useGT } from "gt-react";
import { ArrowUpIcon, CircleAlertIcon, CoinsIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Spinner } from "../ui/spinner";
import { BrandLogo } from "./BrandLogo";
import { Frame } from "./StudioMedia";
import type { Session } from "./useStudio";

export interface ToolRequest {
  readonly accountId: string;
  readonly tool: string;
  readonly args: ToolObject;
  readonly shotId: string | null;
  readonly nodeId: string | null;
  readonly proposalId?: string | null;
}
type Review = NonNullable<StudioCommandResult["toolReview"]> & {
  readonly id: string;
  readonly for: string;
};

/** Prices a request, asks when there is something to decide, and sends it once. */
export function useToolRequest(session: Session, request: ToolRequest, sent?: () => void) {
  const [review, setReview] = useState<Review | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const key = JSON.stringify(request);
  // An answer about other inputs says nothing about these.
  const current = review?.for === key ? review : null;
  const send = async (reviewId: string) => {
    const result = await session.run({
      type: "tool.confirm",
      campaignId: session.campaign.id,
      reviewId,
    });
    setReview(null);
    if (result) sent?.();
  };
  const ask = async (sendFiles = false) => {
    if (asking) return;
    setAsking(true);
    setProblem(null);
    const { proposalId, shotId, nodeId, ...rest } = request;
    const result = await session.price({
      type: "tool.review",
      campaignId: session.campaign.id,
      ...rest,
      ...(shotId ? { shotId } : {}),
      ...(nodeId ? { nodeId } : {}),
      ...(proposalId ? { proposalId } : {}),
      ...(sendFiles ? { sendFiles } : {}),
    });
    if ("problem" in result) setProblem(result.problem);
    else if (result.toolReview && result.id) {
      const next = { ...result.toolReview, id: result.id, for: key };
      // Tidying a folder costs nothing, sends nothing and can be put back.
      if (!next.spends && next.effect === "none" && next.sends.length === 0) await send(next.id);
      else setReview(next);
    }
    setAsking(false);
  };
  return {
    review: current,
    problem,
    asking,
    ask: () => ask(),
    price: () => ask(true),
    send: () => (current ? send(current.id) : Promise.resolve()),
    cancel: () => setReview(null),
  };
}

/** What leaves this computer, what it costs and who pays, beside the button that sends it. */
export function ConfirmStrip({
  session,
  account,
  request,
}: {
  session: Session;
  account: StudioConnection;
  request: ReturnType<typeof useToolRequest>;
}) {
  const gt = useGT();
  const { campaign: c, environmentId, busy } = session;
  const { review, asking } = request;
  if (!review) return null;
  const unknown = review.spends && review.estimate === null;
  const name = account.label;
  return (
    <div role="group" aria-label={gt`Check before sending`} className="grid gap-2 text-sm">
      {review.sends.length > 0 ? (
        <span className="flex items-center gap-2">
          {review.sends.slice(0, 6).map((id) => (
            <span key={id} className="size-8 shrink-0 overflow-hidden rounded-md bg-muted">
              <Frame
                environmentId={environmentId}
                asset={c.assets.find((asset) => asset.id === id)}
                thumbnail
              />
            </span>
          ))}
          <span className="text-muted-foreground">
            {review.sends.length === 1
              ? gt`Goes to ${{ name }}`
              : gt`${{ count: review.sends.length }} files go to ${{ name }}`}
          </span>
        </span>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {review.effect === "none" ? (
          <span className="flex items-center gap-1.5 text-lg font-medium tabular-nums">
            <CoinsIcon className="size-4 text-muted-foreground" />
            {!review.spends
              ? gt`Free`
              : review.estimate === null
                ? gt`Unknown cost`
                : review.estimate.toLocaleString()}
          </span>
        ) : (
          <span className="flex items-center gap-1.5">
            <CircleAlertIcon className="size-4 text-destructive-foreground" />
            {review.effect === "deletes"
              ? gt`This changes or deletes something in ${{ name }}`
              : gt`Others can see this once it is sent`}
          </span>
        )}
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <BrandLogo brand={account.provider} />
          <bdi>{account.payer}</bdi>
          {account.credits === null
            ? null
            : " · " + gt`${{ credits: account.credits.toLocaleString() }} left`}
        </span>
        <span className="ms-auto flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={request.cancel}>{gt`Back`}</Button>
          {review.priceNeedsFiles ? (
            <Button
              size="sm"
              variant="outline"
              disabled={asking}
              onClick={() => void request.price()}
            >
              {asking ? <Spinner size="sm" aria-hidden /> : null}
              {gt`Send files and get a price`}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant={review.effect === "none" ? "default" : "destructive"}
            disabled={busy || asking}
            onClick={() => void request.send()}
          >
            {review.effect === "none" ? <ArrowUpIcon /> : null}
            {review.effect === "deletes"
              ? gt`Do it`
              : review.effect === "publishes"
                ? gt`Send it`
                : unknown
                  ? gt`Go ahead without a price`
                  : gt`Create`}
          </Button>
        </span>
      </div>
    </div>
  );
}
