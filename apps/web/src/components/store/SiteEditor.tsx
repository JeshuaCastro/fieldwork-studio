import { PageCreative } from "./PageCreative";
import type {
  EnvironmentId,
  ThreadId,
  StudioSectionKind,
  StudioShop,
  StudioSite,
  StudioSiteEdit,
  StudioSitePage,
} from "@t3tools/contracts";
import {
  editSite,
  pageDocument,
  pageGaps,
  productPagePlan,
  productsOf,
  siteFiles,
  slugOf,
  themeFiles,
  type PageGap,
} from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import {
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  DownloadIcon,
  Maximize2Icon,
  MessageCircleIcon,
  PanelLeftIcon,
  ArrowLeftRightIcon,
  MinusIcon,
  MousePointer2Icon,
  MonitorIcon,
  PlusIcon,
  Redo2Icon,
  RefreshCwIcon,
  SmartphoneIcon,
  Trash2Icon,
  Undo2Icon,
} from "lucide-react";
import { lazy, Suspense, useRef, useState, type ReactNode } from "react";
import { cn, randomUUID } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Choice } from "../studio/Choice";
import { IconAction } from "../studio/IconAction";
import { useNewProject } from "../studio/newProject";
import { Activity } from "../studio/StudioLoading";
import { StudioSearch } from "../studio/StudioSearch";
import { StudioStatus, type StudioPlace } from "../studio/StudioPage";
import { useStudioAgent } from "../studio/useStudioAgent";
import { useStudioCommands } from "../studio/useStudio";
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
import { DraftInput } from "../ui/draft-input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ComposerPlaceholderContext } from "../../composerPlaceholder";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { StoreChat, writeSelection } from "./StoreChat";
import { toastManager } from "../ui/toast";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { useOpenStore } from "./openStore";
import { BuildStore } from "./BuildStore";
import { SendPage } from "./SendPage";
import { UgcTest } from "./UgcTest";
import { pageUrl } from "./useLaunches";
import { downloadFiles, downloadTheme, saveSite } from "./siteDownload";
import { ThemeFields, ThemePreview, useThemePages } from "./ThemeEditor";
import { DraftLine, SectionFields, useSectionNames, Videos } from "./SiteFields";
import { AddVideos } from "./PageVideos";
import { ProductGrid } from "./StorePage";

const ThreadPane = lazy(() => import("../workflows/WorkflowThreadPane"));
type Layout = Parameters<Parameters<typeof StudioPlace>[0]["children"]>[1];

export function SiteEditor({
  environmentId,
  siteId,
  pageId,
  sectionId,
  layout,
}: {
  environmentId: EnvironmentId;
  siteId: string;
  pageId: string | null;
  sectionId: string | null;
  layout: Layout;
}) {
  const gt = useGT();
  const openStore = useOpenStore();
  const {
    data: saved,
    error,
    isSuccess,
    refresh,
  } = useEnvironmentQuery(serverEnvironment.studioSite({ environmentId, input: { siteId } }));
  if (!saved)
    return layout(
      isSuccess ? (
        <div className="m-auto grid justify-items-center gap-3 p-6 text-sm">
          {gt`This site was removed.`}
          <Button
            size="sm"
            variant="outline"
            onClick={() => openStore()}
          >{gt`Back to store`}</Button>
        </div>
      ) : (
        <StudioStatus error={error} retry={refresh} />
      ),
    );
  return (
    <Editor
      environmentId={environmentId}
      saved={saved}
      pageId={pageId}
      sectionId={sectionId}
      layout={layout}
    />
  );
}

