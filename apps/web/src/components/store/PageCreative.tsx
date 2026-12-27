import type {
  EnvironmentId,
  StudioAsset,
  StudioCampaignView,
  StudioShop,
  StudioSite,
  StudioSitePage,
} from "@t3tools/contracts";
import {
  pageDocument,
  siteFiles,
  slugOf,
  themeFiles,
  sizedImage,
} from "@t3tools/shared/studio/storefront";
import { unclearedFiles } from "@t3tools/shared/studio/rights";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowUpRightIcon, ImageIcon, ClapperboardIcon } from "lucide-react";
import { useState } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { Choice } from "../studio/Choice";
import { addToComposer, composerKey, drafts } from "../studio/composerDrafts";
import type { useNewProject } from "../studio/newProject";
import { Frame } from "../studio/StudioMedia";
import { Activity } from "../studio/StudioLoading";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogDescription,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { ClearRights } from "../studio/PostVideo";
import { StoreConnect } from "./StoreConnect";
import { UgcTest } from "./UgcTest";
import { downloadFiles } from "./siteDownload";
import { pageUrl } from "./useLaunches";
import { useShopPhotos } from "./useShopPhotos";

type Context = {
  projects: ReturnType<typeof useNewProject>;
  site: StudioSite;
  page: StudioSitePage;
  shop: StudioShop | null;
};
export function PageCreative(props: Context) {
  const gt = useGT();
  const [open, show] = useState(false);
  const [mode, setMode] = useState("make");
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => show(true)}>
        <ImageIcon />
        {gt`Studio`}
      </Button>
      <Dialog open={open} onOpenChange={show}>
        <DialogPopup data-studio-paper="" className={mode === "make" ? "max-w-lg" : "max-w-4xl"}>
          <DialogHeader>
            <DialogTitle>{props.page.title}</DialogTitle>
            <DialogDescription className="sr-only">{gt`Create campaign media or try a project image on your page.`}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid min-w-0 gap-4 text-sm">
              <ToggleGroup
                value={[mode]}
                onValueChange={([v]) => {
                  if (v) setMode(String(v));
                }}
              >
                <Toggle value="make">{gt`Make creative`}</Toggle>
                <Toggle value="try">{gt`Try Studio artwork`}</Toggle>
              </ToggleGroup>
              {open ? (
                mode === "make" ? (
                  <MakeCreative {...props} />
                ) : (
                  <TryArtwork {...props} />
                )
              ) : null}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

