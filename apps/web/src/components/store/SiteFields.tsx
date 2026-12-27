import type {
  StudioSection,
  StudioSectionKind,
  StudioSectionPatch,
  StudioShopImage,
} from "@t3tools/contracts";
import { hasScripts, sizedImage } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import { ArrowUpIcon, PlusIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { IconAction } from "../studio/IconAction";
import { Button } from "../ui/button";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";

export function useSectionNames(): Readonly<Record<StudioSectionKind, string>> {
  const gt = useGT();
  return {
    notice: gt`Notice bar`,
    hero: gt`Opening`,
    product: gt`Product and price`,
    story: gt`Picture and words`,
    benefits: gt`Points`,
    steps: gt`Steps`,
    gallery: gt`Pictures`,
    videos: gt`Videos`,
    products: gt`Product list`,
    faq: gt`Questions`,
    quote: gt`Customer quote`,
    text: gt`Text`,
    html: gt`Page markup`,
  };
}

/** Saves when it is left, so typing makes one step to undo. */
export function DraftText({
  label,
  value,
  save,
  code,
}: {
  label: string;
  value: string;
  save: (next: string) => void;
  code?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="grid gap-1 text-xs text-muted-foreground">
      {label}
      <Textarea
        size="sm"
        rows={code ? 12 : 2}
        spellCheck={!code}
        value={draft ?? value}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== value) save(draft);
          setDraft(null);
        }}
      />
    </label>
  );
}

export function DraftLine({
  label,
  value,
  save,
  placeholder,
  ltr,
}: {
  label: string;
  value: string;
  save: (next: string) => void;
  placeholder?: string;
  ltr?: boolean;
}) {
  return (
    <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
      {label}
      <DraftInput
        size="sm"
        maxLength={400}
        dir={ltr ? "ltr" : "auto"}
        value={value}
        onCommit={save}
        {...(placeholder ? { placeholder } : {})}
      />
    </label>
  );
}

function Pictures({
  images,
  offered,
  most,
  save,
}: {
  images: ReadonlyArray<StudioShopImage>;
  offered: ReadonlyArray<StudioShopImage>;
  most: number;
  save: (images: ReadonlyArray<StudioShopImage>) => void;
}) {
  const gt = useGT();
  const [address, setAddress] = useState("");
  const add = (image: StudioShopImage) => {
    if (images.some((item) => item.url === image.url)) return;
    save(most === 1 ? [image] : [...images, image].slice(0, most));
  };
  return (
    <div className="grid gap-2">
      {images.map((image, index) => (
        <div key={image.url} className="flex min-w-0 items-end gap-2">
          <img
            src={sizedImage(image.url, 120)}
            alt=""
            className="size-10 shrink-0 rounded-md bg-muted object-cover"
          />
          <span className="min-w-0 flex-1">
            <DraftLine
              label={gt`Describe the picture`}
              value={image.alt}
              save={(alt) =>
                save(images.map((item, at) => (at === index ? { ...item, alt } : item)))
              }
            />
          </span>
          <IconAction
            label={gt`Remove picture`}
            onClick={() => save(images.filter((_, at) => at !== index))}
          >
            <XIcon />
          </IconAction>
        </div>
      ))}
      <Popover>
        <PopoverTrigger render={<Button size="sm" variant="outline" />}>
          <PlusIcon />
          {most === 1 && images.length ? gt`Change picture` : gt`Add picture`}
        </PopoverTrigger>
        <PopoverPopup width="md">
          <div className="grid gap-3">
            {offered.length ? (
              <div className="grid max-h-60 grid-cols-4 gap-2 overflow-y-auto">
                {offered.map((image, index) => (
                  <button
                    key={image.url}
                    type="button"
                    aria-label={gt`Use picture ${{ number: index + 1 }}`}
                    onClick={() => add(image)}
                    className="aspect-square cursor-pointer overflow-hidden rounded-lg border bg-muted p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                  >
                    <img
                      src={sizedImage(image.url, 200)}
                      alt={image.alt}
                      loading="lazy"
                      className="size-full rounded-md object-cover"
                    />
                  </button>
                ))}
              </div>
            ) : null}
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                add({ url: new URL(address.trim()).toString(), alt: "" });
                setAddress("");
              }}
            >
              <Input
                type="url"
                size="sm"
                required
                pattern="https://.+"
                dir="ltr"
                aria-label={gt`Picture address`}
                placeholder="https://"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
              <Button
                size="sm"
                type="submit"
                variant="outline"
                disabled={!/^https:\/\//iu.test(address.trim()) || !URL.canParse(address.trim())}
              >{gt`Add`}</Button>
            </form>
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}

