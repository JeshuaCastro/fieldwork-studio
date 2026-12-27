import { readSiteFile } from "./siteDownload";
import { toastManager } from "../ui/toast";
import type {
  EnvironmentId,
  SupplierItem,
  StudioShop,
  StudioShopProductRow,
  StudioSiteSummary,
} from "@t3tools/contracts";
import { moneyOf, sizedImage } from "@t3tools/shared/studio/storefront";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  CircleAlertIcon,
  ExternalLinkIcon,
  ImageIcon,
  LayoutTemplateIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshCwIcon,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { StoreAssistant } from "./StoreAssistant";
import styles from "../studio/studio.module.css";
import { StudioPhoto } from "../studio/StudioArtwork";
import { kitTheme } from "../studio/BrandKit";
import { Count } from "../FieldworkDetails";
import { StoreLaunches } from "./StoreLaunches";

import { BrandLogo } from "../studio/BrandLogo";
import { Choice } from "../studio/Choice";
import { CompanySetup } from "../studio/CompanySetup";
import { useNewProject } from "../studio/newProject";
import { StudioPlace, StudioStatus } from "../studio/StudioPage";
import { Activity } from "../studio/StudioLoading";
import { IconAction } from "../studio/IconAction";
import { StudioSearch } from "../studio/StudioSearch";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Dialog, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { useOpenStore } from "./openStore";
import { SiteEditor, StorePages } from "./SiteEditor";
import { StoreConnect } from "./StoreConnect";
import { SourceProduct, shopAdmin } from "./SourceProduct";
import { StoreProduct } from "./StoreProduct";

type Projects = ReturnType<typeof useNewProject>;
const PrintfulStore = lazy(() => import("./PrintfulStore"));

export function StorePage({
  siteId,
  pageId,
  sectionId,
}: {
  siteId: string | null;
  pageId: string | null;
  sectionId: string | null;
}) {
  const gt = useGT();
  return (
    <StudioPlace area="store" title={gt`Store`}>
      {(environmentId, layout) =>
        siteId ? (
          <SiteEditor
            key={environmentId + siteId}
            environmentId={environmentId}
            siteId={siteId}
            pageId={pageId}
            sectionId={sectionId}
            layout={layout}
          />
        ) : (
          <Store key={environmentId} environmentId={environmentId} layout={layout} />
        )
      }
    </StudioPlace>
  );
}

export function Store({
  environmentId,
  layout,
}: {
  environmentId: EnvironmentId;
  layout: Parameters<Parameters<typeof StudioPlace>[0]["children"]>[1];
}) {
  const projects = useNewProject(environmentId);
  const { data, company } = projects;
  const [catalogOpen, browse] = useState(false);
  if (!data) return layout(<StudioStatus error={projects.loadError} retry={projects.refresh} />);
  return (
    <>
      <CompanyStore
        showPrintful={() => browse(true)}
        key={company?.id}
        projects={projects}
        clientId={company?.id ?? null}
        layout={layout}
      />
      {catalogOpen ? (
        <Suspense fallback={<Activity />}>
          <PrintfulStore projects={projects} close={() => browse(false)} />
        </Suspense>
      ) : null}
    </>
  );
}

