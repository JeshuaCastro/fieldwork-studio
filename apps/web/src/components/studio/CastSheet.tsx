import type { StudioCharacter, StudioEdit, StudioModel } from "@t3tools/contracts";
import { defaultParams } from "@t3tools/shared/studio/models";
import { roundStatus } from "@t3tools/shared/studio/rounds";
import {
  isPerson,
  nextMidjourneyPart,
  sheetPrompt,
  sheetViews,
} from "@t3tools/shared/studio/sheet";
import { useGT } from "gt-react";
import {
  CheckIcon,
  ChevronDownIcon,
  ImagePlusIcon,
  PencilLineIcon,
  StarIcon,
  Trash2Icon,
  UnplugIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn, randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { DraftInput } from "../ui/draft-input";
import { Input } from "../ui/input";
import { approveRound, BatchApproval } from "./BatchApproval";
import { AGENT_IMAGES } from "./batches";
import { BrandLogo, makerOf } from "./BrandLogo";
import { saveCharacter, type View } from "./characterEdits";
import { useConnect } from "./creativeAccounts";
import { creatorViews, missingViews, readyMade } from "./creators";
import { modelLabel } from "./creativeLabels";
import { CreativeModelPicker, creativeKey } from "./CreativeModelPicker";
import { useCutout } from "./cutout";
import { cutVisit, type SheetCut } from "./sheetCut";
import { IconAction } from "./IconAction";
import { useCastingProject } from "./NewPerson";
import { useNewProject } from "./newProject";
import { ProfileEditor } from "./ProfileEditor";
import { SizeCheck, SizeFields } from "./SizeFields";
import { chatImageRequest } from "./StepControls";
import { Activity } from "./StudioLoading";
import { Frame, PictureButton } from "./StudioMedia";
import { useFileDrop } from "./useFileDrop";
import { useMidjourney, useSheetAsks } from "./useMidjourney";
import { useStudio, type Session } from "./useStudio";
import { useViewNames } from "./viewNames";

interface Wanted {
  readonly role: string;
  readonly ask: string;
}
const Job = Schema.NullOr(Schema.Struct({ campaignId: Schema.String, roundId: Schema.String }));

/** One view: empty, being drawn, waiting for a yes, or part of who they are. */
function Slot({
  name,
  picture,
  main,
  state,
  picked,
  disabled,
  pick,
  upload,
  keep,
  drop: refuse,
  star,
  remove,
  look,
}: {
  name: string;
  picture: React.ReactNode;
  main: boolean;
  state: "empty" | "working" | "offered" | "kept";
  picked: boolean;
  disabled: boolean;
  pick: (on: boolean) => void;
  upload: (files: ReadonlyArray<File>) => void;
  keep: () => void;
  drop: () => void;
  star: () => void;
  remove: () => void;
  /** Shows it large. */
  look?: () => void;
}) {
  const gt = useGT();
  const file = useRef<HTMLInputElement>(null);
  const { over, handlers } = useFileDrop(upload);
  return (
    <div className="grid content-start gap-1.5" {...handlers}>
      <div
        className={cn(
          "group/view relative aspect-[3/4] overflow-hidden rounded-xl bg-muted",
          state === "empty" && "border border-dashed border-foreground/20 bg-muted/30",
          state === "offered" && "ring-2 ring-foreground ring-inset",
          over && "border-solid border-foreground bg-accent",
        )}
      >
        {state === "empty" ? (
          <button
            type="button"
            disabled={disabled}
            aria-label={gt`Add a picture of ${{ view: name }}`}
            onClick={() => file.current?.click()}
            className="grid size-full cursor-pointer place-items-center text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
          >
            <ImagePlusIcon className="size-5" />
          </button>
        ) : state === "working" ? (
          <span className="grid size-full place-items-center">
            <Activity />
          </span>
        ) : (
          <button
            type="button"
            aria-label={gt`Look at ${{ view: name }}`}
            onClick={look}
            className="size-full cursor-pointer outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          >
            {picture}
          </button>
        )}
        {state === "kept" ? (
          <span className="absolute inset-x-1 top-1 flex justify-between">
            <span
              className={cn(
                !main &&
                  "opacity-0 group-focus-within/view:opacity-100 group-hover/view:opacity-100",
              )}
            >
              <IconAction
                label={main ? gt`Main picture` : gt`Make this the main picture`}
                variant="media-close"
                size="icon-xs"
                disabled={disabled}
                onClick={star}
              >
                <StarIcon className={cn(main && "fill-current")} />
              </IconAction>
            </span>
            <span className="opacity-0 group-focus-within/view:opacity-100 group-hover/view:opacity-100">
              <IconAction
                label={gt`Remove ${{ name }}`}
                variant="media-close"
                size="icon-xs"
                disabled={disabled}
                onClick={remove}
              >
                <Trash2Icon />
              </IconAction>
            </span>
          </span>
        ) : null}
        {state === "offered" ? (
          <span className="absolute inset-x-1.5 bottom-1.5 flex gap-1">
            <Button size="xs" variant="send" className="flex-1" disabled={disabled} onClick={keep}>
              <CheckIcon />
              {gt`Keep`}
            </Button>
            <IconAction
              label={gt`Not this one`}
              variant="media-close"
              size="icon-xs"
              disabled={disabled}
              onClick={refuse}
            >
              <XIcon />
            </IconAction>
          </span>
        ) : null}
        <input
          ref={file}
          type="file"
          hidden
          accept="image/png,image/jpeg,image/webp"
          onChange={(event) => {
            upload([...(event.target.files ?? [])]);
            event.target.value = "";
          }}
        />
      </div>
      <span className="flex min-h-5 items-center justify-center gap-1.5 text-center text-xs">
        {state === "empty" ? (
          <label className="flex cursor-pointer items-center gap-1.5">
            <Checkbox
              aria-label={gt`Draw ${{ view: name }}`}
              checked={picked}
              disabled={disabled}
              onCheckedChange={pick}
            />
            {name}
          </label>
        ) : (
          name
        )}
      </span>
    </div>
  );
}

/** Someone or something from every side, so it stays the same in whatever is made with it. */
export function CastSheet({
  session,
  who,
  close,
}: {
  session: Session;
  who: StudioCharacter;
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId, campaign: c } = session;
  const nameOf = useViewNames();
  const connect = useConnect(environmentId);
  const { data, run } = useNewProject(environmentId);
  const [castingId, keepCasting] = useCastingProject(environmentId, who.clientId);
  const [job, setJob] = useLocalStorage<typeof Job.Type, typeof Job.Encoded>(
    `fieldwork:sheet:${who.id}`,
    null,
    Job,
  );
  const studio = useStudio(environmentId, { campaignId: job?.campaignId ?? "none" });
  const home = studio.session;
  const round = home?.campaign.draft.rounds?.find((item) => item.id === job?.roundId);
  const status = home && round ? roundStatus(home.campaign, round) : null;
  const [skipped, skip] = useState<ReadonlySet<string>>(new Set());
  const [added, addWanted] = useState<ReadonlyArray<Wanted>>([]);
  const [own, writeOwn] = useState("");
  const [chosen, choose] = useState<string>();
  const [pricing, setPricing] = useState(false);
  const [working, wait] = useState(false);
  const [refused, refuse] = useState<ReadonlySet<string>>(new Set());
  const [editing, edit] = useState(false);
  const kept = who.references.filter((ref) => ref.approval === "approved");
  const main = kept.find((ref) => ref.assetId === who.primaryAssetId) ?? kept[0];
  const views = sheetViews(who.kind);
  const usable = (model: StudioModel) => model.maxReferences > 0 && !model.requiresStartFrame;
  // The same person from another side needs a model that works from several pictures.
  const models = (data?.imageModels ?? [])
    .filter(usable)
    .toSorted((a, b) => Number(b.maxReferences > 1) - Number(a.maxReferences > 1));
  const viaChat = !!session.gptImages && !!session.askForImages;
  const model =
    chosen === "agent" && viaChat
      ? null
      : (models.find((item) => creativeKey(item) === chosen) ?? models[0] ?? null);
  const able = model !== null || viaChat;
  const person = isPerson(who);
  const { cutout } = useCutout(environmentId, main?.assetId ?? null, false, person);
  const midjourney = useMidjourney();
  const sheetAsks = useSheetAsks();
  const part = nextMidjourneyPart(kept.map(({ role }) => role));
  const [cuts, setCuts] = useState<ReadonlyArray<SheetCut>>([]);
  const [cutting, setCutting] = useState(false);
  const [looking, look] = useState<string | null>(null);

  // The first picture nobody named stands for the front, which is what people upload first.
  const roleOf = (ref: View) =>
    ref === main && (ref.role === "" || ref.role === "Reference")
      ? (views[0]?.role ?? "")
      : ref.role;
  const offers = (status?.versions ?? []).filter(
    ({ node, verdict }) => verdict !== "cut" && !refused.has(node.id),
  );
  const wanted: ReadonlyArray<Wanted> = [
    ...views,
    ...added,
    // Views of someone's own come back with the job that drew them.
    ...offers.flatMap(({ value }) =>
      views.some((view) => view.ask === value) || added.some((view) => view.ask === value)
        ? []
        : [{ role: value.slice(0, 60), ask: value }],
    ),
  ];
  const offerOf = (view: Wanted) => {
    const offer = offers.find(({ value }) => value === view.ask);
    const assetId = offer?.node.selected?.assetId;
    // Once it is kept it belongs to them, whoever drew it.
    return offer && !(assetId && kept.some((ref) => ref.assetId === assetId)) ? offer : undefined;
  };
  const used = new Set<View>();
  const placed = new Set<SheetCut>();
  const slots = wanted.map((view) => {
    const ref = kept.find((item) => !used.has(item) && roleOf(item) === view.role);
    if (ref) used.add(ref);
    const cut = ref ? undefined : cuts.find((item) => !placed.has(item) && item.role === view.role);
    if (cut) placed.add(cut);
    return { view, ref, cut, offer: ref || cut ? undefined : offerOf(view) };
  });
  const others = kept.filter((ref) => !used.has(ref));
  const spare = cuts.filter((cut) => !placed.has(cut));
  const empty = slots
    .filter(({ ref, cut, offer }) => !ref && !cut && !offer)
    .map(({ view }) => view);
  const toDraw = empty.filter((view) => !skipped.has(view.role));
  const ready = slots.flatMap(({ view, offer }) =>
    offer?.node.selected ? [{ view, assetId: offer.node.selected.assetId }] : [],
  );
  const drawing = slots.some(({ offer }) => offer?.state === "working");
  const unpaid =
    round &&
    status &&
    status.toMake.some(({ node }) => node.modelId !== null && !refused.has(node.id))
      ? round
      : null;
  const busy = session.busy || working || cutting;

  const save = (patch: Parameters<typeof saveCharacter>[2]) => saveCharacter(session, who, patch);
  const keep = (which: ReadonlyArray<{ view: Wanted; assetId: string }>) =>
    save({
      references: [
        ...who.references,
        ...which.map(({ view, assetId }) => ({
          assetId,
          role: view.role,
          approval: "approved" as const,
        })),
      ],
    });
  const discard = (which: ReadonlyArray<SheetCut>) => {
    for (const { url } of which) URL.revokeObjectURL(url);
    setCuts((now) => now.filter((cut) => !which.includes(cut)));
  };
  /** A sheet comes back as its separate views to look over. One picture goes where it was dropped. */
  const take = async (
    pictures: ReadonlyArray<{ readonly file: File; readonly ask: string }>,
    onto?: Wanted,
  ) => {
    if (pictures.length === 0) return;
    setCutting(true);
    const { cuts: found, whole } =
      who.kind === "location"
        ? { cuts: [], whole: pictures.map(({ file }) => file) }
        : await cutVisit(pictures, person);
    const added: Array<{ view: Wanted; assetId: string }> = [];
    const room = onto ? [onto, ...empty.filter((view) => view !== onto)] : [...empty];
    for (const file of whole) {
      const assetId = (await session.upload(file))?.id;
      if (assetId) added.push({ view: room.shift() ?? { role: "Reference", ask: "" }, assetId });
    }
    if (added.length > 0) await keep(added);
    setCuts((now) => [...now, ...found]);
    setCutting(false);
  };
  const drop = (files: ReadonlyArray<File>, onto?: Wanted) =>
    void take(
      files
        .filter((item) => item.type.startsWith("image/"))
        .map((file) => ({ file, ask: onto ? "" : part })),
      onto,
    );
  const keepCuts = async (which: ReadonlyArray<SheetCut>) => {
    const saved: Array<{ view: Wanted; assetId: string }> = [];
    for (const cut of which) {
      const assetId = (await session.upload(cut.file))?.id;
      if (!assetId) break;
      saved.push({ view: { role: cut.role, ask: "" }, assetId });
    }
    if (saved.length > 0 && (await keep(saved))) discard(which.slice(0, saved.length));
  };
  // Someone added before their close-ups were drawn can still get them.
  const creator = person ? readyMade(who) : undefined;
  const roles = kept.map((ref) => roleOf(ref));
  const more = creator ? missingViews(roles) : 0;
  const complete = async () => {
    if (!creator) return;
    setCutting(true);
    const saved: Array<{ view: Wanted; assetId: string }> = [];
    for (const { role, file } of await creatorViews(creator, roles).catch(() => [])) {
      const assetId = (await session.upload(file))?.id;
      if (assetId) saved.push({ view: { role, ask: "" }, assetId });
    }
    if (saved.length > 0) await keep(saved);
    setCutting(false);
  };
  const { over, handlers } = useFileDrop((files) => {
    if (!busy && !cutting) drop(files);
  });
  const looked = [...c.assets, ...(home?.campaign.assets ?? [])].find(
    (asset) => asset.id === (looking ?? main?.assetId),
  );
  const lookedCut = cuts.find((cut) => cut.url === looking);
  const lookedRole = kept.find((ref) => ref.assetId === looked?.id);
  const draw = async () => {
    if (!able || busy || toDraw.length === 0 || !main) return;
    wait(true);
    const shotId = randomUUID();
    const roundId = randomUUID();
    const known = data?.campaigns.some((item) => item.id === castingId) ? castingId : null;
    const campaignId = !model
      ? c.id
      : (known ??
        (
          await run({
            type: "campaign.create",
            clientId: who.clientId,
            name: gt`Casting`,
            brief: "",
          })
        )?.id);
    if (!campaignId) return wait(false);
    if (model) keepCasting(campaignId);
    const at = { shotId, nodeId: shotId + "-image" };
    const upright = model?.params
      .find((param) => param.id === "aspect")
      ?.choices.find(({ value }) =>
        who.kind === "location" ? value === "16:9" : value === "3:4" || value === "4:5",
      );
    const count = model?.params.find((param) => param.id === "count");
    const target = toDraw.map((view) => ({ nodeId: randomUUID(), value: view.ask }));
    const edits: StudioEdit[] = [
      { type: "shot.add", shotId, name: gt`${{ name: who.name.slice(0, 40) }} sheet` },
      ...(model
        ? [
            {
              type: "node.model" as const,
              ...at,
              modelId: model.id,
              connectionId: model.connectionId,
            },
          ]
        : [{ type: "node.update" as const, ...at, patch: { useChatImage: true as const } }]),
      {
        type: "node.update",
        ...at,
        patch: {
          prompt: sheetPrompt(who.kind),
          ...(model
            ? {
                params: {
                  ...defaultParams(model),
                  ...(upright ? { aspect: upright.value } : {}),
                  ...(count && (count.min === 1 || count.choices.some(({ value }) => value === 1))
                    ? { count: 1 }
                    : {}),
                },
              }
            : {}),
        },
      },
      {
        type: "node.input",
        ...at,
        port: "references",
        inputs: [{ type: "character", characterId: who.id }],
      },
      { type: "shot.update", shotId, patch: { outputNodeId: at.nodeId } },
      {
        type: "round.add",
        roundId,
        ...at,
        name: gt`${{ name: who.name.slice(0, 40) }} sheet`,
        variable: "action",
        versions: target.map((version) => ({
          ...version,
          model: model && {
            connectionId: model.connectionId,
            modelId: model.id,
          },
        })),
      },
    ];
    if (await run({ type: "edit", campaignId, edits })) {
      refuse(new Set());
      setJob({ campaignId, roundId });
      if (model) {
        setPricing(true);
        await run({ type: "round.quote", campaignId, roundId });
        setPricing(false);
      } else
        await session.askForImages?.(
          target.map(({ nodeId }) => chatImageRequest(shotId, nodeId)).join("\n\n") +
            "\n\nDo each of these on its own, one after another.",
        );
    }
    wait(false);
  };
  if (editing)
    return (
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) edit(false);
        }}
      >
        <DialogPopup data-studio-paper="">
          <DialogHeader>
            <DialogTitle>{who.name}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <ProfileEditor
              session={session}
              kind={who.kind}
              record={who}
              onSaved={() => edit(false)}
              onCancel={() => edit(false)}
              onRemoved={close}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    );
  const about = {
    character: gt`The more sides a model sees, the less it makes up. Everything here is optional.`,
    product: gt`Every side and the real size, so it is the same product in someone’s hand.`,
    location: gt`A few sides of the same place, so scenes match when the camera turns.`,
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-6xl">
        <DialogHeader>
          <DialogTitle>{gt`${{ name: who.name }} · Sheet`}</DialogTitle>
          <DialogDescription>
            {person ? about.character : who.kind === "product" ? about.product : about.location}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div
            {...handlers}
            className={cn(
              "grid items-start gap-6 rounded-2xl text-sm md:grid-cols-[18rem_minmax(0,1fr)]",
              over && "bg-accent",
            )}
          >
            <div className="grid content-start gap-4">
              <figure className="grid gap-1.5">
                <div className="aspect-[3/4] overflow-hidden rounded-2xl bg-muted">
                  {lookedCut ? (
                    <img src={lookedCut.url} alt="" className="size-full object-cover" />
                  ) : (
                    <Frame environmentId={environmentId} asset={looked} thumbnail />
                  )}
                </div>
                <figcaption className="text-center text-xs text-muted-foreground">
                  {lookedCut
                    ? nameOf(lookedCut.role)
                    : lookedRole
                      ? nameOf(roleOf(lookedRole))
                      : null}
                </figcaption>
              </figure>
              <label className="grid gap-1 font-medium">
                {gt`Name`}
                <DraftInput
                  value={who.name}
                  maxLength={80}
                  onCommit={(name) => {
                    if (name.trim() && name !== who.name) void save({ name });
                  }}
                />
              </label>
              {who.kind === "location" ? null : (
                <div className="grid gap-2">
                  {person ? null : <span className="font-medium">{gt`Real size`}</span>}
                  <SizeFields
                    person={person}
                    size={who.profile?.size}
                    suggestedWidth={
                      who.profile?.size && cutout?.cut
                        ? (who.profile.size.height * cutout.width) / cutout.height
                        : undefined
                    }
                    change={(size) => void save({ size })}
                  />
                  {who.kind === "product" && who.profile?.size ? (
                    <SizeCheck picture={cutout} size={who.profile.size} />
                  ) : null}
                </div>
              )}
              <Button
                size="sm"
                variant="ghost-muted"
                className="justify-self-start"
                onClick={() => edit(true)}
              >
                <PencilLineIcon />
                {person ? gt`Voice, style and permission` : gt`Full profile`}
              </Button>
              {session.error || home?.error ? (
                <p role="alert" className="text-destructive-foreground">
                  {session.error ?? home?.error}
                </p>
              ) : null}
            </div>
            <div className="grid content-start gap-5">
              <div className="grid justify-items-start gap-2 empty:hidden">
                {more > 0 ? (
                  <Button variant="send" disabled={busy} onClick={() => void complete()}>
                    {cutting ? <Activity /> : <ImagePlusIcon />}
                    {more === 1
                      ? gt`Add the ready-made picture`
                      : gt`Add ${{ count: more }} ready-made pictures`}
                  </Button>
                ) : null}
                {placed.size > 0 ? (
                  <Button
                    variant="send"
                    disabled={busy || cutting}
                    onClick={() => void keepCuts([...placed])}
                  >
                    <CheckIcon />
                    {placed.size === 1
                      ? gt`Keep the new picture`
                      : gt`Keep all ${{ count: placed.size }}`}
                  </Button>
                ) : null}
                {ready.length > 0 ? (
                  <Button variant="send" disabled={busy} onClick={() => void keep(ready)}>
                    <CheckIcon />
                    {ready.length === 1
                      ? gt`Keep the new picture`
                      : gt`Keep all ${{ count: ready.length }}`}
                  </Button>
                ) : null}
                {home && unpaid && !drawing ? (
                  <BatchApproval
                    session={home}
                    round={unpaid}
                    pricing={pricing}
                    price={() => {
                      setPricing(true);
                      void home
                        .run({
                          type: "round.quote",
                          campaignId: home.campaign.id,
                          roundId: unpaid.id,
                        })
                        .finally(() => setPricing(false));
                    }}
                    approve={() => void approveRound(home, unpaid)}
                    cancel={() => {
                      const { rounds = [] } = home.campaign.draft;
                      const untouched = status?.versions.every((v) => !v.node.selected);
                      if (untouched && rounds.includes(unpaid))
                        void home.edit({ type: "round.remove", roundId: unpaid.id });
                      setJob(null);
                    }}
                  />
                ) : drawing ? (
                  <p role="status" className="flex items-center gap-2 text-muted-foreground">
                    <Activity />
                    {gt`Drawing. You can close this and come back.`}
                  </p>
                ) : toDraw.length === 0 ? null : !able ? (
                  <Button variant="outline" onClick={() => connect("make")}>
                    <UnplugIcon />
                    {gt`Connect an image account to draw the rest`}
                  </Button>
                ) : (
                  <>
                    <CreativeModelPicker
                      environmentId={environmentId}
                      accounts={data?.connections ?? []}
                      models={models}
                      agent={viaChat}
                      current={creativeKey(model)}
                      trigger={
                        <Button size="sm" variant="ghost" className="min-w-0 justify-self-start" />
                      }
                      choose={(next) => choose(creativeKey(next))}
                    >
                      <BrandLogo brand={makerOf(model ? modelLabel(model) : AGENT_IMAGES)} />
                      <span className="max-w-44 truncate">
                        {model ? modelLabel(model) : AGENT_IMAGES}
                      </span>
                      <ChevronDownIcon />
                    </CreativeModelPicker>
                    <Button
                      variant={ready.length > 0 || placed.size > 0 || more > 0 ? "outline" : "send"}
                      disabled={busy || !main}
                      onClick={() => void draw()}
                    >
                      {working ? <Activity /> : null}
                      {toDraw.length === 1
                        ? gt`Draw the missing view`
                        : gt`Draw ${{ count: toDraw.length }} missing views`}
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      {!main
                        ? gt`Add one picture first. The rest are drawn from it.`
                        : model
                          ? gt`You see the price before anything is made.`
                          : gt`Your chat draws these. No creative credits are used.`}
                    </p>
                  </>
                )}
              </div>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
                {slots.map(({ view, ref, cut, offer }) => {
                  const assetId = ref?.assetId ?? offer?.node.selected?.assetId;
                  const from = ref ? c.assets : (home?.campaign.assets ?? []);
                  return (
                    <Slot
                      key={view.role + view.ask}
                      name={nameOf(view.role)}
                      main={ref !== undefined && ref === main}
                      state={
                        ref
                          ? "kept"
                          : cut || offer?.node.selected
                            ? "offered"
                            : offer?.state === "working" || (offer && offer.node.modelId === null)
                              ? "working"
                              : "empty"
                      }
                      picture={
                        cut ? (
                          <img src={cut.url} alt="" className="size-full object-cover" />
                        ) : (
                          <Frame
                            environmentId={environmentId}
                            asset={from.find((asset) => asset.id === assetId)}
                            thumbnail
                          />
                        )
                      }
                      look={() => look(cut?.url ?? assetId ?? null)}
                      picked={!skipped.has(view.role)}
                      disabled={busy}
                      pick={(on) => {
                        const next = new Set(skipped);
                        if (on) next.delete(view.role);
                        else next.add(view.role);
                        skip(next);
                      }}
                      upload={(files) => drop(files, view)}
                      keep={() => {
                        if (cut) void keepCuts([cut]);
                        else if (assetId) void keep([{ view, assetId }]);
                      }}
                      drop={() => {
                        if (cut) discard([cut]);
                        else if (offer) refuse(new Set([...refused, offer.node.id]));
                      }}
                      star={() => void save({ primaryAssetId: assetId ?? null })}
                      remove={() =>
                        void save({
                          references: who.references.filter((item) => item.assetId !== assetId),
                        })
                      }
                    />
                  );
                })}
                {others.map((ref) => (
                  <Slot
                    key={ref.assetId}
                    name={nameOf(ref.role)}
                    main={ref === main}
                    state="kept"
                    picture={
                      <Frame
                        environmentId={environmentId}
                        asset={c.assets.find((asset) => asset.id === ref.assetId)}
                        thumbnail
                      />
                    }
                    picked={false}
                    disabled={busy}
                    pick={() => {}}
                    upload={() => {}}
                    keep={() => {}}
                    drop={() => {}}
                    star={() => void save({ primaryAssetId: ref.assetId })}
                    look={() => look(ref.assetId)}
                    remove={() =>
                      void save({
                        references: who.references.filter((item) => item.assetId !== ref.assetId),
                      })
                    }
                  />
                ))}
              </div>
              {spare.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-muted-foreground">{gt`Also on the sheet. Click to add.`}</span>
                  {spare.map((cut) => (
                    <PictureButton
                      key={cut.url}
                      label={gt`Add ${{ view: nameOf(cut.role) }} as well`}
                      picked={false}
                      disabled={busy}
                      onClick={() => void keepCuts([cut])}
                      className="aspect-[3/4] w-12 rounded-lg opacity-100"
                    >
                      <img src={cut.url} alt="" className="size-full object-cover" />
                    </PictureButton>
                  ))}
                  <Button size="xs" variant="ghost-muted" onClick={() => discard(spare)}>
                    {gt`Not needed`}
                  </Button>
                </div>
              ) : null}
              <div className="grid items-start gap-6 border-t pt-4 sm:grid-cols-2">
                <form
                  className="grid gap-1"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const ask = own.trim();
                    if (!ask) return;
                    if (!wanted.some((view) => view.ask === ask))
                      addWanted([...added, { role: ask.slice(0, 60), ask }]);
                    writeOwn("");
                  }}
                >
                  <label className="grid gap-1 font-medium">
                    {gt`Anything else to show`}
                    <Input
                      value={own}
                      maxLength={200}
                      placeholder={
                        person
                          ? gt`Red raincoat, hood up`
                          : who.kind === "product"
                            ? gt`On a bathroom shelf`
                            : gt`Seen through the window`
                      }
                      onChange={(event) => writeOwn(event.target.value)}
                    />
                  </label>
                  <span className="text-xs text-muted-foreground">{gt`Press Enter to add it to the sheet.`}</span>
                </form>
                {who.kind === "location" ? null : (
                  <div className="grid justify-items-start gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void midjourney({
                          asks: sheetAsks(who),
                          first: part,
                          take: (pictures) => void take(pictures),
                        })
                      }
                    >
                      <BrandLogo brand="midjourney" />
                      {!person || part === "body"
                        ? gt`Draw it in Midjourney`
                        : part === "portraits"
                          ? gt`Draw portraits in Midjourney`
                          : gt`Draw close-ups in Midjourney`}
                    </Button>
                    <p className="text-xs text-muted-foreground">
                      {cutting ? (
                        <span role="status" className="flex items-center gap-2">
                          <Activity />
                          {gt`Finding the views`}
                        </span>
                      ) : (
                        gt`With your own account. What you download there, or drop anywhere here, is cut into views.`
                      )}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={close}>{gt`Done`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
