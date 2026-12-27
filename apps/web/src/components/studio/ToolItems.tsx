import type { StudioCommandResult, StudioConnection, StudioToolItem } from "@t3tools/contracts";
import { asObject, type ToolObject } from "@t3tools/shared/studio/toolCatalog";
import {
  listingArgs,
  missingFields,
  promptOf,
  toolFields,
  withValue,
} from "@t3tools/shared/studio/toolForm";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ImageIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  UserRoundIcon,
  WandIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { Spinner } from "../ui/spinner";
import { IconAction } from "./IconAction";
import { Frame, PictureButton } from "./StudioMedia";
import { ToolIcon } from "./ToolIcon";
import { useCatalogs, useSpec, useToolDeck } from "./useToolDeck";
import type { Session } from "./useStudio";

let playing: HTMLAudioElement | null = null;

/** Plays a voice or a song in place. Starting one stops the last. */
function PlayButton({ url, name }: { url: string; name: string }) {
  const gt = useGT();
  const audio = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);
  return (
    <>
      <audio
        ref={audio}
        src={url}
        preload="none"
        onPlay={(event) => {
          if (playing !== event.currentTarget) playing?.pause();
          playing = event.currentTarget;
          setOn(true);
        }}
        onPause={() => setOn(false)}
        onEnded={() => setOn(false)}
      />
      <IconAction
        label={on ? gt`Pause` : gt`Play ${{ name }}`}
        size="icon-sm-pill"
        variant="outline"
        onClick={() => {
          if (on) audio.current?.pause();
          else void audio.current?.play().catch(() => setOn(false));
        }}
      >
        {on ? <PauseIcon /> : <PlayIcon />}
      </IconAction>
    </>
  );
}

function ItemPicture({ item }: { item: StudioToolItem }) {
  if (item.image)
    return (
      <img
        src={item.image}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        className="size-full object-cover"
      />
    );
  if (item.kind === "video" && item.media)
    return (
      <video
        src={item.media + "#t=0.1"}
        muted
        playsInline
        preload="metadata"
        aria-hidden
        className="pointer-events-none size-full object-cover"
      />
    );
  return (
    <span className="grid size-full place-content-center text-muted-foreground">
      <ImageIcon className="size-4" />
    </span>
  );
}

/** The answer something was listed in, which is what a file is saved from. */
interface ItemSource {
  readonly session: Session;
  readonly account: StudioConnection;
  readonly tool: string;
  readonly listId: string;
}

