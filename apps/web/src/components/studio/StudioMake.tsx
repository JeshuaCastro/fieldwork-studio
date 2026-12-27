import type { StudioEdit, StudioNode, StudioRound, StudioShot } from "@t3tools/contracts";
import { activateHook } from "@t3tools/shared/studio/ugc";
import { useGT } from "gt-react";
import {
  BookmarkPlusIcon,
  CheckIcon,
  ClapperboardIcon,
  Columns2Icon,
  LayoutGridIcon,
  PlusIcon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent,
} from "react";
import { cn, randomUUID } from "../../lib/utils";
import { PutOnPage } from "../store/PageVideos";
import { Button } from "../ui/button";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Choice } from "./Choice";
import { approvalOf, approveRound, BatchApproval } from "./BatchApproval";
import { BatchComposer, type ComposerHandle } from "./BatchComposer";
import {
  batchesOf,
  by,
  changeFrom,
  composerStep,
  failed,
  writeBatchDraft,
  type Batch,
  type Tile,
} from "./batches";
import { useClipResults } from "./clipResults";
import { CastGallery } from "./CastGallery";
import { CastShelf } from "./CastShelf";
import { ClipViewer } from "./ClipViewer";
import { IconAction } from "./IconAction";
import { Inspiration } from "./Inspiration";
import { castingModel, emptyShot, startingModel } from "./newProject";
import { currentStep } from "./openings";
import type { StudioView, StudioWrites } from "./openStudio";
import { SceneStage } from "./SceneStage";
import { SeriesEditor } from "./SeriesEditor";
import { useScene } from "./useScene";
import type { FocusShot, StudioFlow } from "./studioFlow";
import type { LibraryStart } from "./StudioLibrary";

import { ImportButton } from "./StudioMedia";
import { onlyPlanned, Sequence } from "./StudioSequence";
import { StudioPlan, StudioWall } from "./StudioWall";
import type { ClipActions } from "./TileDetails";
import type { Session } from "./useStudio";
import { videoDefault, useVideoPreference } from "./videoPreferences";

const Graph = lazy(() => import("./StudioGraph"));

type Show = "all" | "kept" | "failed";
interface Pending {
  readonly roundId: string;
  readonly pricing: boolean;
  /** Nothing of it exists yet, so changing the request takes the batch away again. */
  readonly fresh: boolean;
}

const TYPING = "input, textarea, select, [contenteditable], [role=textbox]";

/** Every finished clip goes out as its own video: one call for versions, one for each step's takes. */
async function videosFrom(session: Session, shot: StudioShot, tiles: ReadonlyArray<Tile>) {
  const { campaign: c, run, edit } = session;
  const clips = tiles.flatMap(({ asset, node }) =>
    asset?.kind === "video" ? [{ asset, node }] : [],
  );
  // With one shot the clip is the whole video, so every video is as long as its own clip.
  const only = c.draft.shots.length === 1;
  const lengthOf = ({ asset }: (typeof clips)[number]) =>
    only ? Math.floor((asset.durationSeconds ?? 0) * c.draft.format.fps) : 0;
  let length = shot.durationFrames;
  for (const [, group] of by(clips, (clip) => String(lengthOf(clip)))) {
    const [sample] = group;
    const frames = sample ? lengthOf(sample) : 0;
    if (frames > 0 && frames !== length) {
      if (
        !(await edit({ type: "shot.update", shotId: shot.id, patch: { durationFrames: frames } }))
      )
        return false;
      length = frames;
    }
    const ref = {
      type: "version.variations" as const,
      campaignId: c.id,
      shotId: shot.id,
      render: true,
    };
    const own = group.filter(({ asset, node }) => node.selected?.assetId === asset.id);
    const rest = by(
      group.filter((clip) => !own.includes(clip)),
      ({ node }) => node.id,
    );
    if (own.length) {
      const made = await run({
        ...ref,
        assetIds: own.map(({ asset }) => asset.id),
        openingNodeIds: own.map(({ node }) => node.id),
      });
      if (!made) return false;
    }
    for (const [nodeId, takes] of rest) {
      const node = shot.nodes.find((n) => n.id === nodeId);
      if (!node || (shot.outputNodeId !== nodeId && !(await edit(activateHook(shot, node)))))
        return false;
      if (!(await run({ ...ref, assetIds: takes.map(({ asset }) => asset.id) }))) return false;
    }
  }
  return true;
}

