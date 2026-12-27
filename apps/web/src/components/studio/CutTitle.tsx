import type { StudioOverlay } from "@t3tools/contracts";
import { titleArt } from "@t3tools/shared/studio/titles";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, Trash2Icon, TypeIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { brandColors } from "./BrandKit";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import type { CutEditor } from "./useCutEditor";

const clean = (value: string) => value.trim().replaceAll(/\p{Cc}/gu, " ");

export function CutTitle({ edit }: { edit: CutEditor }) {
  const gt = useGT();
  const { clip, timeline, session, updateClip } = edit;
  const campaign = session.campaign;
  const { draft } = campaign;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The campaign client owns the brand colors.
  const profile = campaign.client.profile;
  const group = useRef<symbol | undefined>(undefined);
  // A creator replacing the first line can briefly leave it blank. Keep the styling and
  // second line through that edit, but never persist a title with no first line.
  const [input, focus] = useState<{
    key: "text" | "detail";
    value: string;
    previous: StudioOverlay;
  } | null>(null);
  const colors = Array.from(
    new Set(["#FFFFFF", "#141414", ...(profile ? brandColors(profile) : [])]),
  );
  if (!clip)
    return <p className="text-muted-foreground">{gt`Select a clip to put text on screen.`}</p>;
  const overlay = clip.overlay;
  const title: StudioOverlay = overlay ??
    input?.previous ?? {
      text: "",
      style: "headline",
      position: "top",
      color: "#FFFFFF",
    };
  const write = (patch: Partial<StudioOverlay>, key?: symbol) => {
    const { text, detail, ...style } = { ...title, ...patch };
    const line = clean(text);
    const second = clean(detail ?? "");
    updateClip(
      { overlay: line ? { ...style, text: line, ...(second ? { detail: second } : {}) } : null },
      key,
    );
  };
  const field = (key: "text" | "detail", label: string, placeholder: string) => (
    <label className="grid gap-1.5 text-muted-foreground">
      {label}
      <Input
        size="sm"
        dir="auto"
        aria-label={label}
        maxLength={80}
        placeholder={placeholder}
        disabled={!overlay && key === "detail"}
        value={input?.key === key ? input.value : (title[key] ?? "")}
        onFocus={() => {
          edit.play(false);
          group.current = Symbol();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur();
        }}
        onBlur={() => {
          focus(null);
          group.current = undefined;
        }}
        onChange={(e) => {
          const value = e.currentTarget.value;
          focus({ key, value, previous: title });
          write({ [key]: value }, group.current);
        }}
      />
    </label>
  );
  const otherTitles = timeline.clips.filter((item) => item.id !== clip.id && item.overlay);
  const overlap =
    overlay &&
    timeline.captions.some(
      (item) =>
        (item.appearance?.position ?? "lower") === overlay.position &&
        item.startFrame < clip.startFrame + clip.durationFrames &&
        item.endFrame > clip.startFrame,
    );
  const offer = clean(draft.offer);
  return (
    <fieldset disabled={edit.locked} className="grid min-w-0 gap-3">
      <div className="flex min-w-0 items-center justify-between gap-1">
        <span className="truncate font-medium" dir="auto">
          {clip.name}
        </span>
        {overlay ? (
          <IconAction label={gt`Remove text`} onClick={() => updateClip({ overlay: null })}>
            <Trash2Icon />
          </IconAction>
        ) : null}
      </div>
      {field("text", gt`On-screen text`, gt`Headline, product or call to action`)}
      {!overlay ? (
        <div className="flex flex-wrap gap-2">
          {clip.name.length <= 80 ? (
            <Button size="xs" variant="outline" onClick={() => write({ text: clip.name })}>
              <TypeIcon />
              {gt`Use clip name`}
            </Button>
          ) : null}
          {offer && offer.length <= 80 ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => write({ text: offer, style: "label" })}
            >{gt`Use offer`}</Button>
          ) : null}
          {draft.landingUrl ? (
            <Button
              size="xs"
              variant="outline"
              onClick={() => write({ text: gt`View product`, style: "action", position: "lower" })}
            >
              <ArrowUpRightIcon />
              {gt`View product`}
            </Button>
          ) : null}
        </div>
      ) : null}
      {overlay || input?.key === "text"
        ? field("detail", gt`Second line`, gt`Optional price, detail or terms`)
        : null}
      {overlay ? (
        <>
          <div className="flex flex-wrap justify-between gap-1">
            {(
              [
                { id: "headline", name: gt`Headline` },
                { id: "label", name: gt`Label` },
                { id: "action", name: gt`Button` },
              ] as const
            ).map((item) => (
              <Button
                key={item.id}
                className="flex-1"
                size="xs"
                variant={title.style === item.id ? "secondary" : "outline"}
                aria-pressed={title.style === item.id}
                onClick={() => write({ style: item.id })}
              >
                {item.name}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-1">
            {gt`Position`}
            <Choice
              label={gt`Text position`}
              value={title.position}
              onChange={(position) => write({ position })}
              options={[
                { id: "top", name: gt`Top` },
                { id: "center", name: gt`Center` },
                { id: "lower", name: gt`Lower` },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-1">
            {gt`Size`}
            <Choice
              label={gt`Text size`}
              value={String(title.scale ?? 1)}
              onChange={(value) => write({ scale: Number(value) })}
              options={[
                { id: "0.8", name: gt`Small` },
                { id: "1", name: gt`Medium` },
                { id: "1.24", name: gt`Large` },
              ]}
            />
          </div>
          <div className="grid gap-2">
            <span>{title.style === "headline" ? gt`Text color` : gt`Background color`}</span>
            <div className="flex flex-wrap items-center gap-2">
              {colors.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-label={value}
                  aria-pressed={value === title.color.toUpperCase()}
                  onClick={() => write({ color: value })}
                  className="grid size-6 cursor-pointer place-items-center rounded-full border ring-ring ring-inset aria-pressed:ring-2"
                  style={{ backgroundColor: value }}
                >
                  {value === title.color.toUpperCase() ? (
                    <CheckIcon className="size-3 text-white mix-blend-difference" />
                  ) : null}
                </button>
              ))}
              <input
                type="color"
                className="h-7 w-8 cursor-pointer"
                value={title.color}
                aria-label={gt`Custom color`}
                onFocus={() => {
                  group.current = Symbol();
                }}
                onChange={(e) => write({ color: e.currentTarget.value }, group.current)}
              />
            </div>
          </div>
          {titleArt(timeline.format, overlay).compact ? (
            <p role="status">{gt`Text shrinks to fit. Shorten the copy for small screens.`}</p>
          ) : null}
          {overlap ? (
            <p role="status">{gt`A subtitle shares this position. Move the title or the subtitles.`}</p>
          ) : null}
          {otherTitles.length ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const { text: _, detail: __, ...style } = title;
                edit.change({
                  ...timeline,
                  clips: timeline.clips.map((item) =>
                    item.overlay
                      ? {
                          ...item,
                          overlay: {
                            ...style,
                            text: item.overlay.text,
                            ...(item.overlay.detail ? { detail: item.overlay.detail } : {}),
                          },
                        }
                      : item,
                  ),
                });
              }}
            >{gt`Apply style to all titles`}</Button>
          ) : null}
        </>
      ) : null}
      <p className="text-2xs leading-relaxed text-muted-foreground">{gt`Text lasts for this clip. Split the clip to change when it appears. Check prices and terms before posting.`}</p>
    </fieldset>
  );
}
