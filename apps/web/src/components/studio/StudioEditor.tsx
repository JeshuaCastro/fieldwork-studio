import { resizeOutput, startTimeline } from "@t3tools/client-runtime/studio-edit";
import { outputShapes } from "@t3tools/shared/studio/timeline";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ClapperboardIcon,
  Redo2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { Choice } from "./Choice";
import { CutAssistant, CutReview } from "./CutAssistant";
import { CutCaptions } from "./CutCaptions";
import { CutInspector, CutMedia } from "./CutInspector";
import { CutMonitor } from "./CutMonitor";
import { CutTitle } from "./CutTitle";
import { CutTracks } from "./CutTracks";
import { CutVariants } from "./CutVariants";
import { IconAction } from "./IconAction";
import { useCutEditor, type CutEditor, type EditPanel } from "./useCutEditor";
import type { Session } from "./useStudio";

function useEditKeys(edit: CutEditor) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Route editing shortcuts only while this timeline is mounted and not inside another input surface.
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.isComposing) return;
      if (
        event.target instanceof Element &&
        (event.target.closest(
          "input, textarea, select, [contenteditable], [role=textbox], [role=dialog], [role=menu], [data-studio-chat]",
        ) ||
          (event.key === " " &&
            event.target.closest("button:not([data-cut-clip]), [role=button], a")))
      )
        return;
      const key = event.key.toLowerCase();
      if (event.metaKey || event.ctrlKey) {
        if (key !== "z") return;
        edit.step(event.shiftKey);
      } else if (key === " " || key === "k") {
        if (!event.repeat) edit.toggle();
      } else if (key === "arrowleft" || key === "arrowright")
        edit.seek(edit.frame + (key === "arrowleft" ? -1 : 1) * (event.shiftKey ? edit.fps : 1));
      else if (key === "home") edit.seek(0);
      else if (key === "end") edit.seek(edit.length - 1);
      else if (key === "s" && !event.repeat) edit.split();
      else if ((key === "delete" || key === "backspace") && !event.repeat) edit.remove();
      else if (key === "escape" && edit.proposal) edit.decide(false);
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", handle);
    return () => document.removeEventListener("keydown", handle);
  });
}

function CutMenu({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const {
    session: { campaign },
    reference,
    timeline,
  } = edit;
  const source = campaign.versions.find((v) => v.id === timeline.parentVersionId);
  const restart = (id: string | null) => {
    const next = startTimeline(campaign, id);
    if (!next.clips.length)
      return edit.inform(gt`Choose a picture or video for each shot on the board first.`);
    edit.change(next, 0);
    edit.inspect("clip");
  };
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-xs"
            variant="ghost-muted"
            disabled={edit.locked}
            aria-label={gt`Cut options`}
          />
        }
      >
        <ChevronDownIcon />
      </MenuTrigger>
      <MenuPopup align="start" className="max-w-64">
        {source ? (
          <MenuItem onClick={() => restart(source.id)}>
            <span className="truncate">{gt`Restart from ${{ name: source.name }}`}</span>
          </MenuItem>
        ) : null}
        {reference && campaign.assets.some((a) => a.id === reference) ? (
          <MenuItem onClick={() => restart(reference)}>{gt`Restart from original file`}</MenuItem>
        ) : null}
        {campaign.draft.shots.length ? (
          <MenuItem onClick={() => restart(null)}>{gt`Use latest storyboard`}</MenuItem>
        ) : null}
        <MenuItem
          disabled={!edit.length && !timeline.audioAssetId}
          onClick={() => {
            edit.change(
              {
                format: timeline.format,
                parentVersionId: null,
                clips: [],
                captions: [],
                audioAssetId: null,
              },
              0,
            );
            edit.inspect("media");
          }}
        >{gt`Clear timeline`}</MenuItem>
        <MenuSeparator />
        <div className="px-2 py-1 text-2xs leading-relaxed text-muted-foreground">
          {gt`K to play or pause. S to split. Arrow keys step a frame. Add Shift to step a second.`}
        </div>
      </MenuPopup>
    </Menu>
  );
}

