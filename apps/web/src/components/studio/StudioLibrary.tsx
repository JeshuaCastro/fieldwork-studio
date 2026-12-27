import styles from "./studio.module.css";
import type { StudioAsset, StudioCharacter, StudioDecision } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  ChevronLeftIcon,
  WorkflowIcon,
  ImagesIcon,
  BookOpenIcon,
  ImagePlusIcon,
  MapPinIcon,
  PackageIcon,
  ShieldCheckIcon,
  PlayIcon,
  BotIcon,
  UserRoundIcon,
  UserRoundPlusIcon,
} from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { StudioSearch } from "./StudioSearch";
import { StudioPhoto } from "./StudioArtwork";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { WorkflowShelf, DecisionShelf } from "./StudioWorkflows";
import { AssetActions } from "./AssetActions";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { ProfileEditor } from "./ProfileEditor";
import { draftOf, RightsFields, rightsOf } from "./RightsFields";
import { CreditLine, FindMedia } from "./RemoteMedia";
import { Frame, ImportButton, PictureButton } from "./StudioMedia";
import type { Session } from "./useStudio";

function FileEditor({
  session,
  asset,
  close,
  leave,
}: {
  session: Session;
  asset: StudioAsset;
  close: () => void;
  /** Closes the whole library. */
  leave: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy, environmentId } = session;
  const [rights, setRights] = useState(() => draftOf(asset.rights));
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run({
          type: "media.rights",
          campaignId: c.id,
          assetId: asset.id,
          rights: rightsOf(rights, asset.rights),
        }).then((result) => {
          if (result) close();
        });
      }}
    >
      <div
        className={
          asset.kind === "audio" ? "" : "h-64 overflow-hidden rounded-xl bg-black text-center"
        }
      >
        <Frame environmentId={environmentId} asset={asset} />
      </div>
      {asset.credit ? <CreditLine credit={asset.credit} copy /> : null}
      <RightsFields value={rights} onChange={setRights} />
      <div className="flex justify-between">
        <span className="flex gap-1">
          <IconAction label={gt`Library`} onClick={close}>
            <ChevronLeftIcon />
          </IconAction>
          <AssetActions session={session} asset={asset} onOpen={leave} />
        </span>
        <Button
          variant="send"
          type="submit"
          disabled={busy || (rights.status === "cleared" && !rights.note.trim())}
        >{gt`Save`}</Button>
      </div>
    </form>
  );
}

