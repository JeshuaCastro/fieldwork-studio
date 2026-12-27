import { FinishDraft } from "./FinishDraft";
import { VideoTools } from "./VideoTools";
import { formatBytes } from "../../lib/formatBytes";
import type { StudioMotionStyle, StudioVersion } from "@t3tools/contracts";
import { fileIdOf, isReplaced, versionSignOff } from "@t3tools/shared/studio/clientReview";
import { clipOf } from "@t3tools/shared/studio/versions";
import { unclearedFiles } from "@t3tools/shared/studio/rights";
import { StudioPhoto } from "./StudioArtwork";
import { campaignPoster } from "@t3tools/shared/studio/priorities";
import { Poster } from "./StudioMedia";
import { Count } from "../FieldworkDetails";
import { useGT } from "gt-react";
import {
  CalendarPlusIcon,
  CheckIcon,
  ChevronRightIcon,
  ClapperboardIcon,
  DownloadIcon,
  EllipsisIcon,
  FolderOpenIcon,
  FolderOutputIcon,
  PencilIcon,
  ReplaceIcon,
  ScissorsIcon,
  SendIcon,
  TagIcon,
  TypeIcon,
  Undo2Icon,
  UploadIcon,
  SquarePlayIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Activity, Generation } from "./StudioLoading";
import { UploadCut } from "./RemoteMedia";
import { useFileDownload } from "../files/useFileDownload";
import { AssetActions } from "./AssetActions";
import { Choice } from "./Choice";
import { VideoFiles } from "./VideoFiles";
import { IconAction } from "./IconAction";
import { ClientAnswers, SendForm } from "./ClientReview";
import { PutOnPage } from "../store/PageVideos";
import { ClearRights, PostForm, PostRow } from "./PostVideo";
import { ReviseForm } from "./ReviseVideos";
import { Frame, ImportButton, MOVIES, PictureButton, shapeOf } from "./StudioMedia";
import { StudioBoard } from "./StudioBoard";
import type { FocusShot } from "./studioFlow";
import { Tick } from "./Tick";
import type { Session } from "./useStudio";

const fileOf = (session: Session, version: StudioVersion) =>
  session.campaign.assets.find((a) => a.id === fileIdOf(version));

const clientApproved = (session: Session, version: StudioVersion) =>
  versionSignOff(session.campaign, fileOf(session, version)?.sha256).status === "approved";

function useMotionLooks() {
  const gt = useGT();
  return {
    product: gt`Product push`,
    editorial: gt`Editorial film`,
    focus: gt`Focus pull`,
    mono: gt`Monochrome`,
  } satisfies Record<StudioMotionStyle, string>;
}