function CompanyStore({
  showPrintful,
  projects,
  clientId,
  layout,
}: {
  showPrintful: () => void;
  projects: Projects;
  clientId: string | null;
  layout: Parameters<Parameters<typeof StudioPlace>[0]["children"]>[1];
}) {
  const gt = useGT();
  const openStore = useOpenStore();
  const shops = projects.data?.shops ?? [];
  const allSites = clientId ? (projects.data?.sites ?? []) : [];
  const [chosen, choose] = useLocalStorage(
    "fieldwork:store:" + projects.environmentId + ":" + clientId,
    "",
    Schema.String,
  );
  const [connecting, connect] = useState<"new" | StudioShop | null>(null);
  const [want, ask] = useState<"sales">();
  const [leaving, leave] = useState<StudioShop | null>(null);
  const shop = shops.find((s) => s.id === chosen) ?? shops[0];
  const sites = allSites.filter(
    (s) => !shop || s.shopId === shop.id || !s.shopId || !shops.some((v) => v.id === s.shopId),
  );
  const [view, show] = useState("launches");
  const selectShop = (id: string) => {
    choose(id);
    show("launches");
  };
  const [copying, copy] = useState(false);
  const pages = (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14rem),1fr))] gap-x-4 gap-y-6">
      {sites.map((site) => (
        <SiteCard key={site.id} site={site} open={() => openStore(site.id, site.focusPage)} />
      ))}
    </div>
  );
  const openFile = (file: File) =>
    void projects.guard(async () => {
      if (!clientId) return;
      const saved = await readSiteFile(file);
      if (!saved) {
        toastManager.add({ type: "error", title: gt`This is not a Fieldwork site file.` });
        return;
      }
      const made = await projects.run({
        type: "site.open",
        clientId,
        ...saved,
        ...(shop ? { shopId: shop.id } : {}),
      });
      if (made?.id) openStore(made.id);
    });
  const importPage = (pageId: string, title: string) =>
    void projects.guard(async () => {
      if (!shop || !clientId) return;
      const made = await projects.run({
        type: "site.create",
        clientId,
        shopId: shop.id,
        name: title.trim().slice(0, 64).trim() || shop.name,
      });
      if (!made?.id) return;
      const pulled = await projects.run({ type: "site.pull", siteId: made.id, pageId });
      if (!pulled?.id) {
        await projects.run({ type: "site.remove", siteId: made.id });
        return;
      }
      copy(false);
      openStore(made.id, pulled.id);
    });
  return layout(
    <div
      className={
        styles.workspace + " draft-composer-placement flex h-full w-full shrink-0 flex-col"
      }
      style={kitTheme(projects.company?.profile)}
    >
      <StoreAssistant
        showPrintful={showPrintful}
        key={shop?.id ?? "new"}
        projects={projects}
        shop={shop}
        sites={sites}
        connected={selectShop}
        view={view}
        show={show}
        edit={() => copy(true)}
      />
      {shop || sites.length ? (
        <div className="mx-auto mt-9 grid w-full max-w-5xl shrink-0 grid-cols-[minmax(0,1fr)] gap-4 px-6 pb-12">
          {shop?.statusDetail ? (
            <p role="alert" className="flex items-center gap-2 text-sm text-destructive-foreground">
              <CircleAlertIcon className="size-4 shrink-0" />
              {shop.statusDetail}
              <Button
                size="sm"
                variant="outline"
                onClick={() => connect(shop)}
              >{gt`Reconnect`}</Button>
            </p>
          ) : null}
          {shop?.sourcing && view !== "products" ? (
            <button
              type="button"
              onClick={() => show("products")}
              className="cursor-pointer truncate text-start text-sm underline underline-offset-4"
            >{gt`Review ${{ product: shop.sourcing.title }} from chat`}</button>
          ) : null}
          {shop && view === "launches" ? (
            <StoreLaunches
              projects={projects}
              shop={shop}
              sites={sites}
              allowSales={() => {
                ask("sales");
                connect(shop);
              }}
            >
              <Products
                key={shop.id}
                projects={projects}
                clientId={shop.clientId}
                shop={shop}
                sites={sites}
                preview
              />
            </StoreLaunches>
          ) : shop && view === "products" ? (
            <Products
              key={shop.id + shop.checkedAt}
              projects={projects}
              clientId={shop.clientId}
              shop={shop}
              sites={sites}
            />
          ) : (
            <section className="grid gap-4">
              <div className="flex items-center gap-2.5">
                <h2 className="text-2xl font-semibold leading-tight tracking-tight">{gt`Sites`}</h2>
                <Count>{sites.length}</Count>
                {clientId ? (
                  <label className="ms-auto">
                    <input
                      type="file"
                      accept=".json,application/json"
                      className="peer sr-only"
                      aria-label={gt`Open a site file`}
                      disabled={projects.opening}
                      onChange={(event) => {
                        const file = event.currentTarget.files?.[0];
                        event.currentTarget.value = "";
                        if (file) openFile(file);
                      }}
                    />
                    <span className="inline-flex h-8 cursor-pointer items-center rounded-full border px-3 text-sm font-medium hover:bg-muted peer-focus-visible:outline-2 peer-focus-visible:outline-ring">
                      {gt`Open a site file`}
                    </span>
                  </label>
                ) : null}
              </div>
              {sites.length ? (
                pages
              ) : (
                <p className="text-sm text-muted-foreground">{gt`Describe a site above or edit a Shopify page to save your first draft here.`}</p>
              )}
            </section>
          )}
          {shop && copying ? (
            <Dialog open onOpenChange={copy}>
              <DialogPopup data-studio-paper="" className="max-w-lg">
                <DialogPanel>
                  <DialogTitle>{gt`Edit a Shopify page`}</DialogTitle>
                  <div className="mt-4" inert={projects.opening}>
                    <StorePages
                      environmentId={projects.environmentId}
                      shopId={shop.id}
                      choose={importPage}
                    />
                  </div>
                  {projects.opening ? <Activity /> : null}
                </DialogPanel>
              </DialogPopup>
            </Dialog>
          ) : null}
        </div>
      ) : null}
      <Dialog
        open={connecting !== null}
        onOpenChange={(open) => {
          if (open) return;
          connect(null);
          ask(undefined);
        }}
      >
        <DialogPopup data-studio-paper="" className="max-w-lg">
          <DialogPanel>
            <DialogTitle className="sr-only">{gt`Connect a store`}</DialogTitle>
            <StoreConnect
              projects={projects}
              clientId={clientId}
              shop={connecting === "new" || connecting === null ? undefined : connecting}
              want={want}
              close={() => {
                connect(null);
                ask(undefined);
              }}
              connected={selectShop}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
      <AlertDialog
        open={leaving !== null}
        onOpenChange={(open) => {
          if (!open) leave(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Disconnect ${{ name: leaving?.name ?? "" }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Its saved credentials are deleted from this computer. Your sites, projects and everything in Shopify stay.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>{gt`Cancel`}</AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (!leaving) return;
                void projects.run({ type: "shop.remove", shopId: leaving.id });
                leave(null);
              }}
            >{gt`Disconnect`}</Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </div>,
    <div className="flex min-w-0 items-center gap-2">
      <CompanySetup projects={projects} />
      {shop ? (
        <ShopHeader
          shop={shop}
          projects={projects}
          shops={shops}
          choose={selectShop}
          connect={connect}
          leave={() => leave(shop)}
        />
      ) : null}
    </div>,
  );
}

function ShopHeader({
  projects,
  shop,
  shops,
  choose,
  connect,
  leave,
}: {
  projects: Projects;
  shop: StudioShop;
  shops: ReadonlyArray<StudioShop>;
  choose: (id: string) => void;
  connect: (what: "new" | StudioShop) => void;
  leave: () => void;
}) {
  const gt = useGT();
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    await projects.run({ type: "shop.refresh", shopId: shop.id });
    setChecking(false);
  };
  return (
    <div className="flex min-w-0 items-center gap-1">
      {shops.length > 1 ? (
        <Choice
          size="sm"
          label={gt`Store`}
          value={shop.id}
          options={shops.map((item) => ({ id: item.id, name: item.name }))}
          onChange={choose}
        />
      ) : (
        <Button
          size="sm"
          variant="ghost-muted"
          title={shop.domain}
          aria-label={gt`Open Shopify admin`}
          render={<a href={shopAdmin(shop)} target="_blank" rel="noreferrer noopener" />}
        >
          <BrandLogo brand="shopify" />
          <span className="max-w-40 truncate" dir="auto">
            {shop.name === projects.company?.name ? gt`Shopify admin` : shop.name}
          </span>
        </Button>
      )}
      <span className="flex items-center gap-1">
        {checking ? <Activity /> : null}
        <Button
          size="sm"
          variant="outline"
          render={<a href={shop.url} target="_blank" rel="noreferrer noopener" />}
        >
          <ExternalLinkIcon />
          {gt`Visit store`}
        </Button>
        <Menu>
          <MenuTrigger
            render={<Button size="icon-sm" variant="ghost-muted" aria-label={gt`Store options`} />}
          >
            <MoreHorizontalIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem disabled={checking} onClick={() => void check()}>
              {gt`Check again`}
            </MenuItem>
            <MenuItem onClick={() => connect(shop)}>{gt`Manage access`}</MenuItem>
            <MenuItem onClick={() => connect("new")}>{gt`Connect another store`}</MenuItem>
            <MenuItem variant="destructive" onClick={leave}>
              {gt`Disconnect`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </span>
    </div>
  );
}

function SiteCard({ site, open }: { site: StudioSiteSummary; open: () => void }) {
  const gt = useGT();
  const pages = site.pages === 1 ? gt`1 page` : gt`${{ count: site.pages }} pages`;
  const date = new Date(site.updatedAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
  if (!site.image)
    return (
      <button
        type="button"
        onClick={open}
        className={
          styles.draft +
          " flex aspect-[1.45] min-w-0 cursor-pointer flex-col items-start justify-between gap-3 rounded-xl border p-4 text-start hover:border-foreground/35 focus-visible:ring-2 focus-visible:ring-inset"
        }
      >
        <span className="flex items-center gap-1.5 text-xs font-medium">
          <LayoutTemplateIcon className="size-3.5" />
          {gt`Draft`}
        </span>
        <span dir="auto" className="line-clamp-2 break-words text-lg font-medium tracking-tight">
          {site.name}
        </span>
        <span className="text-xs text-muted-foreground">
          {pages} · {date}
        </span>
      </button>
    );
  return (
    <button
      type="button"
      onClick={open}
      className={
        styles.project +
        " grid min-w-0 cursor-pointer content-start gap-2 rounded-xl text-start focus-visible:ring-2 focus-visible:ring-inset"
      }
    >
      <span className={styles.contact + " aspect-[1.45] w-full rounded-xl bg-muted"}>
        <img
          src={sizedImage(site.image.url, 640)}
          className="size-full object-cover"
          loading="lazy"
          alt=""
        />
        <span className={styles.openProject}>
          <ArrowUpRightIcon className="size-4" />
        </span>
      </span>
      <span className="grid min-w-0 gap-0.5 px-0.5 text-sm">
        <span dir="auto" className="truncate font-semibold tracking-tight">
          {site.name}
        </span>
        <span className="text-xs text-muted-foreground">
          {pages} · {date}
        </span>
      </span>
    </button>
  );
}

function Products({
  projects,
  clientId,
  shop,
  sites,
  preview = false,
}: {
  preview?: boolean;
  projects: Projects;
  clientId: string;
  shop: StudioShop;
  sites: ReadonlyArray<StudioSiteSummary>;
}) {
  const gt = useGT();
  const [search, setSearch] = useState("");
  const [query] = useDebouncedValue(search.trim().slice(0, 200), { wait: 300 });
  const {
    data: catalog,
    refresh: refreshCatalog,
    isPending,
  } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId: projects.environmentId,
      input: { type: "shop.products", shopId: shop.id, query: "" },
    }),
  );
  const empty = !search && catalog?.shopProducts?.items.length === 0;
  const [productId, show] = useState<string | null>(null);
  const [source, setSource] = useState<{
    reference: string;
    mode: "manual" | "cj" | undefined;
    waiting: boolean;
    item: SupplierItem | null;
    failed: boolean;
  } | null>(null);
  const start = (reference: string | null, mode?: "manual" | "cj") => {
    if (reference === null) {
      setSource(null);
      return;
    }
    const waiting =
      !!shop.cjConnected &&
      !!reference &&
      (reference === shop.sourcing?.sku || /^https?:/iu.test(reference));
    const request = { reference, mode, waiting, item: null, failed: false };
    setSource(request);
    if (waiting)
      void projects.run({ type: "shop.source", shopId: shop.id, reference }).then((result) => {
        setSource((current) =>
          current === request
            ? {
                reference,
                mode,
                waiting: false,
                item: result?.supplierItem ?? null,
                failed: !result?.supplierItem,
              }
            : current,
        );
      });
  };
  const [match, setMatch] = useState<{ sku: string; existing: boolean } | null>(null);
  const changeSearch = (value: string) => {
    if (/^https?:\/\/(?:[a-z0-9-]+\.)*cjdropshipping\.com\//iu.test(value.trim())) {
      start(value.trim());
      setSearch("");
      return;
    }
    setSearch(value);
  };
  return (
    <section aria-label={gt`Products`} className="grid gap-4">
      {!preview ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-semibold leading-tight tracking-tight">{gt`Products`}</h2>
            <IconAction
              label={gt`Refresh catalog`}
              onClick={() => {
                setSearch("");
                refreshCatalog();
              }}
            >
              {isPending ? <Activity /> : <RefreshCwIcon />}
            </IconAction>
          </div>
          {!empty ? (
            <div className="flex min-w-0 items-center gap-2">
              <span className="w-64 min-w-0">
                <StudioSearch
                  label={gt`Search products`}
                  placeholder={gt`Search or paste a CJ link`}
                  value={search}
                  change={changeSearch}
                />
              </span>
              <Button size="sm" variant="outline" onClick={() => start(search.trim())}>
                <PlusIcon />
                {gt`Add product`}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {!preview && shop.sourcing ? (
        <div className="flex items-center gap-3 rounded-xl border bg-card px-4 py-3 text-sm">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium">{shop.sourcing.title}</p>
            <p className="text-xs text-muted-foreground">
              {gt`From chat · CJ`} · {shop.sourcing.sku}
            </p>
          </div>
          <Button
            size="sm"
            onClick={() => start(shop.sourcing?.sku ?? "")}
          >{gt`Review product`}</Button>
        </div>
      ) : null}
      <Dialog
        open={source !== null}
        onOpenChange={(v) => {
          if (!v) start(null);
        }}
      >
        <DialogPopup data-studio-paper="" className="max-w-lg">
          {source?.waiting ? (
            <div className="flex items-center justify-center gap-2 p-8">
              <Activity />
              <DialogTitle>{gt`Reading CJ product…`}</DialogTitle>
            </div>
          ) : source !== null ? (
            <SourceProduct
              projects={projects}
              shop={shop}
              initial={source.reference}
              initialMode={source.mode}
              loaded={source.item}
              failed={source.failed}
              close={() => start(null)}
              open={(id, sku, existing) => {
                refreshCatalog();
                setMatch({ sku, existing });
                start(null);
                show(id);
                setSearch("");
              }}
            />
          ) : null}
        </DialogPopup>
      </Dialog>
      {empty ? (
        <div className="grid grid-cols-2 gap-4">
          {(
            [
              {
                mode: "manual",
                scene: "still",
                name: gt`Add product`,
                hint: gt`Start with a title or paste a spreadsheet row.`,
              },
              {
                mode: "cj",
                scene: "studio",
                name: gt`Source from CJ`,
                hint: shop.cjConnected
                  ? gt`Paste a supplier link or search by SKU.`
                  : gt`Connect CJ to import photos, variants and costs.`,
              },
            ] as const
          ).map(({ mode, scene, name, hint }) => (
            <button
              type="button"
              key={mode}
              aria-label={name}
              onClick={() => start("", mode)}
              className={
                styles.project +
                " group flex min-w-0 cursor-pointer items-center gap-3 rounded-xl border bg-card/60 p-2.5 text-start transition-colors hover:bg-card focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              }
            >
              <span className={styles.contact + " size-16 shrink-0 rounded-lg"}>
                <StudioPhoto scene={scene} className="size-full" />
              </span>
              <span className="grid min-w-0 gap-1">
                <span className="text-sm font-semibold tracking-tight">{name}</span>
                <span className="text-xs leading-relaxed text-muted-foreground">{hint}</span>
              </span>
              <ArrowUpRightIcon className="ms-auto me-2 size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
            </button>
          ))}
        </div>
      ) : preview ? (
        <ProductBatch
          environmentId={projects.environmentId}
          shopId={shop.id}
          query=""
          show={show}
          after={null}
          more={undefined}
          feature={{ projects, clientId, shop, sites, add: () => start("") }}
        />
      ) : (
        <ProductGrid
          key={query}
          environmentId={projects.environmentId}
          shopId={shop.id}
          query={query}
          show={show}
        />
      )}
      <Dialog
        open={productId !== null}
        onOpenChange={(open) => {
          if (!open) {
            show(null);
            setMatch(null);
          }
        }}
      >
        <DialogPopup data-studio-paper="" className="max-w-2xl">
          {productId ? (
            <StoreProduct
              key={productId}
              projects={projects}
              clientId={clientId}
              shop={shop}
              sites={sites}
              match={match}
              productId={productId}
            />
          ) : null}
        </DialogPopup>
      </Dialog>
    </section>
  );
}

/** Each further batch starts where the one before it ended. */
export function ProductGrid({
  environmentId,
  shopId,
  query,
  show,
}: {
  environmentId: EnvironmentId;
  shopId: string;
  query: string;
  show: (id: string) => void;
}) {
  const [starts, setStarts] = useState<ReadonlyArray<string | null>>([null]);
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(45%,10.5rem),1fr))] gap-x-4 gap-y-6">
      {starts.map((after, index) => (
        <ProductBatch
          key={after}
          environmentId={environmentId}
          shopId={shopId}
          query={query}
          after={after}
          show={show}
          more={index === starts.length - 1 ? (next) => setStarts([...starts, next]) : undefined}
        />
      ))}
    </div>
  );
}