function Editor({
  environmentId,
  saved,
  pageId,
  sectionId,
  layout,
}: {
  environmentId: EnvironmentId;
  saved: StudioSite;
  pageId: string | null;
  sectionId: string | null;
  layout: Layout;
}) {
  const gt = useGT();
  const openStore = useOpenStore();
  const { run, error, busy } = useStudioCommands(environmentId);
  // Every saved edit adds one to the revision, so the copy ahead of the server knows when it is not.
  const [ahead, setAhead] = useState<StudioSite | null>(null);
  const [problem, report] = useState("");
  const [phone, setPhone] = useState(false);
  const site = ahead && ahead.revision > saved.revision ? ahead : saved;
  const initial = site.pages.find((item) => item.id === pageId) ?? site.pages[0];
  const overview = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId, input: {} }),
  );
  const shop = overview.data?.shops?.find((item) => item.id === site.shopId) ?? null;
  const available = overview.data?.shops?.filter((s) => s.clientId === site.clientId) ?? [];
  const projects = useNewProject(environmentId);
  const current = overview.data?.sites?.find((s) => s.id === site.id);
  const legacy = overview.data?.campaigns.find((c) => c.id === site.campaignId);
  const [linked, link] = useState<ThreadId | null>(null);
  const thread = linked ?? current?.threadId ?? legacy?.threadId;
  const [mode, switchMode] = useState(sectionId ? "edit" : "chat");
  const [left, moveLeft] = useState(true);
  const [panel, place] = useState<"float" | "dock" | "closed">(
    // Beside the page, so the panel does not cover what somebody came to see.
    sectionId ? "dock" : "float",
  );
  const [picking, pick] = useState(false);
  const [testing, test] = useState(false);
  const custom = !!site.code;
  const places = useThemePages(site);
  const pathOf = (item: StudioSitePage) =>
    item.product
      ? `/products/${item.product.handle}`
      : item.kind === "page"
        ? `/pages/${item.handle}`
        : "/";
  const [at, setAt] = useState(() => (initial ? pathOf(initial) : "/"));
  const pageAt = (path: string) => site.pages.find((item) => pathOf(item) === path.split("?")[0]);
  const page = custom ? (pageAt(at) ?? site.pages[0]) : initial;
  const visit = (path: string) => {
    setAt(path);
    const next = pageAt(path) ?? site.pages[0];
    if (next && page?.id !== next.id) {
      setReference("");
      if (thread)
        void run({ type: "site.chat", siteId: site.id, pageId: next.id, threadId: thread });
    }
  };
  const [shown, reveal] = useState<string>();
  const [reference, setReference] = useState("");
  const { openPage } = useStudioAgent(environmentId, legacy ?? null, run);
  const names = useSectionNames();
  if (!page) return layout(<StudioStatus error={gt`This site has no pages.`} />);

  const clipSections = page.sections.filter((section) => section.kind === "videos");
  const addClips = (
    <AddVideos
      projects={projects}
      shop={shop}
      clientId={site.clientId}
      at={{ siteId: site.id, pageId: page.id }}
      taken={
        new Set(
          clipSections.flatMap((section) => section.videos?.map((video) => video.assetId) ?? []),
        )
      }
    />
  );
  const edit = async (...edits: StudioSiteEdit[]) => {
    const next = editSite(site, edits);
    if (typeof next === "string") return report(next);
    report("");
    setAhead({ ...next, revision: site.revision + 1 });
    if (!(await run({ type: "site.edit", siteId: site.id, edits }))) setAhead(null);
  };
  const step = async (type: "site.undo" | "site.redo") => {
    report("");
    setAhead(null);
    await run({ type, siteId: site.id });
  };
  const themeFilesOf = async (everything: boolean) => {
    const answer = await run({ type: "site.files", siteId: site.id, everything: true });
    return (answer?.themeFiles ?? []).flatMap(({ path, text, base64, shared }) =>
      shared && !everything
        ? []
        : [{ path, ...(base64 === undefined ? { text: text ?? "" } : { base64 }) }],
    );
  };
  const keepSite = async () => saveSite(site, custom ? await themeFilesOf(false) : undefined);
  const exportAs = async (type: "site" | "theme") => {
    try {
      if (custom) {
        const files = await themeFilesOf(true);
        if (!files.length) return;
        await downloadTheme(slugOf(site.name) + "-theme", files);
      } else
        await downloadFiles(
          slugOf(site.name) + (type === "theme" ? "-theme" : "-site"),
          type === "theme" ? themeFiles(site) : siteFiles(site, shop?.url ?? null),
        );
    } catch {
      return report(gt`The download could not be made.`);
    }
    toastManager.add({
      type: "success",
      title: type === "theme" ? gt`Theme downloaded` : gt`Site downloaded`,
      description:
        type === "theme"
          ? gt`In Shopify, open Themes and upload the ZIP. It is added without being published, so you can check it first.`
          : gt`Plain web files for any host. Its buttons lead to your store to buy.`,
    });
  };
  const notice = problem || error;
  const changePage = (id: string) => {
    setReference("");
    pick(false);
    if (thread) void run({ type: "site.chat", siteId: site.id, pageId: id, threadId: thread });
    openStore(site.id, id);
  };
  const chooseSection = (index: number) => {
    const section = page.sections[index];
    if (!section) return;
    pointAt(
      gt`On “${{ title: page.title }}”, section ${{ position: index + 1 }} (${{ kind: names[section.kind] }})`,
    );
  };
  const pointAt = (label: string) => {
    switchMode("chat");
    if (panel === "closed") place("float");
    pick(false);
    if (thread) writeSelection(environmentId, thread, label);
    else setReference(label);
  };
  return layout(
    <div
      className={cn(
        "relative grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]",
        panel === "dock" && !picking && "grid-cols-[clamp(21rem,35cqi,31rem)_minmax(0,1fr)]",
      )}
    >
      {panel === "closed" && !picking ? (
        <Button
          variant="send"
          size="sm-pill"
          className="absolute start-6 bottom-6 z-10 h-10"
          onClick={() => {
            place("float");
            switchMode("chat");
          }}
        >
          <MessageCircleIcon />
          {gt`Site chat`}
        </Button>
      ) : null}
      <aside
        className={cn(
          "flex min-h-0 min-w-0 flex-col bg-background",
          panel === "dock"
            ? "border-e"
            : "absolute bottom-5 z-10 max-h-[calc(100%-5rem)] w-[min(26rem,95%)] overflow-hidden rounded-2xl border shadow-xl",
          panel === "float" && (left ? "start-5" : "end-5"),
          panel === "float" && (thread || mode === "edit") && "h-[min(32rem,58vh)]",
          (picking || panel === "closed") && "hidden",
        )}
      >
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
          <ToggleGroup
            size="sm"
            aria-label={gt`Site tools`}
            value={[mode]}
            onValueChange={([v]) => {
              if (v) {
                switchMode(v);
                pick(false);
                // A change made by hand is watched on the page, so the fields stand beside it.
                if (v === "edit" && window.innerWidth >= 1000) place("dock");
              }
            }}
          >
            <Toggle value="chat">{gt`Chat`}</Toggle>
            <Toggle value="edit">{gt`Edit`}</Toggle>
          </ToggleGroup>
          <div className="flex gap-1">
            {mode === "chat" && thread ? (
              <IconAction label={gt`Open full chat`} onClick={() => openPage(thread)}>
                <Maximize2Icon />
              </IconAction>
            ) : null}
            {panel === "float" ? (
              <IconAction
                label={left ? gt`Move panel right` : gt`Move panel left`}
                onClick={() => moveLeft(!left)}
              >
                <ArrowLeftRightIcon />
              </IconAction>
            ) : null}
            <IconAction
              label={panel === "dock" ? gt`Float panel` : gt`Dock panel`}
              onClick={() => place(panel === "dock" ? "float" : "dock")}
            >
              <PanelLeftIcon />
            </IconAction>
            <IconAction label={gt`Minimize panel`} onClick={() => place("closed")}>
              <MinusIcon />
            </IconAction>
          </div>
        </div>
        {notice ? (
          <p role="alert" className="border-b p-3 text-sm text-destructive-foreground">
            {notice}
          </p>
        ) : null}
        {mode === "chat" ? (
          <div data-studio-chat="" className="flex min-h-0 min-w-0 flex-1 flex-col">
            {thread ? (
              <Suspense fallback={<Activity />}>
                <ComposerPlaceholderContext value={gt`What should change on this page?`}>
                  <ThreadPane
                    key={thread}
                    viaEnvironmentId={environmentId}
                    threadRef={scopeThreadRef(environmentId, thread)}
                  />
                </ComposerPlaceholderContext>
              </Suspense>
            ) : current ? (
              <div className="flex min-h-0 flex-1 flex-col justify-end gap-4 overflow-y-auto p-3">
                <div className="px-2">
                  <h2 className="text-base font-medium">{gt`Edit with chat`}</h2>
                  <p className="mt-1 text-sm text-muted-foreground">{gt`Describe the change or select a section in the preview. You can undo edits before sending anything to Shopify.`}</p>
                </div>
                <StoreChat
                  projects={projects}
                  shop={shop}
                  site={current}
                  pageId={page.id}
                  onLinked={link}
                  reference={reference}
                  clearReference={() => setReference("")}
                />
              </div>
            ) : (
              <Activity />
            )}
          </div>
        ) : custom ? (
          <div className="min-h-0 overflow-y-auto">
            <ThemeFields
              environmentId={environmentId}
              site={site}
              path={at}
              run={run}
              open={shown}
              show={reveal}
            />
            {page.product ? (
              <Group
                title={gt`Product videos`}
                action={
                  shop ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => test(true)}
                    >{gt`Make UGC`}</Button>
                  ) : null
                }
              >
                {clipSections.some((section) => section.videos?.length) ? null : (
                  <p className="text-xs text-muted-foreground">
                    {productPagePlan(page.product).demonstration}
                  </p>
                )}
                {clipSections.length
                  ? clipSections.map((section, index) => (
                      <Videos
                        key={section.id}
                        section={section}
                        add={index === 0 ? addClips : null}
                        save={(patch) =>
                          void edit({
                            type: "section.update",
                            pageId: page.id,
                            sectionId: section.id,
                            patch,
                          })
                        }
                      />
                    ))
                  : addClips}
              </Group>
            ) : null}
            <SiteProducts environmentId={environmentId} site={site} shop={shop} run={run} />
            <Group title={gt`Site`}>
              <DraftLine
                label={gt`Site name`}
                value={site.name}
                save={(name) => {
                  if (name.trim())
                    void edit({ type: "site.update", name: name.trim().slice(0, 64) });
                }}
              />
            </Group>
            <RemoveSite site={site} remove={() => run({ type: "site.remove", siteId: site.id })} />
          </div>
        ) : (
          <div className="min-h-0 overflow-y-auto">
            <PagePicker
              changePage={changePage}
              environmentId={environmentId}
              site={site}
              page={page}
              shop={shop}
              run={run}
              edit={edit}
            />
            <PageFields key={page.id} site={site} page={page} edit={edit} />
            <Sections
              key={page.id + "sections"}
              site={site}
              page={page}
              edit={edit}
              projects={projects}
              shop={shop}
              start={sectionId}
            />
            <Style site={site} edit={edit} />
            <RemoveSite site={site} remove={() => run({ type: "site.remove", siteId: site.id })} />
          </div>
        )}
      </aside>
      <div className="flex min-h-0 min-w-0 flex-col">
        <div className="flex min-h-12 shrink-0 items-center gap-2 border-b px-3">
          {custom ? (
            <Choice
              size="sm"
              label={gt`Preview page`}
              value={places.find((item) => item.id === at)?.id ?? at}
              options={places}
              onChange={visit}
            />
          ) : (
            <Choice
              size="sm"
              label={gt`Preview page`}
              value={page.id}
              options={site.pages.map((p) => ({
                id: p.id,
                name: p.kind === "home" ? gt`Home` : p.title,
              }))}
              onChange={changePage}
            />
          )}
          <span className="me-auto truncate text-xs text-muted-foreground">
            {custom
              ? gt`Its own theme · draft`
              : page.remote?.live
                ? gt`Live page · local draft`
                : gt`Draft`}
          </span>
          <Button
            size="sm"
            variant="ghost-muted"
            aria-pressed={picking}
            onClick={() => pick(!picking)}
          >
            <MousePointer2Icon />
            {picking ? gt`Cancel selection` : gt`Select section`}
          </Button>
          <IconAction label={gt`Phone preview`} pressed={phone} onClick={() => setPhone(!phone)}>
            {phone ? <SmartphoneIcon /> : <MonitorIcon />}
          </IconAction>
        </div>
        {custom ? (
          <ThemePreview
            environmentId={environmentId}
            site={site}
            path={at}
            visit={visit}
            phone={phone}
            picking={picking}
            shown={shown}
            choose={(sectionId, name) => {
              if (mode === "edit" && panel !== "closed") {
                pick(false);
                reveal(sectionId);
              } else
                pointAt(
                  gt`On ${{ page: places.find((p) => p.id === at)?.name ?? at }}, the section “${{ name }}” (${{ sectionId }})`,
                );
            }}
          />
        ) : (
          <Preview
            key={thread ?? site.id}
            site={site}
            page={page}
            phone={phone}
            picking={picking}
            choose={chooseSection}
            start={page.sections.findIndex((item) => item.id === sectionId)}
          />
        )}
      </div>
    </div>,
    <div className="flex min-w-0 items-center gap-1">
      <IconAction label={gt`Back to store`} onClick={() => openStore()}>
        <ArrowLeftIcon />
      </IconAction>
      <span className="max-w-40 truncate text-sm font-medium" dir="auto">
        {site.name}
      </span>
      {busy ? <Activity /> : null}
      <IconAction
        label={gt`Undo`}
        disabled={!site.undo || busy}
        onClick={() => void step("site.undo")}
      >
        <Undo2Icon />
      </IconAction>
      <IconAction
        label={gt`Redo`}
        disabled={!site.redo || busy}
        onClick={() => void step("site.redo")}
      >
        <Redo2Icon />
      </IconAction>
      {custom ? null : (
        <PageCreative key={page.id} projects={projects} site={site} page={page} shop={shop} />
      )}
      <Menu>
        <MenuTrigger render={<Button size="sm" variant="outline" />}>
          <DownloadIcon />
          {gt`Download`}
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => void exportAs("theme")}>{gt`Shopify theme`}</MenuItem>
          {custom ? null : (
            <MenuItem onClick={() => void exportAs("site")}>{gt`Web pages`}</MenuItem>
          )}
          <MenuItem onClick={() => void keepSite()}>{gt`Fieldwork site file`}</MenuItem>
        </MenuPopup>
      </Menu>
      {testing && shop && page.product ? (
        <UgcTest
          projects={projects}
          shop={shop}
          product={{ ...page.product, description: page.product.description ?? page.description }}
          landingUrl={(page.remote?.live ? pageUrl(shop, page.handle) : null) ?? page.product.url}
          close={() => test(false)}
        />
      ) : null}
      {shop && custom ? null : shop ? (
        <SendPage
          key={page.id + "send"}
          siteId={site.id}
          page={page}
          run={run}
          error={error}
          {...(page.product ? { makeContent: () => test(true) } : {})}
        />
      ) : !site.shopId && available.length ? (
        <Menu>
          <MenuTrigger
            render={<Button size="sm" variant="outline" />}
          >{gt`Link store`}</MenuTrigger>
          <MenuPopup align="end">
            {available.map((s) => (
              <MenuItem
                key={s.id}
                onClick={() => void run({ type: "site.attach", siteId: site.id, shopId: s.id })}
              >
                {s.name} · {s.domain}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      ) : null}
      {shop ? (
        <BuildStore
          projects={projects}
          site={site}
          shop={shop}
          run={run}
          error={error}
          download={() => void exportAs("theme")}
        />
      ) : null}
    </div>,
  );
}

function Preview({
  site,
  page,
  phone,
  picking,
  choose,
  start,
}: {
  picking: boolean;
  /** The section to open at, or -1 for the top. */
  start: number;
  choose: (index: number) => void;
  site: StudioSite;
  page: StudioSitePage;
  phone: boolean;
}) {
  const gt = useGT();
  const place = useRef<{ page: string; top: number | null }>({ page: page.id, top: null });
  return (
    <div className="flex min-h-0 flex-1 justify-center bg-muted/50 p-3">
      {/* Same origin only so the scroll position can be kept. No script inside can run. */}
      <iframe
        title={gt`Preview of ${{ name: page.title }}`}
        sandbox="allow-same-origin"
        srcDoc={
          pageDocument(site, page, { type: "preview" }) +
          (picking
            ? "<style>main>[data-fw-index]{cursor:crosshair} main>[data-fw-index] *{pointer-events:none}main>[data-fw-index]:hover{outline:2px solid #4474eb;outline-offset:-2px;background-color:#4474eb0b}</style>"
            : "")
        }
        className={cn(
          "h-full rounded-xl border bg-white shadow-sm",
          phone ? "w-[390px] max-w-full" : "w-full",
        )}
        onLoad={(event) => {
          const view = event.currentTarget.contentWindow;
          if (!view) return;
          if (place.current.page !== page.id) place.current = { page: page.id, top: 0 };
          if (place.current.top === null)
            view.document.querySelector(`main>[data-fw-index="${start}"]`)?.scrollIntoView();
          else view.scrollTo(0, place.current.top);
          view.addEventListener("scroll", () => {
            place.current.top = view.scrollY;
          });
          // A link in a copied page would otherwise replace the preview with another site.
          view.document.addEventListener("click", (press) => {
            const { target } = press;
            if (picking && target && "closest" in target) {
              const part = (target as Element).closest("main>[data-fw-index]");
              if (part) {
                press.preventDefault();
                choose(Number(part.getAttribute("data-fw-index")));
                return;
              }
            }
            if (target && "closest" in target && (target as Element).closest("a"))
              press.preventDefault();
          });
        }}
      />
    </div>
  );
}

function Group({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="grid gap-3 border-b p-4">
      <span className="flex min-h-7 items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {action}
      </span>
      {children}
    </section>
  );
}

/** The products this theme can show. Its product page design is the same for all of them. */
function SiteProducts({
  environmentId,
  site,
  shop,
  run,
}: {
  environmentId: EnvironmentId;
  site: StudioSite;
  shop: StudioShop | null;
  run: Run;
}) {
  const gt = useGT();
  const [adding, add] = useState(false);
  const [search, setSearch] = useState("");
  const products = productsOf(site);
  if (!shop) return null;
  const load = (productId: string) => run({ type: "site.product", siteId: site.id, productId });
  return (
    <Group
      title={gt`Products`}
      action={
        <Button size="sm" variant="ghost-muted" onClick={() => add(true)}>
          <PlusIcon />
          {gt`Add product`}
        </Button>
      }
    >
      <ul className="grid gap-1">
        {products.map((product) => (
          <li key={product.id} className="flex min-w-0 items-center gap-2 text-sm">
            <span className="min-w-0 flex-1 truncate" dir="auto">
              {product.title}
            </span>
            <IconAction
              label={gt`Update price and photos of ${{ title: product.title }}`}
              onClick={() => void load(product.id)}
            >
              <RefreshCwIcon />
            </IconAction>
          </li>
        ))}
      </ul>
      <Dialog open={adding} onOpenChange={add}>
        <DialogPopup data-studio-paper="" className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{gt`Choose a product`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <StudioSearch label={gt`Search products`} value={search} change={setSearch} />
            <ProductGrid
              key={search}
              environmentId={environmentId}
              shopId={shop.id}
              query={search.trim().slice(0, 200)}
              show={(id) => {
                add(false);
                void load(id);
              }}
            />
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </Group>
  );
}

type Edit = (...edits: StudioSiteEdit[]) => Promise<void>;
type Run = ReturnType<typeof useStudioCommands>["run"];

function PagePicker({
  changePage,
  environmentId,
  site,
  page,
  shop,
  run,
  edit,
}: {
  environmentId: EnvironmentId;
  site: StudioSite;
  page: StudioSitePage;
  shop: StudioShop | null;
  run: Run;
  changePage: (id: string) => void;
  edit: Edit;
}) {
  const gt = useGT();

  const [adding, add] = useState<"product" | "copy" | null>(null);
  const [search, setSearch] = useState("");
  const fresh = async () => {
    const id = randomUUID();
    const number = site.pages.length + 1;
    await edit({ type: "page.add", pageId: id, title: gt`Page ${{ number }}` });
    changePage(id);
  };
  const bring = async (command: Parameters<Run>[0]) => {
    add(null);
    const made = await run(command);
    if (made?.id) changePage(made.id);
  };
  return (
    <Group
      title={gt`Page`}
      action={
        <Menu>
          <MenuTrigger render={<Button size="sm" variant="ghost-muted" />}>
            <PlusIcon />
            {gt`Add page`}
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => void fresh()}>{gt`Empty page`}</MenuItem>
            {shop ? (
              <>
                <MenuItem onClick={() => add("product")}>{gt`Product page…`}</MenuItem>
                <MenuItem onClick={() => add("copy")}>{gt`Copy from Shopify…`}</MenuItem>
              </>
            ) : null}
          </MenuPopup>
        </Menu>
      }
    >
      <span className="-ms-2 flex min-w-0">
        <Choice
          label={gt`Page`}
          value={page.id}
          options={site.pages.map((item) => ({
            id: item.id,
            name: item.kind === "home" ? gt`Home` : item.title,
          }))}
          onChange={(id) => changePage(id)}
        />
      </span>
      {shop && page.product ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            if (page.product)
              void run({ type: "site.product", siteId: site.id, productId: page.product.id });
          }}
        >
          <RefreshCwIcon />
          {gt`Update price and photos`}
        </Button>
      ) : null}
      {page.remote ? (
        <p className="text-xs text-muted-foreground">
          {page.remote.state === "uncertain"
            ? gt`Shopify stopped answering when this was sent. Choose Send page to check whether it arrived.`
            : page.remote.live
              ? gt`Linked to a live page in Shopify`
              : gt`Linked to a hidden page in Shopify`}
        </p>
      ) : null}
      {page.remote?.state === "linked" && page.remote.live ? (
        <Button
          size="sm"
          variant="ghost-muted"
          onClick={() =>
            void run({ type: "page.publish", siteId: site.id, pageId: page.id, live: false })
          }
        >{gt`Hide from customers`}</Button>
      ) : null}
      <Dialog
        open={adding !== null}
        onOpenChange={(open) => {
          if (!open) add(null);
        }}
      >
        <DialogPopup data-studio-paper="" className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {adding === "copy" ? gt`Copy a page from Shopify` : gt`Choose a product`}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {shop && adding === "product" ? (
              <>
                <StudioSearch label={gt`Search products`} value={search} change={setSearch} />
                <ProductGrid
                  key={search}
                  environmentId={environmentId}
                  shopId={shop.id}
                  query={search.trim().slice(0, 200)}
                  show={(productId) =>
                    void bring({ type: "site.product", siteId: site.id, productId })
                  }
                />
              </>
            ) : null}
            {shop && adding === "copy" ? (
              <StorePages
                environmentId={environmentId}
                shopId={shop.id}
                choose={(id) => void bring({ type: "site.pull", siteId: site.id, pageId: id })}
              />
            ) : null}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </Group>
  );
}

