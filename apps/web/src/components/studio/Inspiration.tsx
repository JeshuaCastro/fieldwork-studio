import type { StudioDraft } from "@t3tools/contracts";
import { ArrowUpRightIcon, PinIcon, SearchIcon, XIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useState } from "react";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { IconAction } from "./IconAction";
import type { Session } from "./useStudio";

type Ideas = NonNullable<StudioDraft["inspiration"]>;
export const pinterestSearch = (query: string) =>
  "https://www.pinterest.com/search/pins/?q=" + encodeURIComponent(query);
export function Inspiration({ session, inspiration }: { session: Session; inspiration: Ideas }) {
  const gt = useGT();
  const [query, setQuery] = useState<string | null>(null);
  const [failed, setFailed] = useState<readonly string[]>([]);
  const { pins } = inspiration;
  const search = (query ?? inspiration.query).trim();
  const save = (next: Ideas) =>
    session.edit({ type: "campaign.update", patch: { inspiration: next } });
  const match = search
    .trim()
    .match(/^https:\/\/(?:www\.)?pinterest\.com\/pin\/(\d{1,30})\/?(?:[?#].*)?$/u);
  const url = match ? "https://www.pinterest.com/pin/" + match[1] + "/" : "";
  const link = /^https?:/iu.test(search);
  const duplicate = pins.some((p) => p.url.replace(/\/$/u, "") === url.slice(0, -1));
  return (
    <section
      className="mx-auto grid max-w-6xl gap-3 px-5 pt-5 sm:px-10"
      aria-label={gt`Inspiration`}
    >
      <form
        className="flex min-w-0 items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!search || session.busy) return;
          if (link) {
            if (!url || duplicate || pins.length >= 16) return;
            void save({
              ...inspiration,
              pins: [...pins, { title: gt`Pin ${{ number: pins.length + 1 }}`, url }],
            }).then((result) => {
              if (result) setQuery(null);
            });
            return;
          }
          if (search !== inspiration.query) void save({ ...inspiration, query: search });
          void ensureLocalApi().shell.openExternal(pinterestSearch(search));
        }}
      >
        <div className="min-w-0 flex-1">
          <Input
            size="sm"
            value={query ?? inspiration.query}
            aria-label={gt`Pinterest search`}
            maxLength={240}
            placeholder={gt`Search Pinterest or paste a pin link`}
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          size="sm"
          variant="ghost-muted"
          disabled={session.busy || !search || (link && (!url || duplicate || pins.length >= 16))}
        >
          {link ? (
            <>
              <PinIcon />
              {duplicate
                ? gt`Already pinned`
                : pins.length >= 16
                  ? gt`Board full`
                  : !url
                    ? gt`Use a pinterest.com/pin/ link`
                    : gt`Add pin`}
            </>
          ) : (
            <>
              <SearchIcon />
              {gt`Pinterest`}
              <ArrowUpRightIcon />
            </>
          )}
        </Button>
      </form>
      {pins.length ? (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {pins.map((p) => (
            <div className="group relative w-36 shrink-0" key={p.url}>
              <button
                type="button"
                className="block w-full cursor-pointer rounded-xl text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                onClick={() => void ensureLocalApi().shell.openExternal(p.url)}
              >
                <span className="grid aspect-square place-items-center overflow-hidden rounded-xl bg-muted">
                  {p.thumbnail && !failed.includes(p.url) ? (
                    <img
                      className="size-full object-cover"
                      src={p.thumbnail}
                      alt=""
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      onError={() => setFailed((old) => [...old, p.url])}
                    />
                  ) : (
                    <PinIcon className="size-5 text-muted-foreground" />
                  )}
                </span>
                <span className="mt-1 block truncate text-xs">{p.title}</span>
              </button>
              <span className="absolute end-1 top-1">
                <IconAction
                  label={gt`Remove ${{ name: p.title }}`}
                  variant="media-close"
                  size="icon-xs"
                  disabled={session.busy}
                  onClick={() =>
                    void save({ ...inspiration, pins: pins.filter((item) => item.url !== p.url) })
                  }
                >
                  <XIcon />
                </IconAction>
              </span>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
