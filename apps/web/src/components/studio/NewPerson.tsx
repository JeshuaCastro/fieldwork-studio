import type { EnvironmentId } from "@t3tools/contracts";
import { defaultParams } from "@t3tools/shared/studio/models";
import { portraitPrompt } from "@t3tools/shared/studio/sheet";
import { useGT } from "gt-react";
import { ChevronDownIcon, ImagePlusIcon, UnplugIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn, randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Radio, RadioGroup } from "../ui/radio-group";
import { Textarea } from "../ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { BrandLogo, makerOf } from "./BrandLogo";
import { useConnect } from "./creativeAccounts";
import { modelLabel } from "./creativeLabels";
import { CreativeModelPicker, creativeKey } from "./CreativeModelPicker";
import { creatorPicture, CREATORS, useCreatorPerson, type Creator } from "./creators";
import { useNewProject } from "./newProject";
import { RunReview, RunStatus } from "./RunReview";
import { cutVisit, type SheetCut } from "./sheetCut";
import { Activity } from "./StudioLoading";
import { Frame, PictureButton } from "./StudioMedia";
import { useFileDrop } from "./useFileDrop";
import { useMidjourney, useSheetAsks } from "./useMidjourney";
import { useStudio } from "./useStudio";
import { useViewNames } from "./viewNames";

/** The project a company's generated portraits are made in, so casting never clutters real work. */
export const useCastingProject = (environmentId: EnvironmentId, clientId: string | null) =>
  useLocalStorage(`fieldwork:casting:${environmentId}:${clientId ?? ""}`, "", Schema.String);

type Step = { shotId: string; nodeId: string };

