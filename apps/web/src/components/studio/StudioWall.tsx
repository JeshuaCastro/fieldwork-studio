import { modelLabel } from "./creativeLabels";
import type { StudioNode, StudioShot } from "@t3tools/contracts";
import { inputsOf, resolveInput } from "@t3tools/shared/studio/graph";
import { readIdeas } from "@t3tools/shared/studio/rounds";
import { CompanyReference } from "./CompanyReference";
import { companyCover } from "./companyCover";

import { useGT } from "gt-react";
import {
  CalendarSyncIcon,
  UploadIcon,
  CheckIcon,
  CircleAlertIcon,
  CoinsIcon,
  EllipsisIcon,
  PauseIcon,
  PlayIcon,
  Trash2Icon,
  Undo2Icon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import { useState, type MouseEvent, type Ref } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Generation } from "./StudioLoading";
import { kitTheme } from "./BrandKit";
import { FrameStudy } from "./StudioArtwork";
import styles from "./studio.module.css";
import {
  AGENT_IMAGES,
  failed,
  pickedModels,
  useBatchDraft,
  type Batch,
  type Tile,
} from "./batches";
import { BrandLogo, makerOf, ProviderMark } from "./BrandLogo";
import { IconAction } from "./IconAction";
import { useFileDrop } from "./useFileDrop";
import { BriefContext, Sequence, ShotPlan } from "./StudioSequence";
import { Frame, shapeOf, ImportButton, MediaPending } from "./StudioMedia";
import type { ClipResult } from "./clipResults";
import { Tick } from "./Tick";
import type { Session } from "./useStudio";

/** Plays quietly under the pointer, so a wall of clips can be read by moving across it. */
export function Clip({
  session,
  assetId,
  name,
  playing,
}: {
  session: Session;
  assetId: string;
  name: string;
  playing: boolean;
}) {
  const state = useAssetUrlState(session.environmentId, { _tag: "studio-media", assetId });
  if (state._tag !== "Success") return <MediaPending failed={state._tag === "Failure"} />;
  return (
    <video
      ref={(element) => {
        if (!element) return;
        if (playing) void element.play().catch(() => undefined);
        else element.pause();
      }}
      src={state.url + "#t=0.1"}
      muted
      loop
      playsInline
      preload="metadata"
      aria-label={name}
      className="size-full object-cover"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse") void event.currentTarget.play().catch(() => undefined);
      }}
      onPointerLeave={(event) => {
        if (!playing) event.currentTarget.pause();
      }}
    />
  );
}

