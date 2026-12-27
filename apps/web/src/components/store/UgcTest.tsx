import type { StudioShop, StudioShopItem, StudioShopProduct } from "@t3tools/contracts";
import { defaultParams, paramProblem } from "@t3tools/shared/studio/models";
import { sizedImage } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import { ArrowRightIcon, ChevronDownIcon, PlusIcon, UnplugIcon, UserRoundIcon } from "lucide-react";
import { useState } from "react";
import { cn, randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BrandLogo, makerOf } from "../studio/BrandLogo";
import { useConnect } from "../studio/creativeAccounts";
import { modelLabel } from "../studio/creativeLabels";
import { CreativeModelPicker, creativeKey } from "../studio/CreativeModelPicker";
import { GenerationOptions, GenerationPrice } from "../studio/GenerationOptions";
import {
  CREATORS,
  creatorPicture,
  readyMade,
  useCreatorPerson,
  type Creator,
} from "../studio/creators";
import { NewPerson } from "../studio/NewPerson";
import type { useNewProject } from "../studio/newProject";
import { useOpenProject } from "../studio/openStudio";
import { Activity } from "../studio/StudioLoading";
import { Frame } from "../studio/StudioMedia";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { useWriterModel } from "../studio/WriterModel";
import { useShopPhotos } from "./useShopPhotos";

type Product = StudioShopItem & Partial<Pick<StudioShopProduct, "description" | "points">>;

/** Openings that promise only what a picture and the product page can back up. */
function useOpenings({ title, points }: Product) {
  const gt = useGT();
  const [detail] = points ?? [];
  return [
    { id: "show", name: gt`Show it working`, line: gt`This is the ${{ title }}. Watch this.` },
    {
      id: "question",
      name: gt`Answer the question`,
      line: gt`So what do you actually get with the ${{ title }}?`,
    },
    {
      id: "detail",
      name: gt`Lead with a detail`,
      line: detail
        ? gt`Look at this part first. ${{ detail: detail.replace(/[.!]+$/u, "") }}.`
        : gt`Look at this part of the ${{ title }} first.`,
    },
    { id: "unbox", name: gt`Open the box`, line: gt`Let’s open the ${{ title }} together.` },
  ];
}