function ExportForm({
  session,
  version,
  done,
}: {
  session: Session;
  version: StudioVersion;
  done: () => void;
}) {
  const gt = useGT();
  const { campaign: c, busy, run } = session;
  const [blender, include] = useState(false);
  const [motion, setMotion] = useState(false);
  const looks = useMotionLooks();
  const [motionStyle, setStyle] = useState<StudioMotionStyle>("product");
  const [transfer, setTransfer] = useState(false);
  const [handles, extra] = useState(false);
  const [writing, setWriting] = useState(false);
  const [now] = useState(() => Date.now());
  const ids = new Set([
    version.masterAssetId,
    version.renderAssetId,
    version.audioAssetId,
    ...version.clips.flatMap((item) => [item.assetId, item.voiceAssetId]),
  ]);
  const files = [
    ...new Map(
      c.assets
        .filter((a) => ids.has(a.id))
        .flatMap((a) => unclearedFiles(a, c.assets, now))
        .map((a) => [a.id, a]),
    ).values(),
  ];
  if (files.length) return <ClearRights session={session} files={files} cancel={done} />;
  const save = async () => {
    setWriting(true);
    const result = await run({
      type: "version.export",
      campaignId: c.id,
      versionId: version.id,
      blender,
      motion,
      ...(motion ? { motionStyle } : {}),
      transfer,
      handles,
    });
    setWriting(false);
    if (result) done();
  };
  return (
    <div className="grid gap-3">
      <h3 className="font-medium">{gt`Export for editing`}</h3>
      <VideoTools session={session} disabled={writing} />
      <p className="text-xs leading-relaxed text-muted-foreground">{gt`Save the original media and editable cuts for Resolve, Premiere Pro, Final Cut Pro, Blender, HyperFrames and Bloodshot. The folder also includes any subtitles and separate audio tracks.`}</p>
      {version.masterAssetId && version.shotMapping !== "exact" ? (
        <p className="text-xs">{gt`The returned master is included separately. The timelines follow your Studio edit.`}</p>
      ) : null}
      <label className="flex items-start gap-2 text-xs">
        <Checkbox
          checked={handles}
          disabled={writing || busy}
          onCheckedChange={(value) => extra(value)}
        />
        <span>{gt`Include up to one extra second at each end for trimming. Leave off for CapCut or manual assembly.`}</span>
      </label>
      <label className="flex items-start gap-2 text-xs">
        <Checkbox
          checked={blender}
          disabled={writing || busy}
          onCheckedChange={(value) => include(value)}
        />
        <span>{gt`Run Blender on the Fieldwork host to build a .blend project`}</span>
      </label>
      <label className="flex items-start gap-2 text-xs">
        <Checkbox checked={motion} disabled={writing || busy} onCheckedChange={setMotion} />
        <span>{gt`Render Motion.mp4 with Bloodshot and add it to Media.`}</span>
      </label>
      {motion ? (
        <fieldset
          disabled={writing || busy}
          className="ms-6 grid min-w-0 gap-1 rounded-lg bg-muted/50 px-3 py-2 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-1">
            {gt`Motion style`}
            <Choice
              label={gt`Motion style`}
              value={motionStyle}
              options={Object.entries(looks).map(([id, name]) => ({
                id: id as StudioMotionStyle,
                name,
              }))}
              onChange={setStyle}
            />
          </div>
          <p className="leading-relaxed text-muted-foreground">
            {motionStyle === "product"
              ? gt`Slow push in. Keeps product colors and adds no grain.`
              : motionStyle === "editorial"
                ? gt`Alternate pushes and pullbacks with gentle contrast and fine grain.`
                : motionStyle === "focus"
                  ? gt`Pull back and bring the product into focus. Shots under one second stay sharp.`
                  : gt`High contrast and grain in black and white. Titles keep their color.`}
          </p>
        </fieldset>
      ) : null}
      <label className="flex items-start gap-2 text-xs">
        <Checkbox checked={transfer} disabled={writing || busy} onCheckedChange={setTransfer} />
        <span>{gt`Create a downloadable editor ZIP with prepared shots and audio. Excludes original uploads, campaign brief and rights notes.`}</span>
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" disabled={writing} onClick={done}>{gt`Cancel`}</Button>
        <Button variant="send" disabled={writing || busy} onClick={() => void save()}>
          {writing ? <Activity /> : <FolderOutputIcon />}
          {writing ? gt`Preparing files…` : gt`Create folder`}
        </Button>
      </div>
    </div>
  );
}

function DownloadZip({
  environmentId,
  dir,
}: {
  environmentId: Session["environmentId"];
  dir: string;
}) {
  const gt = useGT();
  const download = useFileDownload(environmentId);
  return download ? (
    <Button size="sm" variant="outline" onClick={() => download(dir, "Editor.zip")}>
      <DownloadIcon />
      {gt`Download editor ZIP`}
    </Button>
  ) : null;
}