function WallTile({
  session,
  shot,
  tile,
  number,
  selected,
  ticking,
  focused,
  playing,
  result,
  pick,
  toggle,
  judge,
}: {
  session: Session;
  shot: StudioShot;
  tile: Tile;
  number: number;
  selected: boolean;
  /** Some clip is ticked, so every clip shows its box. */
  ticking: boolean;
  focused: boolean;
  playing: boolean;
  result: ClipResult | undefined;
  pick: (event: MouseEvent) => void;
  toggle: () => void;
  judge: (verdict: "keep" | "cut") => void;
}) {
  const gt = useGT();
  const { campaign: c, environmentId, busy } = session;
  const { asset, version, run, modelName } = tile;
  const text = [tile.cast, tile.text].filter(Boolean).join(" · ");
  const movie = asset?.kind === "video" && !asset.simulated;
  const account = c.connections.find((a) => a.id === tile.accountId);
  const quote = version?.review?.quote;
  const phase =
    !asset &&
    (run?.status === "queued" || run?.status === "submitting" || run?.status === "running")
      ? run.status
      : null;
  const wrong = failed(tile);
  // What it starts from stands in until the clip arrives.
  const first = tile.node.startFrame;
  const startId =
    first?.type === "asset"
      ? first.assetId
      : first?.type === "follow"
        ? shot.nodes.find((n) => n.id === first.nodeId)?.selected?.assetId
        : undefined;
  const start = asset ? undefined : c.assets.find((a) => a.id === startId);
  const label = [
    gt`Version ${{ number }}`,
    modelName,
    text,
    tile.kept ? gt`kept` : tile.cut ? gt`skipped` : null,
    phase ? gt`working` : wrong ? gt`failed` : asset ? null : gt`not made yet`,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    <div className="group/cell relative min-w-0">
      <button
        type="button"
        data-tile={tile.key}
        aria-label={label}
        aria-pressed={selected}
        tabIndex={focused ? 0 : -1}
        onClick={pick}
        style={shapeOf(c, tile.round ? undefined : (asset ?? undefined))}
        className={cn(
          "group/tile relative w-full cursor-pointer overflow-hidden rounded-lg bg-muted text-start outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-foreground",
          selected && "after:ring-2 after:ring-inset after:ring-foreground",
          tile.cut && !selected && "opacity-35",
        )}
      >
        {movie ? (
          <Clip session={session} assetId={asset.id} name={asset.name} playing={playing} />
        ) : asset ? (
          <Frame environmentId={environmentId} asset={asset} thumbnail />
        ) : (
          <>
            {start ? (
              <span className="absolute inset-0 opacity-30 [&_img]:object-contain [&_video]:object-contain">
                <Frame environmentId={environmentId} asset={start} thumbnail />
              </span>
            ) : null}
            {phase ? (
              <Generation video={tile.node.kind === "video"} phase={phase} />
            ) : (
              <span className="absolute inset-0 grid place-content-center justify-items-center gap-2 p-3 text-center text-xs text-muted-foreground">
                {wrong ? (
                  <>
                    <CircleAlertIcon className="size-4 text-warning-foreground" />
                    {run?.status === "uncertain" ? gt`Check this one` : gt`Did not finish`}
                  </>
                ) : quote?.type === "estimate" ? (
                  <span className="flex items-center gap-1 tabular-nums">
                    <CoinsIcon className="size-3.5" />
                    {quote.credits}
                  </span>
                ) : (
                  gt`Not made yet`
                )}
              </span>
            )}
          </>
        )}
        {tile.kept ? (
          <span className="absolute end-1.5 top-1.5 grid size-5 place-content-center rounded-full bg-white text-black group-hover/cell:opacity-0">
            <CheckIcon className="size-3.5" />
          </span>
        ) : tile.cut ? (
          <span className="absolute end-1.5 top-1.5 grid size-5 place-content-center rounded-full bg-black/65 text-white group-hover/cell:opacity-0">
            <XIcon className="size-3.5" />
          </span>
        ) : null}
        <span
          className={cn(
            "absolute inset-x-0 bottom-0 grid gap-0.5 px-2 pb-1.5 text-xs",
            asset && "bg-gradient-to-t from-black/80 via-black/45 to-transparent pt-8 text-white",
          )}
        >
          {text && !phase ? (
            <span className="line-clamp-2 leading-4" dir="auto">
              {text}
            </span>
          ) : null}
          <span
            className={cn(
              "flex min-w-0 items-center gap-1",
              asset ? "text-white/75" : "text-muted-foreground",
            )}
          >
            <BrandLogo brand={makerOf(modelName)} className="size-3" />
            <span className="min-w-0 flex-1 truncate">{modelName}</span>
            {account && c.connections.length > 1 ? (
              <ProviderMark provider={account.provider} className="size-3" />
            ) : null}
            {result ? (
              <span className="shrink-0 font-medium text-white tabular-nums">{result.value}</span>
            ) : null}
          </span>
        </span>
      </button>
      <Tick
        label={gt`Select version ${{ number }}`}
        on={selected}
        shown={ticking}
        toggle={toggle}
      />
      {asset && !shot.locked ? (
        <span className="absolute end-1 top-1 flex gap-1 opacity-0 group-hover/cell:opacity-100 pointer-coarse:hidden">
          <IconAction
            label={tile.kept ? gt`Kept` : gt`Keep`}
            variant="media-close"
            size="icon-xs"
            pressed={tile.kept}
            disabled={busy}
            onClick={() => judge("keep")}
          >
            <CheckIcon />
          </IconAction>
          <IconAction
            label={tile.cut ? gt`Put back` : gt`Skip`}
            variant="media-close"
            size="icon-xs"
            pressed={tile.cut}
            disabled={busy}
            onClick={() => judge("cut")}
          >
            {tile.cut ? <Undo2Icon /> : <XIcon />}
          </IconAction>
        </span>
      ) : null}
    </div>
  );
}

export interface WallHandlers {
  readonly pick: (tile: Tile, event: MouseEvent) => void;
  readonly toggle: (tile: Tile) => void;
  readonly judge: (tile: Tile, verdict: "keep" | "cut") => void;
  readonly play: (batchId: string) => void;
  readonly approve: (batch: Batch) => void;
  readonly repeat: (batch: Batch) => void;
}

