import type { StudioCharacter } from "@t3tools/contracts";
import { isPerson, sheetViews } from "@t3tools/shared/studio/sheet";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  FlipHorizontal2Icon,
  ImagePlusIcon,
  LayersIcon,
  RulerIcon,
  ScissorsIcon,
  Trash2Icon,
  UsersRoundIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Choice } from "./Choice";
import { useCutout, type Cutout } from "./cutout";
import { IconAction } from "./IconAction";
import { drawScene, guessShows, heightsOf, pictureOf, whoIs, type SceneItem } from "./scene";
import { heightText } from "./SizeFields";
import type { StepProps } from "./StepControls";
import { Activity } from "./StudioLoading";
import { Frame, ImportButton, PictureButton, shapeOf } from "./StudioMedia";
import { useFileDrop } from "./useFileDrop";
import { CAST_DRAG, type Scene } from "./useScene";
import { useViewNames } from "./viewNames";

const NUDGE = 0.01;
/** The window less everything around the set, so the set and its toolbar show together. */
const TALLEST = "clamp(20rem, 100vh - 21rem, 46rem)";
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function Piece({
  environmentId,
  item,
  who,
  name,
  height,
  ratio,
  selected,
  locked,
  loaded,
  lost,
  select,
  change,
  commit,
  remove,
  layer,
}: {
  environmentId: StepProps["session"]["environmentId"];
  item: SceneItem;
  who: StudioCharacter | null;
  name: string;
  /** Share of the frame's height. */
  height: number;
  /** The frame's width for each unit of its height. */
  ratio: number;
  selected: boolean;
  locked: boolean;
  loaded: (cutout: Cutout) => void;
  lost: () => void;
  select: () => void;
  change: (patch: Partial<SceneItem>) => void;
  commit: () => void;
  remove: () => void;
  layer: (by: 1 | -1) => void;
}) {
  const gt = useGT();
  const { cutout, failed } = useCutout(
    environmentId,
    pictureOf(item, who) ?? null,
    item.whole === true || item.backdrop === true,
    who !== null && isPerson(who),
  );
  const drag = useRef<{
    kind: "move" | "size" | "turn";
    x: number;
    y: number;
    item: SceneItem;
    height: number;
    frame: DOMRect;
    moved: boolean;
  } | null>(null);
  const begin = (kind: "move" | "size" | "turn") => (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    select();
    const frame = event.currentTarget.closest("[data-scene]")?.getBoundingClientRect();
    if (!frame || locked) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { kind, x: event.clientX, y: event.clientY, item, height, frame, moved: false };
  };
  const follow = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    if (!from) return;
    const { frame } = from;
    const dx = event.clientX - from.x;
    const dy = event.clientY - from.y;
    if (!from.moved && Math.hypot(dx, dy) < 3) return;
    from.moved = true;
    const middle = {
      x: frame.left + from.item.x * frame.width,
      y: frame.top + from.item.y * frame.height,
    };
    if (from.kind === "move")
      change({
        x: clamp(from.item.x + dx / frame.width, -0.3, 1.3),
        y: clamp(from.item.y + dy / frame.height, -0.3, 1.3),
      });
    else if (from.kind === "size") {
      const before = Math.hypot(from.x - middle.x, from.y - middle.y) || 1;
      const now = Math.hypot(event.clientX - middle.x, event.clientY - middle.y);
      change({ height: clamp((from.height * now) / before, 0.02, 4), loose: true });
    } else {
      const turn =
        (Math.atan2(event.clientY - middle.y, event.clientX - middle.x) * 180) / Math.PI + 90;
      const near = Math.round(turn / 15) * 15;
      change({ turn: Math.abs(turn - near) < 3 ? near % 360 : turn });
    }
  };
  const end = () => {
    const { current } = drag;
    drag.current = null;
    if (current?.moved) commit();
  };
  const handlers = (kind: "move" | "size" | "turn") => ({
    onPointerDown: begin(kind),
    onPointerMove: follow,
    onPointerUp: end,
    onPointerCancel: end,
  });
  const key = (event: KeyboardEvent) => {
    if (locked || event.metaKey || event.ctrlKey || event.altKey) return;
    const far = event.shiftKey ? NUDGE * 5 : NUDGE;
    const act = {
      ArrowLeft: () => change({ x: item.x - far }),
      ArrowRight: () => change({ x: item.x + far }),
      ArrowUp: () => change({ y: item.y - far }),
      ArrowDown: () => change({ y: item.y + far }),
      "+": () => change({ height: height * 1.05, loose: true }),
      "=": () => change({ height: height * 1.05, loose: true }),
      "-": () => change({ height: height / 1.05, loose: true }),
      "]": () => layer(1),
      "[": () => layer(-1),
      Delete: remove,
      Backspace: remove,
    }[event.key];
    if (!act) return;
    event.preventDefault();
    event.stopPropagation();
    act();
  };
  const released = (event: KeyboardEvent) => {
    if (/^Arrow|^[+=-]$/u.test(event.key)) commit();
  };
  if (item.backdrop)
    return cutout ? (
      <img
        ref={() => loaded(cutout)}
        src={cutout.url}
        alt={name}
        draggable={false}
        className={cn("absolute inset-0 size-full object-cover", item.flip && "-scale-x-100")}
      />
    ) : failed ? (
      <span ref={() => lost()} hidden />
    ) : null;
  const shape = cutout ?? { width: 3, height: 4 };
  return (
    <div
      className="absolute"
      style={{
        left: `${item.x * 100}%`,
        top: `${item.y * 100}%`,
        height: `${height * 100}%`,
        width: `${((height * shape.width) / shape.height / ratio) * 100}%`,
        transform: `translate(-50%, -50%) rotate(${item.turn}deg)`,
      }}
    >
      <button
        type="button"
        aria-label={gt`${{ name }}. Arrow keys move it, plus and minus resize it.`}
        aria-pressed={selected}
        {...handlers("move")}
        onKeyDown={key}
        onKeyUp={released}
        onFocus={select}
        className={cn(
          "block size-full touch-none outline-none",
          locked ? "cursor-default" : "cursor-grab active:cursor-grabbing",
        )}
      >
        {cutout ? (
          <img
            ref={() => loaded(cutout)}
            src={cutout.url}
            alt=""
            draggable={false}
            className={cn("pointer-events-none size-full select-none", item.flip && "-scale-x-100")}
          />
        ) : (
          <span
            {...(failed ? { ref: () => lost() } : {})}
            className="grid size-full place-items-center rounded-lg bg-muted/60 text-xs text-muted-foreground"
          >
            {failed ? gt`Picture unavailable` : <Activity />}
          </span>
        )}
      </button>
      {selected && !locked ? (
        <span className="pointer-events-none absolute top-1/2 left-1/2 size-full min-h-12 min-w-12 -translate-1/2">
          <span className="absolute inset-0 rounded-xs ring-2 ring-foreground/80" />
          <span
            aria-hidden
            {...handlers("size")}
            className="pointer-events-auto absolute -end-2 -bottom-2 size-4 cursor-nwse-resize touch-none rounded-full border-2 border-foreground bg-background"
          />
          <span
            aria-hidden
            {...handlers("turn")}
            className="pointer-events-auto absolute -top-7 left-1/2 size-4 -translate-x-1/2 cursor-grab touch-none rounded-full border-2 border-foreground bg-background"
          />
        </span>
      ) : null}
    </div>
  );
}

