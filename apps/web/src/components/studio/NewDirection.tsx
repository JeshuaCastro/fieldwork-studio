import type { StudioEdit } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  CopyIcon,
  FastForwardIcon,
  PlusIcon,
  ShuffleIcon,
  SquareDashedIcon,
  StepForwardIcon,
} from "lucide-react";
import { useState } from "react";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Textarea } from "../ui/textarea";
import { lengthOf, type BoardRow } from "./boardClips";
import type { Session } from "./useStudio";

type Added = Extract<StudioEdit, { type: "direction.add" }>;

/** Changes that need no model: the same frames, told another way. */
export function variations(
  row: BoardRow,
  names: Record<"order" | "open" | "fast" | "copy", string>,
) {
  const copies = (clips: BoardRow["clips"]): Added["shots"] =>
    clips.flatMap(({ shot }) => (shot ? [{ shotId: randomUUID(), copy: shot.id }] : []));
  const make = (name: string, shots: Added["shots"]): Added => ({
    type: "direction.add",
    directionId: randomUUID(),
    name: `${row.name} · ${name}`.slice(0, 120),
    shots,
  });
  return {
    order: () => {
      const [first, ...rest] = row.clips;
      const mixed = rest
        .map((clip) => ({ clip, at: Math.random() }))
        .toSorted((a, b) => a.at - b.at)
        .map(({ clip }) => clip);
      // Two frames that fall back into place would look as if nothing happened.
      const same = mixed.every((clip, index) => clip === rest[index]);
      return make(
        names.order,
        copies(first ? [first, ...(same ? mixed.toReversed() : mixed)] : []),
      );
    },
    open: () => make(names.open, copies([...row.clips.slice(-1), ...row.clips.slice(0, -1)])),
    fast: () =>
      make(
        names.fast,
        row.clips.flatMap(({ shot }) =>
          shot
            ? [
                {
                  shotId: randomUUID(),
                  copy: shot.id,
                  durationFrames: Math.max(1, Math.round(shot.durationFrames * 0.6)),
                },
              ]
            : [],
        ),
      ),
    copy: () => make(names.copy, copies(row.clips)),
  };
}

export function IdeaPrompt({
  session,
  send,
  placeholder,
  auto = false,
  starts = [],
}: {
  session: Session;
  send: (text: string) => void;
  placeholder: string;
  auto?: boolean;
  /** Starters that only make sense next to an idea that is already there. */
  starts?: ReadonlyArray<string>;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const submit = () => {
    if (!text.trim()) return;
    send(text.trim());
    setText("");
  };
  return (
    <div className="grid gap-2">
      <div className="relative">
        <Textarea
          rows={3}
          autoFocus={auto}
          value={text}
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={!session.ask}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
        />
        <span className="absolute end-1.5 bottom-1.5">
          <Button
            size="icon-sm-pill"
            variant="send"
            aria-label={gt`Ask the chat`}
            disabled={!text.trim() || !session.ask}
            onClick={submit}
          >
            <ArrowUpIcon />
          </Button>
        </span>
      </div>
      {starts.length ? (
        <div className="flex flex-wrap gap-1">
          {starts.map((start) => (
            <Button
              key={start}
              size="xs"
              variant="outline"
              disabled={!session.ask}
              onClick={() => send(start)}
            >
              {start}
            </Button>
          ))}
        </div>
      ) : null}
      {session.ask ? null : (
        <p className="text-sm text-muted-foreground">
          {gt`Connect an agent in Settings to ask for ideas.`}
        </p>
      )}
    </div>
  );
}

/** Another idea, asked for in words or made on the spot from the one on the stage. */
export function NewDirection({
  session,
  row,
  ask,
  add,
}: {
  session: Session;
  row: BoardRow | null;
  ask: (text: string) => void;
  add: (edit: Added) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const make =
    row &&
    variations(row, {
      order: gt`new order`,
      open: gt`starts at the end`,
      fast: gt`faster`,
      copy: gt`copy`,
    });
  const now = (edit: Added) => {
    setOpen(false);
    add(edit);
  };
  const several = (row?.clips.length ?? 0) > 2;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button size="sm" variant="secondary">
            <PlusIcon />
            {gt`New direction`}
          </Button>
        }
      />
      <PopoverPopup align="end">
        <div className="grid w-80 max-w-full gap-3 text-sm">
          <IdeaPrompt
            auto
            session={session}
            placeholder={gt`What should be different?`}
            starts={[
              gt`Three different angles`,
              gt`Same story, new look`,
              gt`A stronger opening`,
              gt`Funnier`,
              gt`Quieter and closer`,
            ]}
            send={(text) => {
              setOpen(false);
              ask(text);
            }}
          />
          <div className="grid gap-1 border-t pt-2">
            {row && make && lengthOf(row.clips) > 0 ? (
              <>
                <p dir="auto" className="truncate px-1 text-xs text-muted-foreground">
                  {gt`Try now with ${{ name: row.name }}`}
                </p>
                <div className="grid grid-cols-2 gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!several}
                    onClick={() => now(make.order())}
                  >
                    <ShuffleIcon />
                    <span className="me-auto">{gt`Another order`}</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={row.clips.length < 2}
                    onClick={() => now(make.open())}
                  >
                    <StepForwardIcon />
                    <span className="me-auto">{gt`Start at the end`}</span>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => now(make.fast())}>
                    <FastForwardIcon />
                    <span className="me-auto">{gt`Faster`}</span>
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => now(make.copy())}>
                    <CopyIcon />
                    <span className="me-auto">{gt`Copy`}</span>
                  </Button>
                </div>
              </>
            ) : null}
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                now({
                  type: "direction.add",
                  directionId: randomUUID(),
                  name: gt`New direction`,
                  shots: [1, 2, 3].map((number) => ({
                    shotId: randomUUID(),
                    name: gt`Frame ${{ number }}`,
                  })),
                })
              }
            >
              <SquareDashedIcon />
              <span className="me-auto">{gt`Three empty frames`}</span>
            </Button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
