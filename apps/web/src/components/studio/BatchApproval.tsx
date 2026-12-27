import type { StudioReview, StudioRound } from "@t3tools/contracts";
import { roundStatus } from "@t3tools/shared/studio/rounds";
import { useGT } from "gt-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Kbd } from "../ui/kbd";
import { Activity } from "./StudioLoading";
import { by } from "./batches";
import { ProviderMark } from "./BrandLogo";
import { RunReview } from "./RunReview";
import type { Session } from "./useStudio";

/** What one batch would spend, account by account. Credits of different accounts never add up. */
export function approvalOf({ campaign: c }: Session, round: StudioRound) {
  const status = roundStatus(c, round);
  const paid = status.toMake.filter(({ node }) => node.kind !== "image" || node.modelId !== null);
  const priced = status.priced.filter((r) => r.quote.type === "estimate");
  const unknown = status.priced.filter((r) => r.quote.type === "unknown");
  const payers = [...by(priced, (r) => r.snapshot.connectionId)].map(([id, reviews]) => {
    const account = c.connections.find((a) => a.id === id);
    const credits = reviews.reduce(
      (sum, { quote }) => (quote.type === "estimate" ? sum + quote.credits : sum),
      0,
    );
    return {
      id,
      provider: reviews[0]?.snapshot.provider ?? "higgsfield",
      label: account?.label ?? reviews[0]?.snapshot.payer ?? "",
      credits,
      count: reviews.length,
      left: account?.credits ?? null,
      free: reviews.every((r) => r.simulated),
      guessed: reviews.some(({ quote }) => quote.type === "estimate" && quote.guessed),
    };
  });
  return {
    ...status,
    paid,
    approvable: priced,
    unknown,
    payers,
    unpriced: paid.length - priced.length - unknown.length,
    short: payers.find((p) => !p.free && p.left !== null && p.credits > p.left),
    files: new Set(
      priced.flatMap((r) =>
        r.simulated ? [] : r.snapshot.inputs.filter((i) => i.transfers).map((i) => i.assetId),
      ),
    ).size,
    warnings: [...new Set(priced.flatMap((r) => r.warnings))],
  };
}

export const approveRound = (session: Session, round: StudioRound) => {
  const { approvable, credits, short } = approvalOf(session, round);
  if (approvable.length === 0 || short) return Promise.resolve(null);
  return session.run({
    type: "round.approve",
    campaignId: session.campaign.id,
    roundId: round.id,
    reviewIds: approvable.map((r) => r.id),
    maxCredits: credits,
  });
};

/** The one place a batch is paid for. It stands where the button was that asked for the price. */
export function BatchApproval({
  session,
  round,
  pricing,
  price,
  approve,
  cancel,
}: {
  session: Session;
  round: StudioRound;
  pricing: boolean;
  price: () => void;
  approve: () => void;
  cancel: () => void;
}) {
  const gt = useGT();
  const [alone, setAlone] = useState<StudioReview | null>(null);
  const { approvable, unknown, payers, unpriced, short, files, warnings, paid } = approvalOf(
    session,
    round,
  );
  const blocker = paid.flatMap((v) => v.review?.blockers ?? [])[0];
  const notes = [
    short ? gt`${{ account: short.label }} does not have enough credits for this.` : null,
    !pricing && unpriced > 0
      ? (session.error ??
        blocker ??
        (unpriced === 1
          ? gt`One version could not be priced.`
          : gt`${{ count: unpriced }} versions could not be priced.`))
      : null,
    files > 0
      ? files === 1
        ? gt`Sends one of your files to ${{ provider: payers.map((p) => p.label).join(", ") }}.`
        : gt`Sends ${{ count: files }} of your files to ${{ provider: payers.map((p) => p.label).join(", ") }}.`
      : null,
    ...warnings,
  ].filter(Boolean);
  const [only] = payers;
  const count = approvable.length || paid.length;
  return (
    <section aria-label={gt`Approve ${{ name: round.name }}`} className="grid gap-2 text-sm">
      {pricing ? (
        <span role="status" className="flex items-center gap-2">
          <Activity />
          {gt`Checking the price of ${{ count: paid.length }}`}
        </span>
      ) : (
        <dl className="grid gap-1">
          {payers.map((p) => (
            <div key={p.id} className="flex items-center gap-2 tabular-nums">
              <ProviderMark provider={p.provider} className="size-4" />
              <dt className="min-w-0 flex-1 truncate">{p.label}</dt>
              <dd className="font-medium">
                {p.free
                  ? gt`Free sample`
                  : (p.guessed ? "≈ " : "") + gt`${{ credits: p.credits }} credits`}
              </dd>
              {p.left === null || p.free ? null : (
                <dd className="text-xs text-muted-foreground">
                  {gt`of ${{ credits: p.left.toLocaleString() }}`}
                </dd>
              )}
            </div>
          ))}
        </dl>
      )}
      {notes.length ? <p className="text-xs text-muted-foreground">{notes.join(" ")}</p> : null}
      {pricing
        ? null
        : unknown.map((review) => (
            <p key={review.id} className="flex items-center justify-between gap-2 text-xs">
              {gt`${{ model: review.snapshot.modelName }} gives no price.`}
              <Button size="xs" variant="ghost" onClick={() => setAlone(review)}>
                {gt`Decide on it alone`}
              </Button>
            </p>
          ))}
      <div className="flex items-center gap-2">
        <Button size="lg" variant="ghost" onClick={cancel}>
          {gt`Change`}
        </Button>
        {!pricing && approvable.length === 0 && unknown.length === 0 ? (
          <Button
            size="lg"
            variant="secondary"
            className="min-w-0 flex-1"
            disabled={session.busy}
            onClick={price}
          >
            {gt`Check the price again`}
          </Button>
        ) : (
          <Button
            size="lg"
            variant="send"
            className="min-w-0 flex-1"
            disabled={pricing || session.busy || approvable.length === 0 || !!short}
            onClick={approve}
          >
            {!pricing && only && payers.length === 1 && !only.free && !only.guessed
              ? gt`Generate ${{ count }} for ${{ credits: only.credits }}`
              : gt`Generate ${{ count }}`}
            <Kbd>⌘↵</Kbd>
          </Button>
        )}
      </div>
      {alone ? (
        <RunReview
          session={session}
          review={session.campaign.reviews.find((r) => r.id === alone.id) ?? alone}
          close={() => setAlone(null)}
        />
      ) : null}
    </section>
  );
}
