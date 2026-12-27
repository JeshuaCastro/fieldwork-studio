import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import type { StudioChatGroup, StudioCommand } from "@t3tools/contracts";
import { UNCONFIGURED_REFERENCE_LIMIT } from "@t3tools/shared/studio/draft";
import { currentDirection, directionsOf } from "@t3tools/shared/studio/directions";
import { useGT } from "gt-react";
import {
  ApertureIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  ClapperboardIcon,
  Columns2Icon,
  CopyIcon,
  EllipsisIcon,
  ImagePlusIcon,
  LayersPlusIcon,
  PencilLineIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
  UsersRoundIcon,
} from "lucide-react";
import { Fragment, useState, type MouseEvent } from "react";
import { inputsOf } from "@t3tools/shared/studio/graph";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
  DialogPopup,
} from "../ui/dialog";
import { cn, randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Count } from "../FieldworkDetails";
import { chatClips, shotClip, startOf, frameAt, type BoardClip, type BoardRow } from "./boardClips";
import { BoardLane, FramePicture } from "./BoardLane";
import { askAboutFrames, askForDirections, askToDraw } from "./boardRequests";
import { BoardStage, type Cue } from "./BoardStage";
import { IconAction } from "./IconAction";
import { IdeaPrompt, NewDirection } from "./NewDirection";
import { castingModel } from "./newProject";
import type { StudioView, StudioWrites } from "./openStudio";
import { useVideoPreference, videoDefault } from "./videoPreferences";
import { Activity } from "./StudioLoading";
import { ImportButton } from "./StudioMedia";
import { useFileDrop } from "./useFileDrop";
import type { Session } from "./useStudio";
import styles from "./studio.module.css";

type Put = Extract<StudioCommand, { type: "board.put" }>;

const CHAT_ROWS = 4;

// Between rows the pointer decides. Closest center alone would jump to a tall neighbour.
const collide: CollisionDetection = (args) => {
  const under = pointerWithin(args);
  return under.length > 0 ? under : closestCenter(args);
};