interface CatalogActions {
  projects: Projects;
  clientId: string;
  shop: StudioShop;
  sites: readonly StudioSiteSummary[];
  add: () => void;
}

function FeaturedProduct({
  items,
  refresh,
  isPending,
  projects,
  clientId,
  shop,
  sites,
  add,
}: CatalogActions & {
  items: readonly StudioShopProductRow[];
  refresh: () => void;
  isPending: boolean;
}) {
  const gt = useGT();
  const [focused, focus] = useState<string>();
  const current = items.find((item) => item.id === focused) ?? items[0];
  if (!current)
    return (
      <div className="grid justify-items-center gap-3 rounded-2xl border bg-card px-6 py-10">
        <h3 className="text-base font-medium">{gt`Add your first product`}</h3>
        <p className="max-w-sm text-center text-sm text-muted-foreground">{gt`Paste a CJ link or enter the details yourself. You can start in Studio before publishing the product.`}</p>
        <div className="flex items-center gap-2">
          <Button variant="send" onClick={add}>
            <PlusIcon />
            {gt`Add product`}
          </Button>
          <Button variant="outline" disabled={isPending} onClick={refresh}>
            {isPending ? <Activity /> : <RefreshCwIcon />}
            {gt`Refresh catalog`}
          </Button>
        </div>
      </div>
    );
  return (
    <>
      <StoreProduct
        key={current.id}
        inline
        projects={projects}
        clientId={clientId}
        shop={shop}
        sites={sites}
        productId={current.id}
      />
      {items.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto py-1">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={current.id === item.id}
              onClick={() => focus(item.id)}
              className="flex max-w-52 shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-transparent p-1 pe-3 text-start text-sm text-muted-foreground hover:bg-muted aria-pressed:border-border aria-pressed:bg-card aria-pressed:text-foreground"
            >
              {item.image ? (
                <img
                  className="size-10 rounded-lg object-cover"
                  src={sizedImage(item.image.url, 96)}
                  alt=""
                  loading="lazy"
                />
              ) : null}
              <span className="truncate" dir="auto">
                {item.title}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
function ProductBatch({
  environmentId,
  shopId,
  query,
  after,
  show,
  more,
  feature,
}: {
  feature?: CatalogActions;
  environmentId: EnvironmentId;
  shopId: string;
  query: string;
  after: string | null;
  show: (id: string) => void;
  more: ((next: string) => void) | undefined;
}) {
  const gt = useGT();
  const { data, error, isPending, refresh } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId,
      input: { type: "shop.products", shopId, query, ...(after === null ? {} : { after }) },
    }),
  );
  const found = data?.shopProducts;
  if (!found)
    return (
      <div className="col-span-full grid min-h-24 place-content-center justify-items-center gap-2 text-sm">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Button size="sm" variant="outline" disabled={isPending} onClick={refresh}>
              {gt`Try again`}
            </Button>
          </>
        ) : (
          <Activity />
        )}
      </div>
    );
  if (feature)
    return (
      <FeaturedProduct {...feature} items={found.items} refresh={refresh} isPending={isPending} />
    );
  const { next } = found;
  return (
    <>
      {found.items.map((product) => (
        <ProductCard key={product.id} product={product} show={() => show(product.id)} />
      ))}
      {!found.items.length && after === null ? (
        <p className="col-span-full py-6 text-center text-sm text-muted-foreground">
          {query ? gt`No matching products` : gt`This store has no products yet.`}
        </p>
      ) : null}
      {next && more ? (
        <span className="col-span-full flex justify-center">
          <Button variant="outline" onClick={() => more(next)}>{gt`Show more`}</Button>
        </span>
      ) : null}
    </>
  );
}

function ProductCard({ product, show }: { product: StudioShopProductRow; show: () => void }) {
  const gt = useGT();
  const state =
    product.status === "DRAFT" ? gt`Draft` : product.status === "ARCHIVED" ? gt`Archived` : null;
  return (
    <button
      type="button"
      onClick={show}
      className={
        styles.project +
        " grid min-w-0 cursor-pointer content-start gap-2 rounded-xl text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      }
    >
      <span
        className={
          styles.contact +
          " aspect-square place-items-center rounded-xl bg-muted text-muted-foreground"
        }
      >
        {product.image ? (
          <img
            src={sizedImage(product.image.url, 480)}
            alt=""
            loading="lazy"
            decoding="async"
            className="size-full object-cover"
          />
        ) : (
          <ImageIcon className="size-6" />
        )}
        <span className={styles.openProject}>
          <ArrowUpRightIcon className="size-4" />
        </span>
      </span>
      <span className="grid min-w-0 gap-0.5 px-0.5">
        <span className="line-clamp-2 text-sm font-semibold tracking-tight" dir="auto">
          {product.title}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {[moneyOf(product.price, product.currency), state].filter(Boolean).join(" · ")}
        </span>
      </span>
    </button>
  );
}
