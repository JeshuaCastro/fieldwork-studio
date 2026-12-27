import { Button } from "../ui/button";
import type {
  EnvironmentId,
  StudioAsset,
  StudioModel,
  StudioConnection,
  StudioToolItem,
  StudioToolSpec,
} from "@t3tools/contracts";
import {
  libraryIds,
  asObject,
  withoutLeftovers,
  type ToolObject,
} from "@t3tools/shared/studio/toolCatalog";
import {
  listingArgs,
  mediaFieldFor,
  missingFields,
  promptOf,
  toolFields,
  valueAt,
  withFileFacts,
  withFirstChoices,
  withMedia,
  withPick,
  withValue,
  type ToolField,
} from "@t3tools/shared/studio/toolForm";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronLeftIcon,
  CoinsIcon,
  FolderPlusIcon,
  HistoryIcon,
  LayoutGridIcon,
  LibraryIcon,
  SearchIcon,
  Settings2Icon,
  SlidersHorizontalIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { cn } from "../../lib/utils";
import { ComposerControl } from "../chat/ComposerControl";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import styles from "./studio.module.css";
import { StudioPhoto } from "./StudioArtwork";
import { StudioLoading } from "./StudioLoading";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { homeOf } from "./AssetActions";
import { ProviderMark } from "./BrandLogo";
import { IconAction } from "./IconAction";
import { CREATIVE_PROVIDERS, useConnect } from "./creativeAccounts";
import { Frame } from "./StudioMedia";
import { AnswerParts, CallCard } from "./ToolCards";
import {
  About,
  isSettled,
  MediaSlots,
  Rows,
  SettingChip,
  SettingRow,
  type ToolFormProps,
} from "./ToolFields";
import { GROUP_ICONS, ToolIcon } from "./ToolIcon";
import { ListingPages, ToolItems } from "./ToolItems";
import { ConfirmStrip, useToolRequest } from "./ToolRequest";
import {
  onePerProvider,
  useCatalogs,
  useSpec,
  useToolDeck,
  type ToolDraft,
  type ToolGroup,
} from "./useToolDeck";
import type { Session } from "./useStudio";

const GROUPS: ReadonlyArray<ToolGroup> = [
  "create",
  "edit",
  "sound",
  "cast",
  "ads",
  "insights",
  "projects",
  "history",
  "more",
];

type OpenStep = (kind: "image" | "video") => void;

/** The accounts tools can come from, each opening its own sign-in. */
export function ConnectTools({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const connect = useConnect(environmentId);
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,7.25rem),1fr))] gap-3 py-2">
      {CREATIVE_PROVIDERS.map(({ id, name }) => (
        <button
          key={id}
          type="button"
          aria-label={gt`Connect ${{ name }}`}
          onClick={() => connect(id)}
          className={cn(
            styles.provider,
            "relative grid min-w-0 cursor-pointer gap-2 overflow-hidden rounded-2xl border bg-card text-start text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
        >
          <span className="block h-20 overflow-hidden bg-muted">
            <StudioPhoto
              scene={
                id === "higgsfield"
                  ? "motion"
                  : id === "fuser"
                    ? "still"
                    : id === "elevenlabs"
                      ? "chat"
                      : "today"
              }
              className="size-full"
            />
          </span>
          <span className="absolute start-2.5 top-14 grid size-9 place-items-center rounded-xl border bg-card shadow-sm">
            <ProviderMark provider={id} className="size-5" />
          </span>
          <span className="flex items-center justify-between gap-1 px-3 pt-2 pb-3">
            {name}
            <ArrowUpIcon className="size-3.5 rotate-45 text-muted-foreground" />
          </span>
        </button>
      ))}
    </div>
  );
}