function MakeCreative({ projects, site, page, shop }: Context) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId } = projects;
  const read = useShopPhotos(environmentId);
  const [testing, test] = useState(false);
  const photos = page.product?.images ?? [];
  const [selected, pick] = useState(photos[0]?.url ?? "");
  const [problem, report] = useState("");
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState(
    shop ? ((page.remote?.live ? pageUrl(shop, page.handle) : page.product?.url) ?? "") : "",
  );
  const target = URL.parse(destination.trim());
  const valid =
    !destination.trim() ||
    !!(
      target &&
      target.protocol === "https:" &&
      !target.username &&
      !target.password &&
      shop &&
      [
        shop.domain,
        URL.parse(shop.url)?.hostname,
        URL.parse(page.product?.url ?? "")?.hostname,
      ].includes(target.hostname)
    );
  const copy = [
    page.title,
    page.product?.title,
    page.description,
    ...page.sections.flatMap((s) => (s.kind === "html" ? [] : [s.title, s.text])),
  ];
  const [brief, write] = useState([...new Set(copy.filter(Boolean))].join("\n").slice(0, 900));
  const prior = drafts.get(composerKey(environmentId, site.clientId));
  const make = async (mode: "image" | "video") => {
    if (busy || !valid) return;
    report("");
    const files: File[] = [];
    if (selected && shop) {
      if ((prior?.files.length ?? 0) >= 8)
        return report(
          gt`Your Studio draft already has eight files. Deselect the picture to continue.`,
        );
      setBusy(true);
      const loaded = await read(shop.id, [selected]);
      setBusy(false);
      if (typeof loaded === "string") return report(loaded);
      files.push(...loaded);
    }
    projects.chooseCompany(site.clientId);
    addToComposer(environmentId, site.clientId, {
      mode,
      files,
      text: brief.trim(),
      product: target ? { title: page.title, url: target.href } : undefined,
    });
    void navigate({ to: "/studio" });
  };
  return (
    <>
      {shop && photos.length ? (
        <div className="flex gap-2 overflow-x-auto py-1">
          {photos.map((image, index) => (
            <button
              key={image.url}
              type="button"
              aria-label={gt`Reference ${{ number: index + 1 }}`}
              aria-pressed={selected === image.url}
              onClick={() => pick(selected === image.url ? "" : image.url)}
              className="size-20 shrink-0 overflow-hidden rounded-xl border-2 border-transparent opacity-70 aria-pressed:border-foreground aria-pressed:opacity-100"
            >
              <img
                className="size-full object-cover"
                src={sizedImage(image.url, 200)}
                alt={image.alt}
              />
            </button>
          ))}
        </div>
      ) : null}
      <label className="grid gap-1.5">
        {gt`Creative brief`}
        <textarea
          className="min-h-28 resize-y rounded-xl border bg-muted/40 p-3 leading-relaxed"
          value={brief}
          onChange={(e) => write(e.target.value)}
        />
      </label>
      {shop ? (
        <label className="grid gap-1.5">
          {gt`Live destination`}
          <Input
            type="url"
            placeholder={gt`Optional store URL`}
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
          />
          <span className="text-xs text-muted-foreground">
            {valid
              ? target
                ? gt`Linked projects appear in Store → Launches.`
                : gt`Leave blank while the page is a draft.`
              : gt`Enter an HTTPS link on this store.`}
          </span>
        </label>
      ) : null}
      {prior?.text || prior?.files.length ? (
        <p className="text-xs text-muted-foreground">{gt`Adds to your current Studio draft and replaces its destination.`}</p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-destructive-foreground">
          {problem}
        </p>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {busy ? <Activity /> : null}
        {shop && page.product ? (
          <Button variant="outline" disabled={busy || !valid} onClick={() => test(true)}>
            {gt`Make UGC`}
          </Button>
        ) : null}
        <Button variant="outline" disabled={busy || !valid} onClick={() => void make("image")}>
          <ImageIcon />
          {gt`Make an image`}
        </Button>
        <Button disabled={busy || !valid} onClick={() => void make("video")}>
          <ClapperboardIcon />
          {gt`Make a video`}
        </Button>
      </div>
      {testing && shop && page.product ? (
        <UgcTest
          projects={projects}
          shop={shop}
          product={{ ...page.product, description: page.description }}
          landingUrl={target?.href ?? null}
          close={() => test(false)}
        />
      ) : null}
    </>
  );
}

function TryArtwork(props: Context) {
  const gt = useGT();
  const { site, page, projects } = props;
  const available = (projects.data?.campaigns ?? []).filter((c) => c.clientId === site.clientId);
  const [chosen, choose] = useState("");
  const campaign = available.find((c) => c.id === chosen) ?? available[0];
  const sections = page.sections.filter((s) =>
    ["product", "hero", "story", "gallery"].includes(s.kind),
  );
  const [target, change] = useState("");
  const section = sections.find((s) => s.id === target) ?? sections[0];
  if (!section)
    return <p>{gt`Add a hero, product, story or gallery section to try artwork here.`}</p>;
  if (!campaign) return <p>{gt`Use Make creative to start a Studio project for this brand.`}</p>;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Choice
          label={gt`Project`}
          value={campaign.id}
          options={available.map((c) => ({ id: c.id, name: c.name }))}
          onChange={choose}
        />
        <Choice
          label={gt`Section`}
          value={section.id}
          options={sections.map((s) => ({ id: s.id, name: s.title || s.kind }))}
          onChange={change}
        />
      </div>
      <ProjectImages
        key={campaign.id + section.id}
        {...props}
        campaignId={campaign.id}
        sectionId={section.id}
      />
    </>
  );
}

function ProjectImages({
  projects,
  site,
  page,
  shop,
  campaignId,
  sectionId,
}: Context & { campaignId: string; sectionId: string }) {
  const gt = useGT();
  const { environmentId } = projects;
  const { data, error } = useEnvironmentQuery(
    serverEnvironment.studioCampaign({ environmentId, input: { campaignId } }),
  );
  const [chosen, select] = useState("");
  const images =
    data?.assets.filter(
      (a) =>
        a.clientId === site.clientId &&
        a.kind === "image" &&
        !a.simulated &&
        /^image\/(png|jpeg|webp|gif)$/u.test(a.mimeType),
    ) ?? [];
  const selected = images.find((a) => a.id === chosen) ?? images[0];
  if (!data) return error ? <p role="alert">{error}</p> : <Activity />;
  if (!selected) return <p>{gt`Choose another project or make an image in Studio first.`}</p>;
  return (
    <>
      <div className="flex gap-2 overflow-x-auto">
        {images.map((asset) => (
          <button
            key={asset.id}
            type="button"
            aria-label={asset.name}
            aria-pressed={asset === selected}
            className="size-16 shrink-0 overflow-hidden rounded-lg border-2 border-transparent opacity-60 aria-pressed:border-foreground aria-pressed:opacity-100"
            onClick={() => select(asset.id)}
          >
            <Frame environmentId={environmentId} asset={asset} thumbnail />
          </button>
        ))}
      </div>
      <ArtPreview
        key={selected.id}
        environmentId={environmentId}
        asset={selected}
        site={site}
        page={page}
        shop={shop}
        projects={projects}
        campaign={data}
        sectionId={sectionId}
      />
    </>
  );
}