interface MakeProps {
  session: Session;
  /** The chat is open beside the clips, so it is told which one is being looked at. */
  chatting: boolean;
  /** Shows the cast and the set beside the clips. */
  ugc: boolean;
  nodes: boolean;
  setNodes: (open: boolean) => void;
  /** What the page was opened to have written. */
  asked: StudioWrites | null;
  go: (view: StudioView, ref?: string) => void;
  openLibrary: (start: LibraryStart) => void;
}

/** Where clips and pictures are made: what to ask for on the left, what came of it on the right. */
export function StudioMake({ initialRef, ...props }: MakeProps & { initialRef: string | null }) {
  const gt = useGT();
  const { campaign: c, edit, busy, environmentId } = props.session;
  const { shots } = c.draft;
  const words = { loose: gt`Single takes`, imported: gt`Imported` };
  const [preferred] = useVideoPreference(environmentId);
  const [arrived] = useState(() => {
    if (!initialRef || (!props.asked && initialRef === c.draft.test?.controlReleaseId)) return null;
    // A post is found by the clips in the version it went out with.
    const release = c.releases.find((r) => r.id === initialRef);
    const posted = release && c.versions.find((v) => v.id === release.versionId)?.clips[0];
    for (const shot of shots) {
      const tile = batchesOf(c, shot, words)
        .flatMap((b) => b.tiles)
        .find((t) =>
          [
            t.round?.id,
            t.run?.id,
            t.asset?.id,
            t.node.id,
            posted &&
              shot.id === posted.shotId &&
              posted.assetId === t.asset?.id &&
              (!posted.takeId || t.take?.id === posted.takeId) &&
              initialRef,
          ].some((id) => id === initialRef),
        );
      if (tile || shot.id === initialRef)
        return {
          shotId: shot.id,
          key: tile?.key ?? null,
          round: tile?.round?.id === initialRef ? tile.round : null,
        };
    }
    return null;
  });
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the brand record with the sample flag.
  const { client: brand } = c;
  const example = brand.demo
    ? c.releases.find((r) => r.id === initialRef && r.simulated)
    : undefined;
  const [shotId, setShotId] = useState(arrived?.shotId ?? (example ? shots[0]?.id : null));
  const shot =
    shots.find((s) => s.id === (shotId ?? initialRef)) ??
    shots.find((s) => s.id === c.view.shotId) ??
    shots[0];
  const step = shot && composerStep(c, shot);
  const newShot = () => {
    const edits = emptyShot(
      gt`Shot ${{ number: shots.length + 1 }}`,
      (props.ugc ? castingModel : startingModel)(
        videoDefault(preferred, c.connections, c.models),
        c.models,
      ),
    );
    const [first] = edits;
    if (first?.type !== "shot.add") return;
    void edit(...edits).then((saved) => {
      if (saved) setShotId(first.shotId);
    });
  };
  if (shot && step)
    return (
      <Workbench
        key={shot.id}
        {...props}
        shot={shot}
        step={step}
        // A shot that was only just added can arrive after the page does.
        asked={!initialRef || arrived || shot.id === initialRef ? props.asked : null}
        words={words}
        exampleId={example?.id}
        arrived={shot.id === arrived?.shotId ? arrived : null}
        settled={() => props.go(props.ugc ? "ugc" : "make", initialRef ?? undefined)}
        chooseShot={setShotId}
        newShot={newShot}
      />
    );
  return (
    <div className="m-auto">
      <Button
        variant="glass"
        disabled={busy || shot?.locked}
        onClick={() =>
          shot
            ? void edit({ type: "node.add", shotId: shot.id, nodeId: randomUUID(), kind: "video" })
            : newShot()
        }
      >
        <PlusIcon />
        {shot ? gt`Add a video step` : gt`Add a shot`}
      </Button>
    </div>
  );
}