/** Someone or something that should look the same in every shot. */
function CharacterEditor({
  session,
  record,
  close,
}: {
  session: Session;
  record: StudioCharacter | null;
  close: () => void;
}) {
  const gt = useGT();
  const [kind, setKind] = useState<StudioCharacter["kind"]>(record?.kind ?? "character");
  const kinds = [
    { id: "character", name: gt`AI character`, Icon: BotIcon },
    { id: "actor", name: gt`Actor`, Icon: UserRoundIcon },
    { id: "product", name: gt`Product`, Icon: PackageIcon },
    { id: "location", name: gt`Place`, Icon: MapPinIcon },
  ] as const;
  return (
    <>
      <div className="flex justify-center">
        <ToggleGroup
          aria-label={gt`Kind`}
          value={[kind]}
          onValueChange={([value]) => {
            const next = kinds.find(({ id }) => id === value)?.id;
            if (next) setKind(next);
          }}
        >
          {kinds.map(({ id, name: label, Icon }) => (
            <ToggleGroupItem key={id} value={id}>
              <Icon />
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <ProfileEditor
        session={session}
        kind={kind}
        record={record ?? undefined}
        onSaved={close}
        onCancel={close}
        onRemoved={close}
      />
    </>
  );
}

/** What the library opens on. "save" goes straight to saving the selected shot as a workflow. */
export type LibraryStart = "media" | "workflows" | "save";

/** Everything the brand can reuse, as pictures. */
export default function StudioLibrary({
  session,
  close,
  start = "media",
}: {
  session: Session;
  close: () => void;
  start?: LibraryStart;
}) {
  const gt = useGT();
  const { campaign: c, upload, busy, environmentId, error } = session;
  const [open, setOpen] = useState<
    { type: "file"; asset: StudioAsset } | { type: "character"; record: StudioCharacter | null }
  >();
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The client here is the current brand record.
  const { client: brand } = c;
  const [section, setSection] = useState<"media" | "workflows" | "decisions">(
    start === "save" ? "workflows" : start,
  );
  const [history, setHistory] = useState<{
    campaignId: string;
    items: readonly StudioDecision[];
  }>();
  const back = () => setOpen(undefined);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState<"all" | "image" | "video" | "audio">("all");
  const words = search.toLowerCase().split(/\s+/u).filter(Boolean);
  // A clip is remembered by what was asked for more often than by its file name.
  const asked = new Map(
    c.takes.flatMap((take) =>
      take.assetIds.map((id) => [id, take.snapshot?.prompt ?? ""] as const),
    ),
  );
  const listed = c.assets
    .filter(
      (a) =>
        !a.simulated &&
        (kind === "all" || a.kind === kind) &&
        words.every((word) =>
          `${a.name} ${asked.get(a.id) ?? ""} ${a.origin.detail} ${a.credit?.by ?? ""} ${a.credit?.license ?? ""}`
            .toLowerCase()
            .includes(word),
        ),
    )
    .toReversed();
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup
        data-studio-paper=""
        className={open || section !== "media" ? "max-w-xl" : "max-w-4xl"}
      >
        <DialogHeader>
          <DialogTitle>
            {start === "save"
              ? gt`Save as workflow`
              : open?.type === "file"
                ? open.asset.name
                : (open?.record?.name ?? gt`Library`)}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 text-sm">
            {error && open?.type !== "character" ? (
              <p role="alert" className="text-destructive-foreground">
                {error}
              </p>
            ) : null}
            {!open && start !== "save" ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <ToggleGroup
                  aria-label={gt`Library section`}
                  value={[section]}
                  onValueChange={([next]) => {
                    if (next !== "media" && next !== "workflows" && next !== "decisions") return;
                    setSection(next);
                    if (next === "decisions") {
                      setHistory(undefined);
                      void session
                        .run({ type: "library.decisions", campaignId: c.id })
                        .then((result) => {
                          if (result?.decisions)
                            setHistory({ campaignId: c.id, items: result.decisions });
                        });
                    }
                  }}
                >
                  <ToggleGroupItem value="media">
                    <ImagesIcon />
                    {gt`Media`}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="workflows">
                    <WorkflowIcon />
                    {gt`Workflows`}
                  </ToggleGroupItem>
                  <ToggleGroupItem value="decisions">
                    <BookOpenIcon />
                    {gt`Decisions`}
                  </ToggleGroupItem>
                </ToggleGroup>
                <span className="max-w-36 truncate text-xs text-muted-foreground">
                  {brand.name}
                </span>
              </div>
            ) : null}
            {section === "workflows" ? (
              <WorkflowShelf key={c.id} session={session} close={close} save={start === "save"} />
            ) : section === "decisions" ? (
              <DecisionShelf
                key={c.id}
                session={session}
                close={close}
                items={history?.campaignId === c.id ? history.items : undefined}
              />
            ) : open?.type === "file" ? (
              <FileEditor session={session} asset={open.asset} close={back} leave={close} />
            ) : open ? (
              <CharacterEditor session={session} record={open.record} close={back} />
            ) : (
              <>
                <div className="flex flex-wrap items-start gap-3">
                  {c.characters.map((record) => (
                    <div key={record.id} className="grid w-16 gap-1 text-center">
                      <PictureButton
                        label={record.name}
                        picked={false}
                        onClick={() => setOpen({ type: "character", record })}
                        className="aspect-square rounded-full opacity-100"
                      >
                        <Frame
                          environmentId={environmentId}
                          asset={c.assets.find((a) => a.id === record.primaryAssetId)}
                          thumbnail
                        />
                      </PictureButton>
                      <span className="truncate text-xs" dir="auto">
                        {record.name}
                      </span>
                    </div>
                  ))}
                  <Button
                    size="default"
                    variant="outline"
                    onClick={() => setOpen({ type: "character", record: null })}
                  >
                    <UserRoundPlusIcon />
                    {gt`Add a character`}
                  </Button>
                  <FindMedia
                    session={session}
                    imported={() => {
                      setSearch("");
                      setKind("all");
                    }}
                  />
                  {listed.length || search || kind !== "all" ? (
                    <ImportButton
                      label={gt`Add from this computer`}
                      size="default"
                      variant="outline"
                      disabled={busy}
                      onFile={(file) => void upload(file)}
                    >
                      <ImagePlusIcon />
                      {gt`Add from this computer`}
                    </ImportButton>
                  ) : null}
                </div>
                <div className="flex items-center gap-2">
                  <StudioSearch
                    label={gt`Search media`}
                    placeholder={gt`Search by name or prompt`}
                    value={search}
                    change={setSearch}
                  />
                  <Choice
                    size="xs"
                    label={gt`Show`}
                    value={kind}
                    options={[
                      { id: "all", name: gt`Everything` },
                      { id: "image", name: gt`Pictures` },
                      { id: "video", name: gt`Clips` },
                      { id: "audio", name: gt`Audio` },
                    ]}
                    onChange={setKind}
                  />
                </div>
                {listed.length === 0 ? (
                  <div className="grid justify-items-center gap-3 py-6 text-center text-muted-foreground">
                    {kind !== "all" || search ? (
                      <>
                        {gt`No media matches these filters.`}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            setKind("all");
                            setSearch("");
                          }}
                        >{gt`Clear filters`}</Button>
                      </>
                    ) : (
                      <>
                        <StudioPhoto scene="still" className="h-28 w-40 rounded-xl" />
                        {gt`Save references, footage and recurring characters for this brand.`}
                        <ImportButton
                          label={gt`Import media`}
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onFile={(file) => void upload(file)}
                        >
                          <ImagePlusIcon />
                          {gt`Import media`}
                        </ImportButton>
                      </>
                    )}
                  </div>
                ) : null}
                <div className={styles.libraryGrid}>
                  {listed.map((asset) => (
                    <div
                      key={asset.id}
                      className={styles.libraryItem}
                      style={{
                        flexBasis: Math.max(
                          96,
                          Math.min(
                            264,
                            152 * (asset.width && asset.height ? asset.width / asset.height : 1),
                          ),
                        ),
                      }}
                    >
                      <PictureButton
                        label={asset.name}
                        picked={false}
                        onClick={() => setOpen({ type: "file", asset })}
                        className="size-full rounded-lg opacity-100"
                      >
                        <Frame environmentId={environmentId} asset={asset} thumbnail />
                        {asset.kind === "video" ? (
                          <span className="absolute start-2 top-2 rounded-full bg-black/55 p-1 text-white">
                            <PlayIcon className="size-3 fill-current" />
                          </span>
                        ) : null}
                        <span dir="auto" className={styles.libraryCaption}>
                          {asset.name}
                        </span>
                        {asset.rights.status === "cleared" ? (
                          <span
                            role="img"
                            aria-label={gt`Permission given`}
                            className="absolute end-1 top-1 rounded-full bg-black/60 p-1 text-white"
                          >
                            <ShieldCheckIcon className="size-3" />
                          </span>
                        ) : null}
                      </PictureButton>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
