import { useToolDeck } from "./useToolDeck";
import { modelLabel } from "./creativeLabels";
import { GenerationOptions, GenerationPrice } from "./GenerationOptions";
import { defaultParams, paramProblem } from "@t3tools/shared/studio/models";
import { ComposerSurface } from "../chat/ComposerSurface";
import { CreationDesk } from "./StudioArtwork";
import { FieldMark } from "../FieldworkDetails";
import { Dialog, DialogPopup } from "../ui/dialog";
import { CompanySettings } from "./CompanyReview";
import { BrandContext } from "./BrandContext";
import { LookPicker } from "./LookRow";
import { ContentPresets } from "./ContentPresets";
import { AppsButton } from "./AppsButton";
import { castingModel, emptyShot, shortName } from "./newProject";
import styles from "./studio.module.css";
import { useGT } from "gt-react";
import {
  PaperclipIcon,
  ScissorsIcon,
  Link2Icon,
  UnplugIcon,
  UsersRoundIcon,
  XIcon,
  ChevronDownIcon,
  ArrowRightIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { cn, randomUUID } from "../../lib/utils";

import { isProviderInstancePickerReady } from "../../providerInstances";
import { StudioAgentModel, StudioAgentPrompt, PROMPT_STYLE } from "./StudioAgentComposer";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";

import { ToggleGroup, Toggle } from "../ui/toggle-group";
import { Activity } from "./StudioLoading";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import type { useNewProject } from "./newProject";
import { useFileDrop } from "./useFileDrop";
import { CreativeModelPicker, creativeKey } from "./CreativeModelPicker";
import { BrandLogo, makerOf } from "./BrandLogo";
import { AGENT, AGENT_IMAGES } from "./batches";
import { useStudioAgent } from "./useStudioAgent";
import { useConnect } from "./creativeAccounts";
import { useOpenProject } from "./openStudio";
import { chatImageRequest } from "./StepControls";
import { ImportButton, MOVIES } from "./StudioMedia";
import { composerKey, drafts, type Draft } from "./composerDrafts";

const NEW = "";

export function Reference({ file, remove }: { file: File; remove: () => void }) {
  const gt = useGT();
  const img = useRef<HTMLImageElement>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- release the browser's preview URL when the picture leaves the composer
  useEffect(() => {
    const url = URL.createObjectURL(file);
    if (img.current) img.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return (
    <span
      className={cn(
        styles.reveal,
        "relative size-16 shrink-0 overflow-hidden rounded-xl border-2 border-card shadow-sm",
      )}
    >
      <img ref={img} alt={file.name} className="size-full object-cover" />
      <span className="absolute end-0.5 top-0.5">
        <IconAction
          label={gt`Remove ${{ name: file.name }}`}
          variant="media-close"
          size="icon-micro"
          onClick={remove}
        >
          <XIcon />
        </IconAction>
      </span>
    </span>
  );
}

export function IdeaBox({
  apps,
  setApps,
  projects,
  cover,
}: {
  apps: boolean;
  setApps: (open: boolean) => void;
  projects: ReturnType<typeof useNewProject>;
  cover: string | null | undefined;
}) {
  const gt = useGT();
  const { environmentId, data, brands, opening, error, preferred, run } = projects;
  const open = useOpenProject(environmentId);
  const navigate = useNavigate();
  const connect = useConnect(environmentId);
  const draftKey = composerKey(environmentId, projects.company?.id);
  // A brief begun before setup belongs to the first company only.
  const initialKey = composerKey(environmentId, null);
  const firstCompany = projects.company && projects.company.id === projects.companies[0]?.id;
  const [draft, set] = useState<Draft>(
    () =>
      drafts.get(draftKey) ??
      (firstCompany ? drafts.get(initialKey) : undefined) ?? {
        mode: projects.company?.profile?.start ?? "video",
        text: "",
        files: [],
      },
  );
  const discardDraft = () => {
    drafts.delete(draftKey);
    if (firstCompany) drafts.delete(initialKey);
  };
  const update = (change: Partial<Draft>) => {
    const next = { ...(drafts.get(draftKey) ?? draft), ...change };
    if (firstCompany) drafts.delete(initialKey);
    drafts.set(draftKey, next);
    set(next);
  };
  const { mode, text, files } = draft;
  const [editingKit, editKit] = useState(false);
  const [modelOpen, setModelOpen] = useState(false);
  const campaigns = (data?.campaigns ?? [])
    .filter((c) => brands.some((b) => b.id === c.clientId))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const target = mode === "agent" ? campaigns.find((c) => c.id === draft.campaignId) : undefined;
  const brandId = projects.company?.id ?? NEW;
  const agent = useStudioAgent(
    environmentId,
    target ?? null,
    run,
    draft.workspace,
    projects.company,
    mode === "agent" ? draft.excluded : [],
  );
  const { entries, project, projects: workspaces, artist, chat } = agent.setup;
  const selected = draft.selection ?? chat;
  const ready =
    selected &&
    agent.setup.canStart &&
    entries.some((e) => e.instanceId === selected.instanceId && isProviderInstancePickerReady(e));
  const [notice, report] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const models = mode === "image" ? (data?.imageModels ?? []) : (data?.videoModels ?? []);
  const accounts = data?.connections ?? [];
  const gpt = mode === "image" && !!artist && agent.setup.canStart;
  const key = mode === "agent" ? null : draft[mode];
  const model =
    gpt && key === AGENT
      ? null
      : (models.find((m) => creativeKey(m) === key) ??
        (mode === "video"
          ? (preferred?.model ??
            models.find((m) => m.startFrame && !m.requiresStartFrame) ??
            models.find((m) => !m.requiresStartFrame))
          : undefined) ??
        models[0] ??
        null);
  const custom =
    draft.settings?.[creativeKey(model)] ??
    (preferred?.model === model ? preferred?.params : undefined);
  const params = model
    ? { ...defaultParams(model), ...(custom && !paramProblem(model, custom) ? custom : {}) }
    : {};
  const canMake = !!model || gpt;
  const viaChat = mode === "agent" || (!model && gpt);
  const pictureLimit = model
    ? Math.min(8, Math.max(model.startFrame ? 1 : 0, model.maxReferences))
    : 8;
  const invalid =
    mode !== "agent" &&
    (files.length > pictureLimit ||
      (files.length > 1 && model && files.length > model.maxReferences));
  const frame = !!(
    model?.requiresStartFrame ||
    ((model?.startFrame ?? true) && (model?.maxReferences === 0 || (draft.frame ?? true)))
  );
  const lines =
    mode === "video"
      ? text
          .split(/\r?\n/u)
          .map((line) => line.trim())
          .filter(Boolean)
      : [];
  const split = !!draft.split && lines.length > 1;
  const clipEdit =
    mode === "video" && (params.mode === "video_edit" || params.mode === "video_extend");
  const { openTool } = useToolDeck("");
  const [customizing, customize] = useState(false);
  const compactPrice =
    mode !== "agent" && model && !clipEdit ? (
      <GenerationPrice
        compact
        environmentId={environmentId}
        model={model}
        params={params}
        account={accounts.find((a) => a.id === model.connectionId)}
        count={split ? Math.max(1, lines.length) : 1}
        references={files.length > 0}
      />
    ) : null;
  const missingFrame = mode === "video" && model?.requiresStartFrame && files.length === 0;
  const setup = () =>
    agent.setup.canStart
      ? configure()
      : void navigate({ to: "/welcome", hash: `agents:${environmentId}` });
  const configure = () => void navigate({ to: "/settings/providers", search: { environmentId } });
  const [submitting, setSubmitting] = useState(false);
  const dispatch = async (action: "draft" | "start" | "movie", movie?: File) => {
    if (opening) return;
    report("");
    const brief = text.trim();
    if (clipEdit && model) {
      if (!movie) return picker.current?.click();
      if (files.length)
        return report(
          gt`Remove the still images first. You can add them as references in the edit.`,
        );
      const account = accounts.find((a) => a.id === model.connectionId);
      if (account?.provider !== "higgsfield" || !account.tools.includes("generate_video"))
        return report(gt`Open Apps to choose a video editing tool for this account.`);
      const id = await projects.startWith({
        key: JSON.stringify([
          model.connectionId,
          model.id,
          brief,
          params,
          movie.name,
          movie.size,
          movie.lastModified,
        ]),
        name: shortName(brief) || movie.name,
        brandId: brandId || null,
        brandName: "",
        files: [movie],
        brief,
        work: async (campaignId, uploads) => {
          const assetId = uploads.get(movie);
          if (!assetId) return false;
          openTool(
            model.connectionId,
            "generate_video",
            {
              assetId,
              args: {
                params: {
                  ...Object.fromEntries(
                    Object.entries(params).map(([k, v]) => [
                      k === "aspect" ? "aspect_ratio" : k === "audio" ? "generate_audio" : k,
                      v,
                    ]),
                  ),
                  model: model.id.replace(/^video:/u, ""),
                  prompt: brief,
                },
              },
            },
            campaignId,
          );
          return true;
        },
      });
      if (id) {
        discardDraft();
        await open(id, { target: "canvas" });
      }
      return;
    }
    if (!movie && split && lines.length > 48) return report(gt`Use up to 48 shots per draft.`);
    if (action === "start" && missingFrame) return picker.current?.click();
    if (action === "start" && !brief) {
      box.current?.focus();
      report(
        mode === "agent"
          ? gt`Tell the agent what to set up.`
          : gt`Add a prompt to generate, or choose Customize to set up your shot.`,
      );
      return;
    }
    if (action === "start" && mode === "agent" && !ready) return setup();
    if (!movie && invalid)
      return report(gt`Choose a model that accepts these pictures or remove a reference.`);
    if (action === "start" && mode === "agent" && draft.campaignId) {
      if (!target || !selected) return report(gt`Choose an available Studio project.`);
      await projects.guard(async () => {
        const references: string[] = [];
        for (const file of files) {
          const asset = await projects.upload(target.id, file);
          if (!asset?.id) return;
          references.push(file.name + " (" + asset.id + ")");
        }
        const message = references.length
          ? brief + "\n\n" + gt`Studio references` + "\n" + references.join("\n")
          : brief;
        const thread = await agent.setup.send(selected, message, {
          id: target.id,
          title: target.name,
          threadId: target.threadId,
        });
        if (thread) {
          discardDraft();
          agent.openPage(thread);
        }
      });
      return;
    }
    await projects.start(
      {
        brief: movie ? "" : brief,
        brandId: brandId || null,
        brandName: "",
        files: movie ? [] : files,
        ...(!movie && draft.product ? { landingUrl: draft.product.url } : {}),
        ...(movie
          ? { movie, name: movie.name.replace(/\.[^.]+$/u, "") }
          : mode === "agent"
            ? {}
            : {
                kind: mode,
                ...(draft.look ? { look: draft.look } : {}),
                ...(mode === "video" ? { frame } : {}),
                ...(split
                  ? {
                      sequence: lines.map((prompt, index) => ({
                        prompt,
                        title: shortName(prompt) || gt`Shot ${{ number: index + 1 }}`,
                      })),
                    }
                  : {}),
                ...(model ? { model, params } : {}),
                viaChat,
              }),
      },
      async (campaignId, at) => {
        if (movie) return open(campaignId, { target: "versions" });
        if (mode !== "agent") discardDraft();
        if (!at || action === "draft") return open(campaignId);
        if (viaChat) {
          const selection = mode === "agent" ? selected : artist;
          if (selection) {
            const thread = await agent.setup.send(
              selection,
              mode === "agent" ? brief : chatImageRequest(at.shotId, at.nodeId),
              { id: campaignId, title: brief.slice(0, 64) },
            );
            if (thread) {
              discardDraft();
              return agent.openPage(thread);
            }
            if (mode === "agent") {
              update({ campaignId, files: [] });
              report(gt`Project saved. Try sending your request again.`);
              return;
            }
          }
          return open(campaignId);
        }
        if (!model) return open(campaignId);
        const roundId = randomUUID();
        const round = await run({
          type: "edit",
          campaignId,
          edits: [
            {
              type: "round.add",
              roundId,
              ...at,
              variable: "model",
              name: gt`Batch 1`,
              versions: [
                {
                  nodeId: randomUUID(),
                  value: modelLabel(model),
                  model: { connectionId: model.connectionId, modelId: model.id, params },
                },
              ],
            },
          ],
        });
        if (!round) {
          toastManager.add({
            type: "error",
            title: gt`Draft saved. Check the model and references before generating.`,
          });
          return open(campaignId);
        }
        const quote = await run({ type: "round.quote", campaignId, roundId });
        if (!quote)
          toastManager.add({
            type: "error",
            title: gt`Could not get a price. Your draft is saved.`,
          });
        open(campaignId, { target: "round", refId: roundId });
      },
    );
  };
  const send = async (action: "draft" | "start" | "movie", movie?: File) => {
    if (opening || submitting) return;
    setSubmitting(true);
    try {
      await dispatch(action, movie);
    } finally {
      setSubmitting(false);
    }
  };
  const add = (incoming: readonly File[]) => {
    if (opening || !incoming.length) return;
    if (incoming.length === 1 && incoming[0] && MOVIES.split(",").includes(incoming[0].type)) {
      void send("movie", incoming[0]);
      return;
    }
    if (clipEdit) return report(gt`Choose one MP4, MOV or WebM source clip.`);
    if (incoming.some((f) => !/^image\/(png|jpeg|webp|gif)$/u.test(f.type)))
      return report(gt`Add PNG, JPEG, WebP or GIF pictures, or import one MP4, MOV or WebM video.`);
    if (files.length + incoming.length > 8) return report(gt`Add up to 8 pictures at a time.`);
    report("");
    update({
      files: [
        ...new Map(
          [...files, ...incoming].map((file) => [file.name + file.size + file.lastModified, file]),
        ).values(),
      ],
    });
  };
  const { over, handlers } = useFileDrop(add);
  const main = clipEdit
    ? gt`Choose source clip`
    : mode === "agent"
      ? ready
        ? gt`Ask agent`
        : gt`Set up an agent`
      : split
        ? gt`Create ${{ count: lines.length }} shots`
        : !canMake
          ? gt`Create draft`
          : missingFrame
            ? gt`Add starting frame`
            : mode === "image"
              ? gt`Generate image`
              : gt`Generate video`;
  const primary = () => {
    if (mode === "agent" && !ready) return setup();
    void send(mode !== "agent" && (!canMake || split) ? "draft" : "start");
  };
  return (
    <CreationDesk
      {...handlers}
      data-mode={mode}
      cover={cover}
      busy={opening}
      modes={
        <ToggleGroup
          aria-label={gt`Create`}
          size="sm"
          value={[mode]}
          onClick={() => box.current?.focus()}
          onValueChange={([next]) => {
            if (next === "video" || next === "image" || next === "agent") {
              update({ mode: next });
              report("");
            }
          }}
        >
          <Toggle value="video">{gt`Video`}</Toggle>
          <Toggle value="image">{gt`Image`}</Toggle>
          <Toggle value="agent">{gt`Agent`}</Toggle>
        </ToggleGroup>
      }
    >
      <ComposerSurface.Shell>
        <ComposerSurface.Host
          inert={opening}
          data-dropping={over}
          aria-busy={opening}
          className={cn(
            styles.promptCard,
            "grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 border border-transparent p-2 pt-3",
          )}
        >
          {submitting && opening ? <ComposerSurface.SendFeedback /> : null}
          {files.length ? (
            <div className="flex items-center gap-1.5 overflow-x-auto px-1.5 pb-1">
              {files.map((file, i) => (
                <Reference
                  key={file.name + file.size + file.lastModified}
                  file={file}
                  remove={() => {
                    report("");
                    update({ files: files.filter((_, n) => n !== i) });
                  }}
                />
              ))}
              {mode === "video" &&
              files.length === 1 &&
              (!model ||
                (model.startFrame && model.maxReferences > 0 && !model.requiresStartFrame)) ? (
                <Choice
                  size="sm"
                  label={gt`Use picture as`}
                  value={frame ? "frame" : "ref"}
                  options={[
                    { id: "frame", name: gt`Starting frame` },
                    { id: "ref", name: gt`Reference` },
                  ]}
                  onChange={(value) => update({ frame: value === "frame" })}
                />
              ) : null}
            </div>
          ) : null}
          {mode === "agent" && selected ? (
            <StudioAgentPrompt
              key={selected.instanceId + (agent.setup.cwd ?? "") + (target?.id ?? "")}
              environmentId={environmentId}
              setup={agent.setup}
              selection={selected}
              text={text}
              box={box}
              write={(value) => {
                report("");
                update({ text: value });
              }}
              submit={primary}
              chooseModel={() => setModelOpen(true)}
              add={add}
              report={report}
            />
          ) : (
            <textarea
              ref={box}
              autoFocus
              rows={2}
              aria-label={gt`Your idea`}
              value={text}
              className={PROMPT_STYLE}
              placeholder={
                mode === "agent"
                  ? gt`What would you like the agent to do?`
                  : clipEdit
                    ? gt`Describe the change, then choose or drop a source clip…`
                    : mode === "video"
                      ? gt`Describe a scene, paste a shot list or drop in a frame…`
                      : gt`Describe an image or drop in a reference…`
              }
              onPaste={(e) => {
                if (e.clipboardData.files.length) {
                  e.preventDefault();
                  add([...e.clipboardData.files]);
                }
              }}
              onChange={(e) => {
                report("");
                update({ text: e.target.value });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  primary();
                }
              }}
            />
          )}
          <div className={cn(styles.tools, "flex min-h-8 min-w-0 flex-wrap items-center gap-1")}>
            <IconAction
              label={clipEdit ? gt`Choose video` : gt`Add pictures`}
              size="icon-sm"
              onClick={() => picker.current?.click()}
            >
              <PaperclipIcon />
            </IconAction>
            <input
              ref={picker}
              hidden
              type="file"
              accept={clipEdit ? MOVIES : "image/png,image/jpeg,image/gif,image/webp"}
              multiple={!clipEdit}
              onChange={(e) => {
                add([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            {mode === "video" && !clipEdit && lines.length > 1 ? (
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="size-4 cursor-pointer accent-foreground"
                  checked={split}
                  onChange={(e) => update({ split: e.target.checked })}
                />
                {gt`One shot per line`}
              </label>
            ) : null}
            {mode === "agent" && campaigns.length ? (
              <Choice
                size="sm"
                label={gt`Studio project`}
                value={target?.id ?? NEW}
                options={[
                  { id: NEW, name: gt`New project` },
                  ...campaigns.map((c) => ({
                    id: c.id,
                    name: c.name,
                  })),
                ]}
                onChange={(campaignId) => {
                  update({ campaignId, selection: undefined });
                  report("");
                }}
                search={gt`Search projects`}
              />
            ) : null}
            {mode === "agent" &&
            project &&
            !target?.projectId &&
            !target?.threadId &&
            workspaces.length > 1 ? (
              <Choice
                value={project.id}
                label={gt`Workspace`}
                options={workspaces.map((p) => ({
                  id: p.id,
                  name: p.isScratch ? gt`Default workspace` : p.title,
                }))}
                onChange={(workspace) => update({ workspace, selection: undefined })}
              />
            ) : null}
            {mode !== "agent" ? (
              <LookPicker
                compact
                fields={draft.look ?? {}}
                save={(patch) => update({ look: { ...draft.look, ...patch } })}
              />
            ) : null}
            <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-1">
              {mode === "agent" ? (
                selected && (
                  <StudioAgentModel
                    environmentId={environmentId}
                    setup={agent.setup}
                    selection={selected}
                    text={text}
                    open={modelOpen}
                    onOpen={setModelOpen}
                    change={update}
                    configure={configure}
                  />
                )
              ) : canMake ? (
                <CreativeModelPicker
                  environmentId={environmentId}
                  accounts={accounts}
                  models={models}
                  agent={gpt}
                  current={creativeKey(model)}
                  trigger={<Button size="sm" variant="ghost" className="min-w-0" />}
                  choose={(m) => {
                    report("");
                    update({ [mode]: creativeKey(m) });
                  }}
                >
                  <BrandLogo brand={model ? makerOf(modelLabel(model)) : "openai"} />
                  <span className="max-w-44 truncate">
                    {model ? modelLabel(model) : AGENT_IMAGES + " · Codex"}
                  </span>
                  <ChevronDownIcon />
                </CreativeModelPicker>
              ) : (
                <Button size="sm" variant="ghost-muted" onClick={() => connect("make")}>
                  <UnplugIcon />
                  {gt`Connect a provider`}
                </Button>
              )}
              {mode !== "agent" && model ? (
                <GenerationOptions
                  onOpenChange={customize}
                  price={compactPrice}
                  model={model}
                  params={params}
                  save={(next) =>
                    update({ settings: { ...draft.settings, [creativeKey(model)]: next } })
                  }
                  openProject={() => void send("draft")}
                />
              ) : null}
              <Button
                size="sm-pill"
                variant="send"
                data-studio-submit=""
                aria-keyshortcuts="Meta+Enter Control+Enter"
                disabled={opening}
                onClick={primary}
              >
                {submitting && opening ? (
                  <>
                    <Activity />
                    {gt`Preparing…`}
                  </>
                ) : (
                  <>
                    {main}
                    <ArrowRightIcon />
                  </>
                )}
              </Button>
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      {compactPrice ? (
        <div className={customizing ? "invisible" : undefined}>{compactPrice}</div>
      ) : null}
      {!clipEdit && mode !== "agent" && (missingFrame || split) ? (
        <p className="text-center text-xs text-muted-foreground">
          {split
            ? files.length
              ? gt`Pictures attach to the first shot. Review each shot before generating.`
              : gt`Each nonempty line becomes an editable shot. Nothing generates yet.`
            : missingFrame
              ? gt`This model needs a starting frame.`
              : gt`Review the cost before generating.`}
        </p>
      ) : null}
      {notice || error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {notice || error}
        </p>
      ) : null}
      <span className="sr-only" role="status">
        {submitting && opening ? gt`Preparing…` : null}
      </span>
      <div
        className={cn(styles.shortcuts, "flex min-w-0 flex-wrap items-center justify-center gap-2")}
      >
        <Button
          size="sm"
          variant="ghost-muted"
          disabled={opening}
          onClick={() => {
            const today = new Date().toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            });
            const connected = new Set(
              accounts.filter((a) => a.status === "connected").map((a) => a.id),
            );
            const cast = castingModel(
              preferred,
              data?.videoModels?.filter((m) => connected.has(m.connectionId)) ?? [],
            );
            void projects
              .startWith({
                key: "ugc",
                name: gt`UGC · ${{ date: today }}`,
                brief: "",
                brandId: brandId || null,
                brandName: "",
                files: [],
                work: async (campaignId) =>
                  (await run({
                    type: "edit",
                    campaignId,
                    edits: emptyShot(gt`Shot 1`, cast),
                  })) !== null,
              })
              .then((id) => {
                if (id) open(id, { view: "ugc" });
              });
          }}
        >
          <UsersRoundIcon />
          {gt`Make UGC`}
        </Button>
        <Button
          size="sm"
          variant="ghost-muted"
          disabled={opening}
          onClick={() => {
            const brief = text.trim();
            const date = new Date().toLocaleDateString(undefined, {
              month: "short",
              day: "numeric",
            });
            void projects
              .startEdit({
                name: shortName(brief) || draft.product?.title || gt`Edit · ${{ date }}`,
                brief,
                brandId: brandId || null,
                files,
                landingUrl: draft.product?.url,
              })
              .then((id) => {
                if (id) {
                  discardDraft();
                  open(id, { view: "edit" });
                }
              });
          }}
        >
          <ScissorsIcon />
          {gt`Edit footage`}
        </Button>
        <AppsButton projects={projects} open={apps} setOpen={setApps} />
        {draft.product ? (
          <span className="flex min-w-0 items-center gap-1 rounded-lg border ps-2 text-sm">
            <Link2Icon className="size-3.5 shrink-0" />
            <span className="max-w-48 truncate" dir="auto">
              {draft.product.title}
            </span>
            <IconAction
              label={gt`Remove link to ${{ name: draft.product.title }}`}
              onClick={() => update({ product: undefined })}
            >
              <XIcon />
            </IconAction>
          </span>
        ) : null}
        {projects.company?.profile ? (
          <BrandContext
            profile={projects.company.profile}
            name={projects.company.name}
            cover={cover}
            edit={() => editKit(true)}
            selection={
              mode === "agent"
                ? { excluded: draft.excluded ?? [], change: (excluded) => update({ excluded }) }
                : undefined
            }
            insert={(value) => {
              update({ text: [text.trimEnd(), value].filter(Boolean).join(split ? " " : "\n") });
              box.current?.focus();
            }}
          />
        ) : projects.company ? (
          <Button variant="ghost-muted" size="sm" onClick={() => editKit(true)}>
            <FieldMark name="brand" />
            {gt`Brand`}
          </Button>
        ) : null}
        {projects.company && editingKit ? (
          <Dialog
            open
            onOpenChange={(next) => {
              if (!opening) editKit(next);
            }}
          >
            <DialogPopup data-studio-paper="" className="max-w-lg">
              <CompanySettings
                startEditing
                company={projects.company}
                projects={projects}
                close={() => editKit(false)}
              />
            </DialogPopup>
          </Dialog>
        ) : null}
        <ContentPresets
          projects={projects}
          current={{
            mode,
            prompt: text,
            ...(mode === "agent"
              ? {}
              : {
                  look: draft.look ?? {},
                  ...(model || gpt ? { model: creativeKey(model) } : {}),
                  ...(model ? { params } : {}),
                  split,
                }),
          }}
          apply={(preset) => {
            update({
              mode: preset.mode,
              ...(preset.model
                ? { settings: { ...draft.settings, [preset.model]: preset.params ?? {} } }
                : {}),
              text: preset.prompt,
              look: preset.look ?? {},
              split: preset.split ?? false,
              ...(preset.mode !== "agent" ? { [preset.mode]: preset.model ?? "" } : {}),
            });
            const available = preset.mode === "image" ? data?.imageModels : data?.videoModels;
            const missing =
              preset.mode !== "agent" &&
              preset.model &&
              (preset.model === AGENT
                ? !(artist && agent.setup.canStart)
                : !available?.some((m) => creativeKey(m) === preset.model));
            report(
              missing ? gt`The saved model is unavailable. Check the model before generating.` : "",
            );
            requestAnimationFrame(() => box.current?.focus());
          }}
        />
        {projects.company?.profile?.firstProject && !text && !campaigns.length ? (
          <Button
            size="sm"
            variant="ghost-muted"
            onClick={() => {
              const saved = projects.company?.profile?.firstProject;
              if (saved) update({ mode: saved.kind, text: saved.prompt });
            }}
          >{gt`Load saved brief`}</Button>
        ) : null}
        <ImportButton
          size="sm"
          variant="ghost-muted"
          label={gt`Import finished video`}
          disabled={opening}
          accept={MOVIES}
          onFile={(f) => add([f])}
        >
          <FieldMark name="import" />
          {gt`Import finished video`}
        </ImportButton>
      </div>
    </CreationDesk>
  );
}
