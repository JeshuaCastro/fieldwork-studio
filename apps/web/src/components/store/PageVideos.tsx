import type {
  EnvironmentId,
  StudioAsset,
  StudioCampaignView,
  StudioShop,
  StudioSitePage,
} from "@t3tools/contracts";
import { unclearedFiles } from "@t3tools/shared/studio/rights";
import { useGT } from "gt-react";
import { PlusIcon, StoreIcon } from "lucide-react";
import { useState } from "react";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentQuery } from "../../state/query";
import { Choice } from "../studio/Choice";
import { useNewProject } from "../studio/newProject";
import { ClearRights } from "../studio/PostVideo";
import { Activity } from "../studio/StudioLoading";
import { Frame, PictureButton } from "../studio/StudioMedia";
import type { Session } from "../studio/useStudio";
import { Button, type ButtonVariant } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Radio, RadioGroup } from "../ui/radio-group";
import { useOpenStore } from "./openStore";
import { StoreConnect } from "./StoreConnect";

type Projects = ReturnType<typeof useNewProject>;

const fits = (asset: StudioAsset) =>
  asset.kind === "video" && !asset.simulated && /^video\/(?:mp4|quicktime)$/u.test(asset.mimeType);

/** Asks for whatever is still missing, then puts the clips on a draft page one after another. */
function usePlacing(
  projects: Projects,
  campaign: StudioCampaignView | null,
  assets: ReadonlyArray<StudioAsset>,
  shop: StudioShop | null,
  clientId: string,
) {
  const [asking, ask] = useState<"rights" | "access" | null>(null);
  const [placed, setPlaced] = useState<number | null>(null);
  const [now] = useState(() => Date.now());
  const uncleared = campaign
    ? [
        ...new Map(
          assets
            .flatMap((asset) => unclearedFiles(asset, campaign.assets, now))
            .map((file) => [file.id, file]),
        ).values(),
      ]
    : [];
  const allowed = shop?.scopes.includes("write_files") ?? false;
  const place = async (at: { siteId: string; pageId: string; sectionId?: string }) => {
    if (!campaign || placed !== null) return false;
    if (uncleared.length) {
      ask("rights");
      return false;
    }
    if (!allowed) {
      ask("access");
      return false;
    }
    setPlaced(0);
    let done = 0;
    for (const asset of assets) {
      const saved = await projects.run({
        type: "site.video",
        ...at,
        sourceCampaignId: campaign.id,
        assetId: asset.id,
      });
      if (!saved) break;
      done += 1;
      setPlaced(done);
    }
    setPlaced(null);
    return done === assets.length;
  };
  const back = () => ask(null);
  const { environmentId } = projects;
  return {
    place,
    placed,
    question:
      asking === "rights" && campaign && uncleared.length ? (
        <ClearRights
          session={{ campaign, run: projects.run, busy: false, environmentId }}
          files={uncleared}
          cancel={back}
        />
      ) : asking === "access" && shop && !allowed ? (
        <StoreConnect
          projects={projects}
          clientId={clientId}
          shop={shop}
          want="files"
          close={back}
        />
      ) : null,
  };
}

function Progress({ placed, count }: { placed: number; count: number }) {
  const gt = useGT();
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Activity />
      {count > 1
        ? gt`Adding ${{ number: Math.min(placed + 1, count) }} of ${{ count }}. Shopify takes a minute or two for each.`
        : gt`Shopify is preparing your video. This can take a minute or two.`}
    </p>
  );
}

/** A finished clip's way to the store: choose a page, and it stands there in the draft. */
export function PutOnPage({
  session,
  assets,
  variant = "outline",
  size,
  className,
}: {
  session: Pick<Session, "campaign" | "environmentId">;
  assets: ReadonlyArray<StudioAsset>;
  variant?: ButtonVariant;
  size?: "sm";
  className?: string;
}) {
  const gt = useGT();
  const [open, show] = useState(false);
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId: session.environmentId, input: {} }),
  );
  const usable = assets.filter(fits);
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the current company.
  const { client: company } = session.campaign;
  // Without a store there is no page to put it on.
  if (!usable.length || !data?.shops?.some((shop) => shop.clientId === company.id)) return null;
  return (
    <>
      <Button
        variant={variant}
        className={className}
        {...(size ? { size } : {})}
        onClick={() => show(true)}
      >
        <StoreIcon />
        {gt`Put on store page`}
      </Button>
      {open ? <PageDialog session={session} assets={usable} close={() => show(false)} /> : null}
    </>
  );
}

