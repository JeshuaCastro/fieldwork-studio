import type {
  StudioFileAccount,
  StudioFileChoice,
  StudioFilePage,
  StudioFileService,
  StudioStockFilter,
} from "@t3tools/contracts";
import {
  cloudServices,
  stockServices,
  serviceNames,
  shortServiceNames,
  importOptions,
  selectFile,
} from "@t3tools/client-runtime/studio-files";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  AudioLinesIcon,
  CheckIcon,
  FileArchiveIcon,
  FilmIcon,
  FolderIcon,
  ForwardIcon,
  ImageIcon,
  PlayIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { formatBytes } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { DialogFooter, DialogPanel } from "../ui/dialog";
import { Input } from "../ui/input";
import { Choice } from "./Choice";
import { FileConnect, FileMark } from "./FileConnect";
import { IconAction } from "./IconAction";
import { PrintfulPicker } from "./PrintfulPicker";
import { CreditLine } from "./RemoteMedia";
import { StudioPhoto } from "./StudioArtwork";
import { Activity } from "./StudioLoading";
import type { CutEditor } from "./useCutEditor";
import { type Session, useStudioCommands } from "./useStudio";

const iconOf = {
  folder: FolderIcon,
  image: ImageIcon,
  audio: AudioLinesIcon,
  video: FilmIcon,
  edit: FileArchiveIcon,
};
const services = [...stockServices, ...cloudServices, "printful"] as const;
const previewClass = "absolute inset-0 size-full object-cover";
function StockCard({
  item,
  index,
  watching,
  watch,
  toggle,
  disabled,
}: {
  item: StudioFileChoice;
  index: number;
  watching: boolean;
  watch: (play: boolean) => void;
  toggle: () => void;
  disabled: boolean;
}) {
  const gt = useGT();
  const [failed, fail] = useState(false);
  const selected = index >= 0;
  const Icon = iconOf[item.kind];
  return (
    <div className="grid min-w-0 content-start gap-1">
      <div
        className={cn(
          "relative grid aspect-video place-items-center overflow-hidden rounded-xl bg-muted",
          selected && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
        )}
      >
        {watching && item.sample ? (
          <video
            muted
            playsInline
            autoPlay
            controls
            src={item.sample}
            aria-label={item.title}
            className="absolute inset-0 size-full bg-black object-contain"
            onEnded={() => watch(false)}
            onError={() => {
              fail(true);
              watch(false);
            }}
          />
        ) : (
          <>
            {item.preview && !failed ? (
              <img
                alt=""
                className={previewClass}
                referrerPolicy="no-referrer"
                loading="lazy"
                src={item.preview}
                onError={() => fail(true)}
              />
            ) : (
              <Icon className="size-6 text-icon-muted" />
            )}
            <button
              type="button"
              aria-label={item.title}
              aria-pressed={selected}
              disabled={disabled}
              onClick={toggle}
              className="absolute inset-0 cursor-pointer bg-linear-to-t from-black/45 via-transparent to-transparent outline-none hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white disabled:cursor-default"
            >
              <span
                className={cn(
                  "absolute end-2 top-2 grid size-6 place-content-center rounded-full border text-xs font-semibold tabular-nums",
                  selected
                    ? "border-white bg-white text-black"
                    : "border-white/80 bg-black/25 text-transparent",
                )}
              >
                {selected ? index + 1 : <CheckIcon className="size-3" />}
              </span>
              <span
                className="absolute end-2 bottom-2 text-2xs font-medium text-white tabular-nums"
                dir="ltr"
              >
                {item.width} × {item.height}
                {item.seconds ? " · " + Math.ceil(item.seconds) + "s" : null}
              </span>
            </button>
            {item.sample ? (
              <button
                type="button"
                aria-label={gt`Preview ${{ title: item.title }}`}
                className="absolute start-2 bottom-2 grid size-8 cursor-pointer place-content-center rounded-full bg-black/60 text-white hover:bg-black/85 focus-visible:ring-2 focus-visible:ring-inset"
                onClick={() => watch(true)}
              >
                <PlayIcon className="size-3.5 fill-current" />
              </button>
            ) : null}
          </>
        )}
      </div>
      <div className="mt-1 flex min-w-0 items-center justify-between gap-1">
        <span className="truncate text-xs font-medium" dir="auto">
          {item.title}
        </span>
        {watching ? (
          <IconAction label={gt`Close preview`} size="icon-xs" onClick={() => watch(false)}>
            <XIcon />
          </IconAction>
        ) : null}
      </div>
      {item.credit ? <CreditLine credit={item.credit} /> : null}
    </div>
  );
}