/** Every side of whoever is being looked at. Picking one turns them that way on the set. */
function Views({
  session,
  item,
  who,
  locked,
  pick,
  openSheet,
}: {
  session: StepProps["session"];
  item: SceneItem;
  who: StudioCharacter;
  locked: boolean;
  pick: (assetId: string) => void;
  openSheet: () => void;
}) {
  const gt = useGT();
  const nameOf = useViewNames();
  const views = who.references.filter((ref) => ref.approval === "approved");
  const missing = sheetViews(who.kind).filter(
    ({ role }) => !views.some((ref) => ref.role === role),
  ).length;
  const size = who.profile?.size;
  const current = pictureOf(item, who);
  return (
    <div
      role="group"
      aria-label={gt`Views of ${{ name: who.name }}`}
      style={{ "--tallest": TALLEST } as CSSProperties}
      className="grid w-full min-w-0 content-start gap-2 text-xs @min-[26rem]/set:max-h-(--tallest) @min-[26rem]/set:w-20 @min-[26rem]/set:shrink-0 @min-[26rem]/set:overflow-y-auto @min-[26rem]/set:[scrollbar-width:none] @min-[40rem]/set:max-h-none @min-[40rem]/set:w-56"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="truncate text-sm font-medium" dir="auto">
          {who.name}
        </span>
        {size ? (
          <span className="shrink-0 text-muted-foreground">{heightText(size, isPerson(who))}</span>
        ) : null}
      </div>
      <div className="flex gap-2 overflow-x-auto [scrollbar-width:none] @min-[26rem]/set:grid @min-[26rem]/set:overflow-visible @min-[40rem]/set:grid-cols-2">
        {views.map((ref) => (
          <div
            key={ref.assetId}
            className="grid w-20 shrink-0 gap-1 text-center @min-[40rem]/set:w-auto"
          >
            <PictureButton
              label={gt`Show ${{ view: nameOf(ref.role) }}`}
              picked={ref.assetId === current}
              disabled={locked}
              onClick={() => pick(ref.assetId)}
              className="aspect-[3/4] w-full rounded-xl opacity-100"
            >
              <Frame
                environmentId={session.environmentId}
                asset={session.campaign.assets.find((asset) => asset.id === ref.assetId)}
                thumbnail
              />
            </PictureButton>
            <span className="truncate">{nameOf(ref.role)}</span>
          </div>
        ))}
        <button
          type="button"
          onClick={openSheet}
          className="grid aspect-[3/4] w-20 shrink-0 cursor-pointer place-content-center justify-items-center gap-1.5 self-start rounded-xl border border-dashed border-foreground/20 text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring @min-[40rem]/set:w-auto"
        >
          <LayersIcon className="size-4" />
          {missing > 0 ? gt`Add views` : gt`Open sheet`}
        </button>
      </div>
    </div>
  );
}