function BatchRow({
  session,
  shot,
  batch,
  selected,
  focusKey,
  playing,
  results,
  handlers,
}: {
  session: Session;
  shot: StudioShot;
  batch: Batch;
  results: ReadonlyMap<string, ClipResult>;
  selected: ReadonlySet<string>;
  focusKey: string | null;
  playing: string | null;
  handlers: WallHandlers;
}) {
  const gt = useGT();
  const { campaign: c, edit, busy } = session;
  const { round, tiles, columns } = batch;
  const movies = tiles.filter((t) => t.asset?.kind === "video" && !t.asset.simulated).length;
  const waiting = tiles.filter(
    (t) =>
      t.version &&
      !t.cut &&
      (t.version.state === "waiting" || t.version.state === "priced") &&
      t.node.modelId !== null,
  ).length;
  const wide = c.draft.format.width > c.draft.format.height;
  // Models sit above each other to be compared, so every row has to be on screen at once.
  const rows = columns ? tiles.length / columns : 1;
  const fit = `calc((100cqh - 3rem - ${rows - 1} * 0.5rem) / ${rows} * ${c.draft.format.width / c.draft.format.height})`;
  return (
    <section aria-label={batch.name} className="grid grid-cols-[minmax(0,1fr)] gap-2">
      <header className="flex min-h-7 items-center gap-2 text-xs text-muted-foreground">
        <h3 className="shrink-0 font-medium text-foreground">{batch.name}</h3>
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {batch.text}
        </span>
        {waiting ? (
          <Button
            size="xs"
            variant="secondary"
            disabled={busy || shot.locked}
            onClick={() => handlers.approve(batch)}
          >{gt`${{ count: waiting }} to make`}</Button>
        ) : null}
        {movies > 1 ? (
          <Button size="xs" variant="ghost-muted" onClick={() => handlers.play(batch.id)}>
            {playing === batch.id ? <PauseIcon /> : <PlayIcon />}
            {playing === batch.id ? gt`Pause` : gt`Play all`}
          </Button>
        ) : null}
        {round ? (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Options for ${{ name: batch.name }}`}
                />
              }
            >
              <EllipsisIcon />
            </MenuTrigger>
            <MenuPopup align="end">
              {round.variable === "model" ? null : (
                <MenuItem onClick={() => handlers.repeat(batch)}>
                  <CalendarSyncIcon />
                  {gt`Repeat on a schedule`}
                </MenuItem>
              )}
              <MenuItem
                disabled={busy || shot.locked || tiles.some((t) => t.version?.state === "working")}
                onClick={() => void edit({ type: "round.remove", roundId: round.id })}
              >
                <Trash2Icon />
                {gt`Remove batch`}
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
      </header>
      <div
        className="grid justify-start gap-2"
        style={{
          gridTemplateColumns: columns
            ? `repeat(${columns}, minmax(6rem, clamp(${wide ? "14rem" : "8.5rem"}, ${fit}, ${wide ? "28rem" : "18rem"})))`
            : tiles.length < 3
              ? `repeat(${tiles.length}, minmax(6rem, ${wide ? "28rem" : "16rem"}))`
              : wide
                ? "repeat(auto-fill, minmax(min(100%, 14rem), 1fr))"
                : "repeat(auto-fill, minmax(min(45%, 9rem), 1fr))",
        }}
      >
        {tiles.map((tile, index) => (
          <WallTile
            key={tile.key}
            session={session}
            shot={shot}
            tile={tile}
            number={index + 1}
            selected={selected.has(tile.key)}
            ticking={selected.size > 0}
            focused={focusKey === tile.key}
            playing={playing === batch.id}
            result={tile.asset ? results.get(tile.asset.id) : undefined}
            pick={(event) => handlers.pick(tile, event)}
            toggle={() => handlers.toggle(tile)}
            judge={(verdict) => handlers.judge(tile, verdict)}
          />
        ))}
      </div>
    </section>
  );
}

/** What the next batch will hold, laid out before anything is asked for or paid. */
export function StudioPlan({
  importTake,
  openWorkflows,
  session,
  shot,
  step,
  exampleId,
  planned,
  choose,
}: {
  session: Session;
  importTake: (file: File) => void;
  openWorkflows: (() => void) | null;
  exampleId: string | undefined;
  /** Nothing in the project is made yet, so its written shots are shown instead of an empty wall. */
  planned: boolean;
  choose: (shotId: string) => void;
  shot: StudioShot;
  step: StudioNode;
}) {
  const gt = useGT();
  const { campaign: c, environmentId } = session;
  const [draft] = useBatchDraft(shot.id, step.id);
  const picks = pickedModels(c, step, draft, step.kind === "image" && session.gptImages === true);
  const ideas = readIdeas(draft.lines);
  const lines = ideas.slice(0, 6).map((text, i) => ({
    text,
    occurrence: ideas.slice(0, i).filter((line) => line === text).length,
  }));
  const { width, height } = c.draft.format;
  const makers = picks.length ? picks : [null];
  // The same shape the batch will have on the wall: lines across, or repeats when there are none.
  const cells = makers.flatMap((pick) =>
    lines.length
      ? Array.from({ length: draft.repeat }, (_, take) =>
          lines.map(({ text, occurrence }) => ({ pick, line: text, occurrence, take })),
        ).flat()
      : Array.from({ length: draft.repeat }, (_, take) => ({
          pick,
          line: "",
          occurrence: 0,
          take,
        })),
  );
  const total = makers.length * draft.repeat * Math.max(1, ideas.length);
  const columns = Math.min(6, lines.length || draft.repeat);
  const shown = cells.slice(0, columns * 3);
  const rows = Math.ceil(shown.length / columns);
  const from = inputsOf(step).flatMap(({ input }) => {
    const found = resolveInput(shot, input, c);
    return found.ok ? [found.assetId] : [];
  })[0];
  const start = c.assets.find((a) => a.id === from);
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the brand record with the sample flag.
  const { client: brand } = c;
  const sample =
    !start && brand.demo
      ? (c.releases.find((r) => r.simulated && r.id === exampleId && shot === c.draft.shots[0]) ??
        c.releases.filter((r) => r.simulated)[c.draft.shots.indexOf(shot)])
      : undefined;
  const [invalid, setInvalid] = useState(false);
  const accept = "image/png,image/jpeg,image/gif,image/webp,video/mp4,video/quicktime,video/webm";
  const { over, handlers } = useFileDrop((files) => {
    if (session.busy || shot.locked) return;
    const file = files[0];
    if (files.length !== 1 || !file || !accept.split(",").includes(file.type))
      return setInvalid(true);
    setInvalid(false);
    importTake(file);
  });
  if (!start && !sample && total === 1 && !lines.length) {
    const image = step.kind === "image";
    const cover = companyCover(session, brand.id);
    return (
      <div
        {...handlers}
        style={kitTheme(brand.profile)}
        className={cn(
          styles.stage,
          "mx-4 mb-4 grid min-h-0 flex-1 place-items-center scrollbar-gutter-both overflow-y-auto rounded-xl p-5",
          over && "bg-accent ring-1 ring-ring",
        )}
      >
        <div
          className={cn(
            "grid w-full justify-items-center gap-3 text-center",
            planned ? "max-w-xl" : "max-w-sm",
          )}
        >
          {planned ? (
            <ShotPlan session={session} shot={shot} choose={choose} />
          ) : cover ? (
            <CompanyReference src={cover} className="mb-2 h-40 w-72 rounded-2xl shadow-md" />
          ) : (
            <div className="mb-3 w-full">
              <FrameStudy image={image} />
            </div>
          )}
          {planned && !over ? null : (
            <h2 className="text-2xl font-semibold leading-tight tracking-tight text-balance">
              {over
                ? gt`Drop to add a take`
                : image
                  ? gt`Your images will appear here`
                  : gt`Your clips will appear here`}
            </h2>
          )}
          <p className="text-sm leading-relaxed text-muted-foreground">
            {image
              ? gt`Generate an image or drop in a picture to use as a starting frame.`
              : gt`Generate a clip or drop footage here.`}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <ImportButton
              variant="outline"
              size="sm"
              label={gt`Import media`}
              disabled={session.busy || shot.locked}
              accept={accept}
              onFile={importTake}
            >
              <UploadIcon />
              {gt`Import media`}
            </ImportButton>
            {openWorkflows && !step.prompt.trim() ? (
              <Button size="sm" variant="ghost" onClick={openWorkflows}>
                <WorkflowIcon />
                {gt`Use a workflow`}
              </Button>
            ) : null}
          </div>
          <div className="mt-3 flex w-full items-center gap-4 border-t pt-4 empty:hidden">
            {planned && cover ? (
              <CompanyReference src={cover} className="h-24 w-32 rounded-lg" />
            ) : null}
            <BriefContext campaign={c} />
          </div>
          {invalid ? (
            <p role="alert" className="text-sm">{gt`Drop one picture or video at a time.`}</p>
          ) : null}
        </div>
      </div>
    );
  }
  const artwork = sample ? Number(/(\d+)$/u.exec(sample.id)?.[1] ?? 1) - 1 : undefined;
  const ratio =
    shown.length === 1 && start?.width && start.height
      ? start.width / start.height
      : width / height;
  const tiles = shown.map(({ pick, line, occurrence, take }) => (
    <span
      key={`${pick?.key}/${take}/${occurrence}/${line}`}
      className={cn(
        "relative overflow-hidden rounded-xl border text-xs",
        start || sample
          ? "border-foreground/10 text-white"
          : "border-dashed border-foreground/20 bg-muted/40 text-foreground",
      )}
      style={{ aspectRatio: ratio }}
    >
      {start || sample ? (
        <span className="absolute inset-0 bg-black [&_img]:object-contain [&_video]:object-contain">
          <Frame environmentId={environmentId} asset={start} sample={artwork} thumbnail />
          <span className="absolute inset-0 bg-linear-to-t from-black/80 via-black/5 to-transparent" />
        </span>
      ) : null}
      <span className="absolute inset-x-0 bottom-0 grid gap-1 p-3">
        <span className="line-clamp-3 leading-4" dir="auto">
          {line || sample?.name || (!start ? step.prompt : "")}
        </span>
        {pick ? (
          <span className="flex min-w-0 items-center gap-1">
            <BrandLogo
              brand={pick.model ? makerOf(modelLabel(pick.model)) : "openai"}
              className="size-3"
            />
            <span className="truncate">{pick.model ? modelLabel(pick.model) : AGENT_IMAGES}</span>
          </span>
        ) : null}
      </span>
    </span>
  ));
  return (
    <div className="flex min-h-0 flex-1 flex-col px-4 pb-6">
      {planned ? (
        <div className="pb-2">
          <Sequence session={session} shot={shot} choose={choose} />
        </div>
      ) : null}
      <div className="@container-size min-h-0 flex-1">
        <div
          role="img"
          aria-label={gt`Batch preview`}
          className="grid size-full place-content-center gap-2"
          style={{
            gridTemplateColumns: `repeat(${columns}, min(calc(100cqw / ${columns} - 0.5rem), calc((100cqh / ${rows} - 0.5rem) * ${ratio}), ${shown.length > 1 ? 18 : ratio > 1 ? 44 : 20}rem))`,
          }}
        >
          {tiles}
        </div>
      </div>
      <p className="pt-2 text-center text-xs text-muted-foreground">
        {shown.length < total
          ? gt`Batch preview · Showing ${{ count: shown.length }} of ${{ total }}`
          : sample
            ? gt`Sample`
            : start
              ? gt`Reference preview`
              : gt`Batch preview`}
      </p>
    </div>
  );
}

/** Everything made for a shot. New work lands at the top and nothing is replaced. */
export function StudioWall({
  ref,
  batches,
  covered,
  ...props
}: {
  ref: Ref<HTMLDivElement>;
  session: Session;
  shot: StudioShot;
  batches: ReadonlyArray<Batch>;
  selected: ReadonlySet<string>;
  focusKey: string | null;
  playing: string | null;
  /** The toolbar lies over the bottom edge, so the last row needs to scroll clear of it. */
  covered: boolean;
  results: ReadonlyMap<string, ClipResult>;
  handlers: WallHandlers;
}) {
  return (
    <div
      ref={ref}
      className={cn(
        "@container-size min-h-0 min-w-0 flex-1 scrollbar-gutter-both overflow-y-auto overscroll-contain px-4 pt-1",
        covered ? "scroll-pb-16 pb-16" : "pb-2",
      )}
    >
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        {batches.map((batch) => (
          <BatchRow key={batch.id} batch={batch} {...props} />
        ))}
      </div>
    </div>
  );
}