/** What can be done with something an account listed: keep it, or use it in one of its tools. */
function ItemActions({
  source: { session, account, tool: from, listId },
  item,
  index,
}: {
  source: ItemSource;
  item: StudioToolItem;
  index: number;
}) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const { openTool } = useToolDeck(c.id);
  const [saved, setSaved] = useState(false);
  const catalog = useCatalogs(session).find((entry) => entry.account.id === account.id)?.value;
  const users = (catalog?.tools ?? []).filter(
    (tool) => tool.picks.includes(from) && tool.effect === "none",
  );
  const keptIn = (entry: { accountId: string; tool: string }) =>
    entry.accountId === account.id && entry.tool === from;
  // Only what a request can name is worth remembering.
  const people = users.length > 0 ? c.characters : [];
  const look = item.image || item.kind === "video" ? "media-close" : "ghost-muted";
  return (
    <>
      {item.media ? (
        <IconAction
          label={saved ? gt`In your library` : gt`Add to library`}
          size="icon-xs"
          variant={look}
          disabled={busy || saved}
          onClick={() =>
            void run({ type: "tool.import", campaignId: c.id, listId, index }).then((result) =>
              setSaved(result !== null),
            )
          }
        >
          {saved ? <CheckIcon /> : <PlusIcon />}
        </IconAction>
      ) : null}
      {users.length > 0 ? (
        <Menu>
          <MenuTrigger
            render={
              <Button size="icon-xs" variant={look} aria-label={gt`Use ${{ name: item.title }}`}>
                <WandIcon />
              </Button>
            }
          />
          <MenuPopup align="end">
            {people.length > 0 ? (
              <MenuSub>
                <MenuSubTrigger disabled={busy}>
                  <UserRoundIcon />
                  {gt`Keep for`}
                </MenuSubTrigger>
                <MenuSubPopup>
                  {people.map(({ id, name, known }) => (
                    <MenuItem
                      key={id}
                      onClick={() =>
                        void run({
                          type: "character.keep",
                          campaignId: c.id,
                          characterId: id,
                          accountId: account.id,
                          tool: from,
                          item,
                        })
                      }
                    >
                      {name}
                      {known?.some((entry) => keptIn(entry) && entry.item.id === item.id) ? (
                        <CheckIcon className="ms-auto" />
                      ) : null}
                    </MenuItem>
                  ))}
                </MenuSubPopup>
              </MenuSub>
            ) : null}
            {people.length > 0 ? <MenuSeparator /> : null}
            {users.slice(0, 12).map((tool) => (
              <MenuItem
                key={tool.name}
                onClick={() => openTool(account.id, tool.name, { item: { from, item } })}
              >
                <ToolIcon title={tool.title} group={tool.group} />
                {tool.title}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
    </>
  );
}

/** What an account already has, as pictures to look at and sounds to listen to. */
export function ToolItems({
  items,
  picked,
  onPick,
  source,
}: {
  items: ReadonlyArray<StudioToolItem>;
  picked?: ReadonlyArray<string>;
  onPick?: ((item: StudioToolItem) => void) | undefined;
  /** With this, each one can be kept or used. */
  source?: ItemSource;
}) {
  const visual = items.some((item) => item.kind !== "audio" && (item.image || item.media));
  return (
    <ul
      className={
        visual
          ? "grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-2"
          : "grid grid-cols-[minmax(0,1fr)] gap-0.5"
      }
    >
      {items.map((item, index) => {
        const chosen = picked?.includes(item.id) ?? false;
        const name = (
          <span className="grid min-w-0 text-start">
            <span className="truncate" dir="auto">
              {item.title}
            </span>
            {item.detail ? (
              <span className="truncate text-xs text-muted-foreground" dir="auto">
                {item.detail}
              </span>
            ) : null}
          </span>
        );
        return visual ? (
          <li key={item.id} className="grid min-w-0 content-start gap-1 text-xs">
            <span
              className={cn(
                "relative aspect-square overflow-hidden rounded-lg bg-muted",
                chosen && "ring-2 ring-foreground",
              )}
            >
              {onPick ? (
                <button
                  type="button"
                  aria-label={item.title}
                  aria-pressed={chosen}
                  onClick={() => onPick(item)}
                  className="size-full cursor-pointer rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <ItemPicture item={item} />
                </button>
              ) : (
                <ItemPicture item={item} />
              )}
              {source ? (
                <span className="absolute end-1 top-1 flex gap-1">
                  <ItemActions source={source} item={item} index={index} />
                </span>
              ) : null}
            </span>
            <span className="truncate" dir="auto">
              {item.title}
            </span>
          </li>
        ) : (
          <li key={item.id} className="flex min-w-0 items-center gap-2 rounded-md px-1 py-0.5">
            {item.media && item.kind === "audio" ? (
              <PlayButton url={item.media} name={item.title} />
            ) : null}
            {onPick ? (
              <button
                type="button"
                aria-label={item.title}
                aria-pressed={chosen}
                onClick={() => onPick(item)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {name}
                {chosen ? <CheckIcon className="ms-auto size-4 shrink-0" /> : null}
              </button>
            ) : (
              <span className="min-w-0 flex-1">{name}</span>
            )}
            {source ? <ItemActions source={source} item={item} index={index} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Paging goes where the tool keeps its other inputs. */
const turnedTo = (args: ToolObject, page: ToolObject) =>
  Object.keys(args).length === 1 && Object.keys(asObject(args.params)).length > 0
    ? { params: { ...asObject(args.params), ...page } }
    : { ...args, ...page };

export type ListingPage = NonNullable<StudioCommandResult["listing"]> & { readonly id: string };

/** One page of what an account holds, and the next one when someone wants it. */
export function ListingPages({
  session,
  account,
  tool,
  args,
  page = {},
  children,
}: {
  session: Session;
  account: StudioConnection;
  tool: string;
  args: ToolObject;
  page?: ToolObject;
  children: (page: ListingPage) => ReactNode;
}) {
  const gt = useGT();
  const [more, setMore] = useState(false);
  const { data, error, isPending, refresh } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId: session.environmentId,
      input: {
        type: "tool.browse",
        campaignId: session.campaign.id,
        accountId: account.id,
        tool,
        args: turnedTo(args, page),
      },
    }),
  );
  if (error)
    return (
      <p role="alert" className="flex items-center gap-2 text-destructive-foreground">
        {error}
        <Button size="xs" variant="outline" disabled={isPending} onClick={refresh}>
          {gt`Try again`}
        </Button>
      </p>
    );
  if (!data?.listing || data.id === null)
    return (
      <span className="grid h-16 place-content-center">
        <Spinner />
      </span>
    );
  const { listing } = data;
  const { next } = listing;
  const empty =
    listing.items.length === 0 &&
    listing.facts.length === 0 &&
    listing.links.length === 0 &&
    !listing.text;
  return (
    <>
      {children({ ...listing, id: data.id })}
      {empty && Object.keys(page).length === 0 ? (
        <p className="text-center text-muted-foreground">{gt`Nothing here yet`}</p>
      ) : null}
      {next === null ? null : more ? (
        <ListingPages session={session} account={account} tool={tool} args={args} page={next}>
          {children}
        </ListingPages>
      ) : (
        <span className="text-center">
          <Button size="xs" variant="ghost" onClick={() => setMore(true)}>{gt`More`}</Button>
        </span>
      )}
    </>
  );
}

/** Picks something the account has, such as a voice or a trained character. */
export function ItemPicker({
  session,
  account,
  tool,
  tools,
  picked,
  onPick,
}: {
  session: Session;
  account: StudioConnection;
  tool: string;
  tools: ReadonlyArray<string>;
  picked: ReadonlyArray<string>;
  onPick: (item: StudioToolItem) => void;
}) {
  const gt = useGT();
  const { campaign: c } = session;
  const people = c.characters.flatMap((character) =>
    (character.known ?? [])
      .filter((entry) => entry.accountId === account.id && entry.tool === tool)
      .map(({ item }) => ({ character, item })),
  );
  const [text, setText] = useState("");
  const [asked] = useDebouncedValue(text.trim(), { wait: 300 });
  const { value: spec, problem } = useSpec(session, account, tool);
  const fields = spec ? toolFields(spec, {}, tools) : [];
  const search =
    promptOf(fields) ??
    fields.find((field) => field.kind === "text" && /search|query/iu.test(field.path.join()));
  const base = listingArgs(fields, {});
  const args = search && asked ? withValue(base, search.path, asked) : base;
  const words = search ? [] : text.toLowerCase().split(/\s+/u).filter(Boolean);
  return (
    <div className="grid gap-2 text-sm">
      <Input
        size="sm"
        type="search"
        autoFocus
        aria-label={gt`Search`}
        placeholder={gt`Search`}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {people.length > 0 ? (
        <div className="flex gap-2 overflow-x-auto">
          {people.map(({ character, item }) => (
            <span key={character.id} className="grid w-12 shrink-0 gap-1 text-center text-2xs">
              <PictureButton
                label={`${character.name}: ${item.title}`}
                picked={picked.includes(item.id)}
                onClick={() => onPick(item)}
                className="aspect-square rounded-full"
              >
                <Frame
                  environmentId={session.environmentId}
                  asset={c.assets.find((asset) => asset.id === character.primaryAssetId)}
                  thumbnail
                />
              </PictureButton>
              <span className="truncate" dir="auto">
                {character.name}
              </span>
            </span>
          ))}
        </div>
      ) : null}
      <div className="grid max-h-72 min-h-16 content-start gap-2 overflow-auto">
        {problem ? (
          <p role="alert" className="text-destructive-foreground">
            {problem}
          </p>
        ) : spec && missingFields(fields, args).length === 0 ? (
          <ListingPages
            key={JSON.stringify(args)}
            session={session}
            account={account}
            tool={tool}
            args={args}
          >
            {(page) => (
              <ToolItems
                items={page.items.filter((item) =>
                  words.every((word) =>
                    `${item.title} ${item.detail}`.toLowerCase().includes(word),
                  ),
                )}
                picked={picked}
                onPick={onPick}
              />
            )}
          </ListingPages>
        ) : null}
      </div>
    </div>
  );
}