/** Draws someone who does not exist, then hands over the picture that was liked. */
function Portrait({
  environmentId,
  clientId,
  about,
  describe,
  chosen: face,
  picked,
}: {
  environmentId: EnvironmentId;
  clientId: string | null;
  about: string;
  describe: (text: string) => void;
  /** The face that is going to be saved. */
  chosen: string | null;
  picked: (picture: { assetId: string; model: string } | null) => void;
}) {
  const gt = useGT();
  const connect = useConnect(environmentId);
  const { data, run, error } = useNewProject(environmentId);
  const [castingId, keepCasting] = useCastingProject(environmentId, clientId);
  const { session } = useStudio(environmentId, { campaignId: castingId || "none" });
  const [chosen, choose] = useState<string>();
  // Every try stays, because the first face is often the one people come back to.
  const [steps, setSteps] = useState<ReadonlyArray<Step>>([]);
  const step = steps.at(-1);
  const [reviewing, review] = useState(false);
  const [busy, wait] = useState(false);
  const accounts = data?.connections ?? [];
  const models = (data?.imageModels ?? []).filter((m) => !m.requiresStartFrame);
  const model = models.find((m) => creativeKey(m) === chosen) ?? models[0];
  const casting = session?.campaign;
  const mine = <A extends { nodeId: string }>(items: ReadonlyArray<A> | undefined) =>
    step ? items?.findLast((item) => item.nodeId === step.nodeId) : undefined;
  const take = mine(casting?.takes);
  const job = mine(casting?.runs);
  const price = mine(casting?.reviews);
  const faces = steps.flatMap(({ nodeId }) =>
    (casting?.takes ?? [])
      .filter((item) => item.nodeId === nodeId)
      .flatMap((item) =>
        item.assetIds.flatMap((id) => {
          const asset = casting?.assets.find((a) => a.id === id);
          return asset && !asset.simulated
            ? [{ asset, model: item.snapshot?.modelName ?? "" }]
            : [];
        }),
      ),
  );
  const shown = faces.find(({ asset }) => asset.id === face)?.asset;
  const newest = faces.at(-1);
  const working = job && !["succeeded", "failed", "canceled"].includes(job.status) && !take;
  const make = async () => {
    if (!model || busy || !about.trim()) return;
    wait(true);
    const known = data?.campaigns.some((c) => c.id === castingId) ? castingId : null;
    const owner =
      clientId ??
      (
        await run({
          type: "client.save",
          name: gt`My brand`,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          currency: "USD",
        })
      )?.id;
    const campaignId =
      known ??
      (owner
        ? (await run({ type: "campaign.create", clientId: owner, name: gt`Casting`, brief: "" }))
            ?.id
        : null);
    if (!campaignId) return wait(false);
    keepCasting(campaignId);
    const shotId = randomUUID();
    const at = { shotId, nodeId: shotId + "-image" };
    const portrait = model.params
      .find((p) => p.id === "aspect")
      ?.choices.find((c) => c.value === "3:4" || c.value === "4:5");
    const saved = await run({
      type: "edit",
      campaignId,
      edits: [
        { type: "shot.add", shotId, name: about.trim().slice(0, 48) },
        { type: "node.model", ...at, modelId: model.id, connectionId: model.connectionId },
        {
          type: "node.update",
          ...at,
          patch: {
            prompt: portraitPrompt(about),
            params: { ...defaultParams(model), ...(portrait ? { aspect: portrait.value } : {}) },
          },
        },
        { type: "shot.update", shotId, patch: { outputNodeId: at.nodeId } },
      ],
    });
    if (saved) {
      setSteps((now) => [...now, at]);
      if (await run({ type: "run.review", campaignId, ...at })) review(true);
    }
    wait(false);
  };
  const picture = newest?.asset.id ?? null;
  const by = newest?.model ?? "";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The picture arrives from the provider, long after the click that asked for it.
  useEffect(() => {
    if (picture) picked({ assetId: picture, model: by });
  }, [picture, by, picked]);
  if (!data) return <Activity />;
  if (!model)
    return (
      <div className="grid justify-items-start gap-3 rounded-2xl border border-dashed p-5">
        <p>{gt`Connect an image account to draw someone new.`}</p>
        <Button variant="outline" onClick={() => connect("make")}>
          <UnplugIcon />
          {gt`Connect an account`}
        </Button>
      </div>
    );
  return (
    <div className="grid gap-3 sm:grid-cols-[11rem_minmax(0,1fr)]">
      <div className="grid aspect-[3/4] w-44 place-items-center overflow-hidden rounded-2xl border bg-muted/50 text-center text-xs text-muted-foreground">
        {working || busy ? (
          <Activity />
        ) : shown ? (
          <Frame environmentId={environmentId} asset={shown} thumbnail />
        ) : (
          <span className="px-4">{gt`They appear here`}</span>
        )}
      </div>
      <div className="grid content-start gap-3">
        <Textarea
          autoFocus
          className="min-h-24"
          maxLength={600}
          aria-label={gt`What they look like`}
          placeholder={gt`A woman in her thirties with short curly hair, a denim shirt and an easy smile`}
          value={about}
          onChange={(event) => describe(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-1">
          <CreativeModelPicker
            environmentId={environmentId}
            accounts={accounts}
            models={models}
            current={creativeKey(model)}
            trigger={<Button size="sm" variant="ghost" className="min-w-0" />}
            choose={(next) => choose(creativeKey(next))}
          >
            <BrandLogo brand={makerOf(modelLabel(model))} />
            <span className="max-w-36 truncate">{modelLabel(model)}</span>
            <ChevronDownIcon />
          </CreativeModelPicker>
          <span className="ms-auto">
            <Button
              variant={newest ? "outline" : "send"}
              size="sm-pill"
              disabled={busy || !!working || !about.trim()}
              onClick={() => void make()}
            >
              {busy ? <Activity /> : null}
              {newest ? gt`Draw another` : gt`Draw a face`}
            </Button>
          </span>
        </div>
        <p className="text-end text-xs text-muted-foreground">{gt`You see the price before anything is made.`}</p>
        {faces.length > 1 ? (
          <div className="flex gap-2 overflow-x-auto" role="group" aria-label={gt`Faces so far`}>
            {faces.map(({ asset, model: by }, index) => (
              <PictureButton
                key={asset.id}
                label={gt`Face ${{ number: index + 1 }}`}
                picked={asset.id === face}
                onClick={() => picked({ assetId: asset.id, model: by })}
                className="aspect-[3/4] w-14 shrink-0 rounded-lg opacity-100"
              >
                <Frame environmentId={environmentId} asset={asset} thumbnail />
              </PictureButton>
            ))}
          </div>
        ) : null}
        {session && job && !take ? <RunStatus session={session} item={job} /> : null}
        {error ? (
          <p role="alert" className="text-destructive-foreground">
            {error}
          </p>
        ) : null}
      </div>
      {reviewing && session && price ? (
        <RunReview session={session} review={price} close={() => review(false)} />
      ) : null}
    </div>
  );
}

/** Someone for a company's videos: a picture, a name and one honest answer about who they are. */
export function NewPerson({
  environmentId,
  clientId,
  ready: offered = true,
  added,
  close,
  details,
}: {
  environmentId: EnvironmentId;
  clientId: string | null;
  /** Offers the ready-made people too. */
  ready?: boolean;
  /** `drawn` is somebody new with one picture, whose other sides come next. */
  added: (id: string, drawn: boolean) => void;
  close: () => void;
  /** Opens the full profile instead, where a project is at hand to keep it. */
  details?: () => void;
}) {
  const gt = useGT();
  const { addPerson, run, error } = useNewProject(environmentId);
  const creatorPerson = useCreatorPerson();
  const midjourney = useMidjourney();
  const sheetAsks = useSheetAsks();
  const viewName = useViewNames();
  const [way, go] = useState<"ready" | "photo" | "draw">(offered ? "ready" : "draw");
  const [creator, setCreator] = useState<Creator | null>(null);
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [cuts, setCuts] = useState<ReadonlyArray<SheetCut>>([]);
  const [cutting, setCutting] = useState(false);
  const [drawn, setDrawn] = useState<{ assetId: string; model: string } | null>(null);
  const [name, setName] = useState("");
  const [about, describe] = useState("");
  const [who, answer] = useState<"actor" | "character" | null>(null);
  const [saving, wait] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const take = (pictures: ReadonlyArray<{ readonly file: File; readonly ask: string }>) => {
    const [first] = pictures;
    if (!first) return;
    for (const { url } of photo ? [photo, ...cuts] : cuts) URL.revokeObjectURL(url);
    setPhoto({ file: first.file, url: URL.createObjectURL(first.file) });
    setCuts([]);
    setCutting(true);
    void cutVisit(pictures, true)
      .then(({ cuts: found, whole }) => {
        // One picture on its own is the photo. Beside others it is one more side of them.
        const others = found.length + whole.length > 1 ? whole : [];
        setCuts([
          ...found,
          ...others.map((file, index) => ({
            file,
            url: URL.createObjectURL(file),
            role:
              index === 0 && !found.some(({ role }) => role === "Front") ? "Front" : "Reference",
          })),
        ]);
      })
      .finally(() => setCutting(false));
  };
  const choosePhoto = (files: ReadonlyArray<File>) => {
    const file = files.find((item) => item.type.startsWith("image/"));
    if (!file) return;
    // The answer was about the picture before this one.
    answer(null);
    take([{ file, ask: "" }]);
  };
  // The front makes the main picture. A full-length sheet has none, so its first view stands in.
  const main = cuts.find(({ role }) => role === "Front") ?? cuts[0];
  const drop = useFileDrop(choosePhoto);
  const picture =
    way === "ready"
      ? creator && creatorPicture(creator)
      : way === "photo"
        ? !cutting && (main?.file ?? photo?.file)
        : drawn?.assetId;
  const ready = !!picture && !!name.trim() && (way !== "photo" || who !== null);
  const save = async () => {
    if (!picture || !ready || saving) return;
    wait(true);
    const owner =
      clientId ??
      (
        await run({
          type: "client.save",
          name: gt`My brand`,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          currency: "USD",
        })
      )?.id;
    const person =
      way === "ready" && creator && owner
        ? await creatorPerson(creator, owner, name.trim()).catch(() => null)
        : owner && {
            clientId: owner,
            name: name.trim(),
            kind: way === "draw" ? ("character" as const) : (who ?? "actor"),
            description: about.trim(),
            picture,
            ...(way === "photo" && main
              ? { role: main.role, views: cuts.filter((cut) => cut !== main) }
              : {}),
            note:
              way === "draw"
                ? gt`Generated in Fieldwork with ${{ model: drawn?.model ?? "" }}. Not a real person.`
                : who === "character"
                  ? gt`Confirmed in Fieldwork: an AI character we may use.`
                  : gt`Confirmed in Fieldwork: this person agreed to appear in our videos, also ones made with AI.`,
          };
    const saved = person && (await addPerson(person));
    wait(false);
    if (saved && saved.id) added(saved.id, way === "draw");
  };
  const answers = [
    { id: "actor", name: gt`A real person who agreed`, hint: gt`Also to videos made with AI` },
    { id: "character", name: gt`An AI character`, hint: gt`That we may use` },
  ] as const;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !saving) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-2xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`New person`}</DialogTitle>
            <DialogDescription>{gt`Save them once and use them in every video.`}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-4 text-sm" inert={saving}>
              <ToggleGroup
                aria-label={gt`Start from`}
                value={[way]}
                onValueChange={([next]) => {
                  if (next === "ready" || next === "photo" || next === "draw") go(next);
                }}
              >
                {offered ? <ToggleGroupItem value="ready">{gt`Ready-made`}</ToggleGroupItem> : null}
                <ToggleGroupItem value="photo">{gt`A photo or sheet`}</ToggleGroupItem>
                <ToggleGroupItem value="draw">{gt`Create someone`}</ToggleGroupItem>
              </ToggleGroup>
              {way === "ready" ? (
                <div className="grid gap-2">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {CREATORS.map((item) => (
                      <div key={item.id} className="grid gap-1 text-center text-xs">
                        <PictureButton
                          label={item.name}
                          picked={item === creator}
                          onClick={() => {
                            if (!name.trim() || name === creator?.name) setName(item.name);
                            setCreator(item);
                          }}
                          className="aspect-[3/4] rounded-xl opacity-100"
                        >
                          <img
                            src={creatorPicture(item, item === creator ? "smiling" : "front")}
                            alt=""
                            className="size-full object-cover"
                          />
                        </PictureButton>
                        {gt`${{ name: item.name }}, ${{ age: item.age }}`}
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">{gt`AI people, not real ones. Each comes with nine views, close-ups included, and a real height.`}</p>
                </div>
              ) : way === "photo" ? (
                <div className="grid gap-4 sm:grid-cols-[11rem_minmax(0,1fr)]">
                  <button
                    type="button"
                    {...drop.handlers}
                    onClick={() => picker.current?.click()}
                    className={cn(
                      "grid aspect-[3/4] w-44 cursor-pointer place-items-center overflow-hidden rounded-2xl border border-dashed border-foreground/25 text-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      drop.over && "border-solid border-foreground bg-accent",
                      photo && "border-solid border-transparent",
                    )}
                  >
                    {photo && cutting ? (
                      <Activity />
                    ) : photo ? (
                      <img
                        src={main?.url ?? photo.url}
                        alt={gt`Chosen photo`}
                        className="size-full object-cover"
                      />
                    ) : (
                      <span className="grid justify-items-center gap-1.5 px-4">
                        <ImagePlusIcon className="size-5 text-muted-foreground" />
                        {gt`Drop a photo or a whole sheet`}
                        <span className="text-xs text-muted-foreground">{gt`A sheet is cut into its views`}</span>
                      </span>
                    )}
                  </button>
                  <input
                    ref={picker}
                    type="file"
                    hidden
                    accept="image/png,image/jpeg,image/webp"
                    aria-label={gt`Photo of them`}
                    onChange={(event) => {
                      choosePhoto([...(event.target.files ?? [])]);
                      event.target.value = "";
                    }}
                  />
                  <div className="grid content-center gap-2">
                    <span id="who-they-are" className="font-medium">{gt`Who is this?`}</span>
                    <RadioGroup
                      aria-labelledby="who-they-are"
                      value={who ?? ""}
                      onValueChange={(next) => {
                        if (next === "actor" || next === "character") answer(next);
                      }}
                    >
                      {answers.map((item) => (
                        <label key={item.id} className="flex cursor-pointer items-start gap-2.5">
                          <span className="mt-0.5 flex">
                            <Radio value={item.id} />
                          </span>
                          <span className="grid">
                            {item.name}
                            <span className="text-xs text-muted-foreground">{item.hint}</span>
                          </span>
                        </label>
                      ))}
                    </RadioGroup>
                  </div>
                  {cuts.length > 0 ? (
                    <div className="grid gap-1.5 sm:col-span-2">
                      <span className="text-xs text-muted-foreground">
                        {gt`${{ count: cuts.length }} views found. All of them are saved.`}
                      </span>
                      <div className="grid grid-cols-5 gap-2">
                        {cuts.map((cut) => (
                          <figure
                            key={cut.url}
                            className="grid content-start gap-1 text-center text-xs"
                          >
                            <img
                              src={cut.url}
                              alt=""
                              className="aspect-[3/4] rounded-lg object-cover"
                            />
                            <figcaption>{viewName(cut.role)}</figcaption>
                          </figure>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="grid gap-3">
                  <p className="text-xs text-muted-foreground">
                    {gt`Describe them and choose a face. You can draw more views after saving.`}
                  </p>
                  <Portrait
                    environmentId={environmentId}
                    clientId={clientId}
                    about={about}
                    describe={describe}
                    chosen={drawn?.assetId ?? null}
                    picked={setDrawn}
                  />
                  <span className="justify-self-end">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={!about.trim()}
                      onClick={() => {
                        const arrived = (pictures: Parameters<typeof take>[0]) => {
                          answer("character");
                          go("photo");
                          take(pictures);
                        };
                        void midjourney({
                          asks: sheetAsks({ kind: "character", description: about }),
                          take: arrived,
                        });
                        // A browser tab hands nothing back, so the place to drop it is next.
                        if (!window.desktopBridge?.midjourney) {
                          answer("character");
                          go("photo");
                        }
                      }}
                    >
                      <BrandLogo brand="midjourney" />
                      {gt`Draw them in Midjourney instead`}
                    </Button>
                  </span>
                </div>
              )}
              <label className="grid gap-1.5 font-medium">
                {gt`Name`}
                <Input
                  required
                  maxLength={60}
                  placeholder={gt`What you call them`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              {error ? (
                <p role="alert" className="text-destructive-foreground">
                  {error}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            {details && !photo && !drawn && !name.trim() && !about.trim() ? (
              <span className="me-auto">
                <Button type="button" variant="ghost-muted" onClick={details}>
                  {gt`Full profile`}
                </Button>
              </span>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              disabled={saving}
              onClick={close}
            >{gt`Cancel`}</Button>
            <Button type="submit" variant="send" disabled={!ready || saving}>
              {saving ? <Activity /> : null}
              {gt`Save person`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
