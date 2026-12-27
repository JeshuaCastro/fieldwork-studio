import {
  availableCaption,
  insertCaptions,
  parseSubtitles,
  reflowCaptions,
  transcriptRanges,
} from "@t3tools/client-runtime/studio-edit";
import type { StudioCaption, StudioCommandResult } from "@t3tools/contracts";
import { invalidCaptions } from "@t3tools/shared/studio/timeline";
import { captionArt } from "@t3tools/shared/studio/titles";
import { timecode } from "@t3tools/shared/studio/interchange";
import { useGT } from "gt-react";
import { FileUpIcon, MicIcon, PlusIcon, ScissorsIcon, Trash2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Choice } from "./Choice";
import { TimeField } from "./CutInspector";
import { IconAction } from "./IconAction";
import type { CutEditor } from "./useCutEditor";

type Appearance = NonNullable<StudioCaption["appearance"]>;
const standard: Appearance = { style: "outline", position: "lower" };
const appearanceFor = (cues: readonly StudioCaption[]) =>
  cues.length ? cues[0]?.appearance : standard;
const applyStyle = (cue: StudioCaption, appearance?: Appearance): StudioCaption => {
  const { appearance: _, ...text } = cue;
  return appearance ? { ...text, appearance } : text;
};

function CaptionStyle({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const { timeline, frame, clip } = edit;
  const { captions } = timeline;
  const appearance = appearanceFor(captions);
  const set = (next?: Appearance) =>
    edit.change({
      ...timeline,
      captions: captions.map((cue) => applyStyle(cue, next)),
    });
  const active = captions.find((cue) => cue.startFrame <= frame && cue.endFrame > frame);
  const split = () => {
    const next = reflowCaptions(timeline);
    if (!next) return edit.inform(gt`Keep at most 100 clips and 1,000 captions in each cut.`);
    if (next.length === captions.length)
      return edit.inform(gt`No long subtitles with enough time to split.`);
    const first = next.find((cue, i) => cue.endFrame !== captions[i]?.endFrame);
    edit.propose(
      { ...timeline, captions: next },
      gt`Check the estimated breaks against the speaker. Picture, sound and the original start and end times stay in place.`,
      first?.startFrame ?? 0,
    );
  };
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex flex-wrap items-center justify-between gap-1">
        {gt`Subtitle style`}
        <Choice<Appearance["style"] | "template">
          label={gt`Subtitle style`}
          value={appearance?.style ?? "template"}
          onChange={(style) =>
            set(style === "template" ? undefined : { ...(appearance ?? standard), style })
          }
          options={[
            { id: "outline", name: gt`Outline` },
            { id: "dark", name: gt`Dark label` },
            { id: "light", name: gt`Light label` },
            { id: "template", name: gt`Template` },
          ]}
        />
      </div>
      {appearance ? (
        <div className="flex flex-wrap items-center justify-between gap-1">
          {gt`Position`}
          <Choice
            label={gt`Subtitle position`}
            value={appearance.position}
            onChange={(position) => set({ ...appearance, position })}
            options={[
              { id: "top", name: gt`Top` },
              { id: "center", name: gt`Center` },
              { id: "lower", name: gt`Lower` },
            ]}
          />
        </div>
      ) : (
        <p className="text-2xs leading-relaxed text-muted-foreground">{gt`Make a video to check the host’s captions template. A missing template leaves the words out of the picture.`}</p>
      )}
      {active && clip?.overlay?.position === (active.appearance?.position ?? "lower") ? (
        <p role="status">{gt`A subtitle shares this position. Move the title or the subtitles.`}</p>
      ) : null}
      {active && captionArt(timeline.format, active).compact ? (
        <p role="status">{gt`Text shrinks to fit. Shorten the copy for small screens.`}</p>
      ) : null}
      <Button size="xs" variant="ghost-muted" onClick={split}>{gt`Split long subtitles`}</Button>
    </div>
  );
}

