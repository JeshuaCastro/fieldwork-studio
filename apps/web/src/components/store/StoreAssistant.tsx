import {
  AuthProvidersManageScope,
  AuthOrchestrationOperateScope,
  type StudioShop,
  type StudioSiteSummary,
  type ThreadId,
} from "@t3tools/contracts";
import { useEnvironmentScope } from "../../state/session";
import { sizedImage } from "@t3tools/shared/studio/storefront";
import { useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { ComposerPlaceholderContext } from "../../composerPlaceholder";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { serviceNames } from "@t3tools/client-runtime/studio-files";
import {
  Maximize2Icon,
  MinusIcon,
  PanelsTopLeftIcon,
  RocketIcon,
  PackageIcon,
  FilePenLineIcon,
  ShirtIcon,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { FieldMark } from "../FieldworkDetails";
import { companyCover } from "../studio/companyCover";
import { CreationDesk } from "../studio/StudioArtwork";
import { IconAction } from "../studio/IconAction";
import { Activity } from "../studio/StudioLoading";
import type { useNewProject } from "../studio/newProject";
import { useStudioAgent } from "../studio/useStudioAgent";
import styles from "../studio/studio.module.css";
import { Button } from "../ui/button";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { StoreChat } from "./StoreChat";
import { StoreConnect } from "./StoreConnect";
import { CatalogAction } from "./CatalogAction";

const ThreadPane = lazy(() => import("../workflows/WorkflowThreadPane"));
type Projects = ReturnType<typeof useNewProject>;

export function StoreAssistant({
  projects,
  showPrintful,
  shop,
  sites,
  connected,
  view,
  show,
  edit,
}: {
  projects: Projects;
  showPrintful: () => void;
  shop: StudioShop | undefined;
  sites: readonly StudioSiteSummary[];
  connected: (id: string) => void;
  view: string;
  show: (view: string) => void;
  edit: () => void;
}) {
  const gt = useGT();
  const [site, build] = useState(true);
  const canManage = useEnvironmentScope(projects.environmentId, AuthProvidersManageScope);
  const canOperate = useEnvironmentScope(projects.environmentId, AuthOrchestrationOperateScope);
  const printful =
    canManage && canOperate ? (
      <Button size="sm" variant="ghost-muted" onClick={showPrintful}>
        <ShirtIcon />
        {serviceNames.printful}
      </Button>
    ) : null;
  const [linked, link] = useState<ThreadId>();
  const [expanded, expand] = useState(false);
  const thread = shop?.threadId ?? linked;
  const company = projects.company;
  const cover = company && companyCover(projects, company.id);
  const catalog = useEnvironmentQueryData(
    shop
      ? serverEnvironment.studioLook({
          environmentId: projects.environmentId,
          input: { type: "shop.products", shopId: shop.id, query: "" },
        })
      : null,
  );
  const artwork = [
    ...new Set([
      ...(cover ? [cover] : []),
      ...(catalog?.shopProducts?.items ?? []).flatMap((item) =>
        item.image ? [sizedImage(item.image.url, 320)] : [],
      ),
      ...sites.flatMap((item) => (item.image ? [sizedImage(item.image.url, 320)] : [])),
    ]),
  ].slice(0, 3);
  const second = shop ? "store" : "connect";
  return (
    <>
      <div className="chat-composer-lane w-[100cqi] shrink-0 self-center">
        <CreationDesk
          scene="store"
          artwork={artwork}
          busy={projects.opening}
          modes={
            <ToggleGroup
              size="sm"
              aria-label={gt`Store tools`}
              value={[site ? "site" : second]}
              onValueChange={([next]) => {
                if (!next) return;
                if (next === "store" && thread) {
                  expand(true);
                  return;
                }
                build(next === "site");
              }}
            >
              <Toggle value="site">{gt`Build a site`}</Toggle>
              <Toggle value={second}>{shop ? gt`Store chat` : gt`Connect Shopify`}</Toggle>
            </ToggleGroup>
          }
        >
          {!shop && !site ? (
            <StoreConnect
              projects={projects}
              clientId={company?.id ?? null}
              connected={connected}
            />
          ) : (
            <StoreChat
              primary
              key={site ? "site" : "store"}
              shop={shop ?? null}
              projects={projects}
              sites={sites}
              dashboard={!site}
              {...(!site
                ? {
                    onLinked: (id: ThreadId) => {
                      link(id);
                      build(true);
                      expand(true);
                    },
                  }
                : {})}
            />
          )}
          {shop ? (
            <div
              className={
                styles.shortcuts + " flex min-w-0 flex-wrap items-center justify-center gap-2"
              }
              role="group"
              aria-label={gt`Store views`}
            >
              <Button
                size="sm"
                variant="ghost-muted"
                aria-pressed={view === "launches"}
                onClick={() => show("launches")}
              >
                <RocketIcon />
                {gt`Launches`}
              </Button>
              <Button
                size="sm"
                variant="ghost-muted"
                aria-pressed={view === "products"}
                onClick={() => show("products")}
              >
                <PackageIcon />
                {gt`Products`}
              </Button>
              <CatalogAction projects={projects} compact />
              {printful}
              <Button
                size="sm"
                variant="ghost-muted"
                aria-pressed={view === "sites"}
                onClick={() => show("sites")}
              >
                <PanelsTopLeftIcon />
                {gt`Sites`}
              </Button>
              <Button size="sm" variant="ghost-muted" onClick={edit}>
                <FilePenLineIcon />
                {gt`Edit Shopify page`}
              </Button>
            </div>
          ) : canOperate ? (
            <div className={styles.shortcuts + " flex flex-wrap justify-center"}>
              <CatalogAction projects={projects} compact />
              {printful}
            </div>
          ) : null}
        </CreationDesk>
      </div>
      {shop && thread ? (
        <Conversation
          projects={projects}
          shop={shop}
          thread={thread}
          expanded={expanded}
          expand={expand}
        />
      ) : null}
    </>
  );
}

function Conversation({
  projects,
  shop,
  thread,
  expanded,
  expand,
}: {
  projects: Projects;
  shop: StudioShop;
  thread: ThreadId;
  expanded: boolean;
  expand: (value: boolean) => void;
}) {
  const gt = useGT();
  const { environmentId } = projects;
  const { openPage } = useStudioAgent(environmentId, null, projects.run);
  if (!expanded)
    return (
      <div className="fixed end-6 bottom-6 z-10">
        <Button variant="send" size="sm-pill" onClick={() => expand(true)}>
          <FieldMark name="chats" />
          {gt`Resume store chat`}
        </Button>
      </div>
    );
  return (
    <aside
      data-studio-chat=""
      aria-label={gt`Store chat`}
      className="fixed end-6 bottom-6 z-10 flex max-h-[calc(100vh-6rem)] w-[min(27rem,90%)] flex-col overflow-hidden rounded-2xl border bg-background shadow-xl"
    >
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <FieldMark name="chats" />
        <span className="me-auto truncate text-sm font-medium" dir="auto">
          {shop.name}
        </span>
        <IconAction label={gt`Open full chat`} onClick={() => openPage(thread)}>
          <Maximize2Icon />
        </IconAction>
        <IconAction label={gt`Minimize chat`} onClick={() => expand(false)}>
          <MinusIcon />
        </IconAction>
      </div>
      <div className="flex h-[min(35rem,65vh)] min-h-0 flex-col">
        <Suspense fallback={<Activity />}>
          <ComposerPlaceholderContext value={gt`Ask about products, posts or sales…`}>
            <ThreadPane
              viaEnvironmentId={environmentId}
              threadRef={scopeThreadRef(environmentId, thread)}
            />
          </ComposerPlaceholderContext>
        </Suspense>
      </div>
    </aside>
  );
}
