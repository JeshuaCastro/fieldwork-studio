import type { StudioShot } from "@t3tools/contracts";
import { inputsOf, modelOf, resolveInput } from "@t3tools/shared/studio/graph";
import { paramLabel } from "@t3tools/shared/studio/models";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ClapperboardIcon,
  CopyIcon,
  ListPlusIcon,
  PencilIcon,
  ScissorsIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { PutOnPage } from "../store/PageVideos";
import { Button } from "../ui/button";
import { AssetActions } from "./AssetActions";
import type { ClipResult } from "./clipResults";
import { failed, type Tile } from "./batches";
import { BrandLogo, makerOf, ProviderMark } from "./BrandLogo";
import { IconAction } from "./IconAction";
import { RunStatus } from "./RunReview";
import { Frame } from "./StudioMedia";
import { asTime } from "./studioTime";
import type { Session } from "./useStudio";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-3">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 items-center gap-1.5 text-end tabular-nums">{children}</dd>
    </div>
  );
}

/** What can be done with one clip. Null where it does not apply to this one. */
export interface ClipActions {
  readonly editFile: (id: string) => void;
  readonly judge: (tile: Tile, verdict: "keep" | "cut") => void;
  readonly change: (tile: Tile) => void;
  /** The same recipe, ready for other lines. */
  readonly more: (tile: Tile) => void;
  readonly animate: (tile: Tile) => void;
  readonly finish: ((tile: Tile) => void) | null;
  /** Plays it in the storyboard, once there is more than one shot. */
  readonly place: ((tile: Tile) => void) | null;
}