function Video({
  session,
  version,
  edited,
  openEdit,
  show,
}: {
  session: Session;
  version: StudioVersion;
  /** The storyboard now holds this version again. */
  edited: () => void;
  openEdit: ((id: string) => void) | undefined;
  show: (versionId: string) => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy, upload, environmentId } = session;
  const openFolder = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const picker = useRef<HTMLInputElement>(null);
  const [returned, setReturned] = useState<string | null>(null);
  const [task, setTask] = useState<
    "post" | "send" | "revise" | "label" | "export" | "motion" | "files" | null
  >(null);
  const rest = () => setTask(null);
  const file = fileOf(session, version);
  const releases = c.releases.filter((r) => r.versionId === version.id);
  const frozen = releases.some((r) => r.frozen !== null);
  const approved = version.approval === "approved";
  const looks = useMotionLooks();
  const [exportPath, selectExport] = useState<string | null>(null);
  const saved = version.exports.find((item) => item.path === exportPath) ?? version.exports.at(-1);
  const motion = saved?.motionAssetId ? c.assets.find((a) => a.id === saved.motionAssetId) : null;
  const style = saved?.motionStyle ? looks[saved.motionStyle] : gt`Motion`;
  const alternate = motion && c.versions.find((v) => fileIdOf(v) === motion.id);
  const watching = task === "motion" && motion ? motion : file;
  const ref = { campaignId: c.id, versionId: version.id };
  const [now] = useState(() => Date.now());
  const uncleared = file ? unclearedFiles(file, c.assets, now) : [];
  const attach = (assetId: string, mappingConfirmed: boolean) =>
    void run({ type: "version.master", ...ref, assetId, mappingConfirmed }).then((result) => {
      if (result) setReturned(null);
    });
  if (task === "files" && file)
    return (
      <VideoFiles key={file.id} session={session} file={file} version={version} close={rest} />
    );
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-5 @min-[42rem]/preview:grid-cols-[minmax(0,1fr)_clamp(18rem,42%,24rem)] @min-[42rem]/preview:gap-6">
      <div
        className={cn(
          "relative mx-auto max-w-full overflow-hidden rounded-xl bg-black @min-[42rem]/preview:sticky @min-[42rem]/preview:top-0 @min-[42rem]/preview:max-h-[78vh]",
          task && task !== "motion" ? "max-h-[24vh]" : "max-h-[52vh] @max-[40rem]/cut:max-h-[35vh]",
        )}
        style={shapeOf(c, watching)}
      >
        {watching ? (
          <Frame environmentId={environmentId} asset={watching} />
        ) : (
          <div className="grid size-full min-h-48 min-w-48 place-content-center justify-items-center gap-3 p-6 text-center text-sm text-white">
            {version.renderStatus === "rendering" ? (
              <span role="status" className="absolute inset-0">
                <Generation video phase="rendering" />
              </span>
            ) : busy ? (
              <span role="status" className="flex items-center gap-2">
                <Activity />
                {gt`Loading`}
              </span>
            ) : (
              <>
                {version.renderDetail}
                <Button
                  variant="secondary"
                  onClick={() => void run({ type: "version.render", ...ref })}
                >
                  <ClapperboardIcon />
                  {gt`Make video`}
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      <div className="mx-auto grid w-full min-w-0 max-w-[26rem] grid-cols-[minmax(0,1fr)] gap-4">
        <div className="grid min-w-0 gap-1">
          <h3 className="text-base font-semibold tracking-tight break-words" dir="auto">
            {task === "motion" ? style : version.name}
          </h3>
          <div
            className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground"
            dir="ltr"
          >
            <span>
              {Number(
                (watching?.durationSeconds ?? version.durationFrames / version.format.fps).toFixed(
                  2,
                ),
              )}
              s
            </span>
            <span>
              {watching?.width ?? version.format.width} ×{" "}
              {watching?.height ?? version.format.height}
            </span>
            {!version.masterAssetId ? <span>{version.format.fps} fps</span> : null}
            {watching ? <span>{formatBytes(watching.sizeBytes)}</span> : null}
          </div>
        </div>
        {returned ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            {gt`Are the shots still in the same places?`}
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => attach(returned, true)}
            >{gt`Yes`}</Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => attach(returned, false)}
            >
              {gt`No`}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setReturned(null)}
            >{gt`Cancel`}</Button>
          </div>
        ) : task === "motion" && motion ? (
          <div className="grid justify-items-center gap-2 text-center">
            <p className="text-xs text-muted-foreground">{gt`Bloodshot preview. Saving a new version keeps the original and its approvals intact.`}</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="ghost" disabled={busy} onClick={rest}>{gt`Back`}</Button>
              <Button
                variant="send"
                disabled={busy}
                onClick={() => {
                  if (alternate) return show(alternate.id);
                  void run({
                    type: "version.add",
                    campaignId: c.id,
                    assetId: motion.id,
                    name: gt`${{ name: version.name }} · ${{ style }}`,
                    ...(version.market ? { market: version.market } : {}),
                  }).then((result) => {
                    if (result?.id) show(result.id);
                  });
                }}
              >
                {alternate ? gt`Open motion version` : gt`Save motion version`}
              </Button>
            </div>
          </div>
        ) : task === "export" ? (
          <ExportForm
            session={session}
            version={version}
            done={() => {
              selectExport(null);
              rest();
            }}
          />
        ) : task === "post" ? (
          uncleared.length > 0 ? (
            <ClearRights session={session} files={uncleared} cancel={rest} />
          ) : (
            <PostForm session={session} versions={[version]} done={rest} />
          )
        ) : task === "send" ? (
          <SendForm session={session} version={version} done={rest} />
        ) : task === "revise" ? (
          <ReviseForm
            session={session}
            version={version}
            done={(made) => {
              rest();
              if (made) show(made);
            }}
          />
        ) : task === "label" ? (
          <LabelForm session={session} version={version} done={rest} />
        ) : (
          <div className="mx-auto grid w-full grid-cols-2 gap-1.5">
            {openEdit && !file?.simulated ? (
              <Button variant="outline" disabled={busy} onClick={() => openEdit(version.id)}>
                <ScissorsIcon />
                {gt`Edit timeline`}
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={busy || file?.simulated}
              onClick={() => setTask("export")}
            >
              <FolderOutputIcon />
              {gt`Export`}
            </Button>
            {file ? (
              <span className="col-span-2 grid grid-cols-[repeat(auto-fit,minmax(min(100%,7.5rem),1fr))] gap-1.5">
                {!file.simulated ? (
                  <Button variant="outline" disabled={busy} onClick={() => setTask("files")}>
                    <DownloadIcon />
                    {gt`Download`}
                  </Button>
                ) : null}
                {approved ? (
                  <Button
                    variant={releases.length > 0 ? "outline" : "send"}
                    disabled={busy}
                    onClick={() => setTask("post")}
                  >
                    <CalendarPlusIcon />
                    {releases.length > 0 ? gt`Post it again` : gt`Post or schedule`}
                  </Button>
                ) : (
                  <Button
                    variant="send"
                    disabled={busy}
                    onClick={() => void run({ type: "version.approve", ...ref, approved: true })}
                  >
                    <CheckIcon />
                    {gt`Approve`}
                  </Button>
                )}
              </span>
            ) : null}
            {file ? (
              <Button variant="outline" disabled={busy} onClick={() => setTask("revise")}>
                <TypeIcon />
                {gt`Change words`}
              </Button>
            ) : null}
            {file && !file.simulated ? (
              <Button variant="outline" disabled={busy} onClick={() => setTask("send")}>
                <SendIcon />
                {gt`Show client`}
              </Button>
            ) : null}
            {file ? <PutOnPage session={session} assets={[file]} className="col-span-2" /> : null}
            {file ? (
              <AssetActions session={session} asset={file} variant="outline" size="default" named />
            ) : null}
            <Menu>
              <MenuTrigger
                render={
                  <Button variant="outline">
                    <EllipsisIcon />
                    {gt`More`}
                  </Button>
                }
              />
              <MenuPopup align="end">
                <MenuItem disabled={busy} onClick={() => setTask("label")}>
                  <TagIcon />
                  {gt`Name and market`}
                </MenuItem>
                <MenuItem
                  disabled={busy}
                  onClick={() =>
                    void run({ type: "version.open", ...ref }).then((result) => {
                      if (result) edited();
                    })
                  }
                >
                  <PencilIcon />
                  {gt`Edit from here`}
                </MenuItem>
                <MenuItem disabled={busy || frozen} onClick={() => picker.current?.click()}>
                  <ReplaceIcon />
                  {gt`Use a finished file`}
                </MenuItem>
                {openEdit &&
                file &&
                !file.simulated &&
                version.masterAssetId &&
                version.shotMapping !== "exact" ? (
                  <MenuItem disabled={busy} onClick={() => openEdit(file.id)}>
                    <PencilIcon />
                    {gt`Edit finished file`}
                  </MenuItem>
                ) : null}
                {approved && !frozen ? (
                  <MenuItem
                    disabled={busy}
                    onClick={() => void run({ type: "version.approve", ...ref, approved: false })}
                  >
                    <Undo2Icon />
                    {gt`Remove approval`}
                  </MenuItem>
                ) : null}
              </MenuPopup>
            </Menu>
            <input
              ref={picker}
              type="file"
              hidden
              accept={MOVIES}
              onChange={(e) => {
                const picked = e.target.files?.[0];
                e.target.value = "";
                if (picked)
                  void upload(picked).then((result) => {
                    if (result?.id) setReturned(result.id);
                  });
              }}
            />
          </div>
        )}
        {saved && !task && !returned ? (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-1 rounded-lg bg-muted/50 px-3 py-2 text-xs">
            {version.exports.length > 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-1">
                {gt`Export history`}
                <Choice
                  label={gt`Export history`}
                  value={saved.path}
                  options={version.exports
                    .map((item, index) => ({
                      id: item.path,
                      name: [
                        gt`Export ${{ number: index + 1 }}`,
                        item.motionStyle ? looks[item.motionStyle] : null,
                        new Date(item.createdAt).toLocaleString(undefined, {
                          dateStyle: "short",
                          timeStyle: "short",
                        }),
                      ]
                        .filter(Boolean)
                        .join(" · "),
                    }))
                    .reverse()}
                  onChange={selectExport}
                />
              </div>
            ) : null}
            {motion || saved.files?.includes("Editor.zip") ? (
              <div className="flex flex-wrap items-center gap-1.5 pb-1">
                {motion ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => setTask("motion")}
                  >
                    <SquarePlayIcon />
                    {gt`Preview motion`}
                  </Button>
                ) : null}
                {saved.files?.includes("Editor.zip") ? (
                  <>
                    <DownloadZip environmentId={environmentId} dir={saved.path} />
                    {saved.packageSha256 ? (
                      <UploadCut
                        session={session}
                        version={version}
                        packageSha256={saved.packageSha256}
                      />
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}
            {saved.files?.length ? (
              <details className="min-w-0 text-muted-foreground">
                <summary className="cursor-pointer py-1">{gt`Editor files`}</summary>
                <p className="text-2xs leading-relaxed break-words">{saved.files.join(" · ")}</p>
              </details>
            ) : null}
            <span className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate select-text" dir="ltr">
                {saved.path}
              </span>
              <IconAction
                label={gt`Show folder`}
                size="icon-xs"
                onClick={() =>
                  void openFolder({
                    environmentId,
                    input: { cwd: saved.path, editor: "file-manager" },
                  })
                }
              >
                <FolderOpenIcon />
              </IconAction>
            </span>
            {saved.warnings.map((text) => (
              <p key={text} className="break-words">
                {text}
              </p>
            ))}
          </div>
        ) : null}
        {task ? null : <ClientAnswers session={session} version={version} />}
        {task
          ? null
          : releases
              .toReversed()
              .map((item) => <PostRow key={item.id} session={session} item={item} />)}
      </div>
    </div>
  );
}

function LabelForm({
  session,
  version,
  done,
}: {
  session: Session;
  version: StudioVersion;
  done: () => void;
}) {
  const gt = useGT();
  const [name, setName] = useState(version.name);
  const [market, setMarket] = useState(version.market ?? "");
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void session
          .run({
            type: "version.label",
            campaignId: session.campaign.id,
            versionId: version.id,
            name,
            market,
          })
          .then((result) => {
            if (result) done();
          });
      }}
    >
      <span className="min-w-40 flex-1">
        <Input
          required
          aria-label={gt`Name`}
          placeholder={gt`Name`}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </span>
      <span className="w-32">
        <Input
          aria-label={gt`Market`}
          placeholder={gt`Market`}
          value={market}
          onChange={(event) => setMarket(event.target.value)}
        />
      </span>
      <Button variant="ghost" onClick={done}>{gt`Cancel`}</Button>
      <Button
        type="submit"
        variant="secondary"
        disabled={session.busy || !name.trim()}
      >{gt`Save`}</Button>
    </form>
  );
}