/** What to do with the frames that are picked, from asking for a change to a direction of their own. */
function Picked({
  session,
  row,
  clips,
  rows,
  put,
  added,
  clear,
  ask,
}: {
  session: Session;
  row: BoardRow;
  clips: ReadonlyArray<BoardClip>;
  rows: ReadonlyArray<BoardRow>;
  put: (media: Put["media"], to: Put["to"]) => Promise<unknown>;
  added: (id: string) => void;
  clear: () => void;
  ask: (text: string) => void;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const { busy, edit } = session;
  const fromChat = row.from === "chat";
  const media = clips.flatMap((clip) => (clip.path ? [{ chatPath: clip.path }] : []));
  const send = (words: string) => {
    if (!words.trim()) return;
    ask(askAboutFrames(gt, words.trim(), row, clips));
    setText("");
  };
  const copyTo = async (directionId: string) => {
    if (fromChat) await put(media, { directionId });
    else
      await edit(
        ...clips.map((clip) => ({
          type: "shot.duplicate" as const,
          shotId: clip.id,
          newShotId: randomUUID(),
          directionId,
        })),
      );
    clear();
  };
  const start = async () => {
    const directionId = randomUUID();
    const name = gt`${{ name: row.name }} · picks`;
    const done = fromChat
      ? await put(media, { directionId, name })
      : await edit({
          type: "direction.add",
          directionId,
          name,
          shots: clips.map((clip) => ({ shotId: randomUUID(), copy: clip.id })),
        });
    if (done) added(directionId);
  };
  const others = rows.filter((item) => item.from === "direction" && item.id !== row.id);
  const quick = [gt`Another angle`, gt`Closer`, gt`Different light`];
  return (
    <div
      role="group"
      aria-label={gt`Picked frames`}
      className="sticky bottom-3 z-10 mx-auto grid w-full max-w-2xl gap-2 dropdown-glass rounded-2xl border p-2 text-sm text-popover-foreground shadow-lg"
    >
      <div className="flex items-center gap-1.5">
        <span className="flex shrink-0 -space-x-2 ps-1">
          {clips.slice(0, 3).map((clip) => (
            <span
              key={clip.id}
              className="size-7 overflow-hidden rounded-md bg-muted ring-2 ring-popover"
            >
              <FramePicture environmentId={session.environmentId} clip={clip} />
            </span>
          ))}
        </span>
        <span className="min-w-0 flex-1">
          <Input
            size="sm"
            value={text}
            disabled={!session.ask}
            aria-label={gt`Change these frames`}
            placeholder={
              clips.length === 1
                ? gt`What should change in ${{ name: clips[0]?.name ?? "" }}?`
                : gt`What should change in these ${{ count: clips.length }} frames?`
            }
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) send(text);
            }}
          />
        </span>
        <Button
          size="icon-sm-pill"
          variant="send"
          aria-label={gt`Ask the chat`}
          disabled={!text.trim() || !session.ask}
          onClick={() => send(text)}
        >
          <ArrowUpIcon />
        </Button>
        <IconAction label={gt`Clear`} size="icon-xs" onClick={clear}>
          <XIcon />
        </IconAction>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {quick.map((words) => (
          <Button
            key={words}
            size="xs"
            variant="outline"
            disabled={!session.ask}
            onClick={() => send(words)}
          >
            {words}
          </Button>
        ))}
        <span className="ms-auto flex items-center gap-0.5">
          {!fromChat && clips.length === 1 && clips[0] ? (
            <ImportButton
              size="icon-xs"
              label={gt`Use my own picture or video`}
              accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm"
              disabled={busy || clips[0].shot?.locked === true}
              onFile={(file) =>
                void session.upload(file).then((saved) => {
                  const [clip] = clips;
                  if (saved?.id && clip) void put([{ assetId: saved.id }], { shotId: clip.id });
                })
              }
            >
              <ImagePlusIcon />
            </ImportButton>
          ) : null}
          <Button size="xs" variant="ghost" disabled={busy} onClick={() => void start()}>
            <LayersPlusIcon />
            {gt`New direction`}
          </Button>
          {others.length ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button size="xs" variant="ghost" disabled={busy}>
                    <CopyIcon />
                    {gt`Copy to`}
                  </Button>
                }
              />
              <MenuPopup align="end">
                {others.map((item) => (
                  <MenuItem key={item.id} onClick={() => void copyTo(item.id)}>
                    <span dir="auto">{item.name}</span>
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          ) : null}
          {fromChat ? null : (
            <IconAction
              label={gt`Remove`}
              size="icon-xs"
              disabled={busy || clips.some((clip) => clip.shot?.locked)}
              onClick={() => {
                void edit(
                  ...clips.map((clip) => ({ type: "shot.remove" as const, shotId: clip.id })),
                );
                clear();
              }}
            >
              <Trash2Icon />
            </IconAction>
          )}
        </span>
      </div>
    </div>
  );
}

/** Nothing on the board yet: say an idea, or drop pictures in. */
function EmptyBoard({
  session,
  ask,
  bringIn,
}: {
  session: Session;
  ask: (text: string) => void;
  bringIn: (files: ReadonlyArray<File>) => void;
}) {
  const gt = useGT();
  const files = useFileDrop(bringIn);
  return (
    <div
      {...files.handlers}
      className={cn(
        "mx-auto grid w-full max-w-xl gap-4 rounded-2xl border bg-card p-5",
        files.over && "border-foreground",
      )}
    >
      <div className="grid gap-1">
        <h2 className="text-xl font-semibold tracking-tight text-balance">{gt`See a few ideas side by side`}</h2>
        <p className="text-sm text-muted-foreground">
          {gt`Each one becomes a row of frames you can play, compare and mix.`}
        </p>
      </div>
      <IdeaPrompt
        session={session}
        placeholder={gt`What is the video about?`}
        send={(text) => ask(text)}
      />
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <ImportButton
          variant="outline"
          size="sm"
          label={gt`Add pictures or videos`}
          accept="image/png,image/jpeg,image/webp,video/mp4,video/quicktime,video/webm"
          disabled={session.busy}
          onFile={(file) => bringIn([file])}
        >
          <ImagePlusIcon />
          {gt`Add pictures or videos`}
        </ImportButton>
        <span className="max-sm:hidden">{gt`or drop them here`}</span>
      </div>
    </div>
  );
}