function PageDialog({
  session,
  assets,
  close,
}: {
  session: Pick<Session, "campaign" | "environmentId">;
  assets: ReadonlyArray<StudioAsset>;
  close: () => void;
}) {
  const gt = useGT();
  const { campaign: c, environmentId } = session;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the current company.
  const { client: company } = c;
  const projects = useNewProject(environmentId);
  const openStore = useOpenStore();
  const shops = (projects.data?.shops ?? []).filter((shop) => shop.clientId === company.id);
  const sites = (projects.data?.sites ?? [])
    .filter((site) => shops.some((shop) => shop.id === site.shopId))
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const [siteId, chooseSite] = useState("");
  const summary =
    sites.find((site) => site.id === siteId) ??
    sites.find((site) => site.campaignId === c.id) ??
    sites[0];
  const { data: site } = useEnvironmentQuery(
    summary ? serverEnvironment.studioSite({ environmentId, input: { siteId: summary.id } }) : null,
  );
  const shop = shops.find((item) => item.id === summary?.shopId) ?? null;
  const [pageId, choosePage] = useState("");
  const pages = site?.code ? site.pages.filter((page) => page.product) : (site?.pages ?? []);
  // The product in the clip is most likely the page they mean. A guess at another could go unseen.
  const files = new Set(
    assets.flatMap(({ id, sourceAssetIds }) => [id, ...(sourceAssetIds ?? [])]),
  );
  const makers = new Set(
    c.takes.filter((take) => take.assetIds.some((id) => files.has(id))).map((take) => take.nodeId),
  );
  const cast = c.draft.shots
    .flatMap((shot) => shot.nodes)
    .filter((node) => makers.has(node.id))
    .flatMap((node) => node.references.map((ref) => ref.type === "character" && ref.characterId));
  const about = new Set(
    c.characters
      .filter((item) => item.kind === "product" && cast.includes(item.id))
      .map((item) => item.name),
  );
  const shows = (page: StudioSitePage) =>
    page.product !== null &&
    (about.has(page.product.title.trim().slice(0, 80)) ||
      c.releases.some((item) => page.product?.url && item.landingUrl === page.product.url));
  const page =
    pages.find((item) => item.id === pageId) ??
    pages.find(shows) ??
    (pages.length === 1 ? pages[0] : undefined);
  const { place, placed, question } = usePlacing(projects, c, assets, shop, company.id);
  const [done, finish] = useState(false);
  const has = (item: StudioSitePage) =>
    assets.every(({ id }) =>
      item.sections.some((section) => section.videos?.some((video) => video.assetId === id)),
    );
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && placed === null) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {assets.length > 1
              ? gt`Put ${{ count: assets.length }} videos on a store page`
              : gt`Put this video on a store page`}
          </DialogTitle>
          <DialogDescription>
            {gt`It goes on your draft. Customers see it once you send the page.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 text-sm">
            {question ??
              (!projects.data ? (
                <Activity />
              ) : !summary ? (
                <p>{gt`Build a page in Store first. Then your videos can go on it.`}</p>
              ) : done && page ? (
                <p role="status">{gt`On your draft of ${{ title: page.title }}. You can move it, or change the words under it, in Store.`}</p>
              ) : (
                <>
                  {sites.length > 1 ? (
                    <span className="flex" inert={placed !== null}>
                      <Choice
                        label={gt`Site`}
                        value={summary.id}
                        options={sites.map(({ id, name }) => ({ id, name }))}
                        onChange={chooseSite}
                      />
                    </span>
                  ) : null}
                  {site ? (
                    <RadioGroup
                      aria-label={gt`Page`}
                      value={page?.id ?? ""}
                      disabled={placed !== null}
                      onValueChange={(next) => choosePage(String(next))}
                    >
                      {pages.map((item) => (
                        <label key={item.id} className="flex cursor-pointer items-center gap-2.5">
                          <Radio value={item.id} />
                          <span className="min-w-0 flex-1 truncate" dir="auto">
                            {item.kind === "home" ? gt`Home` : item.title}
                          </span>
                          {has(item) ? (
                            <span className="text-xs text-muted-foreground">{gt`Already there`}</span>
                          ) : null}
                        </label>
                      ))}
                    </RadioGroup>
                  ) : (
                    <Activity />
                  )}
                  {placed !== null ? <Progress placed={placed} count={assets.length} /> : null}
                  {projects.error ? (
                    <p role="alert" className="text-destructive-foreground">
                      {projects.error}
                    </p>
                  ) : null}
                </>
              ))}
          </div>
        </DialogPanel>
        {question ? null : (
          <DialogFooter>
            <Button variant="ghost" disabled={placed !== null} onClick={close}>
              {done ? gt`Stay here` : gt`Cancel`}
            </Button>
            {!summary ? (
              <Button variant="send" onClick={() => openStore()}>{gt`Open Store`}</Button>
            ) : done ? (
              <Button
                variant="send"
                onClick={() =>
                  openStore(
                    summary.id,
                    page?.id,
                    page?.sections.find((item) =>
                      item.videos?.some((video) => assets.some(({ id }) => id === video.assetId)),
                    )?.id,
                  )
                }
              >{gt`See the page`}</Button>
            ) : (
              <Button
                variant="send"
                disabled={!page || placed !== null}
                onClick={() =>
                  page &&
                  void place({ siteId: summary.id, pageId: page.id }).then((all) => {
                    choosePage(page.id);
                    finish(all);
                  })
                }
              >{gt`Put on page`}</Button>
            )}
          </DialogFooter>
        )}
      </DialogPopup>
    </Dialog>
  );
}

/** Picks clips for a videos section, from the page being edited. */
export function AddVideos({
  projects,
  shop,
  clientId,
  at,
  taken,
}: {
  projects: Projects;
  shop: StudioShop | null;
  clientId: string;
  at: { siteId: string; pageId: string; sectionId?: string };
  /** Files the section already shows. */
  taken: ReadonlySet<string>;
}) {
  const gt = useGT();
  const [open, show] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" disabled={!shop} onClick={() => show(true)}>
        <PlusIcon />
        {gt`Add videos`}
      </Button>
      {shop ? null : (
        <p className="text-xs text-muted-foreground">{gt`Connect a store to this site first. It keeps the videos.`}</p>
      )}
      {open && shop ? (
        <VideoDialog
          projects={projects}
          shop={shop}
          clientId={clientId}
          at={at}
          taken={taken}
          close={() => show(false)}
        />
      ) : null}
    </>
  );
}

function VideoDialog({
  projects,
  shop,
  clientId,
  at,
  taken,
  close,
}: Omit<Parameters<typeof AddVideos>[0], "shop"> & { shop: StudioShop; close: () => void }) {
  const gt = useGT();
  const environmentId: EnvironmentId = projects.environmentId;
  // Every project of a company shares its files, so any one of them has all the videos.
  const [campaign] = (projects.data?.campaigns ?? []).filter((item) => item.clientId === clientId);
  const { data, error } = useEnvironmentQuery(
    campaign
      ? serverEnvironment.studioCampaign({ environmentId, input: { campaignId: campaign.id } })
      : null,
  );
  const [picked, pick] = useState<ReadonlyArray<string>>([]);
  const videos = (data?.assets ?? [])
    .filter((asset) => fits(asset) && !taken.has(asset.id))
    .toReversed();
  const assets = videos.filter(({ id }) => picked.includes(id));
  const { place, placed, question } = usePlacing(projects, data ?? null, assets, shop, clientId);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && placed === null) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{gt`Add videos`}</DialogTitle>
          <DialogDescription>{gt`Clips and finished videos from your Studio projects.`}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="grid gap-4 text-sm">
            {question ??
              (!campaign ? (
                <p>{gt`Make a video in Studio first.`}</p>
              ) : (
                <>
                  {!data ? (
                    error ? (
                      <p role="alert">{error}</p>
                    ) : (
                      <Activity />
                    )
                  ) : videos.length ? (
                    <div
                      className="grid grid-cols-3 gap-3 sm:grid-cols-5"
                      role="group"
                      aria-label={gt`Videos`}
                      inert={placed !== null}
                    >
                      {videos.map((asset) => (
                        <PictureButton
                          key={asset.id}
                          label={asset.name}
                          picked={picked.includes(asset.id)}
                          onClick={() =>
                            pick(
                              picked.includes(asset.id)
                                ? picked.filter((id) => id !== asset.id)
                                : [...picked, asset.id],
                            )
                          }
                          className="block aspect-[9/16] w-full rounded-xl opacity-100"
                        >
                          <Frame environmentId={environmentId} asset={asset} thumbnail />
                        </PictureButton>
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted-foreground">{gt`No other videos yet. Make one in Studio.`}</p>
                  )}
                  {placed !== null ? <Progress placed={placed} count={assets.length} /> : null}
                  {projects.error ? (
                    <p role="alert" className="text-destructive-foreground">
                      {projects.error}
                    </p>
                  ) : null}
                </>
              ))}
          </div>
        </DialogPanel>
        {question ? null : (
          <DialogFooter>
            <Button variant="ghost" disabled={placed !== null} onClick={close}>{gt`Cancel`}</Button>
            <Button
              variant="send"
              disabled={!assets.length || placed !== null}
              onClick={() =>
                void place(at).then((all) => {
                  if (all) close();
                })
              }
            >
              {assets.length > 1 ? gt`Add ${{ count: assets.length }} videos` : gt`Add video`}
            </Button>
          </DialogFooter>
        )}
      </DialogPopup>
    </Dialog>
  );
}