export function StorePages({
  environmentId,
  shopId,
  choose,
}: {
  environmentId: EnvironmentId;
  shopId: string;
  choose: (id: string, title: string) => void;
}) {
  const gt = useGT();
  const { data, error, refresh } = useEnvironmentQuery(
    serverEnvironment.studioLook({ environmentId, input: { type: "shop.pages", shopId } }),
  );
  if (!data?.shopPages)
    return error ? (
      <p role="alert" className="flex items-center gap-2 text-sm">
        {error}
        <Button size="sm" variant="outline" onClick={refresh}>{gt`Try again`}</Button>
      </p>
    ) : (
      <Activity />
    );
  return (
    <div className="grid gap-1">
      <p className="mb-2 text-sm text-muted-foreground">
        {gt`The page is copied here. The one in your store stays as it is until you send changes.`}
      </p>
      {data.shopPages.map((page) => (
        <button
          key={page.id}
          type="button"
          onClick={() => choose(page.id, page.title)}
          className="flex min-w-0 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-start text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <span className="min-w-0 flex-1 truncate" dir="auto">
            {page.title}
          </span>
          <span className="text-xs text-muted-foreground">{page.live ? gt`Live` : gt`Hidden`}</span>
        </button>
      ))}
      {data.shopPages.length ? null : (
        <p className="text-sm">{gt`This store has no pages to copy.`}</p>
      )}
    </div>
  );
}

