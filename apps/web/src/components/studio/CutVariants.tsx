import type { StudioCutVariants } from "@t3tools/contracts";
import { openingOptions, outputShapes } from "@t3tools/shared/studio/timeline";
import { useGT } from "gt-react";
import { CheckIcon, LayersIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { CutSource } from "./CutMonitor";
import { MediaThumb } from "./StudioMedia";
import type { CutEditor } from "./useCutEditor";

type Size = StudioCutVariants["sizes"][number];
const toggle = <T,>(items: readonly T[], item: T) =>
  items.includes(item) ? items.filter((x) => x !== item) : [...items, item];

export function CutVariants({ edit, disabled }: { edit: CutEditor; disabled: boolean }) {
  const gt = useGT();
  const [open, show] = useState(false);
  return (
    <>
      <Button
        size="sm"
        variant="ghost-muted"
        disabled={disabled}
        onClick={() => {
          edit.play(false);
          show(true);
        }}
        aria-label={gt`Make versions`}
        title={gt`Make versions`}
      >
        <LayersIcon />
        <span className="@max-[50rem]/editor:hidden">{gt`Versions`}</span>
      </Button>
      {open ? <Versions edit={edit} close={() => show(false)} /> : null}
    </>
  );
}

function Versions({ edit, close }: { edit: CutEditor; close: () => void }) {
  const gt = useGT();
  const {
    timeline,
    fps,
    clip,
    asset,
    frame,
    session: { campaign, environmentId },
  } = edit;
  const [sizes, select] = useState<readonly Size[]>([]);
  const [openingAssetIds, pick] = useState<readonly string[]>([]);
  const [fill, change] = useState(true);
  const [search, filter] = useState("");
  const [limit, more] = useState(12);
  const count = 1 + sizes.length + openingAssetIds.length;
  const { width, height } = timeline.format;
  const assets = openingOptions(timeline, campaign);
  const seen = new Set<string>();
  const available =
    assets?.toReversed().filter((a) => {
      if (seen.has(a.sha256) || !a.name.toLowerCase().includes(search.trim().toLowerCase()))
        return false;
      seen.add(a.sha256);
      return true;
    }) ?? [];
  const first = timeline.clips[0];
  const options = (Object.keys(outputShapes) as Size[]).filter((key) => {
    const [w, h] = outputShapes[key];
    return w !== width || h !== height;
  });
  const disabled = edit.locked || count <= 1;
  const save = (render: boolean) => {
    if (disabled) return;
    close();
    void edit.save(render, { sizes, fill, openingAssetIds });
  };
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Make versions`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-5 text-xs">
            <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/60 px-3 py-2">
              <div className="min-w-0">
                <div className="text-2xs text-muted-foreground">{gt`Original included`}</div>
                <div className="truncate font-medium" dir="auto">
                  {edit.name}
                </div>
              </div>
              <span className="shrink-0 font-mono text-2xs">
                {width} × {height} · {Number((edit.length / fps).toFixed(2))}s
              </span>
            </div>
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium">{gt`Additional sizes`}</h3>
                <label className="flex items-center gap-2 text-muted-foreground">
                  <Checkbox checked={fill} onCheckedChange={change} />
                  {gt`Fill each frame`}
                </label>
              </div>
              <div className="grid grid-flow-col auto-cols-fr gap-2">
                {options.map((key) => {
                  const [w, h] = outputShapes[key];
                  const chosen = sizes.includes(key);
                  const focus = fill ? (clip?.crop ?? { x: 0.5, y: 0.5 }) : null;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-label={key}
                      aria-pressed={chosen}
                      onClick={() => select(toggle(sizes, key))}
                      className={`relative grid min-w-0 cursor-pointer justify-items-center gap-1.5 rounded-xl border p-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${chosen ? "border-foreground/60 bg-muted" : "hover:bg-muted/50"}`}
                    >
                      <span className="grid h-24 w-full place-content-center [container-type:size]">
                        <span
                          className="block overflow-hidden bg-black shadow-sm"
                          style={{
                            width: `min(100cqw, ${(100 * w) / h}cqh)`,
                            aspectRatio: `${w}/${h}`,
                          }}
                        >
                          {clip && asset && (asset.kind === "video" || asset.kind === "image") ? (
                            <CutSource
                              environmentId={environmentId}
                              id={asset.id}
                              kind={asset.kind}
                              seconds={(edit.preview.start + frame - clip.startFrame) / fps}
                              proxy={edit.preview.key}
                              playing={false}
                              muted
                              volume={0}
                              {...(focus ? { clip: { ...clip, crop: focus } } : {})}
                            />
                          ) : null}
                        </span>
                      </span>
                      <span className="font-medium">{key}</span>
                      <span className="max-sm:hidden font-mono text-2xs text-muted-foreground">
                        {w} × {h}
                      </span>
                      {chosen ? (
                        <span className="absolute top-1 end-1 grid size-5 place-items-center rounded-full bg-foreground text-background">
                          <CheckIcon className="size-3" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              <p className="text-2xs leading-relaxed text-muted-foreground">{gt`Preview at the playhead. Check every crop in Videos before approving.`}</p>
            </div>
            <div className="grid min-w-0 gap-2 border-t pt-4">
              <h3 className="font-medium">{gt`Test a different opening`}</h3>
              <p className="leading-relaxed text-muted-foreground">
                {assets === null
                  ? gt`The opening has sound. Mute that clip to test another picture with the same voiceover and captions.`
                  : assets.length === 0
                    ? gt`Add another photo or a video at least as long as the opening to Media.`
                    : gt`Pick up to three alternatives for the first ${{ seconds: Number(((first?.durationFrames ?? 0) / fps).toFixed(2)) }}s. Each uses the original size and keeps voiceover, captions and music. Replacement clips play muted.`}
              </p>
              {assets && assets.length > 6 ? (
                <Input
                  type="search"
                  size="sm"
                  value={search}
                  placeholder={gt`Search media`}
                  aria-label={gt`Search media`}
                  onChange={(e) => filter(e.target.value)}
                />
              ) : null}
              {!available.length && search ? (
                <p className="text-muted-foreground">{gt`No matches`}</p>
              ) : null}
              <div className="grid min-w-0 grid-cols-2 gap-1">
                {available.slice(0, limit).map((a) => {
                  const index = openingAssetIds.indexOf(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      aria-label={a.name}
                      aria-pressed={index >= 0}
                      className={`flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border p-1.5 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-50 ${index >= 0 ? "border-foreground/60 bg-muted" : "border-transparent hover:bg-muted/60"}`}
                      disabled={index < 0 && openingAssetIds.length >= 3}
                      onClick={() => pick(toggle(openingAssetIds, a.id))}
                    >
                      <span className="pointer-events-none block h-10 w-9 shrink-0 overflow-hidden rounded bg-muted">
                        <MediaThumb
                          environmentId={environmentId}
                          resource={{ _tag: "studio-media", assetId: a.posterAssetId ?? a.id }}
                          kind={a.kind === "video" && !a.posterAssetId ? "video" : "image"}
                        />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-start" dir="auto">
                        {a.name}
                      </span>
                      {index >= 0 ? (
                        <span className="me-1 font-mono font-medium">
                          {String.fromCharCode(66 + index)}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {available.length > limit ? (
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => more(limit + 12)}
                >{gt`Show more`}</Button>
              ) : null}
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>{gt`Cancel`}</Button>
          <Button
            variant="outline"
            disabled={disabled}
            onClick={() => save(false)}
          >{gt`Save cuts`}</Button>
          <Button variant="send" disabled={disabled} onClick={() => save(true)}>
            {count === 1 ? gt`Make videos` : gt`Make ${{ count }} videos`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