/** Exactly what one clip or picture was asked for, by whom, and what it cost. */
export function TileDetails({
  session,
  shot,
  tile,
  act,
  result,
  leave,
}: {
  session: Session;
  shot: StudioShot;
  tile: Tile;
  act: ClipActions;
  result?: ClipResult | undefined;
  /** Makes way for a tool opened from here. */
  leave?: () => void;
}) {
  const gt = useGT();
  const { campaign: c, environmentId, busy } = session;
  const { asset, take, node, run, version } = tile;
  const snapshot = take?.snapshot;
  const review = version?.review ?? c.reviews.findLast((r) => r.id === run?.reviewId);
  const asked = snapshot ?? review?.snapshot;
  const model = modelOf(c.models, asked ?? node);
  const prompt = asked?.prompt ?? node.prompt;
  const params = asked?.params ?? node.params;
  const account = c.connections.find((a) => a.id === tile.accountId);
  const charged = c.runs.find((r) => r.id === (take?.runId ?? run?.id))?.chargedCredits ?? null;
  const quote = review?.quote.type === "estimate" ? review.quote.credits : null;
  const inputs = snapshot
    ? snapshot.inputs.map((input) => input.assetId)
    : inputsOf(node).flatMap(({ input }) => {
        const found = resolveInput(shot, input, c);
        return found.ok ? [found.assetId] : [];
      });
  const trouble = run && !asset && (failed(tile) || version?.state === "working") ? run : null;
  const playing = shot.outputNodeId === node.id && tile.kept;
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const imported = asset !== null && !snapshot && asset.origin.type !== "generated";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4 text-sm">
      <div className="grid grid-cols-2 gap-1.5">
        <Button
          variant={tile.kept ? "send" : "secondary"}
          aria-pressed={tile.kept}
          disabled={busy || !asset || shot.locked}
          onClick={() => act.judge(tile, "keep")}
        >
          <CheckIcon />
          {tile.kept ? gt`Kept` : gt`Keep`}
        </Button>
        <Button
          variant="secondary"
          aria-pressed={tile.cut}
          disabled={busy || shot.locked}
          onClick={() => act.judge(tile, "cut")}
        >
          <XIcon />
          {tile.cut ? gt`Put back` : gt`Skip`}
        </Button>
        {imported ? null : (
          <>
            <Button
              variant="outline"
              disabled={busy || shot.locked}
              onClick={() => act.change(tile)}
            >
              <PencilIcon />
              {gt`Change`}
            </Button>
            <Button variant="outline" disabled={busy || shot.locked} onClick={() => act.more(tile)}>
              <ListPlusIcon />
              {tile.node.kind === "video" ? gt`New lines` : gt`Variations`}
            </Button>
          </>
        )}
        {asset?.kind === "image" ? (
          <Button
            variant="outline"
            disabled={busy || shot.locked}
            onClick={() => act.animate(tile)}
          >
            <VideoIcon />
            {gt`Animate`}
          </Button>
        ) : null}
        {asset ? (
          <AssetActions
            session={session}
            asset={asset}
            onOpen={leave}
            variant="outline"
            size="default"
            named
          />
        ) : null}
        {asset?.kind === "video" && act.place ? (
          <Button
            variant="outline"
            disabled={busy || shot.locked || playing}
            onClick={() => act.place?.(tile)}
          >
            <ClapperboardIcon />
            {playing ? gt`In the storyboard` : gt`Use in storyboard`}
          </Button>
        ) : null}
        {asset && !asset.simulated && (asset.kind === "video" || asset.kind === "image") ? (
          <Button variant="outline" disabled={busy} onClick={() => act.editFile(asset.id)}>
            <ScissorsIcon />
            {gt`Edit in timeline`}
          </Button>
        ) : null}
        {asset?.kind === "video" && act.finish ? (
          <Button
            variant="outline"
            disabled={busy || shot.locked}
            onClick={() => act.finish?.(tile)}
          >
            <ClapperboardIcon />
            {gt`Make the video`}
          </Button>
        ) : null}
        {asset ? (
          <span className="col-span-2 grid empty:hidden">
            <PutOnPage session={session} assets={[asset]} />
          </span>
        ) : null}
      </div>
      {result ? (
        <div className="grid gap-0.5 rounded-xl border p-3" role="group" aria-label={gt`Results`}>
          <span className="text-xs text-muted-foreground">{result.name}</span>
          <span className="text-2xl font-medium tabular-nums">{result.value}</span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {result.shared ? gt`Whole video · ${{ sample: result.sample }}` : result.sample}
          </span>
        </div>
      ) : null}
      {trouble ? <RunStatus key={trouble.id} session={session} item={trouble} /> : null}
      {tile.text ? (
        <p className="text-base leading-snug" dir="auto">
          {tile.round?.variable === "line" ? "“" + tile.text + "”" : tile.text}
        </p>
      ) : null}
      {prompt ? (
        <div className="grid gap-1">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            {gt`Prompt`}
            <IconAction
              label={isCopied ? gt`Copied` : gt`Copy prompt`}
              size="icon-xs"
              onClick={() => copyToClipboard(prompt)}
            >
              {isCopied ? <CheckIcon /> : <CopyIcon />}
            </IconAction>
          </div>
          <p className="max-h-60 overflow-auto whitespace-pre-wrap select-text" dir="auto">
            {prompt}
          </p>
        </div>
      ) : null}
      {inputs.length ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Made from`}>
          {inputs.map((id) => {
            const input = c.assets.find((a) => a.id === id);
            return input ? (
              <span key={id} className="size-12 overflow-hidden rounded-md bg-muted">
                <Frame environmentId={environmentId} asset={input} thumbnail />
              </span>
            ) : null;
          })}
        </div>
      ) : null}
      <dl className="grid gap-1.5 text-xs">
        <Fact label={gt`Model`}>
          <BrandLogo brand={makerOf(tile.modelName)} className="size-3.5" />
          <span className="truncate">{imported ? gt`Imported` : tile.modelName}</span>
        </Fact>
        {account ? (
          <Fact label={gt`Paid from`}>
            <ProviderMark provider={account.provider} className="size-3.5" />
            <span className="truncate">{account.label}</span>
          </Fact>
        ) : null}
        {Object.entries(params).map(([id, value]) => {
          const spec = model?.params.find((p) => p.id === id);
          return spec ? (
            <Fact key={id} label={spec.label}>
              {paramLabel(spec, value)}
            </Fact>
          ) : null;
        })}
        {charged !== null ? (
          <Fact label={gt`Cost`}>{gt`${{ credits: charged }} credits`}</Fact>
        ) : quote !== null ? (
          <Fact label={asset ? gt`Quoted` : gt`Price`}>{gt`${{ credits: quote }} credits`}</Fact>
        ) : null}
        {take ? <Fact label={gt`Made`}>{asTime(take.createdAt)}</Fact> : null}
      </dl>
    </div>
  );
}