function PageFields({ site, page, edit }: { site: StudioSite; page: StudioSitePage; edit: Edit }) {
  const gt = useGT();
  const openStore = useOpenStore();
  const gaps = {
    empty: gt`Add a section. This page is empty.`,
    unlisted: gt`The product is not on the online store, so nobody can buy it yet.`,
    sold_out: gt`The product is sold out.`,
    free: gt`A variant has no price.`,
    answers: gt`Answer the open questions, or remove them. Unanswered ones stay hidden.`,
    source: gt`Say where the customer quote comes from.`,
    alt: gt`Describe every picture for people who cannot see it.`,
    description: gt`Add a short description for search results.`,
  } satisfies Record<PageGap, string>;
  const left = pageGaps(page);
  return (
    <>
      {left.length ? (
        <Group title={gt`Before you share it`}>
          <ul className="grid list-disc gap-1.5 ps-4 text-sm text-muted-foreground">
            {left.map((gap) => (
              <li key={gap}>{gaps[gap]}</li>
            ))}
          </ul>
        </Group>
      ) : null}
      <Group
        title={gt`Details`}
        action={
          site.pages.length > 1 ? (
            <IconAction
              label={gt`Remove page`}
              onClick={() => {
                void edit({ type: "page.remove", pageId: page.id });
                openStore(site.id);
              }}
            >
              <Trash2Icon />
            </IconAction>
          ) : undefined
        }
      >
        <DraftLine
          label={gt`Title`}
          value={page.title}
          save={(title) => {
            if (title.trim())
              void edit({
                type: "page.update",
                pageId: page.id,
                title: title.trim().slice(0, 200),
              });
          }}
        />
        {page.kind === "home" ? null : (
          <DraftLine
            ltr
            label={gt`Address`}
            value={page.handle}
            save={(handle) => void edit({ type: "page.update", pageId: page.id, handle })}
          />
        )}
        <DraftLine
          label={gt`Description for search`}
          value={page.description}
          save={(description) => void edit({ type: "page.update", pageId: page.id, description })}
        />
      </Group>
    </>
  );
}