/** One product, several openings, everything else the same, so the results say which one works. */
export function UgcTest({
  projects,
  shop,
  product,
  landingUrl,
  close,
}: {
  projects: ReturnType<typeof useNewProject>;
  shop: StudioShop;
  product: Product;
  landingUrl: string | null;
  close: () => void;
}) {
  const gt = useGT();
  const { environmentId, data, preferred, run, upload, opening } = projects;
  const connect = useConnect(environmentId);
  const open = useOpenProject(environmentId);
  const photos = useShopPhotos(environmentId);
  const writes = useWriterModel(environmentId);
  const compose = useAtomCommand(serverEnvironment.studioWrite, {
    label: "studio write",
    reportFailure: false,
  });
  const [photo, choosePhoto] = useState(product.images[0]?.url ?? "");
  const presets = useOpenings(product);
  const [openings, write] = useState(() =>
    presets.map((preset, index) => ({ ...preset, on: index < 3 })),
  );
  const [chosen, choose] = useState<string>();
  const [settings, set] = useState<Record<string, ReturnType<typeof defaultParams>>>({});
  const [problem, report] = useState("");
  const [busy, wait] = useState(false);
  const accounts = data?.connections ?? [];
  const connected = new Set(accounts.filter((a) => a.status === "connected").map((a) => a.id));
  const models = (data?.videoModels ?? []).filter(
    (m) => connected.has(m.connectionId) && (m.maxReferences > 0 || m.startFrame),
  );
  const model =
    models.find((m) => creativeKey(m) === chosen) ??
    models.find((m) => m === preferred?.model) ??
    models.find((m) => m.maxReferences > 0 && !m.requiresStartFrame) ??
    models[0];
  const vertical = model?.params
    .find((p) => p.id === "aspect")
    ?.choices.find((c) => c.value === "9:16");
  const saved = model && settings[creativeKey(model)];
  const params = model
    ? (saved ?? {
        ...defaultParams(model),
        ...(preferred?.model === model && !paramProblem(model, preferred.params)
          ? preferred.params
          : {}),
        ...(vertical ? { aspect: vertical.value } : {}),
      })
    : {};
  const { data: found, refresh } = useEnvironmentQuery(
    serverEnvironment.studioFreshLook({
      environmentId,
      input: { type: "client.cast", clientId: shop.clientId },
    }),
  );
  const cast = found?.cast;
  const [casting, setCasting] = useState(false);
  const people = (cast?.characters ?? []).flatMap((item) => {
    // A step only takes someone whose picture was approved, so nobody else is offered.
    const approved = item.references.filter((r) => r.approval === "approved");
    const shown = approved.find((r) => r.assetId === item.primaryAssetId) ?? approved[0];
    const asset = cast?.assets.find((a) => a.id === shown?.assetId);
    return asset && (item.kind === "character" || item.kind === "actor") ? [{ item, asset }] : [];
  });
  const [who, star] = useState("");
  const creatorPerson = useCreatorPerson();
  const [arriving, setArriving] = useState<string | null>(null);
  const waiting = CREATORS.filter(
    (creator) => !people.some(({ item }) => readyMade(item) === creator),
  );
  /** Saves a ready-made person for the company, as the UGC tab does. */
  const bring = async (creator: Creator) => {
    if (arriving) return;
    setArriving(creator.id);
    const person = await creatorPerson(creator, shop.clientId).catch(() => null);
    const id = person && (await projects.addPerson(person))?.id;
    if (id) {
      star(id);
      refresh();
    }
    setArriving(null);
  };
  const takesPerson =
    !!model && !model.requiresStartFrame && model.maxReferences >= (photo ? 2 : 1);
  const person = takesPerson ? people.find(({ item }) => item.id === who)?.item : undefined;
  const lines = openings.filter((item) => item.on && item.line.trim());
  const clip = params.mode === "video_edit" || params.mode === "video_extend";
  const working = busy || opening;
  /** The product as the company keeps it, so every later video has the same one at the same size. */
  const saveProduct = async (campaignId: string, files: ReadonlyArray<File>) => {
    const name = product.title.slice(0, 80).trim();
    const known = cast?.characters.find((item) => item.kind === "product" && item.name === name);
    if (known) return known.id;
    const ids: string[] = [];
    for (const file of files) {
      const id = (await upload(campaignId, file))?.id;
      if (!id) return null;
      if (!ids.includes(id)) ids.push(id);
    }
    if (ids.length === 0) return null;
    const saved = await run({
      type: "character.save",
      campaignId,
      name,
      kind: "product",
      description: "",
      references: ids.map((assetId, index) => ({
        assetId,
        role: index === 0 ? "Front" : "Reference",
        approval: "approved",
      })),
      primaryAssetId: ids[0] ?? null,
      rights: { status: "unknown", note: "", expiresAt: null },
    });
    return saved?.id ?? null;
  };
  /** `versions` sets the openings up for approval. Without them it is an open table to work at. */
  const make = async (versions: boolean) => {
    if (working || !model || (versions && !lines.length)) return;
    report("");
    wait(true);
    const keeps = !model.requiresStartFrame && model.maxReferences > 0;
    const sides = [photo, ...product.images.map(({ url }) => url).filter((url) => url !== photo)];
    const files = photo ? await photos(shop.id, keeps ? sides.slice(0, 5) : [photo]) : [];
    if (typeof files === "string") {
      wait(false);
      return report(files);
    }
    projects.chooseCompany(shop.clientId);
    const facts = [product.description?.slice(0, 600), ...(product.points ?? []).slice(0, 5)]
      .filter(Boolean)
      .join("\n");
    // What a model gets when nothing can write something better.
    const plain = [
      (person
        ? gt`${{ name: person.name }}, the person in the reference, is at home and shows ${{ title: product.title }}.`
        : gt`Someone at home shows ${{ title: product.title }}.`) +
        " " +
        gt`They speak to the camera first, then use it in one continuous take, held at arm’s length. Natural light, a real room, small handheld movement. The product looks exactly like the picture.`,
      facts && gt`Say only what these facts support:` + "\n" + facts,
    ]
      .filter(Boolean)
      .join("\n\n");
    await projects.start(
      {
        name: gt`${{ title: product.title.slice(0, 48) }} · UGC test`,
        brief: versions ? plain : "",
        goal: "purchases",
        kind: "video",
        brandId: shop.clientId,
        brandName: "",
        files: keeps ? [] : files,
        model,
        params,
        frame: model.requiresStartFrame === true || model.maxReferences === 0,
        ...(landingUrl ? { landingUrl } : {}),
      },
      async (campaignId, at) => {
        if (!at) return open(campaignId);
        if (keeps) {
          const productId = await saveProduct(campaignId, files);
          const inputs = [person?.id, productId].flatMap((characterId) =>
            characterId ? [{ type: "character" as const, characterId }] : [],
          );
          if (
            inputs.length > 0 &&
            !(await run({
              type: "edit",
              campaignId,
              edits: [{ type: "node.input", ...at, port: "references", inputs }],
            }))
          )
            return open(campaignId, { view: "ugc" });
        }
        if (!versions) return open(campaignId, { view: "ugc", refId: at.shotId, write: "prompt" });
        const written = await compose({
          environmentId,
          input: { campaignId, ...at, idea: facts, ...writes.input },
        });
        if (written._tag === "Success")
          await run({
            type: "edit",
            campaignId,
            edits: [{ type: "node.update", ...at, patch: { prompt: written.value.text } }],
          });
        const roundId = randomUUID();
        const round = await run({
          type: "edit",
          campaignId,
          edits: [
            {
              type: "round.add",
              roundId,
              ...at,
              variable: "line",
              name: gt`Openings`,
              versions: lines.map(({ line }) => ({
                nodeId: randomUUID(),
                value: line.trim(),
                model: { connectionId: model.connectionId, modelId: model.id, params },
              })),
            },
          ],
        });
        if (!round) return open(campaignId);
        await run({ type: "round.quote", campaignId, roundId });
        open(campaignId, { view: "ugc", refId: roundId });
      },
    );
    wait(false);
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !working) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Make UGC for ${{ title: product.title }}`}</DialogTitle>
          <DialogDescription>
            {gt`The same video with different openings, so your results show which one sells.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-5 text-sm" inert={working}>
            {product.images.length ? (
              <div
                className="flex gap-2 overflow-x-auto"
                role="group"
                aria-label={gt`Product photo`}
              >
                {product.images.slice(0, 8).map((image, index) => (
                  <button
                    key={image.url}
                    type="button"
                    aria-pressed={photo === image.url}
                    aria-label={gt`Picture ${{ number: index + 1 }}`}
                    onClick={() => choosePhoto(image.url)}
                    className="size-16 shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-transparent opacity-65 outline-none focus-visible:ring-2 focus-visible:ring-inset aria-pressed:border-foreground aria-pressed:opacity-100"
                  >
                    <img
                      src={sizedImage(image.url, 160)}
                      alt={image.alt}
                      className="size-full object-cover"
                    />
                  </button>
                ))}
              </div>
            ) : null}
            {cast ? (
              <div className="grid gap-1.5">
                <div
                  className="flex gap-3 overflow-x-auto"
                  role="group"
                  aria-label={gt`Who is in it`}
                >
                  {[null, ...people].map((entry) => (
                    <button
                      key={entry?.item.id ?? ""}
                      type="button"
                      aria-pressed={(person?.id ?? "") === (entry?.item.id ?? "")}
                      disabled={entry !== null && !takesPerson}
                      onClick={() => star(entry?.item.id ?? "")}
                      className="group grid w-14 shrink-0 cursor-pointer justify-items-center gap-1 outline-none disabled:cursor-default disabled:opacity-40"
                    >
                      <span className="grid size-12 place-items-center overflow-hidden rounded-full border-2 border-transparent bg-muted opacity-65 group-focus-visible:ring-2 group-focus-visible:ring-inset group-aria-pressed:border-foreground group-aria-pressed:opacity-100">
                        {entry ? (
                          <Frame environmentId={environmentId} asset={entry.asset} thumbnail />
                        ) : (
                          <UserRoundIcon className="size-5" />
                        )}
                      </span>
                      <span className="w-full truncate text-center text-xs" dir="auto">
                        {entry ? entry.item.name : gt`Anyone`}
                      </span>
                    </button>
                  ))}
                  {waiting.map((creator) => (
                    <button
                      key={creator.id}
                      type="button"
                      aria-pressed={false}
                      disabled={arriving !== null || !takesPerson}
                      onClick={() => void bring(creator)}
                      className="group grid w-14 shrink-0 cursor-pointer justify-items-center gap-1 outline-none disabled:cursor-default disabled:opacity-40"
                    >
                      <span className="grid size-12 place-items-center overflow-hidden rounded-full bg-muted opacity-65 group-hover:opacity-100 group-focus-visible:ring-2 group-focus-visible:ring-inset">
                        {arriving === creator.id ? (
                          <Activity />
                        ) : (
                          <img
                            src={creatorPicture(creator)}
                            alt=""
                            className="size-full object-cover object-top"
                          />
                        )}
                      </span>
                      <span className="w-full truncate text-center text-xs">{creator.name}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={!!model && !takesPerson}
                    onClick={() => setCasting(true)}
                    className="group grid w-14 shrink-0 cursor-pointer justify-items-center gap-1 outline-none disabled:cursor-default disabled:opacity-40"
                  >
                    <span className="grid size-12 place-items-center rounded-full border border-dashed border-foreground/30 text-muted-foreground group-hover:bg-accent group-focus-visible:ring-2 group-focus-visible:ring-inset">
                      <PlusIcon className="size-5" />
                    </span>
                    <span className="w-full truncate text-center text-xs">{gt`New`}</span>
                  </button>
                </div>
                {takesPerson || !model ? null : (
                  <p className="text-xs text-muted-foreground">{gt`This model can’t take a person and a product picture together. Choose another to use your cast.`}</p>
                )}
              </div>
            ) : null}
            <ul className="grid gap-1" aria-label={gt`Openings`}>
              {openings.map((item) => {
                const change = (patch: Partial<typeof item>) =>
                  write(openings.map((o) => (o === item ? { ...o, ...patch } : o)));
                return (
                  <li
                    key={item.id}
                    className="flex items-start gap-3 rounded-xl p-2 hover:bg-muted/50"
                  >
                    <span className="mt-0.5">
                      <Checkbox
                        aria-label={item.name}
                        checked={item.on}
                        onCheckedChange={(on) => change({ on })}
                      />
                    </span>
                    <span className={cn("grid min-w-0 flex-1 gap-0.5", !item.on && "opacity-55")}>
                      <span className="text-xs text-muted-foreground">{item.name}</span>
                      <span className="-mx-2.75">
                        <Input
                          unstyled
                          aria-label={gt`First line for ${{ name: item.name }}`}
                          value={item.line}
                          maxLength={240}
                          onChange={(e) => change({ line: e.target.value, on: true })}
                        />
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
            {landingUrl ? (
              <p className="truncate text-xs text-muted-foreground" dir="auto">
                {gt`Leads to ${{ url: landingUrl.replace(/^https?:\/\//u, "") }}`}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">{gt`This product has no live page yet. You can make the videos now and add the link before posting.`}</p>
            )}
            {problem || projects.error ? (
              <p role="alert" className="text-destructive-foreground">
                {problem || projects.error}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-1 border-t pt-3">
              {model ? (
                <>
                  <CreativeModelPicker
                    environmentId={environmentId}
                    accounts={accounts}
                    models={models}
                    current={creativeKey(model)}
                    trigger={<Button size="sm" variant="ghost" className="min-w-0" />}
                    choose={(m) => choose(creativeKey(m))}
                  >
                    <BrandLogo brand={makerOf(modelLabel(model))} />
                    <span className="max-w-36 truncate">{modelLabel(model)}</span>
                    <ChevronDownIcon />
                  </CreativeModelPicker>
                  <GenerationOptions
                    model={model}
                    params={params}
                    save={(next) => set({ ...settings, [creativeKey(model)]: next })}
                  />
                  <span className="ms-auto flex items-center gap-1">
                    <Button
                      size="sm-pill"
                      variant="ghost"
                      disabled={working || clip}
                      onClick={() => void make(false)}
                    >
                      {gt`Open in Studio`}
                    </Button>
                    <Button
                      variant="send"
                      size="sm-pill"
                      disabled={working || !lines.length || clip}
                      onClick={() => void make(true)}
                    >
                      {working ? <Activity /> : null}
                      {lines.length === 1
                        ? gt`Set up 1 video`
                        : gt`Set up ${{ count: lines.length }} videos`}
                      <ArrowRightIcon />
                    </Button>
                  </span>
                </>
              ) : (
                <>
                  <span className="me-auto text-muted-foreground">{gt`Connect a video account to generate these.`}</span>
                  <Button size="sm" variant="outline" onClick={() => connect("make")}>
                    <UnplugIcon />
                    {gt`Connect a provider`}
                  </Button>
                </>
              )}
            </div>
            <div className="-mt-2 grid gap-1">
              {model && !clip ? (
                <GenerationPrice
                  compact
                  environmentId={environmentId}
                  model={model}
                  params={params}
                  account={accounts.find((a) => a.id === model.connectionId)}
                  count={Math.max(1, lines.length)}
                  references={photo !== ""}
                />
              ) : null}
              <p className="pe-2 text-end text-xs text-muted-foreground">
                {gt`You approve the cost in Studio before anything generates.`}
              </p>
            </div>
          </div>
        </DialogPanel>
      </DialogPopup>
      {casting ? (
        <NewPerson
          environmentId={environmentId}
          clientId={shop.clientId}
          ready={false}
          close={() => setCasting(false)}
          added={(id) => {
            star(id);
            refresh();
            setCasting(false);
          }}
        />
      ) : null}
    </Dialog>
  );
}