/** Every idea for this project as something to play, compare, mix and pick from. */
export function IdeaBoard({
  session,
  chat,
  working,
  showChat,
  go,
}: {
  session: Session;
  chat: ReadonlyArray<StudioChatGroup>;
  working: boolean;
  showChat: () => void;
  go: (view: StudioView, ref?: string, write?: StudioWrites) => void;
}) {
  const gt = useGT();
  const [preferred] = useVideoPreference(session.environmentId);
  const { campaign: c, busy, edit, run, environmentId } = session;
  const { threadId } = c;
  const current = currentDirection(c.draft).id;
  const directions = directionsOf(c.draft)
    .filter((item) => item.id !== current || item.shots.length > 0)
    .map((item): BoardRow => ({
      id: item.id,
      name: item.id === current && !c.draft.direction ? gt`First direction` : item.name,
      angle: item.angle,
      from: "direction",
      current: item.id === current,
      clips: item.shots.map((shot) => shotClip(c, shot)),
    }));
  const placed = new Set(
    directions.flatMap((row) => row.clips.flatMap((clip) => clip.media?.asset?.id ?? [])),
  );
  const isPlaced = (group: StudioChatGroup) =>
    group.items.every((item) => placed.has(c.chatFiles?.[item.key] ?? ""));
  // What is already on the board stays reachable, after everything that is not.
  const fresh = chat.filter((group) => !isPlaced(group));
  const chatRows = threadId
    ? [...fresh, ...chat.filter(isPlaced)].map((group): BoardRow => ({
        id: group.id,
        name: group.drawn ? gt`Drawn in the chat` : group.name || gt`Saved by the chat`,
        angle: "",
        from: "chat",
        current: false,
        clips: chatClips(group, threadId),
      }))
    : [];
  const few = Math.min(CHAT_ROWS, fresh.length);
  const rows = [...directions, ...chatRows];
  const playable = rows.filter((row) => row.clips.length > 0);

  const [casting, setCasting] = useState<{ row: string; ids: string[] } | null>(null);
  const [main, setMain] = useState<string | null>(null);
  const [second, setSecond] = useState<string | null>(null);
  const [cue, setCue] = useState<Cue>({ at: 0, playing: false });
  const [picks, setPicks] = useState<{ row: string; ids: ReadonlySet<string> } | null>(null);
  const [allChat, setAllChat] = useState(false);
  const [dragged, setDragged] = useState<string | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const shown = playable.find((row) => row.id === main) ?? playable[0] ?? null;
  const beside = playable.find((row) => row.id === second && row !== shown) ?? null;
  const pickedRow = rows.find((row) => row.id === picks?.row) ?? null;
  const pickedClips = pickedRow?.clips.filter((clip) => picks?.ids.has(clip.id)) ?? [];
  const at = shown ? (shown.clips[frameAt(shown.clips, cue.at).index]?.id ?? null) : null;

  const ask = (text: string, pictures = true) => {
    const send = pictures ? (session.askForImages ?? session.ask) : session.ask;
    if (!send) return;
    showChat();
    void send(text);
  };
  const put = (media: Put["media"], to: Put["to"]) =>
    run({ type: "board.put", campaignId: c.id, media, to });
  const play = (id: string) => {
    if (shown?.id === id) return setCue({ at: 0, playing: true });
    setMain(id);
    setCue({ at: 0, playing: true });
  };
  const compare = (id: string) => {
    setSecond(id);
    setCue({ at: 0, playing: true });
  };
  /** A new idea is most use next to the one it came from. */
  const added = (id: string) => {
    setPicks(null);
    if (shown) compare(id);
    else setMain(id);
  };
  const addDirection = async (item: Parameters<typeof edit>[0]) => {
    if (item.type !== "direction.add") return;
    if (await edit(item)) added(item.directionId);
  };
  const bringIn = async (files: ReadonlyArray<File>, to?: string) => {
    const media: Array<{ assetId: string }> = [];
    for (const file of files) {
      const saved = await session.upload(file);
      if (saved?.id) media.push({ assetId: saved.id });
    }
    if (!media.length) return;
    const directionId = to ?? randomUUID();
    await put(media, { directionId, ...(to ? {} : { name: gt`My pictures` }) });
  };
  const pick = (row: BoardRow, clip: BoardClip, event: MouseEvent) => {
    const many = event.metaKey || event.ctrlKey || event.shiftKey;
    const ids = new Set(many && picks?.row === row.id ? picks.ids : []);
    const only = picks?.row === row.id && picks.ids.size === 1 && picks.ids.has(clip.id);
    if (!ids.delete(clip.id) && !(only && !many)) ids.add(clip.id);
    if (event.shiftKey && picks?.row === row.id && picks.ids.size > 0) {
      const places = row.clips.flatMap((item, index) => (ids.has(item.id) ? [index] : []));
      for (const item of row.clips.slice(Math.min(...places), Math.max(...places) + 1))
        ids.add(item.id);
    }
    setPicks(ids.size ? { row: row.id, ids } : null);
    if (row.id !== beside?.id) setMain(row.id);
    setCue({ at: startOf(row.clips, clip.id), playing: false });
  };
  const drop = ({ active, over }: DragEndEvent) => {
    setDragged(null);
    if (!over) return;
    const id = String(active.id);
    const target = String(over.id);
    const from = rows.find((row) => row.clips.some((clip) => clip.id === id));
    const end = target.startsWith("end:") ? target.slice(4) : null;
    const to = directions.find(
      (row) => row.id === end || row.clips.some((clip) => clip.id === target),
    );
    if (!from || !to || id === target) return;
    const place = to.clips.findIndex((clip) => clip.id === target);
    const index = end === null ? place : to.clips.length;
    if (from.from === "chat")
      return void put(
        [{ chatPath: id }],
        end === null ? { shotId: target } : { directionId: to.id },
      );
    if (from === to)
      return void edit({
        type: "shot.move",
        shotId: id,
        index: end === null ? place : to.clips.length - 1,
      });
    void edit({
      type: "shot.duplicate",
      shotId: id,
      newShotId: randomUUID(),
      directionId: to.id,
      index,
    });
  };
  const choose = async (row: BoardRow) => {
    if (row.from === "chat") {
      const directionId = randomUUID();
      const done = await put(
        row.clips.flatMap((clip) => (clip.path ? [{ chatPath: clip.path }] : [])),
        { directionId, name: row.name },
      );
      if (done) {
        setMain(directionId);
        setPicks(null);
      }
      return;
    }
    if (!row.current && !(await edit({ type: "direction.use", directionId: row.id }))) return;
    const video = await run({
      type: "version.create",
      campaignId: c.id,
      ...(directions.length > 1 ? { name: row.name } : {}),
      render: true,
    });
    if (video?.id) go("cut", video.id);
  };
  const missingFrom = (row: BoardRow) =>
    row.from === "direction" ? row.clips.filter((clip) => !clip.media) : [];
  const actions = (row: BoardRow) => {
    const missing = missingFrom(row);
    if (missing.length)
      return (
        <Button
          size="sm"
          variant="send"
          disabled={working || !session.ask}
          onClick={() => ask(askToDraw(gt, row, missing))}
        >
          <PencilLineIcon />
          {gt`Draw ${{ count: missing.length }} missing`}
        </Button>
      );
    return (
      <Button
        size="sm"
        variant={row.from === "chat" ? "secondary" : "send"}
        disabled={busy}
        onClick={() => void choose(row)}
      >
        {row.from === "chat" ? <LayersPlusIcon /> : <ClapperboardIcon />}
        {row.from === "chat" ? gt`Add to board` : gt`Make the video`}
      </Button>
    );
  };
  const overlay = rows.flatMap((row) => row.clips).find((clip) => clip.id === dragged);

  const laneOf = (row: BoardRow) => {
    const missing = missingFrom(row);
    const refine = async () => {
      if (!row.current && !(await edit({ type: "direction.use", directionId: row.id }))) return;
      go("make", row.clips[0]?.id);
    };
    /** One clip of someone with the product instead of a row of frames. The row itself stays. */
    const model = castingModel(videoDefault(preferred, c.connections, c.models), c.models);
    const cast = new Map(
      row.clips
        .flatMap(
          ({ shot }) =>
            shot?.nodes.flatMap((node) => inputsOf(node).map(({ input }) => input)) ?? [],
        )
        .flatMap((ref) => (ref.type === "character" ? [[ref.characterId, ref] as const] : [])),
    );
    const limit = model?.model.maxReferences ?? UNCONFIGURED_REFERENCE_LIMIT;
    const people = [...cast.keys()].map((id) => ({
      id,
      person: c.characters.find((p) => p.id === id),
    }));
    const needsChoice = cast.size > limit || people.some((p) => !p.person);
    const selected =
      casting?.row === row.id
        ? casting.ids.filter((id) => people.some((p) => p.id === id && p.person))
        : [];
    const film = async (confirmed = false) => {
      if (needsChoice && !confirmed) {
        setCasting({ row: row.id, ids: [] });
        return;
      }
      const refs = [...cast.values()].filter(
        (ref) => !needsChoice || selected.includes(ref.characterId),
      );
      if (refs.length > limit) return;
      const shotId = randomUUID();
      const directionId = randomUUID();
      const at = { shotId, nodeId: shotId + "-video" };
      const idea = [
        row.angle.trim() || row.name,
        ...row.clips.map(({ text, line }) => [text, line && `“${line}”`].filter(Boolean).join(" ")),
      ].filter(Boolean);
      const saved = await edit(
        {
          type: "direction.add",
          directionId,
          name: gt`${{ name: row.name.slice(0, 48) }} · UGC`,
          angle: row.angle,
          shots: [{ shotId, name: row.name }],
        },
        { type: "direction.use", directionId },
        { type: "node.input", ...at, port: "startFrame", inputs: [] },
        ...(model
          ? [
              {
                type: "node.model" as const,
                ...at,
                modelId: model.model.id,
                connectionId: model.model.connectionId,
              },
            ]
          : []),
        {
          type: "node.update",
          ...at,
          patch: { prompt: idea.join("\n"), ...(model ? { params: model.params } : {}) },
        },
        ...(refs.length > 0
          ? [
              {
                type: "node.input" as const,
                ...at,
                port: "references" as const,
                inputs: refs,
              },
            ]
          : []),
      );
      if (saved) {
        setCasting(null);
        go("ugc", shotId, "prompt");
      }
    };
    return (
      <Fragment key={row.id}>
        {casting?.row === row.id ? (
          <Dialog
            open
            onOpenChange={(open) => {
              if (!open) setCasting(null);
            }}
          >
            <DialogPopup>
              <DialogHeader>
                <DialogTitle>{gt`Choose who appears`}</DialogTitle>
              </DialogHeader>
              <DialogPanel>
                <div className="grid gap-3 text-sm">
                  {limit
                    ? gt`This model accepts up to ${{ limit }} references. Only the selections below will carry into the new clip.`
                    : gt`This model cannot use cast references. Go back to change models or continue without them.`}
                  {people.map(({ id, person }) => (
                    <label className="flex gap-2 items-center" key={id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(id)}
                        disabled={
                          busy || !person || (!selected.includes(id) && selected.length >= limit)
                        }
                        onChange={(e) =>
                          setCasting({
                            row: row.id,
                            ids: e.target.checked
                              ? [...selected, id]
                              : selected.filter((x) => x !== id),
                          })
                        }
                      />
                      {person?.name ?? gt`Unavailable reference`}
                    </label>
                  ))}
                  {session.error ? <p role="alert">{session.error}</p> : null}
                </div>
              </DialogPanel>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setCasting(null)}>{gt`Back`}</Button>
                <Button
                  variant="send"
                  disabled={busy || selected.length > limit}
                  onClick={() => void film(true)}
                >
                  {selected.length ? gt`Use selected cast` : gt`Continue without cast`}
                </Button>
              </DialogFooter>
            </DialogPopup>
          </Dialog>
        ) : null}
        <BoardLane
          session={session}
          row={row}
          onStage={row === shown || row === beside}
          at={row === shown ? at : null}
          picked={picks?.row === row.id ? picks.ids : new Set()}
          pick={(clip, event) => pick(row, clip, event)}
          {...(row.from === "direction"
            ? {
                add: () =>
                  void edit({
                    type: "shot.add",
                    directionId: row.id,
                    shotId: randomUUID(),
                    name: gt`Frame ${{ number: row.clips.length + 1 }}`,
                  }),
                drop: (files: ReadonlyArray<File>) => void bringIn(files, row.id),
              }
            : {})}
          head={
            <>
              <IconAction
                label={gt`Play ${{ name: row.name }}`}
                size="icon-xs"
                disabled={!row.clips.length}
                onClick={() => play(row.id)}
              >
                <PlayIcon />
              </IconAction>
              {row.from === "direction" ? (
                <span className={cn(styles.laneName, "text-sm font-semibold")}>
                  <DraftInput
                    unstyled
                    className="min-w-0"
                    aria-label={gt`Name of this direction`}
                    value={row.name}
                    onCommit={(next) => {
                      const name = next.trim();
                      if (name && name !== row.name)
                        void edit({
                          type: "direction.update",
                          directionId: row.id,
                          patch: { name },
                        });
                    }}
                  />
                </span>
              ) : (
                <span dir="auto" className="min-w-0 truncate text-sm font-medium">
                  {row.name}
                </span>
              )}
              {row.current && directions.length > 1 ? (
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-accent px-2 py-0.5 text-xs">
                  <CheckIcon className="size-3" />
                  {gt`In Videos`}
                </span>
              ) : null}
              {missing.length > 0 &&
              row !== shown &&
              row !== beside &&
              (session.askForImages ?? session.ask) ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={working}
                  onClick={() => ask(askToDraw(gt, row, missing))}
                >
                  <PencilLineIcon />
                  {missing.length === row.clips.length
                    ? gt`Draw all ${{ count: missing.length }}`
                    : gt`Draw ${{ count: missing.length }} missing`}
                </Button>
              ) : null}
              {row !== shown && row.clips.length ? (
                <IconAction
                  label={gt`Compare with ${{ name: shown?.name ?? "" }}`}
                  size="icon-xs"
                  pressed={row === beside}
                  onClick={() => (row === beside ? setSecond(null) : compare(row.id))}
                >
                  <Columns2Icon />
                </IconAction>
              ) : null}
              {row.from === "chat" ? (
                <Button size="xs" variant="ghost" disabled={busy} onClick={() => void choose(row)}>
                  <PlusIcon />
                  {gt`Add to board`}
                </Button>
              ) : (
                <Menu>
                  <MenuTrigger
                    render={
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`More for ${{ name: row.name }}`}
                      >
                        <EllipsisIcon />
                      </Button>
                    }
                  />
                  <MenuPopup align="end">
                    {row.current ? null : (
                      <MenuItem
                        disabled={busy}
                        onClick={() => void edit({ type: "direction.use", directionId: row.id })}
                      >
                        <CheckIcon />
                        {gt`Use for videos`}
                      </MenuItem>
                    )}
                    <MenuItem disabled={busy || !row.clips.length} onClick={() => void refine()}>
                      <ApertureIcon />
                      {gt`Open in Make`}
                    </MenuItem>
                    <MenuItem disabled={busy || !row.clips.length} onClick={() => void film()}>
                      <UsersRoundIcon />
                      {gt`Film it as UGC`}
                    </MenuItem>
                    <MenuItem
                      disabled={busy}
                      onClick={() =>
                        void addDirection({
                          type: "direction.add",
                          directionId: randomUUID(),
                          name: gt`${{ name: row.name }} · copy`,
                          angle: row.angle,
                          shots: row.clips.map((clip) => ({ shotId: randomUUID(), copy: clip.id })),
                        })
                      }
                    >
                      <CopyIcon />
                      {gt`Duplicate`}
                    </MenuItem>
                    <MenuSeparator />
                    <MenuItem
                      variant="destructive"
                      disabled={busy || row.clips.some((clip) => clip.shot?.locked)}
                      onClick={() => void edit({ type: "direction.remove", directionId: row.id })}
                    >
                      <Trash2Icon />
                      {gt`Remove`}
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              )}
            </>
          }
        />
      </Fragment>
    );
  };

  return (
    <div className={styles.board}>
      <DndContext
        sensors={sensors}
        collisionDetection={collide}
        onDragStart={({ active }) => setDragged(String(active.id))}
        onDragCancel={() => setDragged(null)}
        onDragEnd={drop}
      >
        <div className={shown ? styles.boardLayout : "p-4 pt-10"}>
          {shown ? (
            <BoardStage
              environmentId={environmentId}
              rows={beside ? [shown, beside] : [shown]}
              format={c.draft.format}
              music={c.draft.audioAssetId}
              cue={cue}
              setCue={setCue}
              closeSecond={() => setSecond(null)}
              actions={actions}
            />
          ) : null}
          <div className="grid min-w-0 content-start gap-3">
            {directions.length || chatRows.length ? (
              <div className="flex items-center gap-2">
                <h1 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
                  {gt`Directions`}
                  {directions.length ? <Count>{directions.length}</Count> : null}
                </h1>
                {working ? (
                  <button
                    type="button"
                    onClick={showChat}
                    className="flex cursor-pointer items-center gap-1.5 rounded-full px-2 py-1 text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <Activity />
                    {gt`The chat is working`}
                  </button>
                ) : null}
                <span className="ms-auto">
                  <NewDirection
                    session={session}
                    row={shown?.from === "direction" ? shown : (directions[0] ?? null)}
                    ask={(text) =>
                      ask(
                        askForDirections(
                          gt,
                          text,
                          shown?.from === "direction" ? shown : (directions[0] ?? null),
                        ),
                      )
                    }
                    add={(item) => void addDirection(item)}
                  />
                </span>
              </div>
            ) : null}
            {directions.length ? (
              directions.map(laneOf)
            ) : (
              <EmptyBoard
                session={session}
                ask={(text) => ask(askForDirections(gt, text, null))}
                bringIn={(files) => void bringIn(files)}
              />
            )}
            {chatRows.length ? (
              <section aria-label={gt`From the chat`} className="mt-3 grid min-w-0 gap-3">
                <header className="grid">
                  <h2 className="flex items-center gap-2 text-base font-semibold tracking-tight">
                    {gt`From the chat`}
                    <Count>{chatRows.length}</Count>
                  </h2>
                  <p className="text-sm text-muted-foreground">
                    {gt`Drag a picture onto a frame, or add a whole row.`}
                  </p>
                </header>
                {(allChat ? chatRows : chatRows.slice(0, few)).map(laneOf)}
                {chatRows.length > few ? (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    className="justify-self-start"
                    onClick={() => setAllChat(!allChat)}
                  >
                    <ChevronDownIcon className={allChat ? "rotate-180" : undefined} />
                    {allChat ? gt`Show less` : gt`Show ${{ count: chatRows.length - few }} more`}
                  </Button>
                ) : null}
              </section>
            ) : null}
            {pickedRow && pickedClips.length ? (
              <Picked
                key={pickedRow.id}
                session={session}
                row={pickedRow}
                clips={pickedClips}
                rows={rows}
                put={put}
                added={added}
                clear={() => setPicks(null)}
                ask={ask}
              />
            ) : null}
          </div>
        </div>
        <DragOverlay dropAnimation={null}>
          {overlay ? (
            <span
              className="block w-28 rotate-2 overflow-hidden rounded-xl shadow-xl ring-2 ring-background"
              style={{ aspectRatio: `${c.draft.format.width} / ${c.draft.format.height}` }}
            >
              <FramePicture environmentId={environmentId} clip={overlay} />
            </span>
          ) : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}