function Workbench({
  session,
  shot,
  step,
  words,
  exampleId,
  arrived,
  settled,
  asked,
  chooseShot,
  newShot,
  chatting,
  ugc,
  nodes,
  setNodes,
  go,
  openLibrary,
}: MakeProps & {
  shot: StudioShot;
  step: StudioNode;
  words: { loose: string; imported: string };
  exampleId: string | undefined;
  /** What someone followed a link to: one clip, or a whole batch. */
  arrived: { key: string | null; round: StudioRound | null } | null;
  /** Takes the request out of the address, so coming back does not repeat it. */
  settled: () => void;
  chooseShot: (shotId: string) => void;
  newShot: () => void;
}) {
  const gt = useGT();
  const { campaign: c, edit, run, busy } = session;
  const { shots } = c.draft;
  const [show, setShow] = useState<Show>("all");
  const [focusKey, setFocusKey] = useState(arrived?.key ?? null);
  const [selected, select] = useState<ReadonlySet<string>>(new Set());
  const [viewing, setViewing] = useState<ReadonlyArray<string>>(
    arrived?.key && !arrived.round && !asked ? [arrived.key] : [],
  );
  /** Where only one of the two fits, which one is shown. */
  const [pane, setPane] = useState<"ask" | "clips">(arrived && !arrived.round ? "clips" : "ask");
  const [playing, setPlaying] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(() =>
    arrived?.round && approvalOf(session, arrived.round).paid.length > 0
      ? { roundId: arrived.round.id, pricing: false, fresh: false }
      : null,
  );
  const [repeating, setRepeating] = useState<Batch | null>(null);
  const [writing, setWriting] = useState<string | null>(null);
  const [flow, setFlow] = useState<StudioFlow | null>(null);
  const [wishes, wish] = useState<{ nodeId: string; write: StudioWrites } | null>(null);
  const results = useClipResults(session);
  const scene = useScene({ session, shot, step });
  const [sheet, openSheet] = useState<string | null>(null);
  /** The set is for whoever wants to place things. */
  const [arranging, arrange] = useState(false);
  /** Brings the cast back once there are takes to look at instead. */
  const [casting, showCast] = useState(false);
  const stage = ugc && arranging;
  const composer = useRef<ComposerHandle>(null);
  const wall = useRef<HTMLDivElement>(null);
  const all = batchesOf(c, shot, words);
  const batches =
    show === "all"
      ? all
      : all.flatMap((batch) => {
          const tiles = batch.tiles.filter((t) => (show === "kept" ? t.kept : failed(t)));
          return tiles.length ? [{ ...batch, tiles, columns: null }] : [];
        });
  const tiles = batches.flatMap((b) => b.tiles);
  const chosen = tiles.filter((t) => selected.has(t.key));
  const focused = tiles.find((t) => t.key === focusKey) ?? null;
  const pendingRound = c.draft.rounds?.find((r) => r.id === pending?.roundId);
  const steering = pending !== null && pendingRound !== undefined;

  /** Moves to a clip, and tells an open chat which one "this one" now is. */
  const look = (tile: Tile) => {
    setFocusKey(tile.key);
    if (chatting && !steering && tile.node.id !== c.view.nodeId)
      void run({ type: "view", campaignId: c.id, shotId: shot.id, nodeId: tile.node.id });
  };
  const focusOn = (key: string) => {
    const tile = tiles.find((t) => t.key === key);
    if (tile) look(tile);
    requestAnimationFrame(() => {
      wall.current?.querySelector<HTMLElement>(`[data-tile="${CSS.escape(key)}"]`)?.focus();
    });
  };
  const toggle = (tile: Tile) => {
    const next = new Set(selected);
    if (!next.delete(tile.key)) next.add(tile.key);
    select(next);
    look(tile);
  };
  /** Opens a clip. Once some are ticked, a click ticks the next one instead. */
  const pick = (tile: Tile, event: MouseEvent) => {
    if (event.shiftKey && focusKey) {
      const from = tiles.findIndex((t) => t.key === focusKey);
      const to = tiles.findIndex((t) => t.key === tile.key);
      select(
        new Set([
          ...selected,
          ...tiles.slice(Math.min(from, to), Math.max(from, to) + 1).map((t) => t.key),
        ]),
      );
      look(tile);
    } else if (event.metaKey || event.ctrlKey || selected.size > 0) toggle(tile);
    else {
      look(tile);
      setViewing([tile.key]);
    }
  };
  const judge = (which: ReadonlyArray<Tile>, verdict: "keep" | "cut") => {
    if (shot.locked) return;
    const done = which.every((t) => (verdict === "keep" ? t.kept : t.cut));
    const edits = which.flatMap(({ round, node, asset, take }): StudioEdit[] =>
      round
        ? verdict === "keep" && !asset
          ? []
          : [
              {
                type: "round.judge",
                roundId: round.id,
                nodeId: node.id,
                verdict: done ? "open" : verdict,
              },
            ]
        : verdict === "keep" && take && asset && !done
          ? [
              {
                type: "node.select",
                shotId: shot.id,
                nodeId: node.id,
                takeId: take.id,
                assetId: asset.id,
              },
            ]
          : [],
    );
    if (edits.length) void edit(...edits);
    if (verdict === "cut")
      for (const { round, take } of which)
        if (!round && take)
          void run({
            type: "take.approve",
            campaignId: c.id,
            takeId: take.id,
            approval: done ? "none" : "rejected",
          });
  };
  /** Brings a clip's whole recipe back to the composer, with its line or ready for new ones. */
  /** Puts a waiting price away. It is for the request the composer still shows. */
  const cancel = async () => {
    setPending(null);
    if (!pendingRound || !pending?.fresh) return;
    const untouched = all
      .find((b) => b.id === pendingRound.id)
      ?.tiles.every((t) => !t.asset && !t.run && t.node.modelId !== null);
    if (untouched) await edit({ type: "round.remove", roundId: pendingRound.id });
  };
  const change = async (tile: Tile, newLines = false, deferred = false) => {
    const from = changeFrom(c, shot, tile);
    if (!from || shot.locked) return;
    if (steering) await cancel();
    setViewing([]);
    select(new Set());
    setPane("ask");
    if (!(await edit(...from.edits))) return;
    writeBatchDraft(shot.id, from.step.id, newLines ? { ...from.draft, lines: "" } : from.draft);
    void run({ type: "view", campaignId: c.id, shotId: shot.id, nodeId: from.step.id });
    if (deferred) return true;
    if (newLines) requestAnimationFrame(() => composer.current?.write());
    else composer.current?.focus();
  };
  const answer = useEffectEvent(async () => {
    if (!asked) return;
    settled();
    const tile = all.flatMap((batch) => batch.tiles).find(({ key }) => key === arrived?.key);
    const from = asked === "lines" && tile ? changeFrom(c, shot, tile) : null;
    if (from && tile && !(await change(tile, true, true))) return;
    wish({ nodeId: from?.step.id ?? step.id, write: asked });
  });
  const answered = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Another page asked for something to be written, and this page is where it can be.
  useEffect(() => {
    if (answered.current) return;
    answered.current = true;
    void answer();
  }, []);
  const animate = async (tile: Tile) => {
    const video = shot.nodes.find((n) => n.kind === "video" && n.id === shot.outputNodeId);
    const target = video ?? shot.nodes.find((n) => n.kind === "video");
    const nodeId = target?.id ?? randomUUID();
    if (!tile.asset) return;
    if (steering) await cancel();
    const saved = await edit(
      ...(target
        ? []
        : [{ type: "node.add" as const, shotId: shot.id, nodeId, kind: "video" as const }]),
      {
        type: "node.input",
        shotId: shot.id,
        nodeId,
        port: "startFrame",
        inputs: [{ type: "asset", assetId: tile.asset.id }],
      },
    );
    if (!saved) return;
    setViewing([]);
    setPane("ask");
    void run({ type: "view", campaignId: c.id, shotId: shot.id, nodeId });
    composer.current?.focus();
  };
  const price = async (roundId: string, fresh: boolean) => {
    setPending({ roundId, pricing: true, fresh });
    await run({ type: "round.quote", campaignId: c.id, roundId });
    setPending((now) => (now?.roundId === roundId ? { ...now, pricing: false } : now));
  };
  const review = (batch: Batch) => {
    if (!batch.round) return;
    setPane("ask");
    const { unpriced } = approvalOf(session, batch.round);
    if (unpriced > 0) void price(batch.id, false);
    else setPending({ roundId: batch.id, pricing: false, fresh: false });
  };
  const approve = async () => {
    if (!pendingRound || pending?.pricing || busy) return;
    if (!(await approveRound(session, pendingRound))) return;
    setPending(null);
    setPane("clips");
    wall.current?.scrollTo({ top: 0 });
  };
  const open = (which: ReadonlyArray<Tile>) => {
    const ready = which.length > 1 ? which.filter((t) => t.asset).slice(0, 4) : which;
    if (ready.length) setViewing(ready.map((t) => t.key));
  };
  const beside = (key: string | null, by: 1 | -1) => {
    const index = tiles.findIndex((t) => t.key === key);
    return tiles[index === -1 ? 0 : Math.min(tiles.length - 1, Math.max(0, index + by))];
  };
  /** The nearest tile in the row above or below, wherever its batch put it. */
  const across = (by: 1 | -1) => {
    const items = [...(wall.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? [])];
    const from = items.find((item) => item.dataset.tile === focusKey)?.getBoundingClientRect();
    if (!from) return items[0]?.dataset.tile;
    const middle = from.left + from.width / 2;
    return items
      .flatMap((item) => {
        const box = item.getBoundingClientRect();
        const gap = by > 0 ? box.top - from.bottom : from.top - box.bottom;
        return gap >= 0
          ? [{ item, far: gap * 10 + Math.abs(box.left + box.width / 2 - middle) }]
          : [];
      })
      .toSorted((a, b) => a.far - b.far)[0]?.item.dataset.tile;
  };
  const target = chosen.length ? chosen : focused ? [focused] : [];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The wall is worked from the keyboard, wherever the focus is on this page.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const from = event.target instanceof Element ? event.target : null;
      if (from?.closest("[role=dialog], [role=menu], [role=alertdialog], [data-studio-chat]"))
        return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key === "Enter") {
        event.preventDefault();
        if (event.repeat) return;
        if (steering) void approve();
        else composer.current?.send();
        return;
      }
      if (event.key === "Escape") {
        if (steering) void cancel();
        else if (from?.closest(TYPING)) (from as HTMLElement).blur();
        else select(new Set());
        return;
      }
      if (from?.closest(TYPING) || event.altKey) return;
      if (mod) {
        if (event.key.toLowerCase() !== "z") return;
        event.preventDefault();
        void run({ type: event.shiftKey ? "redo" : "undo", campaignId: c.id });
        return;
      }
      // A focused button keeps its own Space. A tile opens instead.
      if (event.key === " " && !from?.closest("[data-tile]") && from?.closest("button, a")) return;
      const move = {
        ArrowLeft: () => beside(focusKey, -1)?.key,
        ArrowRight: () => beside(focusKey, 1)?.key,
        ArrowUp: () => across(-1),
        ArrowDown: () => across(1),
      }[event.key];
      if (move) {
        if (nodes) return;
        event.preventDefault();
        const next = move();
        if (!next) return;
        if (event.shiftKey) select(new Set([...selected, ...(focusKey ? [focusKey] : []), next]));
        focusOn(next);
        return;
      }
      const [one] = target;
      const act = {
        " ": () => open(target),
        k: () => judge(target, "keep"),
        x: () => judge(target, "cut"),
        e: () => {
          if (one) void change(one);
        },
        c: () => composer.current?.focus(),
        g: () => setNodes(!nodes),
      }[event.key.toLowerCase()];
      if (!act) return;
      event.preventDefault();
      act();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  });

  const focusStep: FocusShot = (item, node) => {
    chooseShot(item.id);
    void run({
      type: "view",
      campaignId: c.id,
      shotId: item.id,
      ...(node ? { nodeId: node.id } : {}),
    });
    setNodes(false);
  };
  const movies = chosen.filter((t) => t.asset?.kind === "video");
  const finish = async (which: ReadonlyArray<Tile>) => {
    if (await videosFrom(session, shot, which)) go("cut");
  };
  const act: ClipActions = {
    editFile: (id) => go("edit", id),
    judge: (tile, verdict) => judge([tile], verdict),
    change: (tile) => void change(tile),
    more: (tile) => void change(tile, true),
    animate: (tile) => void animate(tile),
    finish: shots.length === 1 ? (tile) => void finish([tile]) : null,
    place:
      shots.length > 1
        ? ({ asset, take, node }) => {
            if (!asset || !take) return;
            void edit(
              {
                type: "node.select",
                shotId: shot.id,
                nodeId: node.id,
                takeId: take.id,
                assetId: asset.id,
              },
              activateHook(shot, node),
            );
          }
        : null,
  };
  const counts = {
    kept: all.reduce((n, b) => n + b.tiles.filter((t) => t.kept).length, 0),
    failed: all.reduce((n, b) => n + b.tiles.filter(failed).length, 0),
  };
  const importTake = (file: File) => {
    const kind = file.type.startsWith("video/") ? "video" : "image";
    const home = step.kind === kind ? step : currentStep(c, shot, kind);
    const nodeId = home?.id ?? randomUUID();
    void (
      home ? Promise.resolve(true) : edit({ type: "node.add", shotId: shot.id, nodeId, kind })
    ).then((ready) => {
      if (ready) void session.upload(file, { shotId: shot.id, nodeId, as: "take" });
    });
  };
  const goShot = (shotId: string) => {
    chooseShot(shotId);
    void run({ type: "view", campaignId: c.id, shotId });
  };
  const planned = onlyPlanned(c) && !nodes;
  // The set is what there is to look at until something has been made.
  // A batch whose price is still being looked at has made nothing yet.
  const made = all.filter((batch) => !(pending?.fresh && batch.id === pending.roundId));
  const alone = ugc && made.length === 0 && shots.length === 1 && !nodes;
  const gallery = ugc && !nodes && !stage && (alone || casting);
  // Where only one side fits, the cast is picked from the composer until there is something to see.
  const side = alone && !stage ? "ask" : pane;
  const addShot = (
    <Button size="xs" variant="ghost-muted" disabled={busy} onClick={newShot}>
      <PlusIcon />
      {gt`Shot`}
    </Button>
  );
  return (
    <div className="@container/make flex min-h-0 flex-1">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col @min-[46rem]/make:flex-row">
        <div
          className={cn(
            "flex shrink-0 justify-center border-b p-1 @min-[46rem]/make:hidden",
            alone && !stage && "hidden",
          )}
        >
          <ToggleGroup
            aria-label={gt`Show`}
            value={[side]}
            onValueChange={([next]) => {
              if (next === "ask" || next === "clips") setPane(next);
            }}
          >
            <ToggleGroupItem value="ask">{gt`Create`}</ToggleGroupItem>
            <ToggleGroupItem value="clips">{stage ? gt`Set` : gt`Takes`}</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col @min-[46rem]/make:flex @min-[46rem]/make:w-84 @min-[46rem]/make:flex-none @min-[46rem]/make:border-e",
            side === "clips" && "hidden",
          )}
        >
          <BatchComposer
            key={shot.id + step.id}
            ref={composer}
            approval={
              pendingRound && pending ? (
                <BatchApproval
                  session={session}
                  round={pendingRound}
                  pricing={pending.pricing}
                  price={() => void price(pendingRound.id, pending.fresh)}
                  approve={() => void approve()}
                  cancel={() => void cancel()}
                />
              ) : null
            }
            ugc={ugc}
            beside={gallery}
            arrange={
              arranging
                ? null
                : () => {
                    arrange(true);
                    setPane("clips");
                  }
            }
            writing={writing === step.id}
            write={setWriting}
            wish={wishes?.nodeId === step.id ? wishes.write : null}
            granted={() => wish(null)}
            session={session}
            shot={shot}
            step={step}
            name={gt`Batch ${{ number: 1 + (c.draft.rounds?.length ?? 0) }}`}
            sent={({ id, paid }) => {
              select(new Set());
              setShow("all");
              showCast(false);
              setNodes(false);
              wall.current?.scrollTo({ top: 0 });
              if (paid) void price(id, true);
              else setPane("clips");
            }}
          />
        </div>
        <div
          className={cn(
            "relative flex min-h-0 min-w-0 flex-1 flex-col @min-[46rem]/make:flex",
            side === "ask" && "hidden",
          )}
        >
          {/* A price is for the cast it was asked for. Change goes back to picking. */}
          {stage ? (
            <div className={cn("shrink-0", steering && "opacity-60")} inert={steering}>
              <CastShelf
                session={session}
                shot={shot}
                step={step}
                scene={scene}
                sheet={sheet}
                openSheet={openSheet}
              />
            </div>
          ) : null}
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 scrollbar-gutter-both flex-col",
              (stage || alone) && "overflow-y-auto",
              stage && "@min-[72rem]/make:flex-row @min-[72rem]/make:overflow-hidden",
            )}
          >
            {alone && !stage ? (
              <div
                className={cn("mx-auto w-full max-w-4xl p-5", steering && "opacity-60")}
                inert={steering}
              >
                <CastGallery session={session} shot={shot} step={step} />
              </div>
            ) : null}
            {stage ? (
              <div
                inert={steering}
                className={cn(
                  "shrink-0 @min-[72rem]/make:overflow-y-auto",
                  steering && "opacity-60",
                  alone ? "w-full" : "@min-[72rem]/make:w-88 @min-[72rem]/make:border-e",
                )}
              >
                <SceneStage
                  session={session}
                  shot={shot}
                  step={step}
                  scene={scene}
                  openSheet={openSheet}
                  close={() => {
                    arrange(false);
                    setPane("ask");
                  }}
                />
              </div>
            ) : null}
            <div
              className={cn(
                "relative flex min-w-0 flex-1 flex-col",
                stage ? "min-h-96 @min-[72rem]/make:min-h-0" : "min-h-0",
                alone && "hidden",
              )}
            >
              <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-4 pt-3 pb-1">
                {shots.length > 1 && !planned ? (
                  <Sequence session={session} shot={shot} choose={goShot} />
                ) : null}
                {shots.length > 1 ? addShot : null}
                {ugc && !stage && !nodes && !alone ? (
                  <ToggleGroup
                    size="sm"
                    aria-label={gt`Beside the prompt`}
                    value={[casting ? "cast" : "takes"]}
                    onValueChange={([next]) => {
                      if (next) showCast(next === "cast");
                    }}
                  >
                    <ToggleGroupItem value="takes">{gt`Takes`}</ToggleGroupItem>
                    <ToggleGroupItem value="cast">{gt`Cast`}</ToggleGroupItem>
                  </ToggleGroup>
                ) : null}
                <span className="ms-auto" />
                {gallery ? null : counts.kept || counts.failed || show !== "all" ? (
                  <Choice<Show>
                    size="xs"
                    label={gt`Show`}
                    value={show}
                    options={[
                      { id: "all", name: gt`Everything` },
                      { id: "kept", name: gt`Kept · ${{ count: counts.kept }}` },
                      { id: "failed", name: gt`Failed · ${{ count: counts.failed }}` },
                    ]}
                    onChange={setShow}
                  />
                ) : null}
                {shots.length > 1 || ugc ? null : addShot}
                {ugc && !nodes ? null : (
                  <>
                    <IconAction
                      label={gt`Save as workflow`}
                      size="icon-xs"
                      disabled={busy}
                      onClick={() => openLibrary("save")}
                    >
                      <BookmarkPlusIcon />
                    </IconAction>
                    <IconAction
                      label={nodes ? gt`Show clips` : gt`Show as nodes`}
                      size="icon-xs"
                      pressed={nodes}
                      onClick={() => setNodes(!nodes)}
                    >
                      {nodes ? <LayoutGridIcon /> : <WorkflowIcon />}
                    </IconAction>
                  </>
                )}
                <ImportButton
                  label={gt`Bring in my own clip or picture`}
                  size="icon-xs"
                  disabled={busy || shot.locked}
                  accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm,video/quicktime"
                  onFile={importTake}
                />
              </div>
              {c.draft.inspiration && all.length === 0 && !nodes && !gallery ? (
                <Inspiration session={session} inspiration={c.draft.inspiration} />
              ) : null}
              {nodes ? (
                <Suspense fallback={null}>
                  <Graph
                    shot={shot}
                    focused
                    session={session}
                    flow={flow}
                    onFlow={setFlow}
                    focus={focusStep}
                  />
                </Suspense>
              ) : casting && gallery ? (
                <div className="min-h-0 flex-1 scrollbar-gutter-both overflow-y-auto">
                  <div
                    className={cn("mx-auto w-full max-w-4xl p-5", steering && "opacity-60")}
                    inert={steering}
                  >
                    <CastGallery session={session} shot={shot} step={step} />
                  </div>
                </div>
              ) : batches.length ? (
                <StudioWall
                  ref={wall}
                  session={session}
                  shot={shot}
                  batches={batches}
                  selected={selected}
                  focusKey={focusKey ?? tiles[0]?.key ?? null}
                  playing={playing}
                  covered={chosen.length > 0}
                  results={results}
                  handlers={{
                    pick,
                    toggle,
                    judge: (tile, verdict) => judge([tile], verdict),
                    play: (id) => setPlaying(playing === id ? null : id),
                    approve: review,
                    repeat: setRepeating,
                  }}
                />
              ) : show === "all" ? (
                <StudioPlan
                  importTake={importTake}
                  openWorkflows={
                    c.workflows?.some((w) => !w.archived) ? () => openLibrary("workflows") : null
                  }
                  session={session}
                  shot={shot}
                  step={step}
                  exampleId={exampleId}
                  planned={planned}
                  choose={goShot}
                />
              ) : (
                <div className="m-auto grid justify-items-center gap-3 p-6 text-sm text-muted-foreground">
                  {show === "kept" ? gt`No takes kept yet` : gt`No failed takes`}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setShow("all")}
                  >{gt`Show all takes`}</Button>
                </div>
              )}
              {chosen.length && !nodes && !gallery ? (
                <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-3">
                  <div
                    role="toolbar"
                    aria-label={gt`${{ count: chosen.length }} selected`}
                    className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto dropdown-glass rounded-xl border p-1 text-sm shadow-lg"
                  >
                    <IconAction label={gt`Clear the selection`} onClick={() => select(new Set())}>
                      <XIcon />
                    </IconAction>
                    <span className="pe-2 whitespace-nowrap text-muted-foreground tabular-nums">
                      {gt`${{ count: chosen.length }} selected`}
                    </span>
                    {chosen.length > 1 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!chosen.some((t) => t.asset)}
                        onClick={() => open(chosen)}
                      >
                        <Columns2Icon />
                        {chosen.length > 4 ? gt`Compare first 4` : gt`Compare`}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={shot.locked || !chosen.some((t) => t.asset)}
                      onClick={() => judge(chosen, "keep")}
                    >
                      <CheckIcon />
                      {chosen.every((t) => t.kept && t.round) ? gt`Unkeep` : gt`Keep`}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={shot.locked}
                      onClick={() => judge(chosen, "cut")}
                    >
                      {chosen.every((t) => t.cut) ? gt`Put back` : gt`Skip`}
                    </Button>
                    <PutOnPage
                      session={session}
                      assets={movies.flatMap(({ asset }) => asset ?? [])}
                      variant="ghost"
                      size="sm"
                    />
                    {movies.length > 1 || (movies.length === 1 && shots.length === 1) ? (
                      <Button
                        size="sm"
                        variant="send"
                        disabled={shot.locked || busy}
                        onClick={() => void finish(movies)}
                      >
                        <ClapperboardIcon />
                        {movies.length > 1
                          ? gt`Make ${{ count: movies.length }} videos`
                          : gt`Make the video`}
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      {viewing.length ? (
        <ClipViewer
          session={session}
          shot={shot}
          tiles={all.flatMap((b) => b.tiles).filter((t) => viewing.includes(t.key))}
          act={act}
          results={results}
          step={(by) => {
            const index = tiles.findIndex((t) => t.key === viewing[0]);
            const next = tiles[(index + by + tiles.length) % tiles.length];
            if (!next) return;
            setViewing([next.key]);
            look(next);
          }}
          close={() => {
            const [key] = viewing;
            setViewing([]);
            if (key) focusOn(key);
          }}
        />
      ) : null}
      {repeating?.round ? (
        <SeriesEditor
          session={session}
          from={{
            shotId: shot.id,
            nodeId: repeating.round.baseNodeId,
            variable: repeating.round.variable,
          }}
          close={() => setRepeating(null)}
        />
      ) : null}
    </div>
  );
}