/** What several videos can be put through together. */
function Several({
  session,
  versions,
  clear,
}: {
  session: Session;
  versions: readonly [StudioVersion, ...StudioVersion[]];
  clear: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy, environmentId } = session;
  const [posting, setPosting] = useState(false);
  const [now] = useState(() => Date.now());
  const open = versions.filter((v) => v.approval !== "approved" && fileOf(session, v));
  const uncleared = [
    ...new Map(
      versions
        .flatMap((v) => {
          const file = fileOf(session, v);
          return file ? unclearedFiles(file, c.assets, now) : [];
        })
        .map((file) => [file.id, file]),
    ).values(),
  ];
  const each = async (
    work: (versionId: string) => Promise<unknown>,
    some = versions as ReadonlyArray<StudioVersion>,
  ) => {
    for (const { id } of some) if ((await work(id)) === null) return;
  };
  return (
    <div className="grid gap-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">{gt`${{ count: versions.length }} videos`}</h2>
        <Button size="sm" variant="ghost-muted" onClick={clear}>{gt`Clear`}</Button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {versions.slice(0, 12).map((v) => (
          <span
            key={v.id}
            className="h-20 overflow-hidden rounded-md bg-muted"
            style={shapeOf(c, fileOf(session, v))}
          >
            <Frame
              environmentId={environmentId}
              asset={fileOf(session, v) ?? c.assets.find((a) => a.id === v.clips[0]?.assetId)}
              thumbnail
            />
          </span>
        ))}
      </div>
      {posting ? (
        uncleared.length ? (
          <ClearRights session={session} files={uncleared} cancel={() => setPosting(false)} />
        ) : (
          <PostForm session={session} versions={versions} done={clear} />
        )
      ) : (
        <div className="grid gap-1.5">
          {open.length ? (
            <Button
              variant="send"
              disabled={busy}
              onClick={() =>
                void each(
                  (versionId) =>
                    run({ type: "version.approve", campaignId: c.id, versionId, approved: true }),
                  open,
                )
              }
            >
              <CheckIcon />
              {gt`Approve ${{ count: open.length }}`}
            </Button>
          ) : (
            <Button variant="send" disabled={busy} onClick={() => setPosting(true)}>
              <CalendarPlusIcon />
              {gt`Schedule ${{ count: versions.length }} posts`}
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              void each((versionId) => run({ type: "version.export", campaignId: c.id, versionId }))
            }
          >
            <FolderOutputIcon />
            {gt`Export for editing`}
          </Button>
        </div>
      )}
      {session.error ? (
        <p role="alert" className="text-destructive-foreground">
          {session.error}
        </p>
      ) : null}
    </div>
  );
}

/** The storyboard and every video cut from it: watch, approve, send, post. */
export function StudioCut({
  session,
  initialRef,
  openShot,
  openBoard,
  openEdit,
}: {
  session: Session;
  initialRef: string | null;
  openBoard: () => void;
  openEdit?: (id?: string) => void;
  openShot: FocusShot;
}) {
  const gt = useGT();
  const { campaign: c, run, busy, environmentId, upload } = session;
  const [picked, setPicked] = useState<string | null>(
    () => c.releases.find((r) => r.id === initialRef)?.versionId ?? initialRef,
  );
  const version = c.versions.find((v) => v.id === picked) ?? c.versions.at(-1);
  // An older version is out of the way but not gone: opening it from a post still shows it.
  const listed = c.versions
    .filter((item) => item === version || !isReplaced(item, c.versions))
    .toReversed();
  const bringIn = async (file: File) => {
    const uploaded = await upload(file);
    if (!uploaded?.id) return;
    const name = file.name.replace(/\.[^.]+$/u, "");
    const added = await run({
      type: "version.add",
      campaignId: c.id,
      assetId: uploaded.id,
      name,
    });
    if (added) setPicked(added.id);
  };
  const [ticked, tick] = useState<ReadonlySet<string>>(new Set());
  const [firstTicked, ...moreTicked] = listed.filter((v) => ticked.has(v.id));
  const toggle = (id: string) => {
    const next = new Set(ticked);
    if (!next.delete(id)) next.add(id);
    tick(next);
  };
  const makerOfVideo = (item: StudioVersion) => {
    const names = new Set(
      item.clips.flatMap(
        (clip) =>
          c.takes.find((t) => clip.assetId !== null && t.assetIds.includes(clip.assetId))?.snapshot
            ?.modelName ?? [],
      ),
    );
    return [...names].join(", ");
  };
  const several = c.draft.shots.length > 1;
  const [board, showBoard] = useState(several || c.versions.length === 0);
  // A video cut from one clip is known by what is said in it, not by its number.
  const wordsOf = (item: StudioVersion) => {
    const [clip] = item.clips;
    if (item.clips.length !== 1 || !clip) return null;
    const node = c.draft.shots
      .flatMap((shot) => shot.nodes)
      .find((n) => n.selected?.assetId === clip.assetId);
    for (const round of c.draft.rounds ?? []) {
      const said = round.versions.find((v) => v.nodeId === node?.id);
      if (said && round.variable !== "model") return said.value;
    }
    return null;
  };
  const make = async () => {
    const result = await run({ type: "version.create", campaignId: c.id, render: true });
    if (result) setPicked(result.id);
  };
  const stateOf = (item: StudioVersion) => {
    const release = c.releases.findLast((r) => r.versionId === item.id);
    return release?.liveAt
      ? gt`Live`
      : release?.scheduledAt
        ? gt`Planned ${{ day: new Date(release.scheduledAt).toLocaleDateString(undefined, { month: "short", day: "numeric" }) }}`
        : clientApproved(session, item)
          ? gt`Client approved`
          : item.approval === "approved"
            ? gt`Approved`
            : item.renderStatus === "rendering"
              ? gt`Rendering`
              : fileOf(session, item)
                ? gt`To review`
                : gt`Not rendered`;
  };
  const firstShot = c.draft.shots[0];
  // A still holds its place in the video until its motion is made.
  const waiting = c.draft.shots.filter((shot) => clipOf(shot, c).assetId === null);
  const [nextShot] = waiting;
  const complete = !!firstShot && !nextShot;
  if (!listed.length && !several && !complete) {
    const cover = campaignPoster(c);
    return (
      <div className="m-auto grid max-w-lg justify-items-center gap-3 p-6 text-center">
        <div className="mb-2 h-32 w-80 max-w-full overflow-hidden rounded-2xl shadow-md">
          {cover ? (
            <Poster environmentId={session.environmentId} assetId={cover} />
          ) : (
            <StudioPhoto scene="tide" className="size-full" />
          )}
        </div>
        <h2 className="text-2xl font-semibold leading-tight tracking-tight text-balance">{gt`Finish your first video`}</h2>
        <p className="text-sm text-muted-foreground">{gt`Import an MP4, MOV or WebM to review, schedule and track. You can also turn a clip from Make into a video.`}</p>
        <div className="flex flex-wrap justify-center gap-2 pt-1">
          <ImportButton
            variant="send"
            size="default"
            label={gt`Import finished video`}
            accept={MOVIES}
            disabled={busy}
            onFile={(file) => void bringIn(file)}
          >
            <UploadIcon />
            {gt`Import finished video`}
          </ImportButton>
          {firstShot ? (
            <Button variant="outline" onClick={() => openShot(firstShot)}>
              {c.takes.length ? gt`Choose a clip` : gt`Make a clip`}
            </Button>
          ) : null}
        </div>
      </div>
    );
  }
  return (
    <div className="@container/cut min-h-0 min-w-0 flex-1">
      <div className="flex size-full @max-[40rem]/cut:flex-col">
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 scrollbar-gutter-both overflow-y-auto",
            version && "@max-[40rem]/cut:max-h-[34%] @max-[40rem]/cut:flex-initial",
          )}
        >
          <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-3 px-4 py-3 @max-[40rem]/cut:gap-1 @max-[40rem]/cut:py-2">
            <div className="flex flex-wrap items-center gap-1">
              <h2 className="me-auto flex items-center gap-2 text-lg tracking-tight font-semibold">
                {gt`Videos`}
                {listed.length ? <Count>{listed.length}</Count> : null}
              </h2>
              {firstShot ? <FinishDraft session={session} /> : null}
              {listed.length > 1 ? (
                <Button
                  size="sm"
                  variant="ghost-muted"
                  onClick={() =>
                    tick(new Set(ticked.size === listed.length ? [] : listed.map((v) => v.id)))
                  }
                >
                  {ticked.size === listed.length ? gt`Clear` : gt`Select all`}
                </Button>
              ) : null}
              <ImportButton
                label={gt`Bring in a finished video`}
                accept={MOVIES}
                disabled={busy}
                onFile={(file) => void bringIn(file)}
              >
                <UploadIcon />
              </ImportButton>
              {firstShot ? (
                openEdit && complete ? (
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => openEdit()}>
                    <ScissorsIcon />
                    {gt`Edit storyboard`}
                  </Button>
                ) : null
              ) : null}
              {firstShot ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || !complete}
                  onClick={() => void make()}
                >
                  <ClapperboardIcon />
                  {gt`Make from the storyboard`}
                </Button>
              ) : null}
            </div>
            {several && nextShot ? (
              <div
                role="status"
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card p-3 text-sm"
              >
                <span className="grid min-w-40 flex-1">
                  <span className="font-medium">
                    {gt`${{ ready: c.draft.shots.length - waiting.length }} of ${{ total: c.draft.shots.length }} frames have a picture`}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {gt`Draw or drop in the others on the board, then make the video.`}
                  </span>
                </span>
                <Button size="sm" variant="outline" onClick={openBoard}>
                  {gt`Open the board`}
                </Button>
              </div>
            ) : null}
            {listed.length ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(45%,8.75rem),1fr))] gap-3 @max-[40rem]/cut:flex @max-[40rem]/cut:gap-2 @max-[40rem]/cut:overflow-x-auto">
                {listed.map((item) => (
                  <div
                    key={item.id}
                    className="group/cell relative grid min-w-0 content-start gap-1 text-xs @max-[40rem]/cut:w-44 @max-[40rem]/cut:shrink-0"
                  >
                    <PictureButton
                      label={[item.name, item.market, stateOf(item)].filter(Boolean).join(" · ")}
                      picked={ticked.size ? ticked.has(item.id) : item === version}
                      onClick={(event) => {
                        if (ticked.size || event.metaKey || event.ctrlKey) toggle(item.id);
                        else setPicked(item.id);
                      }}
                      className="w-full rounded-lg opacity-100 @max-[40rem]/cut:flex @max-[40rem]/cut:items-center @max-[40rem]/cut:gap-2 @max-[40rem]/cut:pe-2"
                    >
                      <span
                        className="block @max-[40rem]/cut:size-12 @max-[40rem]/cut:shrink-0"
                        style={{ aspectRatio: `${item.format.width} / ${item.format.height}` }}
                      >
                        <Frame
                          environmentId={environmentId}
                          asset={
                            fileOf(session, item) ??
                            c.assets.find((a) => a.id === item.clips[0]?.assetId)
                          }
                          thumbnail
                        />
                      </span>
                      <span className="hidden min-w-0 gap-0.5 text-start @max-[40rem]/cut:grid">
                        <span className="truncate font-medium" dir="auto">
                          {item.name}
                        </span>
                        <span className="truncate text-2xs text-muted-foreground">
                          {stateOf(item)}
                        </span>
                      </span>
                    </PictureButton>
                    <Tick
                      label={gt`Select ${{ name: item.name }}`}
                      on={ticked.has(item.id)}
                      shown={ticked.size > 0}
                      toggle={() => toggle(item.id)}
                    />
                    <span className="line-clamp-2 leading-4 @max-[40rem]/cut:hidden" dir="auto">
                      {wordsOf(item) ?? item.name}
                    </span>
                    <span className="truncate text-muted-foreground @max-[40rem]/cut:hidden">
                      {[stateOf(item), item.market, makerOfVideo(item)].filter(Boolean).join(" · ")}
                    </span>
                  </div>
                ))}
              </div>
            ) : several && nextShot ? null : (
              <p className="py-6 text-sm text-muted-foreground">
                {gt`Select clips in Make to turn each one into a video, or make one from the storyboard.`}
              </p>
            )}
          </div>
          {firstShot ? (
            <div className="grid gap-1 px-4 pb-6">
              <h2>
                <Button
                  size="sm"
                  variant="ghost"
                  className="-ms-2"
                  aria-expanded={board}
                  onClick={() => showBoard(!board)}
                >
                  <ChevronRightIcon className={board ? "rotate-90" : undefined} />
                  {gt`Storyboard`}
                  <Count>{c.draft.shots.length}</Count>
                </Button>
              </h2>
              {board ? <StudioBoard session={session} focus={openShot} open={openShot} /> : null}
            </div>
          ) : null}
        </div>
        {version ? (
          <aside
            aria-label={version.name}
            className="@container/preview w-[clamp(22rem,64%,70rem)] min-w-0 shrink-0 scrollbar-gutter-both overflow-y-auto border-s p-4 text-sm @max-[40rem]/cut:w-full @max-[40rem]/cut:flex-1 @max-[40rem]/cut:border-s-0 @max-[40rem]/cut:border-t @min-[74rem]/cut:p-6"
          >
            {firstTicked ? (
              <Several
                session={session}
                versions={[firstTicked, ...moreTicked]}
                clear={() => tick(new Set())}
              />
            ) : (
              <Video
                key={version.id}
                openEdit={openEdit}
                session={session}
                version={version}
                edited={() => {
                  const [first] = c.draft.shots;
                  if (first) openShot(first);
                }}
                show={setPicked}
              />
            )}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