const KINDS = [
  "hero",
  "product",
  "story",
  "benefits",
  "steps",
  "gallery",
  "videos",
  "products",
  "faq",
  "quote",
  "text",
  "notice",
  "html",
] as const satisfies ReadonlyArray<StudioSectionKind>;

const reveal = (item: Element | null) => item?.scrollIntoView({ block: "nearest" });

function Sections({
  site,
  page,
  edit,
  projects,
  shop,
  start,
}: {
  site: StudioSite;
  page: StudioSitePage;
  edit: Edit;
  projects: ReturnType<typeof useNewProject>;
  shop: StudioShop | null;
  /** The section to open at first. */
  start: string | null;
}) {
  const gt = useGT();
  const names = useSectionNames();
  const [open, setOpen] = useState(start);
  const offered = [
    ...new Map(
      (page.product ? [page.product, ...productsOf(site)] : productsOf(site))
        .flatMap((product) => product.images)
        .map((image) => [image.url, image]),
    ).values(),
  ];
  const add = (kind: StudioSectionKind) => {
    const sectionId = randomUUID();
    void edit({ type: "section.add", pageId: page.id, sectionId, kind });
    setOpen(sectionId);
  };
  return (
    <Group
      title={gt`Sections`}
      action={
        <Menu>
          <MenuTrigger render={<Button size="sm" variant="ghost-muted" />}>
            <PlusIcon />
            {gt`Add section`}
          </MenuTrigger>
          <MenuPopup align="end">
            {KINDS.filter(
              (kind) =>
                (kind !== "product" || page.product) &&
                (kind !== "products" || productsOf(site).length),
            ).map((kind) => (
              <MenuItem key={kind} onClick={() => add(kind)}>
                {names[kind]}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      }
    >
      <ul className="grid gap-1.5">
        {page.sections.map((section, index) => {
          const shown = open === section.id;
          const move = (by: number) =>
            void edit({
              type: "section.move",
              pageId: page.id,
              sectionId: section.id,
              index: index + by,
            });
          return (
            <li
              key={section.id}
              ref={section.id === start ? reveal : null}
              className="rounded-xl border bg-card"
            >
              <button
                type="button"
                aria-expanded={shown}
                onClick={() => setOpen(shown ? null : section.id)}
                className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl p-2.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="grid min-w-0 flex-1">
                  <span className="text-sm font-medium">{names[section.kind]}</span>
                  {section.title || section.text ? (
                    <span className="truncate text-xs text-muted-foreground" dir="auto">
                      {section.title || section.text.slice(0, 120)}
                    </span>
                  ) : null}
                </span>
                <ChevronDownIcon className={cn("size-4 shrink-0", shown && "rotate-180")} />
              </button>
              {shown ? (
                <div className="grid gap-3 border-t p-3">
                  <SectionFields
                    section={section}
                    offered={offered}
                    addVideos={
                      <AddVideos
                        projects={projects}
                        shop={shop}
                        clientId={site.clientId}
                        at={{ siteId: site.id, pageId: page.id, sectionId: section.id }}
                        taken={new Set(section.videos?.map(({ assetId }) => assetId))}
                      />
                    }
                    save={(patch) =>
                      void edit({
                        type: "section.update",
                        pageId: page.id,
                        sectionId: section.id,
                        patch,
                      })
                    }
                  />
                  <span className="flex items-center gap-1">
                    <IconAction label={gt`Move up`} disabled={index === 0} onClick={() => move(-1)}>
                      <ArrowUpIcon />
                    </IconAction>
                    <IconAction
                      label={gt`Move down`}
                      disabled={index === page.sections.length - 1}
                      onClick={() => move(1)}
                    >
                      <ArrowDownIcon />
                    </IconAction>
                    <span className="ms-auto">
                      <IconAction
                        label={gt`Remove section`}
                        onClick={() =>
                          void edit({
                            type: "section.remove",
                            pageId: page.id,
                            sectionId: section.id,
                          })
                        }
                      >
                        <Trash2Icon />
                      </IconAction>
                    </span>
                  </span>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Group>
  );
}

function Style({ site, edit }: { site: StudioSite; edit: Edit }) {
  const gt = useGT();
  const { style } = site;
  const color = (label: string, key: "accent" | "paper") => (
    <label className="grid min-w-0 flex-1 gap-1 text-xs text-muted-foreground">
      {label}
      <DraftInput
        type="color"
        size="sm"
        value={style[key].toLowerCase()}
        onCommit={(value) => void edit({ type: "site.update", style: { [key]: value } })}
      />
    </label>
  );
  return (
    <Group title={gt`Style`}>
      <DraftLine
        label={gt`Site name`}
        value={site.name}
        save={(name) => {
          if (name.trim()) void edit({ type: "site.update", name: name.trim().slice(0, 64) });
        }}
      />
      <span className="flex gap-3">
        {color(gt`Accent`, "accent")}
        {color(gt`Background`, "paper")}
      </span>
      <span className="flex flex-wrap gap-2">
        <ToggleGroup
          aria-label={gt`Lettering`}
          size="sm"
          value={[style.type]}
          onValueChange={([type]) => {
            if (type === "sans" || type === "rounded")
              void edit({ type: "site.update", style: { type } });
          }}
        >
          <Toggle value="sans">{gt`Sans`}</Toggle>
          <Toggle value="rounded">{gt`Rounded`}</Toggle>
        </ToggleGroup>
        <ToggleGroup
          aria-label={gt`Corners`}
          size="sm"
          value={[style.corners]}
          onValueChange={([corners]) => {
            if (corners === "round" || corners === "square")
              void edit({ type: "site.update", style: { corners } });
          }}
        >
          <Toggle value="round">{gt`Round`}</Toggle>
          <Toggle value="square">{gt`Square`}</Toggle>
        </ToggleGroup>
      </span>
    </Group>
  );
}

function RemoveSite({ site, remove }: { site: StudioSite; remove: () => Promise<unknown> }) {
  const gt = useGT();
  const openStore = useOpenStore();
  const [asking, ask] = useState(false);
  return (
    <div className="p-4">
      <Button size="sm" variant="ghost-destructive" onClick={() => ask(true)}>
        <Trash2Icon />
        {gt`Delete site`}
      </Button>
      <Dialog open={asking} onOpenChange={ask}>
        <DialogPopup data-studio-paper="" className="max-w-md">
          <DialogHeader>
            <DialogTitle>{gt`Delete ${{ name: site.name }}?`}</DialogTitle>
            <DialogDescription>
              {gt`This removes the site and its history from Fieldwork and cannot be undone. Pages already in Shopify stay there.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => ask(false)}>{gt`Cancel`}</Button>
            <Button
              variant="destructive"
              onClick={() =>
                void remove().then((done) => {
                  ask(false);
                  if (done) openStore();
                })
              }
            >{gt`Delete site`}</Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