/** The picture is only in this preview until someone downloads the site or puts it on the page. */
function ArtPreview({
  environmentId,
  asset,
  site,
  page,
  shop,
  sectionId,
  projects,
  campaign,
}: Context & {
  environmentId: EnvironmentId;
  campaign: StudioCampaignView;
  asset: StudioAsset;
  sectionId: string;
}) {
  const gt = useGT();
  const state = useAssetUrlState(environmentId, { _tag: "studio-media", assetId: asset.id });
  const [problem, report] = useState("");
  const [busy, wait] = useState(false);
  const filename = "studio-" + asset.sha256.slice(0, 12) + "." + asset.mimeType.slice(6);
  const marker = "./assets/" + filename;
  const draft = {
    ...page,
    sections: page.sections.map((s) =>
      s.id === sectionId
        ? { ...s, images: [{ url: marker, alt: page.title }, ...s.images.slice(1)] }
        : s,
    ),
  };
  const copy = { ...site, pages: site.pages.map((p) => (p.id === page.id ? draft : p)) };
  const download = async (theme: boolean) => {
    if (state._tag !== "Success") return;
    wait(true);
    report("");
    try {
      const response = await fetch(state.url);
      if (!response.ok) throw new Error();
      const files = theme ? themeFiles(copy) : siteFiles(copy, shop?.url ?? null);
      if (!Object.values(files).some((text) => text.includes(marker)))
        return report(gt`This layout does not use the selected image.`);
      const output = theme
        ? Object.fromEntries(
            Object.entries(files).map(([path, html]) => [
              path,
              html.replaceAll(marker, "{{ '" + filename + "' | asset_url }}"),
            ]),
          )
        : files;
      await downloadFiles(slugOf(site.name) + (theme ? "-theme" : "-site"), output, {
        name: "assets/" + filename,
        bytes: await response.arrayBuffer(),
      });
    } catch {
      report(gt`Could not download the site with this image.`);
    } finally {
      wait(false);
    }
  };
  const [step, go] = useState<"look" | "rights" | "access" | "done">("look");
  const [now] = useState(() => Date.now());
  const uncleared = unclearedFiles(asset, campaign.assets, now);
  const place = async () => {
    if (!shop) return;
    if (uncleared.length) return go("rights");
    if (!shop.scopes.includes("write_files")) return go("access");
    wait(true);
    const placed = await projects.run({
      type: "site.image",
      siteId: site.id,
      pageId: page.id,
      sectionId,
      sourceCampaignId: campaign.id,
      assetId: asset.id,
      alt: page.title,
    });
    wait(false);
    if (placed) go("done");
  };
  if (step === "rights" && uncleared.length)
    return (
      <ClearRights
        session={{ campaign, run: projects.run, busy, environmentId }}
        files={uncleared}
        cancel={() => go("look")}
      />
    );
  if (step === "access" && shop && !shop.scopes.includes("write_files"))
    return (
      <StoreConnect
        projects={projects}
        clientId={site.clientId}
        shop={shop}
        want="files"
        close={() => go("look")}
      />
    );
  if (state._tag !== "Success")
    return state._tag === "Failure" ? <span>{gt`Preview unavailable`}</span> : <Activity />;
  return (
    <>
      <iframe
        className="h-[38vh] w-full rounded-lg border bg-white"
        title={gt`Artwork preview`}
        sandbox=""
        srcDoc={pageDocument(copy, draft, { type: "preview" }).replaceAll(marker, () =>
          state.url.replaceAll("&", "&amp;").replaceAll('"', "&quot;"),
        )}
      />
      <p className="text-xs text-muted-foreground" role={step === "done" ? "status" : undefined}>
        {step === "done"
          ? gt`The picture is on your draft page. Send the page to Shopify when you’re ready for customers to see it.`
          : gt`Only a preview. Customers see nothing new until you send the page.`}
      </p>
      {problem || projects.error ? <p role="alert">{problem || projects.error}</p> : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {busy ? <Activity /> : null}
        {page.kind === "home" || page.product ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void download(true)}
          >{gt`Download theme`}</Button>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={() => void download(false)}>
          {gt`Download web pages`}
          <ArrowUpRightIcon />
        </Button>
        {shop ? (
          <Button
            variant="send"
            disabled={busy || step === "done"}
            onClick={() => void place()}
          >{gt`Use on page`}</Button>
        ) : null}
      </div>
    </>
  );
}
