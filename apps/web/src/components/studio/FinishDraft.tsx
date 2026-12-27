import type { StudioCaption } from "@t3tools/contracts";
import { timelineOf, totalFrames } from "@t3tools/shared/studio/versions";
import { useGT } from "gt-react";
import { CaptionsIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogTitle,
  DialogPanel,
  DialogFooter,
  DialogPopup,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import type { Session } from "./useStudio";

const rowOf = (caption: StudioCaption) => ({ ...caption, id: randomUUID() });

export function FinishDraft({ session }: { session: Session }) {
  const gt = useGT();
  const [open, show] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => show(true)}>
        <CaptionsIcon />
        {gt`Captions & audio`}
      </Button>
      {open ? <Timeline session={session} close={() => show(false)} /> : null}
    </>
  );
}

function Timeline({ session, close }: { session: Session; close: () => void }) {
  const gt = useGT();
  const { campaign: c, busy, edit } = session;
  const [base] = useState(c.draft);
  const [track, setTrack] = useState(base.audioAssetId ?? "");
  const [rows, setRows] = useState(() => base.captions.map(rowOf));
  const { fps } = base.format;
  const end = totalFrames(base.shots);
  const shots = timelineOf(base.shots);
  const audio = c.assets.filter((a) => a.kind === "audio" && !a.simulated);
  const renderable = c.components.some((item) => item.id === "captions" && item.error === null);
  const stale =
    JSON.stringify([base.captions, base.audioAssetId, base.shots, base.format]) !==
    JSON.stringify([c.draft.captions, c.draft.audioAssetId, c.draft.shots, c.draft.format]);
  const invalid = rows.some(
    (r, i) =>
      !r.text.trim() ||
      !Number.isInteger(r.startFrame) ||
      !Number.isInteger(r.endFrame) ||
      r.startFrame < (rows[i - 1]?.endFrame ?? 0) ||
      r.endFrame <= r.startFrame ||
      r.endFrame > end,
  );
  const update = (i: number, patch: Partial<StudioCaption>) =>
    setRows(rows.map((r, n) => (i === n ? { ...r, ...patch } : r)));
  const next = rows.at(-1)?.endFrame ?? 0;
  const save = async () => {
    if (
      await edit({
        type: "campaign.update",
        patch: {
          captions: rows.map(({ startFrame, endFrame, text }) => ({ startFrame, endFrame, text })),
          audioAssetId: track || null,
        },
      })
    )
      close();
  };
  const fromShots = shots.flatMap((s) =>
    s.line?.trim()
      ? [
          {
            startFrame: s.startFrame,
            endFrame: s.startFrame + s.durationFrames,
            text: s.line.trim(),
          },
        ]
      : [],
  );
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{gt`Captions & audio`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 text-sm">
            <p className="text-muted-foreground">{gt`Draft timeline · ${{ seconds: Number((end / fps).toFixed(2)) }} s at ${{ fps }} fps. Times are in seconds. Make a new video to apply these changes.`}</p>
            <div className="grid gap-2">
              {rows.map((row, i) => (
                <div key={row.id} className="flex items-end gap-2">
                  {(["startFrame", "endFrame"] as const).map((k) => (
                    <label key={k} className="grid w-20 shrink-0 gap-1 text-xs">
                      {k === "startFrame" ? gt`Start` : gt`End`}
                      <Input
                        type="number"
                        min="0"
                        step="any"
                        onBlur={(e) => {
                          if (Number.isFinite(row[k]))
                            e.target.value = String(Number((row[k] / fps).toFixed(4)));
                        }}
                        defaultValue={
                          Number.isFinite(row[k]) ? Number((row[k] / fps).toFixed(4)) : ""
                        }
                        onChange={(e) =>
                          update(i, { [k]: Math.round(e.target.valueAsNumber * fps) })
                        }
                      />
                    </label>
                  ))}
                  <label className="grid min-w-0 flex-1 gap-1 text-xs">
                    {gt`Caption ${{ number: i + 1 }}`}
                    <Input value={row.text} onChange={(e) => update(i, { text: e.target.value })} />
                  </label>
                  <IconAction
                    label={gt`Remove caption`}
                    onClick={() => setRows(rows.filter((_, n) => n !== i))}
                  >
                    <Trash2Icon />
                  </IconAction>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={invalid || next >= end}
                  onClick={() =>
                    setRows([
                      ...rows,
                      {
                        id: randomUUID(),
                        startFrame: next,
                        endFrame: Math.min(next + fps * 2, end),
                        text: "",
                      },
                    ])
                  }
                >
                  <PlusIcon />
                  {gt`Add caption`}
                </Button>
                {!rows.length && fromShots.length ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setRows(fromShots.map(rowOf))}
                  >{gt`Use storyboard lines`}</Button>
                ) : null}
              </div>
              {invalid ? (
                <p role="alert">{gt`Fill in each caption and keep times in order, inside the video, without overlap.`}</p>
              ) : null}
              {rows.length && !renderable ? (
                <p role="alert">{gt`The caption template is unavailable. Captions will export as text only.`}</p>
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {gt`Audio from the library`}
              <Choice
                label={gt`Background audio`}
                value={track}
                onChange={setTrack}
                options={[
                  { id: "", name: gt`Original sound only` },
                  ...audio.map((a) => ({ id: a.id, name: a.name })),
                ]}
              />
            </div>
            {stale || session.error ? (
              <p role="alert">
                {stale ? gt`The timeline changed. Reopen this editor to refresh.` : session.error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{gt`Cancel`}</Button>
          <Button
            variant="send"
            disabled={invalid || busy || stale}
            onClick={() => void save()}
          >{gt`Save to draft`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