function FolderRow({
  file,
  position,
  disabled,
  open,
}: {
  file: StudioFileChoice;
  position: number;
  disabled: boolean;
  open: () => void;
}) {
  const Icon = iconOf[file.kind];
  return (
    <button
      type="button"
      className="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-inset disabled:opacity-50 aria-pressed:bg-accent"
      {...(file.kind === "folder" ? {} : { "aria-pressed": position >= 0 })}
      disabled={disabled}
      onClick={open}
    >
      <Icon className="size-4 shrink-0 text-icon-muted" />
      <span dir="auto" className="min-w-0 flex-1 truncate text-start">
        {file.title}
      </span>
      {file.bytes ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatBytes(file.bytes)}
        </span>
      ) : null}
      {file.kind === "folder" ? (
        <ForwardIcon className="size-4" />
      ) : (
        <span className="grid size-5 shrink-0 place-content-center rounded-full border text-xs">
          {position >= 0 ? position + 1 : null}
        </span>
      )}
    </button>
  );
}

type PageProps = {
  service: StudioFileService;
  account: StudioFileAccount | undefined;
  session: Session;
  selected: readonly StudioFileChoice[];
  choose: (file: StudioFileChoice) => void;
  manage: () => void;
};
function Browser({ service, account, session, selected, choose, manage }: PageProps) {
  const gt = useGT();
  const { campaign } = session;
  const { run, error } = useStudioCommands(session.environmentId);
  const [preview, play] = useState<string | null>(null);
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Client identifies the company in Studio.
  const { client: company } = campaign;
  const cloud = service === "drive" || service === "dropbox";
  const [term, search] = useState("");
  const [kind, setKind] = useState<StudioStockFilter["kind"]>("video");
  const [shape, setShape] = useState<StudioStockFilter["shape"]>("any");
  const [page, setPage] = useState<StudioFilePage | null>(null);
  const [folders, enter] = useState<StudioFileChoice[]>([]);
  const [loading, wait] = useState(false);
  const [last, submitted] = useState("");
  const name = serviceNames[service];
  const load = async (word: string, parents = folders, next?: string) => {
    if (loading || (!cloud && !word.trim())) return;
    wait(true);
    play(null);
    if (!next) search(cloud && parents === folders ? term : word);
    const folder = parents.at(-1)?.pick;
    const got = await run({
      type: "files.browse",
      clientId: company.id,
      accountId: account?.id ?? "commons",
      ...(next
        ? { next }
        : cloud
          ? folder
            ? { folder }
            : {}
          : { stock: { term: word.trim(), kind, shape } }),
    });
    wait(false);
    if (!got?.filePage) return;
    enter(parents);
    if (!next) submitted(word.trim());
    const incoming = got.filePage;
    const seen = new Set(next && page ? page.items.map((f) => f.pick) : []);
    const more = incoming.items.filter((item) => {
      if (seen.has(item.pick)) return false;
      seen.add(item.pick);
      return true;
    });
    setPage({ ...incoming, items: next && page ? [...page.items, ...more] : more });
  };
  const suggestions = [
    { scene: "motion", label: gt`Ocean waves`, word: "waves" },
    { scene: "still", label: gt`Glass and light`, word: "glass reflection" },
    { scene: "chat", label: gt`On film`, word: "film camera" },
  ] as const;
  const list =
    cloud && term.trim()
      ? page?.items.filter((item) => item.title.toLowerCase().includes(term.trim().toLowerCase()))
      : page?.items;
  const off = (item: StudioFileChoice) =>
    item.kind !== "folder" &&
    !selected.some((p) => p.pick === item.pick) &&
    selectFile(selected, item) === selected;
  return (
    <div className="grid min-w-0 gap-3">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {cloud ? account?.label : gt`Search ${{ name }}`}
        </span>
        {account ? (
          <IconAction size="icon-xs" label={gt`Manage account`} onClick={manage}>
            <Settings2Icon />
          </IconAction>
        ) : null}
      </div>
      {cloud ? (
        <div className="flex flex-wrap items-center gap-2">
          {folders.length ? (
            <IconAction
              label={gt`Up one folder`}
              disabled={loading}
              onClick={() => void load("", folders.slice(0, -1))}
            >
              <ArrowLeftIcon />
            </IconAction>
          ) : null}
          <span className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">
            {folders.at(-1)?.title ?? name}
          </span>
          {page ? (
            <div className="w-56 min-w-0 max-sm:order-last max-sm:w-full">
              <Input
                type="search"
                size="sm"
                aria-label={gt`Filter loaded files`}
                placeholder={gt`Filter loaded files`}
                value={term}
                onChange={(e) => search(e.target.value)}
              />
            </div>
          ) : null}
          <Button variant="outline" size="sm" disabled={loading} onClick={() => void load("")}>
            {page ? <RefreshCwIcon /> : <FolderIcon />}
            {page ? gt`Refresh` : gt`Browse files`}
          </Button>
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void load(term);
          }}
        >
          <div className="min-w-44 flex-1">
            <Input
              type="search"
              maxLength={100}
              value={term}
              aria-label={gt`Search ${{ name }}`}
              placeholder={gt`Describe a shot`}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2" inert={loading}>
            <Choice<StudioStockFilter["kind"]>
              label={gt`Media type`}
              value={kind}
              onChange={(value) => {
                setKind(value);
                setPage(null);
              }}
              options={[
                { id: "video", name: gt`Video` },
                { id: "image", name: gt`Photos` },
              ]}
            />
            <Choice<StudioStockFilter["shape"]>
              label={gt`Shape`}
              value={shape}
              onChange={(value) => {
                setShape(value);
                setPage(null);
              }}
              options={[
                { id: "any", name: gt`All shapes` },
                { id: "portrait", name: gt`Vertical` },
                { id: "landscape", name: gt`Horizontal` },
                { id: "square", name: gt`Square` },
              ]}
            />
          </div>
          <Button type="submit" variant="send" disabled={!term.trim() || loading}>
            <SearchIcon />
            {gt`Search`}
          </Button>
        </form>
      )}
      {error ? (
        <p role="alert" className="text-sm break-words text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {!page && !loading && !cloud ? (
        <div className="grid gap-2 pt-2">
          <span className="text-xs font-medium text-muted-foreground">{gt`Try a search`}</span>
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {suggestions.map((s) => (
              <button
                key={s.scene}
                type="button"
                className="group relative aspect-4/5 min-w-0 cursor-pointer overflow-hidden rounded-xl bg-black text-start text-white sm:aspect-16/10"
                onClick={() => void load(s.word)}
              >
                <StudioPhoto scene={s.scene} className={previewClass} />
                <span className="absolute inset-0 flex items-end bg-linear-to-t from-black/75 via-black/5 to-transparent p-2 text-xs font-medium group-hover:bg-black/15 sm:p-4 sm:text-sm">
                  {s.label}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {cloud && !page && !loading ? (
        <p className="max-w-xl py-2 text-sm text-muted-foreground">
          {service === "drive" && !account?.personalDrive
            ? gt`Only files created with or shared with this app are visible. To browse your other files, change Drive access under Manage account.`
            : gt`Choose videos, pictures or audio, or open one Fieldwork Editor.zip on its own.`}
        </p>
      ) : null}
      {page && !cloud ? (
        <p
          className="truncate text-xs text-muted-foreground"
          role="status"
        >{gt`Results for “${{ term: last }}”`}</p>
      ) : null}
      {list?.length ? (
        <div
          className={
            cloud
              ? "grid min-w-0 rounded-xl border p-1"
              : "grid min-w-0 grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-3"
          }
        >
          {list.map((item) => {
            const index = selected.findIndex((a) => a.pick === item.pick);
            return cloud ? (
              <FolderRow
                key={item.pick}
                file={item}
                position={index}
                disabled={off(item)}
                open={() =>
                  item.kind === "folder" ? void load("", [...folders, item]) : choose(item)
                }
              />
            ) : (
              <StockCard
                key={item.pick}
                item={item}
                index={index}
                watching={preview === item.pick}
                watch={(on) => play(on ? item.pick : null)}
                toggle={() => choose(item)}
                disabled={off(item)}
              />
            );
          })}
        </div>
      ) : page && !loading ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          {cloud
            ? gt`No supported files in this list.`
            : gt`No matching shots on this page. Try a different search or shape.`}
        </p>
      ) : null}
      {loading ? (
        <div
          role="status"
          className="flex items-center justify-center gap-2 py-5 text-sm text-muted-foreground"
        >
          <Activity />
          {gt`Looking in ${{ name }}…`}
        </div>
      ) : page?.next ? (
        <div className="flex justify-center">
          <Button
            variant="outline"
            onClick={() => void load(last, folders, page.next)}
          >{gt`Load more`}</Button>
        </div>
      ) : null}
    </div>
  );
}

export default function FileFinder({
  session,
  edit,
  working,
  work,
  close,
}: {
  session: Session;
  edit: CutEditor | undefined;
  working: boolean;
  work: (value: boolean) => void;
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId, campaign } = session;
  const commands = useStudioCommands(environmentId, campaign);
  const { run } = commands;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The client on a campaign is the company record.
  const { client: company } = campaign;
  const { data, error, refresh } = useEnvironmentQuery(
    serverEnvironment.studioFreshLook({
      environmentId,
      input: { type: "files.list", clientId: company.id },
    }),
  );
  const [selected, select] = useState<readonly StudioFileChoice[]>([]);
  const [service, switchTo] = useState<StudioFileService>("commons");
  const [manage, setManage] = useState(false);
  const [report, setReport] = useState(false);
  const [sending, submit] = useState(false);
  const account = data?.fileAccounts?.find((a) => a.service === service);
  const options = importOptions(
    selected,
    edit
      ? { length: edit.timeline.clips.length, hasSoundtrack: !!edit.timeline.audioAssetId }
      : undefined,
  );
  const choose = (file: StudioFileChoice) => select((current) => selectFile(current, file));
  const change = (next: StudioFileService) => {
    commands.dismiss();
    switchTo(next);
    setManage(false);
    setReport(false);
  };
  const importFiles = async (append: boolean) => {
    if (working || !selected.length || options.tooLarge) return;
    const current = edit?.capture();
    work(true);
    submit(append);
    setReport(true);
    const result = await run({
      type: "files.import",
      campaignId: campaign.id,
      picks: selected.map((f) => f.pick),
    });
    work(false);
    submit(false);
    if (!result) return;
    if (edit && current?.()) {
      if (options.edit && result.id) edit.openPackage(result.id);
      else if (append && result.importedFiles) edit.append(result.importedFiles);
      else edit.inform(gt`Saved to Media`);
    }
    close();
  };
  const form = service !== "commons" && (manage || !account || account.needsSignIn);
  const problem = error || (report ? commands.error : null);
  const off = working || session.busy || options.tooLarge;
  return (
    <>
      <div className="grid grid-cols-3 items-center gap-1 border-b px-4 pb-3 sm:flex sm:flex-wrap sm:px-5">
        {services.map((id) => (
          <Button
            type="button"
            key={id}
            size="sm"
            aria-label={serviceNames[id]}
            disabled={working}
            variant={id === service ? "secondary" : "ghost-muted"}
            aria-pressed={id === service}
            onClick={() => change(id)}
          >
            <span className="max-[405px]:hidden">
              <FileMark service={id} />
            </span>
            <span className="max-sm:hidden">{serviceNames[id]}</span>
            <span className="truncate sm:hidden">{shortServiceNames[id]}</span>
          </Button>
        ))}
      </div>
      <DialogPanel>
        <div className="grid min-w-0 gap-3 pt-2" inert={working}>
          {service !== "commons" && !data ? (
            <Activity />
          ) : form ? (
            <div className="mx-auto w-full max-w-md">
              <FileConnect
                key={service}
                service={service}
                account={account}
                clientId={company.id}
                run={run}
                error={commands.error}
                configured={data?.fileApps?.includes(service)}
                done={() => {
                  select([]);
                  setManage(false);
                  refresh();
                }}
                cancel={() => change(account && !account.needsSignIn ? service : "commons")}
              />
            </div>
          ) : service === "printful" && account ? (
            <PrintfulPicker
              key={account.id}
              account={account}
              environmentId={environmentId}
              manage={() => setManage(true)}
              selected={selected}
              toggle={choose}
              disabled={(file) => selectFile(selected, file) === selected}
            />
          ) : (
            <Browser
              key={account?.id ?? service}
              service={service}
              account={account}
              session={session}
              selected={selected}
              choose={choose}
              manage={() => setManage(true)}
            />
          )}
        </div>
        {problem ? (
          <p role="alert" className="text-sm break-words text-destructive-foreground">
            {problem}
          </p>
        ) : null}
      </DialogPanel>
      <DialogFooter>
        <div className="grid w-full min-w-0 gap-2">
          {selected.length ? (
            <div className="flex gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]">
              {selected.map((item, i) => (
                <Button
                  type="button"
                  disabled={working}
                  variant="outline"
                  size="xs"
                  key={item.pick}
                  aria-label={gt`Remove ${{ title: item.title }}`}
                  onClick={() => choose(item)}
                >
                  <span className="tabular-nums">{i + 1}</span>
                  <span dir="auto" className="max-w-32 truncate">
                    {item.title}
                  </span>
                  <XIcon />
                </Button>
              ))}
            </div>
          ) : null}
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <div
              className="min-w-36 flex-1 text-xs leading-relaxed text-muted-foreground"
              role="status"
            >
              {working ? (
                <span className="flex items-center gap-2">
                  <Activity />
                  {options.edit
                    ? gt`Opening editor package…`
                    : sending
                      ? gt`Adding to timeline…`
                      : gt`Importing files…`}
                </span>
              ) : options.tooLarge ? (
                gt`Choose up to 2 GiB at a time.`
              ) : options.edit ? (
                gt`Adds a separate cut. Your current edit stays on this device.`
              ) : selected.length ? (
                <div>
                  <p className="font-medium text-foreground">
                    {gt`${{ count: selected.length }} of 12 selected`}
                    {options.completeSize ? " · " + formatBytes(options.bytes) : null}
                  </p>
                  <p>
                    {options.replaceAudio && options.canAppend
                      ? gt`Adding to the timeline replaces its soundtrack.`
                      : gt`Check usage rights before publishing.`}
                  </p>
                </div>
              ) : (
                gt`Select in playback order. You can mix sources.`
              )}
            </div>
            {selected.length ? (
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  disabled={working}
                  variant="ghost-muted"
                  onClick={() => select([])}
                >{gt`Clear`}</Button>
                <Button
                  size="sm"
                  variant={options.canAppend ? "outline" : "send"}
                  disabled={off}
                  onClick={() => void importFiles(false)}
                >
                  {options.edit ? gt`Open Editor.zip` : gt`Save to Media`}
                </Button>
                {options.canAppend ? (
                  <Button
                    size="sm"
                    variant="send"
                    disabled={off}
                    onClick={() => void importFiles(true)}
                  >{gt`Add to timeline`}</Button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </DialogFooter>
    </>
  );
}