export function Videos({
  section,
  add,
  save,
}: {
  section: StudioSection;
  add: ReactNode;
  save: (patch: StudioSectionPatch) => void;
}) {
  const gt = useGT();
  const { videos = [] } = section;
  return (
    <div className="grid justify-items-start gap-2">
      {videos.map((video, index) => (
        <div key={video.assetId} className="flex w-full min-w-0 items-end gap-2">
          <img
            src={sizedImage(video.poster, 120)}
            alt=""
            className="h-14 w-8 shrink-0 rounded-md bg-muted object-cover"
          />
          <span className="min-w-0 flex-1">
            <DraftLine
              label={gt`Words under it`}
              value={video.caption}
              save={(caption) =>
                save({
                  videos: videos.map((item) => (item === video ? { ...item, caption } : item)),
                })
              }
            />
          </span>
          <IconAction
            label={gt`Move earlier`}
            disabled={index === 0}
            onClick={() => {
              const next = videos.filter((item) => item !== video);
              next.splice(index - 1, 0, video);
              save({ videos: next });
            }}
          >
            <ArrowUpIcon />
          </IconAction>
          <IconAction
            label={gt`Remove video`}
            onClick={() => save({ videos: videos.filter((item) => item !== video) })}
          >
            <XIcon />
          </IconAction>
        </div>
      ))}
      {videos.length < 12 ? add : null}
    </div>
  );
}

function Items({
  section,
  save,
}: {
  section: StudioSection;
  save: (patch: StudioSectionPatch) => void;
}) {
  const gt = useGT();
  const { items, kind } = section;
  const faq = kind === "faq";
  const change = (index: number, patch: Partial<(typeof items)[number]>) =>
    save({ items: items.map((item, at) => (at === index ? { ...item, ...patch } : item)) });
  return (
    <div className="grid gap-3">
      {items.map((item, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- the lines have no identity of their own
        <div key={index} className="grid gap-2 rounded-lg bg-muted/50 p-2.5">
          <span className="flex items-end gap-2">
            <span className="min-w-0 flex-1">
              <DraftLine
                label={faq ? gt`Question` : gt`Heading`}
                value={item.title}
                save={(title) => change(index, { title })}
              />
            </span>
            <IconAction
              label={gt`Remove`}
              onClick={() => save({ items: items.filter((_, at) => at !== index) })}
            >
              <XIcon />
            </IconAction>
          </span>
          <DraftText
            label={faq ? gt`Answer` : gt`Text`}
            value={item.text}
            save={(text) => change(index, { text })}
          />
        </div>
      ))}
      <Button
        size="sm"
        variant="outline"
        disabled={items.length >= 24}
        onClick={() => save({ items: [...items, { title: "", text: "" }] })}
      >
        <PlusIcon />
        {faq ? gt`Add question` : gt`Add point`}
      </Button>
    </div>
  );
}

const has = (kinds: ReadonlyArray<StudioSectionKind>, kind: StudioSectionKind) =>
  kinds.includes(kind);

export function SectionFields({
  section,
  offered,
  addVideos,
  save,
}: {
  section: StudioSection;
  offered: ReadonlyArray<StudioShopImage>;
  addVideos: ReactNode;
  save: (patch: StudioSectionPatch) => void;
}) {
  const gt = useGT();
  const { kind } = section;
  const quote = kind === "quote";
  return (
    <div className="grid gap-3">
      {quote ? (
        <p className="text-xs text-muted-foreground">
          {gt`Use a real customer’s own words, with their permission.`}
        </p>
      ) : null}
      {!has(["notice", "html"], kind) ? (
        <DraftLine
          label={quote ? gt`Customer` : gt`Heading`}
          value={section.title}
          save={(title) => save({ title })}
        />
      ) : null}
      {has(["notice", "hero", "product", "story", "videos", "quote", "text", "html"], kind) ? (
        <DraftText
          label={quote ? gt`What they said` : kind === "html" ? gt`HTML` : gt`Text`}
          code={kind === "html"}
          value={section.text}
          save={(text) => save({ text })}
        />
      ) : null}
      {kind === "html" && hasScripts(section.text) ? (
        <p className="text-xs text-muted-foreground">
          {gt`This markup holds scripts or embeds. They do not run in the preview.`}
        </p>
      ) : null}
      {quote ? (
        <DraftLine
          label={gt`Where they said it`}
          value={section.source}
          save={(source) => save({ source })}
        />
      ) : null}
      {has(["hero", "product"], kind) ? (
        <DraftLine label={gt`Button`} value={section.button} save={(button) => save({ button })} />
      ) : null}
      {has(["benefits", "steps", "faq"], kind) ? <Items section={section} save={save} /> : null}
      {kind === "videos" ? <Videos section={section} add={addVideos} save={save} /> : null}
      {has(["hero", "story", "gallery"], kind) ? (
        <Pictures
          images={section.images}
          offered={offered}
          most={kind === "gallery" ? 20 : 1}
          save={(images) => save({ images })}
        />
      ) : null}
      {kind === "product" || (has(["hero", "story"], kind) && section.images.length) ? (
        <label className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          {gt`Picture on the other side`}
          <Switch checked={section.flip} onCheckedChange={(flip) => save({ flip })} />
        </label>
      ) : null}
    </div>
  );
}