/** A free place to put people, products and pictures together, at the size they really are. */
export function SceneStage({
  scene,
  openSheet,
  close,
  ...props
}: StepProps & {
  scene: Scene;
  openSheet: (id: string) => void;
  /** Back to letting the model place everything. */
  close: () => void;
}) {
  const gt = useGT();
  const { session, shot } = props;
  const { campaign: c, environmentId, busy } = session;
  const { items } = scene;
  const [selectedId, select] = useState<string | null>(null);
  const [shapes, learn] = useState<ReadonlyMap<string, Cutout>>(new Map());
  /** Which picture of each piece has arrived or failed. Another view has to arrive again. */
  const [settled, settle] = useState<ReadonlyMap<string, string>>(new Map());
  const [drawing, wait] = useState(false);
  /** Something was put in place by hand, so leaving should not lose it. */
  const [arranged, arrange] = useState(false);
  const latest = useRef(items);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A drag commits from pointer events, after the render that moved it.
  useEffect(() => {
    latest.current = items;
  }, [items]);
  const { format } = c.draft;
  const { locked } = shot;
  const heights = heightsOf(items, c.characters, shapes);
  const selected = items.find((item) => item.id === selectedId) ?? null;
  const who = selected && whoIs(selected, c.characters);
  const nameOf = (item: SceneItem) => {
    const { input } = item;
    return (
      whoIs(item, c.characters)?.name ??
      (input.type === "asset" ? c.assets.find((a) => a.id === input.assetId)?.name : undefined) ??
      gt`Picture`
    );
  };
  const viewKey = (item: SceneItem) =>
    `${pictureOf(item, whoIs(item, c.characters)) ?? ""}/${String(item.whole === true)}`;
  const arrived = (item: SceneItem) => {
    const key = viewKey(item);
    if (settled.get(item.id) !== key) settle((now) => new Map(now).set(item.id, key));
  };
  const patched = (id: string, patch: Partial<SceneItem>) =>
    latest.current.map((item) => (item.id === id ? { ...item, ...patch } : item));
  const change = (id: string, patch: Partial<SceneItem>) => {
    const next = patched(id, patch);
    latest.current = next;
    arrange(true);
    scene.move(next);
  };
  const set = (id: string, patch: Partial<SceneItem>) => {
    arrange(true);
    void scene.save(patched(id, patch));
  };
  const layer = (item: SceneItem, by: 1 | -1) => {
    const from = items.indexOf(item);
    const to = clamp(from + by, items[0]?.backdrop ? 1 : 0, items.length - 1);
    if (to === from) return;
    arrange(true);
    void scene.save(items.toSpliced(from, 1).toSpliced(to, 0, item));
  };
  const upload = async (file: File) => {
    const saved = await session.upload(file);
    if (!saved?.id) return;
    arrange(true);
    await scene.addPicture(saved.id);
  };
  const { over, handlers } = useFileDrop((files) => {
    const picture = files.find((file) => file.type.startsWith("image/"));
    if (picture && !shot.locked) void upload(picture);
  });
  // A layout drawn too early would leave somebody out.
  const cutting = items.some((item) => settled.get(item.id) !== viewKey(item));
  const takes = scene.takesReferences && items.length > 0 && (scene.guiding || scene.room);
  const crammed = arranged && scene.takesReferences && items.length > 0 && !takes;
  const draw = async () => {
    wait(true);
    const blob = await drawScene(items, heights, shapes, format);
    const saved =
      blob && (await session.upload(new File([blob], gt`Layout` + ".png", { type: "image/png" })));
    const used = saved?.id ? await scene.guide(saved.id) : null;
    wait(false);
    if (used) arrange(false);
    return used !== null;
  };
  const guide = () => {
    if (!scene.guiding || scene.outdated) return void draw();
    arrange(false);
    void scene.guide(null);
  };
  const finish = async () => {
    const waiting = scene.guiding ? scene.outdated : arranged;
    if (!locked && takes && waiting && !(await draw())) return;
    close();
  };
  const measured = [...heights.values()].some(({ real }) => real);
  const unmeasured = items.flatMap((item) => {
    const subject = whoIs(item, c.characters);
    return subject?.kind === "product" && !subject.profile?.size ? [subject] : [];
  })[0];
  const crowd = items.some((item) => {
    const subject = whoIs(item, c.characters);
    return subject && isPerson(subject);
  });
  const state = selected ? heights.get(selected.id) : undefined;
  const shows = selected
    ? (selected.shows ??
      guessShows(
        who?.references.find((ref) => ref.assetId === pictureOf(selected, who))?.role,
        shapes.get(selected.id),
      ))
    : 0.5;
  const framings = [
    { id: "0.17", name: gt`Face only` },
    { id: "0.3", name: gt`Chest up` },
    { id: "0.5", name: gt`Waist up` },
    { id: "0.75", name: gt`Knees up` },
    { id: "1", name: gt`Whole body` },
  ];
  const viewed =
    selected && who
      ? selected
      : (items.find((item) => {
          const subject = whoIs(item, c.characters);
          return subject && isPerson(subject);
        }) ?? items.find((item) => whoIs(item, c.characters)));
  const viewedWho = viewed ? whoIs(viewed, c.characters) : null;
  const [arriving, setArriving] = useState(false);
  const carries = (event: DragEvent) => event.dataTransfer.types.includes(CAST_DRAG);
  const cast = {
    onDragOver: (event: DragEvent) => {
      if (!carries(event) || shot.locked) return handlers.onDragOver(event);
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setArriving(true);
    },
    onDragLeave: (event: DragEvent<Element>) => {
      setArriving(false);
      handlers.onDragLeave(event);
    },
    onDrop: (event: DragEvent) => {
      if (!carries(event)) return handlers.onDrop(event);
      event.preventDefault();
      setArriving(false);
      const id = event.dataTransfer.getData(CAST_DRAG);
      const subject = c.characters.find((item) => item.id === id);
      if (!subject || shot.locked || busy) return;
      const frame = event.currentTarget.getBoundingClientRect();
      arrange(true);
      void scene.drop(subject, {
        x: clamp((event.clientX - frame.left) / frame.width, 0, 1),
        y: clamp((event.clientY - frame.top) / frame.height, 0, 1),
      });
    },
  };
  return (
    <section aria-label={gt`Set`} className="@container/set flex min-h-0 flex-col gap-2 p-3">
      <div className="flex items-center gap-1 text-sm">
        <h2 className="font-medium">{gt`Set`}</h2>
        <span className="ms-auto" />
        <ImportButton
          label={gt`Put a picture in the set`}
          size="icon-xs"
          accept="image/png,image/jpeg,image/webp"
          disabled={locked || busy}
          onFile={(file) => void upload(file)}
        >
          <ImagePlusIcon />
        </ImportButton>
        <Button
          size="xs"
          variant={scene.guiding && !scene.outdated ? "secondary" : "outline"}
          aria-pressed={scene.guiding && !scene.outdated}
          disabled={locked || busy || drawing || cutting || !takes}
          onClick={guide}
        >
          {drawing ? <Activity /> : null}
          {scene.guiding
            ? scene.outdated
              ? gt`Update the layout`
              : gt`Layout in use`
            : gt`Use this layout`}
        </Button>
        <Button
          size="xs"
          variant="ghost"
          disabled={drawing || busy || cutting}
          onClick={() => void finish()}
        >
          {gt`Done`}
        </Button>
      </div>
      <div className="flex flex-col items-center gap-4 @min-[26rem]/set:flex-row @min-[26rem]/set:items-start @min-[26rem]/set:justify-center">
        <div
          className="flex w-full min-w-0 flex-col gap-2"
          style={{ maxWidth: `calc(${TALLEST} * ${format.width / format.height})` }}
        >
          <div
            {...handlers}
            {...cast}
            data-scene=""
            onPointerDown={() => select(null)}
            className={cn(
              "relative w-full overflow-hidden rounded-xl border bg-muted/60",
              (over || arriving) && "border-foreground bg-accent",
            )}
            style={shapeOf(c)}
          >
            {items.map((item) => (
              <Piece
                key={item.id}
                environmentId={environmentId}
                item={item}
                who={whoIs(item, c.characters)}
                name={nameOf(item)}
                height={heights.get(item.id)?.height ?? item.height}
                ratio={format.width / format.height}
                selected={item.id === selectedId}
                locked={locked}
                loaded={(cutout) => {
                  if (shapes.get(item.id)?.canvas !== cutout.canvas)
                    learn((now) => new Map(now).set(item.id, cutout));
                  arrived(item);
                }}
                lost={() => {
                  if (shapes.has(item.id))
                    learn((now) => new Map([...now].filter(([id]) => id !== item.id)));
                  arrived(item);
                }}
                select={() => select(item.id)}
                change={(patch) => change(item.id, patch)}
                commit={() => void scene.save(latest.current)}
                remove={() => {
                  select(null);
                  void scene.remove(item);
                }}
                layer={(by) => layer(item, by)}
              />
            ))}
            {items.length === 0 ? (
              <div className="absolute inset-0 grid place-content-center justify-items-center gap-2 p-6 text-center text-sm text-muted-foreground">
                <UsersRoundIcon className="size-5" />
                {gt`Drag a person and a product here, or click them above.`}
                <span className="text-xs">{gt`Or skip this and just describe the shot.`}</span>
              </div>
            ) : null}
          </div>
          {selected ? (
            <div
              role="toolbar"
              aria-label={gt`Change ${{ name: nameOf(selected) }}`}
              className="flex flex-wrap items-center justify-center gap-0.5 text-xs"
            >
              {state?.anchor || (who && isPerson(who)) ? (
                <Choice
                  size="xs"
                  label={gt`How much of ${{ name: nameOf(selected) }} the picture shows`}
                  value={
                    framings.toSorted(
                      (a, b) => Math.abs(Number(a.id) - shows) - Math.abs(Number(b.id) - shows),
                    )[0]?.id ?? "0.5"
                  }
                  options={framings}
                  onChange={(next) => set(selected.id, { shows: Number(next) })}
                />
              ) : null}
              {who?.kind === "product" || (who && isPerson(who) && !state?.anchor) ? (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-pressed={state?.real === true}
                  disabled={busy}
                  onClick={() => {
                    if (who.kind === "product" && !who.profile?.size) return openSheet(who.id);
                    set(selected.id, {
                      loose: state?.real === true,
                      height: state?.height ?? selected.height,
                    });
                  }}
                >
                  <RulerIcon />
                  {who.kind === "product" && !who.profile?.size
                    ? gt`Set its real size`
                    : state?.real
                      ? gt`True size`
                      : gt`Back to true size`}
                </Button>
              ) : null}
              <IconAction
                label={gt`Flip`}
                size="icon-xs"
                onClick={() => set(selected.id, { flip: !selected.flip })}
              >
                <FlipHorizontal2Icon />
              </IconAction>
              <IconAction
                label={selected.whole ? gt`Cut out the background` : gt`Keep the background`}
                size="icon-xs"
                pressed={!selected.whole && shapes.get(selected.id)?.cut === true}
                onClick={() => set(selected.id, { whole: !selected.whole })}
              >
                <ScissorsIcon />
              </IconAction>
              <IconAction
                label={gt`Bring forward`}
                size="icon-xs"
                onClick={() => layer(selected, 1)}
              >
                <ArrowUpIcon />
              </IconAction>
              <IconAction label={gt`Send back`} size="icon-xs" onClick={() => layer(selected, -1)}>
                <ArrowDownIcon />
              </IconAction>
              <IconAction
                label={gt`Take ${{ name: nameOf(selected) }} out of the set`}
                size="icon-xs"
                onClick={() => {
                  select(null);
                  void scene.remove(selected);
                }}
              >
                <Trash2Icon />
              </IconAction>
              {state?.real && who?.kind === "product" ? (
                <label className="flex w-full items-center justify-center gap-2 text-muted-foreground">
                  {gt`Closer to the camera`}
                  <input
                    type="range"
                    min={1}
                    max={2.5}
                    step={0.05}
                    value={selected.near ?? 1}
                    onChange={(event) =>
                      change(selected.id, { near: Number(event.currentTarget.value) })
                    }
                    onPointerUp={() => void scene.save(latest.current)}
                    onKeyUp={() => void scene.save(latest.current)}
                    className="w-28 accent-foreground"
                  />
                </label>
              ) : null}
            </div>
          ) : items.length > 0 && !crammed ? (
            <p className="text-center text-xs text-pretty text-muted-foreground">
              {!scene.takesReferences ? (
                gt`This model starts from one picture. Make the picture first, then animate it.`
              ) : unmeasured ? (
                <Button size="xs" variant="ghost" onClick={() => openSheet(unmeasured.id)}>
                  <RulerIcon />
                  {gt`Set the real size of ${{ name: unmeasured.name }}`}
                </Button>
              ) : measured ? (
                gt`Shown at true size next to each other.`
              ) : crowd ? (
                gt`Move, resize and turn anything. Nothing here is final.`
              ) : (
                gt`Add a person to see the real scale.`
              )}
            </p>
          ) : null}
          {crammed ? (
            <p role="status" className="text-center text-xs text-pretty text-warning-foreground">
              {gt`This model has no room left for the layout. Remove a picture to use it.`}
            </p>
          ) : null}
        </div>
        {viewed && viewedWho ? (
          <Views
            session={session}
            item={viewed}
            who={viewedWho}
            locked={locked || busy}
            pick={(assetId) => {
              select(viewed.id);
              const { shows: _, ...rest } = viewed;
              arrange(true);
              void scene.save(items.map((item) => (item === viewed ? { ...rest, assetId } : item)));
            }}
            openSheet={() => openSheet(viewedWho.id)}
          />
        ) : null}
      </div>
    </section>
  );
}