function Speech({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const { placed, timeline, clip, locked, session, working, inform } = edit;
  const [status, setStatus] = useState<StudioCommandResult["speech"]>();
  const [scope, choose] = useState<"all" | "one">("all");
  const items = (scope === "all" ? placed : clip ? [clip] : []).filter((item) => {
    const voice = !!item.voiceAssetId;
    const source = session.campaign.assets.find(
      (a) => a.id === (voice ? item.voiceAssetId : item.assetId),
    );
    return (
      source?.hasAudio &&
      (voice || item.gain !== 0) &&
      (voice ? (item.voiceInFrame ?? 0) : item.sourceInFrame) <
        Math.round((source.durationSeconds ?? 0) * edit.fps)
    );
  });
  const transcribe = async (install: boolean) => {
    if (locked || !items.length) return;
    const current = edit.capture();
    edit.play(false);
    working(install ? gt`Downloading and verifying Whisper…` : gt`Checking local transcription…`);
    const response = await session.run({
      type: "footage.model",
      campaignId: session.campaign.id,
      install,
    });
    if (!current()) return;
    working("");
    setStatus(response?.speech);
    if (response?.speech !== "ready") return;
    let captions = timeline.captions;
    let count = 0;
    for (const item of items) {
      const scan = await edit.scan(true, !!item.voiceAssetId, item);
      if (!scan || !current()) return;
      if (!scan.captions.length) continue;
      count += scan.captions.length;
      captions = insertCaptions(
        { ...timeline, captions },
        item.startFrame,
        item.startFrame + item.durationFrames,
        scan.captions.map((cue) => applyStyle(cue, appearanceFor(timeline.captions))),
      );
    }
    if (!count) return inform(gt`No speech detected. Try a clearer recording or import subtitles.`);
    edit.propose(
      { ...timeline, captions },
      gt`Check the words, names and timing. Keeping this edit replaces subtitles on clips where Whisper found speech.`,
      scope === "one" ? (clip?.startFrame ?? 0) : 0,
    );
  };
  return (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-1">
        <span className="font-medium">{gt`Transcribe`}</span>
        <Choice
          value={scope}
          options={[
            { id: "all", name: gt`Entire cut` },
            { id: "one", name: gt`This clip` },
          ]}
          label={gt`Transcription range`}
          onChange={choose}
        />
      </div>
      {status === "model" ? (
        <Button
          size="sm"
          disabled={locked || !items.length}
          variant="outline"
          onClick={() => void transcribe(true)}
        >{gt`Download Whisper · 148 MB`}</Button>
      ) : (
        <Button
          size="sm"
          disabled={locked || !items.length}
          variant="outline"
          onClick={() => void transcribe(false)}
        >
          <MicIcon />
          {gt`Transcribe locally`}
        </Button>
      )}
      <p className="text-2xs leading-relaxed text-muted-foreground">
        {status === "cli"
          ? gt`Install whisper-cli on the Fieldwork host. On a Mac, run brew install whisper-cpp. You can also import an SRT.`
          : status === "configuration"
            ? gt`Check FIELDWORK_WHISPER_MODEL on the Fieldwork host, then retry.`
            : status === "model"
              ? gt`Download the multilingual base model from Hugging Face to the Fieldwork host. Your audio stays on that host.`
              : !items.length
                ? gt`Add a voiceover or use a clip with sound to transcribe.`
                : gt`Whisper uses each voiceover or the original clip sound. Audio stays on the Fieldwork host.`}
      </p>
    </div>
  );
}

function Cue({
  edit,
  cue,
  index,
  active,
}: {
  edit: CutEditor;
  cue: StudioCaption;
  index: number;
  active: boolean;
}) {
  const gt = useGT();
  const { timeline, fps, length, frame } = edit;
  const ref = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Bring the caption selected on the timeline into view without moving focus.
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const patch = (updates: Partial<StudioCaption>) => {
    const captions = timeline.captions.map((value, i) =>
      i === index ? { ...value, ...updates } : value,
    );
    if (invalidCaptions(captions, length))
      return edit.inform(gt`Keep this caption inside the cut and clear of its neighbors.`);
    edit.change({ ...timeline, captions }, updates.startFrame ?? frame);
  };
  return (
    <div ref={ref} className={`grid gap-1 rounded-lg px-1.5 py-2 ${active ? "bg-muted/60" : ""}`}>
      <div className="flex items-center justify-between">
        <Button
          size="xs"
          variant={active ? "ghost" : "ghost-muted"}
          onClick={() => edit.seek(cue.startFrame)}
        >
          <span className="font-mono">{timecode(cue.startFrame, fps)}</span>
        </Button>
        <IconAction
          label={gt`Remove caption ${{ number: index + 1 }}`}
          disabled={edit.locked}
          onClick={() =>
            edit.change({ ...timeline, captions: timeline.captions.filter((_, i) => i !== index) })
          }
        >
          <Trash2Icon />
        </IconAction>
      </div>
      <Textarea
        key={cue.text}
        className="min-h-14"
        aria-label={gt`Caption ${{ number: index + 1 }}`}
        defaultValue={cue.text}
        maxLength={1000}
        onFocus={() => edit.seek(cue.startFrame)}
        onBlur={(e) => {
          const text = e.currentTarget.value.trim() || cue.text;
          e.currentTarget.value = text;
          if (text !== cue.text) patch({ text });
        }}
      />
      {active ? (
        <div className="grid grid-cols-2 gap-2">
          <TimeField
            label={gt`Start (s)`}
            frame={cue.startFrame}
            fps={fps}
            set={(startFrame) => patch({ startFrame })}
          />
          <TimeField
            label={gt`End (s)`}
            frame={cue.endFrame}
            fps={fps}
            set={(endFrame) => patch({ endFrame })}
          />
        </div>
      ) : null}
    </div>
  );
}

function Transcript({ edit, selected }: { edit: CutEditor; selected: ReadonlySet<number> }) {
  const gt = useGT();
  const [query, search] = useState("");
  const { fps, frame, timeline, mark, locked } = edit;
  const cues = timeline.captions;
  const count = selected.size;
  const choose = (index: number) => {
    const next = new Set(selected);
    if (!next.delete(index)) next.add(index);
    mark(next);
  };
  const review = (action: "keep" | "remove") => {
    const ranges = transcriptRanges(timeline, selected, action);
    if (!ranges.length) return edit.inform(gt`Leave at least one frame in the cut.`);
    if (ranges.length > 100)
      return edit.inform(gt`Keep at most 100 clips and 1,000 captions in each cut.`);
    const first = cues.find((_, i) => selected.has(i));
    edit.propose(
      edit.select(ranges),
      action === "keep"
        ? gt`Kept the selected lines with their picture and sound. Review the joins and the meaning before saving.`
        : gt`Removed the selected lines with their picture and sound. Listen across each cut to check the meaning.`,
      action === "keep" ? 0 : Math.max(0, (first?.startFrame ?? 0) - fps),
    );
  };
  const visible = cues
    .map((cue, index) => ({ cue, index }))
    .filter(({ cue }) => cue.text.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="grid gap-2">
      <div className="sticky -top-3 z-10 grid gap-2 border-b bg-background pt-1 pb-2">
        <div className="flex items-center justify-between gap-1">
          <span className="font-medium">{gt`${{ count }} selected`}</span>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => mark(null)}
          >{gt`Back to captions`}</Button>
        </div>
        <Input
          type="search"
          size="sm"
          aria-label={gt`Find words`}
          placeholder={gt`Find words`}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant="outline"
            size="xs"
            disabled={!count || locked}
            onClick={() => review("remove")}
          >{gt`Cut selected`}</Button>
          <Button
            variant="send"
            size="xs"
            disabled={!count || locked}
            onClick={() => review("keep")}
          >{gt`Keep only`}</Button>
        </div>
      </div>
      <p className="text-2xs leading-relaxed text-muted-foreground">{gt`Select lines to edit the picture and sound at the caption times. Review the cut before applying it.`}</p>
      {!visible.length ? <p className="text-muted-foreground">{gt`No matches`}</p> : null}
      {visible.map(({ cue, index }) => {
        const active = cue.startFrame <= frame && frame < cue.endFrame;
        return (
          <div
            key={index}
            className={`flex items-start gap-2 rounded-lg px-1.5 py-1.5 ${active ? "bg-muted" : ""}`}
          >
            <Checkbox
              className="mt-0.5"
              aria-label={gt`Select line ${{ number: index + 1 }}`}
              checked={selected.has(index)}
              onCheckedChange={() => choose(index)}
            />
            <button
              type="button"
              className="min-w-0 flex-1 cursor-pointer text-start leading-relaxed break-words"
              onClick={() => edit.seek(cue.startFrame)}
            >
              <span className="block font-mono text-2xs text-muted-foreground">
                {timecode(cue.startFrame, fps)}
              </span>
              <span dir="auto">{cue.text}</span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function CutCaptions({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const { timeline, frame, length, fps, locked } = edit;
  const input = useRef<HTMLInputElement>(null);
  const [text, type] = useState("");
  const open = availableCaption(timeline, frame);
  const add = () => {
    if (!open || !text.trim()) return;
    edit.change({
      ...timeline,
      captions: [
        ...timeline.captions,
        applyStyle({ ...open, text: text.trim() }, appearanceFor(timeline.captions)),
      ].sort((a, b) => a.startFrame - b.startFrame),
    });
    type("");
  };
  const read = async (file: File) => {
    const current = edit.capture();
    const contents = file.size > 1_000_000 ? "" : await file.text().catch(() => "");
    if (!current()) return;
    const captions = parseSubtitles(contents, fps, length);
    if (!captions)
      return edit.inform(
        gt`Choose a UTF-8 SRT or WebVTT file under 1 MB. Captions must fit this cut without overlapping.`,
      );
    edit.propose(
      {
        ...timeline,
        captions: captions.map((cue) => applyStyle(cue, appearanceFor(timeline.captions))),
      },
      gt`Review the words and timing. Keeping this edit replaces the subtitle track and uses the cut’s caption style.`,
      captions[0]?.startFrame ?? 0,
    );
  };
  if (edit.marked) return <Transcript edit={edit} selected={edit.marked} />;
  return (
    <fieldset disabled={locked} className="grid min-w-0 gap-3">
      {timeline.captions.length ? (
        <>
          <Button size="sm" variant="outline" onClick={() => edit.mark(new Set())}>
            <ScissorsIcon />
            {gt`Edit by transcript`}
          </Button>
          <CaptionStyle edit={edit} />
        </>
      ) : null}
      <Speech edit={edit} />
      <div className="grid gap-2 border-t pt-3">
        <Textarea
          className="min-h-14"
          placeholder={gt`Caption at playhead`}
          aria-label={gt`Caption at playhead`}
          maxLength={1000}
          value={text}
          onFocus={() => edit.play(false)}
          onChange={(e) => type(e.target.value)}
        />
        <div className="flex flex-wrap justify-between gap-1">
          <Button size="xs" variant="outline" disabled={!open || !text.trim()} onClick={add}>
            <PlusIcon />
            {gt`Add caption`}
          </Button>
          <input
            type="file"
            hidden
            ref={input}
            accept=".srt,.vtt,text/vtt,application/x-subrip"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void read(file);
            }}
          />
          <Button
            size="xs"
            variant="ghost-muted"
            disabled={!length}
            onClick={() => input.current?.click()}
          >
            <FileUpIcon />
            {gt`Import SRT or VTT`}
          </Button>
        </div>
        {!open && text ? (
          <p className="text-muted-foreground">{gt`Move to an empty part of the caption track.`}</p>
        ) : null}
      </div>
      <div className="grid gap-1">
        {timeline.captions.map((cue, index) => (
          <Cue
            key={cue.startFrame}
            edit={edit}
            index={index}
            cue={cue}
            active={frame >= cue.startFrame && frame < cue.endFrame}
          />
        ))}
      </div>
    </fieldset>
  );
}