function Toolbar({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const {
    initial,
    sequence: { format },
    timeline,
    length,
    locked,
    issue,
    name,
  } = edit;
  const { width, height, fps } = format;
  const options = Object.keys(outputShapes).map((id) => ({ id, name: id }));
  const shape =
    Object.entries(outputShapes).find(([, size]) => size[0] === width && size[1] === height)?.[0] ??
    "native";
  if (
    !Object.values(outputShapes).some(
      ([w, h]) => initial.format.width === w && initial.format.height === h,
    )
  ) {
    options.unshift({ id: "native", name: `${initial.format.width} × ${initial.format.height}` });
  }
  const disabled = locked || !length || !!issue || !name.trim();
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-1 gap-y-2 border-b px-3 py-2">
      <div className="flex min-w-28 flex-1 items-center">
        <CutMenu edit={edit} />
        <Input
          aria-label={gt`Cut name`}
          size="sm"
          unstyled
          maxLength={120}
          value={name}
          disabled={locked}
          onChange={(e) => edit.rename(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
        />
      </div>
      {locked ? (
        <span className="px-2 text-xs text-muted-foreground">
          {shape === "native" ? `${width} × ${height}` : shape}
        </span>
      ) : (
        <Choice
          label={gt`Canvas size`}
          value={shape}
          options={options}
          onChange={(id) => {
            if (id !== shape)
              edit.change({ ...timeline, format: resizeOutput(format, id, initial.format) });
          }}
        />
      )}
      <span className="me-2 font-mono text-2xs text-muted-foreground @max-[43rem]/editor:hidden">
        {fps} fps
      </span>
      <div className="ms-auto flex items-center gap-0.5">
        <IconAction label={gt`Undo edit`} onClick={() => edit.step(false)} disabled={!edit.canUndo}>
          <Undo2Icon />
        </IconAction>
        <IconAction label={gt`Redo edit`} onClick={() => edit.step(true)} disabled={!edit.canRedo}>
          <Redo2Icon />
        </IconAction>
        <CutVariants edit={edit} disabled={disabled} />
        <Button size="sm" variant="ghost" disabled={disabled} onClick={() => void edit.save(false)}>
          <CheckIcon />
          {gt`Save cut`}
        </Button>
        <Button size="sm" variant="send" disabled={disabled} onClick={() => void edit.save(true)}>
          <ClapperboardIcon />
          {gt`Make video`}
        </Button>
      </div>
    </div>
  );
}

function Inspector({ edit, importFiles }: { edit: CutEditor; importFiles: () => void }) {
  const gt = useGT();
  const { panel, proposal, inspect } = edit;
  const tabs: ReadonlyArray<{ id: EditPanel; name: string }> = [
    { id: "media", name: gt`Media` },
    { id: "clip", name: gt`Clip` },
    { id: "text", name: gt`Text` },
    { id: "captions", name: gt`Captions` },
    { id: "assist", name: gt`AI edit` },
  ];
  return (
    <div className="flex min-h-0 min-w-0 flex-col border-s bg-background text-xs @max-[31rem]/editor:border-s-0 @max-[31rem]/editor:border-t">
      {!proposal ? (
        <div className="flex shrink-0 flex-wrap items-center gap-0.5 border-b p-1.5">
          {tabs.map(({ id, name }) => (
            <Button
              key={id}
              size="xs"
              variant={id === panel ? "secondary" : "ghost-muted"}
              className="flex-1"
              aria-pressed={id === panel}
              disabled={edit.busy}
              onClick={() => inspect(id)}
            >
              {name}
            </Button>
          ))}
        </div>
      ) : null}
      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3"
        key={proposal ? "review" : panel}
      >
        {proposal ? (
          <CutReview edit={edit} />
        ) : panel === "media" ? (
          <CutMedia edit={edit} importFiles={importFiles} />
        ) : panel === "clip" ? (
          <CutInspector edit={edit} />
        ) : panel === "text" ? (
          <CutTitle key={edit.clip?.id} edit={edit} />
        ) : panel === "captions" ? (
          <CutCaptions edit={edit} />
        ) : (
          <CutAssistant edit={edit} />
        )}
      </div>
    </div>
  );
}

export default function StudioEditor({
  session,
  reference,
  openVideo,
  openEdit = openVideo,
}: {
  session: Session;
  reference: string | null;
  openVideo: (id: string) => void;
  openEdit?: (id: string) => void;
}) {
  const gt = useGT();
  const edit = useCutEditor(session, reference, openVideo, openEdit);
  const input = useRef<HTMLInputElement>(null);
  const [dragging, drag] = useState(false);
  const importFiles = () => input.current?.click();
  useEditKeys(edit);
  return (
    <div
      data-studio-editor=""
      className="@container/editor flex min-h-0 flex-1 flex-col overflow-y-auto"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          if (!edit.locked) drag(true);
        }
      }}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
          drag(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        drag(false);
        void edit.upload(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        type="file"
        multiple
        hidden
        ref={input}
        aria-label={gt`Add media to cut`}
        accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/quicktime,video/webm,audio/*,.zip"
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          void edit.upload(files);
        }}
      />
      <Toolbar edit={edit} />
      {edit.work || edit.issue || edit.notice ? (
        <div
          role="status"
          className="flex shrink-0 items-center gap-2 border-b bg-muted/30 px-3 py-1.5 text-xs"
        >
          {edit.work ? <Spinner size="sm" /> : null}
          <span className="min-w-0 flex-1 break-words">
            {edit.work || edit.notice || edit.issue}
          </span>
          {edit.notice && !edit.work ? (
            <IconAction label={gt`Dismiss`} onClick={() => edit.inform("")}>
              <XIcon />
            </IconAction>
          ) : null}
        </div>
      ) : null}
      <div className="grid min-h-72 flex-1 grid-cols-[minmax(0,1fr)_clamp(16.5rem,30%,22rem)] @max-[31rem]/editor:min-h-96 @max-[31rem]/editor:grid-cols-1 @max-[31rem]/editor:grid-rows-[minmax(0,1fr)_11rem]">
        <CutMonitor edit={edit} importFiles={importFiles} />
        <Inspector edit={edit} importFiles={importFiles} />
      </div>
      <CutTracks edit={edit} />
      {dragging ? (
        <div className="pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-xl border-2 border-dashed border-foreground/50 bg-background/90 text-sm font-medium">{gt`Drop to add to the timeline`}</div>
      ) : null}
    </div>
  );
}