/** Every tool of every account, as things to tap. */
function Shelf({ session, openStep }: { session: Session; openStep?: OpenStep | undefined }) {
  const gt = useGT();
  const { campaign: c, environmentId } = session;
  const { deck, change, openTool } = useToolDeck(c.id);
  const catalogs = useCatalogs(session);
  const [text, setText] = useState("");
  const connect = useConnect(session.environmentId);
  const groupNames: Record<ToolGroup, string> = {
    create: gt`Create`,
    edit: gt`Edit`,
    sound: gt`Sound`,
    cast: gt`Cast`,
    ads: gt`Ads`,
    insights: gt`Insights`,
    projects: gt`Projects`,
    history: gt`Library`,
    more: gt`More`,
  };
  const chosen = catalogs.find(({ account }) => account.id === deck.accountId);
  const shelves = chosen ? [chosen] : onePerProvider(catalogs);
  const file = c.assets.find((asset) => asset.id === deck.assetId);
  const fileKind = file && file.kind !== "file" ? file.kind : null;
  const offered = shelves
    .flatMap(({ account, value }) => (value?.tools ?? []).map((tool) => ({ account, tool })))
    .filter(({ tool }) => fileKind === null || (tool.accepts.includes(fileKind) && !tool.looks));
  const words = text.toLowerCase().split(/\s+/u).filter(Boolean);
  const calls = c.toolCalls ?? [];
  const groups = GROUPS.filter((id) => offered.some(({ tool }) => tool.group === id));
  const group = words.length
    ? null
    : deck.group === "recent"
      ? calls.length
        ? "recent"
        : null
      : deck.group && groups.includes(deck.group)
        ? deck.group
        : null;
  const tiles = offered
    .filter(({ tool, account }) =>
      words.length
        ? words.every((word) =>
            [tool.title, tool.about, groupNames[tool.group], account.label]
              .join(" ")
              .toLowerCase()
              .includes(word),
          )
        : group === null || group === tool.group,
    )
    .toSorted((a, b) => a.tool.rank - b.tool.rank);
  const guide: Record<string, string> = {
    generate_image: gt`Make a still from a prompt or reference photos.`,
    generate_video: gt`Create a clip, edit footage or extend a shot.`,
    generate_audio: gt`Make a soundtrack or sound effect.`,
    upscale_image: gt`Increase detail for a larger image.`,
    upscale_video: gt`Improve the resolution of a clip.`,
    reframe_video: gt`Fit existing footage to another aspect ratio.`,
    remove_background: gt`Isolate a subject from its surroundings.`,
    outpaint_image: gt`Extend a scene beyond its original edges.`,
  };
  const loading = catalogs.some(({ value, problem }) => !value && !problem);
  const problems = shelves.flatMap(({ problem }) => (problem ? [problem] : []));
  if (catalogs.length === 0) return <ConnectTools environmentId={environmentId} />;
  return (
    <>
      <div className="@container grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
        <div className="flex flex-wrap items-center gap-1">
          {catalogs.map(({ account }) => (
            <ComposerControl
              key={account.id}
              size="xs"
              aria-label={account.label}
              aria-pressed={deck.accountId === account.id}
              onClick={() =>
                change({ accountId: deck.accountId === account.id ? null : account.id })
              }
            >
              <ProviderMark provider={account.provider} className="size-3.5" />
              <span className="max-w-40 truncate">{account.label}</span>
              {account.credits !== null ? (
                <span className="text-muted-foreground tabular-nums">{gt`${{ count: account.credits.toLocaleString() }} credits`}</span>
              ) : null}
            </ComposerControl>
          ))}
          <IconAction label={gt`Accounts`} size="icon-xs" onClick={() => connect("make")}>
            <Settings2Icon />
          </IconAction>
          {file ? (
            <span className="flex items-center gap-1 rounded-md bg-accent p-0.5">
              <span role="img" aria-label={file.name} className="size-6 overflow-hidden rounded">
                <Frame environmentId={environmentId} asset={file} thumbnail />
              </span>
              <IconAction
                label={gt`Any file`}
                size="icon-micro"
                onClick={() => change({ assetId: null })}
              >
                <XIcon />
              </IconAction>
            </span>
          ) : null}
          <span className="relative ms-auto w-56 max-w-full">
            <Input
              size="sm"
              type="search"
              aria-label={gt`Find a tool`}
              placeholder={gt`Find a tool`}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {text ? null : (
              <SearchIcon className="pointer-events-none absolute end-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            )}
          </span>
        </div>
        <div className="grid min-w-0 gap-3 border-t pt-3 @lg:grid-cols-[9.25rem_minmax(0,1fr)]">
          <div
            className="flex flex-wrap content-start gap-0.5 @lg:flex-col @lg:border-e @lg:pe-3"
            role="group"
            aria-label={gt`Kind of tool`}
          >
            {[null, ...groups, ...(calls.length ? ["recent" as const] : [])].map((id) => {
              const Icon =
                id === null ? LayoutGridIcon : id === "recent" ? HistoryIcon : GROUP_ICONS[id];
              const title =
                id === null ? gt`All tools` : id === "recent" ? gt`Made here` : groupNames[id];
              const count =
                id === null
                  ? offered.length
                  : id === "recent"
                    ? calls.length
                    : offered.filter(({ tool }) => tool.group === id).length;
              return (
                <button
                  key={id ?? "all"}
                  type="button"
                  aria-label={title}
                  aria-pressed={group === id && !text}
                  onClick={() => {
                    setText("");
                    change({ group: id });
                  }}
                  className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-start text-xs font-medium text-muted-foreground hover:bg-muted aria-pressed:bg-accent aria-pressed:text-foreground @lg:w-full @lg:text-sm"
                >
                  <Icon className="size-4" />
                  {title}
                  <span className="ms-auto hidden text-xs tabular-nums opacity-65 @lg:block">
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="min-w-0">
            {problems.map((problem) => (
              <p key={problem} role="alert" className="text-xs text-destructive-foreground">
                {problem}
              </p>
            ))}
            <div
              key={JSON.stringify([group, text, deck.accountId])}
              className="max-h-72 min-h-24 overflow-y-auto @lg:h-[min(25rem,46vh)] @lg:max-h-none"
            >
              {group === "recent" && words.length === 0 ? (
                <div className="grid gap-3">
                  {calls.toReversed().map((call) => (
                    <CallCard key={call.id} session={session} call={call} />
                  ))}
                </div>
              ) : loading && tiles.length === 0 ? (
                <StudioLoading view="tools" label={gt`Loading`} />
              ) : tiles.length === 0 ? (
                <div className="grid justify-items-center gap-2 py-10 text-sm text-muted-foreground">
                  {file ? gt`No tools match this file.` : gt`No matching tools`}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setText("");
                      change({ group: null, assetId: null, accountId: null });
                    }}
                  >{gt`Show all tools`}</Button>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))] gap-2 pe-1 pb-1">
                  {tiles.map(({ account, tool }) => {
                    const photo =
                      tool.name === "generate_video"
                        ? "motion"
                        : tool.name === "generate_image"
                          ? "still"
                          : null;
                    const detail =
                      guide[tool.name] ??
                      ((!/[{}\x60]|\w+_\w+/u.test(tool.about) && tool.about) ||
                        groupNames[tool.group]);
                    return (
                      <button
                        key={account.id + tool.name}
                        type="button"
                        aria-label={tool.title}
                        onClick={() =>
                          tool.editor && openStep
                            ? openStep(tool.editor)
                            : openTool(
                                account.id,
                                tool.name,
                                file ? { assetId: file.id, ...homeOf(session, file.id) } : {},
                              )
                        }
                        className="group/tool flex min-w-0 cursor-pointer items-start gap-3 rounded-xl border border-border/65 bg-card/45 p-3 text-start outline-none transition-colors hover:border-foreground/20 hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                      >
                        {photo ? (
                          <span className="size-12 shrink-0 overflow-hidden rounded-lg">
                            <StudioPhoto
                              scene={photo}
                              className="size-full transition-transform duration-300 group-hover/tool:scale-105 motion-reduce:transition-none"
                            />
                          </span>
                        ) : (
                          <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background/70">
                            <ToolIcon title={tool.title} group={tool.group} className="size-4" />
                          </span>
                        )}
                        <span className="grid min-w-0 flex-1 gap-1">
                          <span className="text-sm font-medium leading-tight">{tool.title}</span>
                          <span className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                            {detail}
                          </span>
                          {shelves.length > 1 ? (
                            <span className="flex items-center gap-1 text-xs text-muted-foreground">
                              <ProviderMark provider={account.provider} className="size-3" />
                              {account.label}
                            </span>
                          ) : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}

/** Where a result goes: the library, or one shot. */
function Destination({
  session,
  makes,
  shotId,
  onChange,
}: {
  session: Session;
  makes: "image" | "video" | "audio";
  shotId: string | null;
  onChange: (shotId: string | null, nodeId: string | null) => void;
}) {
  const gt = useGT();
  const shots = session.campaign.draft.shots.filter((shot) => !shot.locked);
  const shot = shots.find((item) => item.id === shotId);
  if (shots.length === 0) return null;
  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerControl
            size="xs"
            aria-label={gt`Goes to ${{ place: shot?.name ?? gt`Library` }}`}
          />
        }
      >
        {shot ? <FolderPlusIcon /> : <LibraryIcon />}
        <span className="max-w-28 truncate" dir="auto">
          {shot?.name ?? gt`Library`}
        </span>
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuItem onClick={() => onChange(null, null)}>
          <LibraryIcon />
          {gt`Library`}
          {shot ? null : <CheckIcon className="ms-auto" />}
        </MenuItem>
        {shots.map((item) => {
          const node = item.nodes.findLast(({ kind }) => kind === makes);
          return makes !== "audio" && !node ? null : (
            <MenuItem key={item.id} onClick={() => onChange(item.id, node?.id ?? null)}>
              <FolderPlusIcon />
              {item.name}
              {item === shot ? <CheckIcon className="ms-auto" /> : null}
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}

/** What a listing tool found, large when tapped. */
function Browser({
  session,
  account,
  tool,
  fields,
  args,
}: {
  session: Session;
  account: StudioConnection;
  tool: string;
  fields: ReadonlyArray<ToolField>;
  args: ToolObject;
}) {
  const gt = useGT();
  const [shown, setShown] = useState<StudioToolItem | null>(null);
  const [asked] = useDebouncedValue(JSON.stringify(listingArgs(fields, args)), { wait: 300 });
  const ready = missingFields(fields, asObject(JSON.parse(asked))).length === 0;
  return (
    <div className="grid max-h-80 min-h-20 content-start gap-3 overflow-y-auto scrollbar-gutter-both text-sm">
      {shown?.media ? (
        <div className="relative mx-auto max-h-64 overflow-hidden rounded-xl bg-black">
          {shown.kind === "video" ? (
            <video src={shown.media} controls autoPlay className="max-h-64" />
          ) : (
            <img
              src={shown.media}
              alt={shown.title}
              referrerPolicy="no-referrer"
              className="max-h-64"
            />
          )}
          <span className="absolute end-2 top-2">
            <IconAction label={gt`Close`} variant="media-close" onClick={() => setShown(null)}>
              <XIcon />
            </IconAction>
          </span>
        </div>
      ) : null}
      {ready ? (
        <ListingPages
          key={asked}
          session={session}
          account={account}
          tool={tool}
          args={asObject(JSON.parse(asked))}
        >
          {(page) => (
            <>
              <ToolItems
                items={page.items}
                source={{ session, account, tool, listId: page.id }}
                onPick={
                  page.items.some((item) => item.kind !== "audio" && item.media)
                    ? (item) => setShown(item.media && item !== shown ? item : null)
                    : undefined
                }
              />
              <AnswerParts facts={page.facts} text={page.text} links={page.links} />
            </>
          )}
        </ListingPages>
      ) : null}
    </div>
  );
}

/** The inputs of a tool, with what it was opened for already in place. */
const filledIn = (
  draft: ToolDraft,
  spec: StudioToolSpec,
  tools: ReadonlyArray<string>,
  assets: ReadonlyArray<StudioAsset>,
): Pick<ToolDraft, "args" | "names"> => {
  const { item } = draft;
  const fields = toolFields(spec, draft.args, tools);
  const asset = assets.find(({ id }) => id === draft.assetId);
  const media = asset && asset.kind !== "file" ? mediaFieldFor(fields, asset.kind) : undefined;
  const pick = fields.find(
    (field): field is ToolField & { kind: "pick" } =>
      field.kind === "pick" && field.from === item?.from,
  );
  const args =
    media && asset
      ? withMedia(draft.args, media, asset, fields)
      : pick && item
        ? withPick(draft.args, pick, item.item, fields)
        : draft.args;
  const started = withFirstChoices(toolFields(spec, args, tools), args);
  const kept = withoutLeftovers(spec.inputSchema, started);
  return {
    args: withFileFacts(kept, toolFields(spec, kept, tools), assets),
    names: item ? { ...draft.names, [item.item.id]: item.item.title } : draft.names,
  };
};

/** Some catalogs describe only the params envelope. Use the selected model's fields in that case. */
function videoForm(
  spec: StudioToolSpec,
  draft: ToolDraft,
  models: readonly StudioModel[],
): StudioToolSpec {
  const params = asObject(draft.args.params);
  const model = models.find(
    (m) => m.connectionId === draft.accountId && m.id === "video:" + String(params.model),
  );
  if (!model || (params.mode !== "video_edit" && params.mode !== "video_extend")) return spec;
  const fields = toolFields(spec, draft.args, []);
  if (fields.some((f) => f.path[0] === "params" && f.path.length > 1)) return spec;
  const options = Object.fromEntries(
    model.params.map((p) => [
      p.id === "aspect" ? "aspect_ratio" : p.id === "audio" ? "generate_audio" : p.id,
      p.kind === "choice"
        ? { title: p.label, enum: p.choices.map((c) => c.value) }
        : p.kind === "toggle"
          ? { title: p.label, type: "boolean" }
          : { title: p.label, type: "number", minimum: p.min, maximum: p.max },
    ]),
  );
  return {
    ...spec,
    inputSchema: {
      type: "object",
      required: ["params"],
      properties: {
        params: {
          type: "object",
          properties: {
            ...options,
            model: { enum: [params.model] },
            prompt: { type: "string" },
            medias: {
              type: "array",
              maxItems: 1,
              items: {
                type: "object",
                properties: { role: { enum: ["video_references"] }, value: { type: "string" } },
              },
            },
          },
          required: ["model", "mode", "medias", "prompt"],
        },
      },
    },
  };
}

/** One tool, written to the way chat is. */
function ToolEditor({
  session,
  account,
  draft,
}: {
  session: Session;
  account: StudioConnection;
  draft: ToolDraft;
}) {
  const gt = useGT();
  const { campaign: c } = session;
  const { change, edit } = useToolDeck(c.id);
  const catalog = useCatalogs(session).find((item) => item.account.id === account.id)?.value;
  const entry = catalog?.tools.find((tool) => tool.name === draft.tool);
  const { value: schema, problem } = useSpec(session, account, draft.tool);
  const spec =
    schema && account.provider === "higgsfield" && draft.tool === "generate_video"
      ? videoForm(schema, draft, c.models)
      : schema;
  const { tools } = account;
  const { args, names } = spec ? filledIn(draft, spec, tools, c.assets) : draft;
  const fields = spec ? toolFields(spec, args, tools) : [];
  const prompt = promptOf(fields);
  const request = useToolRequest(
    session,
    {
      accountId: account.id,
      tool: draft.tool,
      args,
      shotId: draft.shotId,
      nodeId: draft.nodeId,
      proposalId: draft.proposalId,
    },
    () => edit(draft.key, () => ({ proposalId: null })),
  );
  const form: ToolFormProps = {
    session,
    account,
    tools,
    fields,
    args,
    names,
    onChange: (next, named) =>
      edit(draft.key, (now) => {
        const filled = spec ? filledIn(now, spec, tools, c.assets) : now;
        return {
          assetId: null,
          item: null,
          args: next(filled.args),
          names: { ...filled.names, ...named },
        };
      }),
  };
  const looks = entry?.looks ?? spec?.readOnly ?? false;
  const media = fields.flatMap((field) => (field.kind === "media" && field.primary ? [field] : []));
  const chips = fields.filter(
    (field) =>
      field !== prompt &&
      field.primary &&
      field.kind !== "media" &&
      field.kind !== "json" &&
      field.kind !== "list" &&
      field.kind !== "rows" &&
      !isSettled(field),
  );
  const rows = fields.flatMap((field) => (field.kind === "rows" && field.primary ? [field] : []));
  const rest = fields.filter(
    (field) =>
      field !== prompt &&
      !chips.includes(field) &&
      !isSettled(field) &&
      !((field.kind === "media" || field.kind === "rows") && field.primary),
  );
  const missing = missingFields(fields, args);
  const ready = spec !== null && missing.length === 0;
  const send = () => {
    if (ready && (!editing || source) && !looks && !request.asking && !request.review)
      void request.ask();
  };
  const mode = asObject(args.params).mode;
  const editing =
    draft.tool === "generate_video" && (mode === "video_edit" || mode === "video_extend");
  const ids = editing ? libraryIds(args) : [];
  const source = c.assets.find((asset) => asset.kind === "video" && ids.includes(asset.id));
  const title = editing
    ? mode === "video_edit"
      ? gt`Edit video`
      : gt`Extend video`
    : (entry?.title ?? draft.tool);
  return (
    <div className="grid gap-2">
      <div className="flex min-w-0 items-center gap-1.5 text-sm">
        <IconAction label={gt`All tools`} size="icon-xs" onClick={() => change({ draft: null })}>
          <ChevronLeftIcon />
        </IconAction>
        <ProviderMark provider={account.provider} />
        <About text={entry?.about}>
          <span className="truncate font-medium" dir="auto">
            {title}
          </span>
        </About>
        {account.credits === null ? null : (
          <span className="ms-auto me-6 flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
            <CoinsIcon className="size-3" />
            {gt`${{ count: account.credits.toLocaleString() }} credits left`}
          </span>
        )}
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem}
        </p>
      ) : spec === null ? (
        <div className="grid h-16 place-content-center">
          <Spinner />
        </div>
      ) : (
        <>
          {source ? (
            <div className="grid gap-1.5">
              <div className="h-[min(38vh,21rem)] overflow-hidden rounded-xl bg-black">
                <Frame environmentId={session.environmentId} asset={source} />
              </div>
              <div className="flex justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">{source.name}</span>
                {source.durationSeconds ? <span>{source.durationSeconds.toFixed(1)}s</span> : null}
              </div>
            </div>
          ) : null}
          {media.length > 0 ? (
            <div className="flex flex-wrap items-start gap-2">
              {media.map((field) => (
                <MediaSlots key={field.path.join("/")} {...form} field={field} />
              ))}
            </div>
          ) : null}
          {prompt ? (
            <Textarea
              unstyled
              className="block max-h-40 overflow-y-auto **:[textarea]:resize-none"
              rows={looks ? 1 : 2}
              aria-label={prompt.label}
              placeholder={prompt.label + "…"}
              value={String(valueAt(args, prompt.path) ?? "")}
              onChange={(event) => {
                const { value } = event.target;
                form.onChange((now) => withValue(now, prompt.path, value || undefined));
              }}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing)
                  return;
                event.preventDefault();
                send();
              }}
            />
          ) : null}
          {rows.map((field) => (
            <Rows key={field.path.join("/")} {...form} field={field} />
          ))}
          {looks ? (
            <Browser
              session={session}
              account={account}
              tool={draft.tool}
              fields={fields}
              args={args}
            />
          ) : null}
          {request.problem ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {request.problem}
            </p>
          ) : null}
          {request.review ? (
            <ConfirmStrip session={session} account={account} request={request} />
          ) : (
            <div className="flex flex-wrap items-center gap-0.5">
              {chips.map((field) => (
                <SettingChip key={field.path.join("/")} {...form} field={field} />
              ))}
              {rest.length > 0 ? (
                <Popover>
                  <PopoverTrigger render={<ComposerControl size="xs" aria-label={gt`Settings`} />}>
                    <SlidersHorizontalIcon />
                  </PopoverTrigger>
                  <PopoverPopup width="md" padding="compact" align="start">
                    <div className="grid max-h-80 gap-2 overflow-auto text-sm">
                      {rest.map((field) => (
                        <SettingRow key={field.path.join("/")} {...form} field={field} />
                      ))}
                    </div>
                  </PopoverPopup>
                </Popover>
              ) : null}
              {entry?.makes && entry.spends ? (
                <Destination
                  session={session}
                  makes={entry.makes}
                  shotId={draft.shotId}
                  onChange={(shotId, nodeId) => edit(draft.key, () => ({ shotId, nodeId }))}
                />
              ) : null}
              {looks ? null : (
                <span className="ms-auto">
                  {editing ? (
                    <Button
                      variant="send"
                      size="sm-pill"
                      disabled={!source || !ready || request.asking}
                      onClick={send}
                    >
                      {!source ? gt`Add a clip` : gt`Review edit`}
                    </Button>
                  ) : (
                    <IconAction
                      label={
                        missing[0]
                          ? gt`Add ${{ name: missing[0].label.toLowerCase() }}`
                          : gt`Create`
                      }
                      variant="glass"
                      size="icon-sm-pill"
                      disabled={!ready || request.asking}
                      onClick={send}
                    >
                      {request.asking ? <Spinner size="sm" aria-hidden /> : <ArrowUpIcon />}
                    </IconAction>
                  )}
                </span>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The accounts' own tools, where chat is written. */
export function ToolDeck({
  session,
  openStep,
  className,
}: {
  session: Session;
  openStep?: OpenStep;
  className?: string;
}) {
  const { deck } = useToolDeck(session.campaign.id);
  const account = session.campaign.connections.find(
    (item) => item.id === deck.draft?.accountId && item.status === "connected",
  );
  return (
    <div className={cn("min-w-0", className)}>
      {deck.draft && account ? (
        <ToolEditor key={deck.draft.key} session={session} account={account} draft={deck.draft} />
      ) : (
        <Shelf session={session} openStep={openStep} />
      )}
    </div>
  );
}
