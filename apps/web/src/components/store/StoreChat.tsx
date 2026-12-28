import type { ModelSelection, StudioShop, StudioSiteSummary, ThreadId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { ArrowRightIcon, ArrowUpIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useComposerDraftStore } from "../../composerDraftStore";
import { isProviderInstancePickerReady } from "../../providerInstances";
import { useEnvironmentQueryData } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { ComposerSurface } from "../chat/ComposerSurface";
import { shortName, type useNewProject } from "../studio/newProject";
import { StudioAgentModel, StudioAgentPrompt, PROMPT_STYLE } from "../studio/StudioAgentComposer";
import { Activity } from "../studio/StudioLoading";
import { useStudioAgent } from "../studio/useStudioAgent";
import { Button } from "../ui/button";
import { Choice } from "../studio/Choice";
import styles from "../studio/studio.module.css";
import { useOpenStore } from "./openStore";

type Projects = ReturnType<typeof useNewProject>;
const drafts = new Map<string, string>();
export function writeSelection(
  environmentId: Projects["environmentId"],
  threadId: ThreadId,
  line: string,
) {
  const store = useComposerDraftStore.getState();
  const ref = scopeThreadRef(environmentId, threadId);
  const before = store.getComposerDraft(ref)?.prompt ?? "";
  store.setPrompt(ref, (before ? before + "\n" : "") + line + " ");
}

const draftKey = (
  environmentId: Projects["environmentId"],
  companyId: string | undefined,
  shopId: string | undefined,
  siteId: string | undefined,
  dashboard: boolean,
) => JSON.stringify([environmentId, companyId, shopId, siteId, dashboard]);

/** Leaves a request in a site's chat box for the person to read, change and send. */
export function askSiteChat(
  { environmentId }: Projects,
  shop: StudioShop,
  site: StudioSiteSummary,
  text: string,
) {
  if (site.threadId) writeSelection(environmentId, site.threadId, text);
  else drafts.set(draftKey(environmentId, site.clientId, shop.id, site.id, false), text);
}

/** Use the Studio composer until a real thread exists. All following turns use ChatView. */
export function StoreChat({
  projects,
  shop,
  site,
  pageId,
  sites = [],
  onLinked,
  reference,
  clearReference,
  dashboard = false,
  primary = false,
}: {
  dashboard?: boolean;
  primary?: boolean;
  projects: Projects;
  shop: StudioShop | null;
  site?: StudioSiteSummary | undefined;
  pageId?: string;
  sites?: readonly StudioSiteSummary[];
  onLinked?: (thread: ThreadId) => void;
  reference?: string;
  clearReference?: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const open = useOpenStore();
  const { environmentId, run, guard, opening } = projects;
  const company = site ? projects.companies.find((c) => c.id === site.clientId) : projects.company;
  const [chosen, choose] = useState("");
  const target = site ?? sites.find((s) => s.id === chosen);
  const key = draftKey(environmentId, company?.id, shop?.id, site?.id, dashboard);
  const catalog = useEnvironmentQueryData(
    shop && !site && !dashboard
      ? serverEnvironment.studioLook({
          environmentId,
          input: { type: "shop.products", shopId: shop.id, query: "" },
        })
      : null,
  );
  const products = catalog?.shopProducts?.items ?? [];
  const [featured, feature] = useState("");
  const product = target ? undefined : products.find((item) => item.id === featured);
  const [text, setText] = useState(() => drafts.get(key) ?? "");
  const [notice, warn] = useState("");
  const write = (value: string) => {
    setText(value);
    if (value) drafts.set(key, value);
    else drafts.delete(key);
    warn("");
  };
  const [selection, select] = useState<ModelSelection>();
  const [picking, pick] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const prior = dashboard
    ? shop?.threadId
    : (target?.threadId ??
      projects.data?.campaigns.find((c) => c.id === target?.campaignId)?.threadId);
  const { setup } = useStudioAgent(
    environmentId,
    prior ? { id: target?.id ?? "", threadId: prior, projectId: null } : null,
    run,
    undefined,
    company,
  );
  const model = selection ?? setup.chat;
  const ready =
    model &&
    setup.canStart &&
    setup.entries.some(
      (e) => e.instanceId === model.instanceId && isProviderInstancePickerReady(e),
    );
  const configure = () =>
    setup.canStart
      ? void navigate({ to: "/settings/providers", search: { environmentId } })
      : void navigate({ to: "/welcome", hash: `agents:${environmentId}` });
  const submit = () =>
    void guard(async () => {
      if (!ready || !model) return configure();
      const request =
        text.trim() ||
        (product
          ? gt`Build the store around the ${{ title: product.title }} product page. Start with the mobile purchase flow, show the outcome and real product evidence, and answer the main buying question. Then connect the homepage. Use verified store facts only.`
          : "");
      if (!request) return box.current?.focus();
      if (dashboard && shop) {
        const threadId = shop.threadId ?? (await setup.startSiteChat(model, shop.name));
        if (!threadId || !(await run({ type: "shop.chat", shopId: shop.id, threadId }))) return;
        const message = gt`Shopify · ${{ name: shop.name }}` + "\n" + request;
        if (!(await setup.send(model, message, { threadId })))
          writeSelection(environmentId, threadId, message);
        write("");
        onLinked?.(threadId);
        return;
      }
      const name =
        target?.name ??
        product?.title.slice(0, 64).trim() ??
        (shop?.name || company?.name || gt`Storefront`).slice(0, 54).trim() +
          (sites.length ? " · " + (sites.length + 1) : "");
      const clientId =
        target?.clientId ??
        company?.id ??
        (
          await run({
            type: "client.save",
            name: gt`My brand`,
            currency: "USD",
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          })
        )?.id;
      if (!clientId) return;
      const made = target
        ? null
        : await run({
            type: "site.create",
            custom: true,
            clientId,
            name,
            ...(shop ? { shopId: shop.id } : {}),
            ...(product ? { productIds: [product.id] } : {}),
          });
      const siteId = target?.id ?? made?.id;
      if (!siteId) return;
      const threadId =
        prior ?? (await setup.startSiteChat(model, target?.name ?? (shortName(text) || name)));
      const focus = pageId ?? target?.focusPage ?? made?.firstProductPageId;
      if (
        !threadId ||
        !(await run({ type: "site.chat", siteId, threadId, ...(focus ? { pageId: focus } : {}) }))
      ) {
        if (!target) open(siteId, focus);
        return;
      }
      const message = [!prior && gt`Shopify draft · ${{ name }}`, reference, request]
        .filter(Boolean)
        .join("\n");
      const sent = await setup.send(model, message, { threadId });
      if (!sent) writeSelection(environmentId, threadId, message);
      write("");
      clearReference?.();
      if (onLinked) onLinked(threadId);
      else open(siteId, focus);
    });
  const placeholder = dashboard
    ? gt`Ask about ${{ name: shop?.name ?? "" }}, your products or how a campaign is performing…`
    : target
      ? gt`What should change on this page?`
      : product
        ? gt`Say who it’s for or what to lead with, or just build it…`
        : gt`Describe a storefront, landing page or product you want to feature…`;
  return (
    <div className="grid min-w-0 gap-2">
      <ComposerSurface.Shell>
        <ComposerSurface.Host
          inert={opening}
          aria-busy={opening}
          className={
            styles.promptCard +
            " grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 border border-transparent p-2 pt-3"
          }
        >
          {opening ? <ComposerSurface.SendFeedback /> : null}
          {reference ? (
            <Button
              variant="outline"
              size="xs"
              className="max-w-full justify-self-start"
              onClick={clearReference}
            >
              <span className="truncate">{reference} ×</span>
            </Button>
          ) : null}
          {model ? (
            <StudioAgentPrompt
              environmentId={environmentId}
              setup={setup}
              selection={model}
              box={box}
              text={text}
              write={write}
              placeholder={placeholder}
              sendOnEnter
              submit={submit}
              chooseModel={() => pick(true)}
              add={() =>
                warn(
                  gt`For images, paste a link or attach files in the site chat after the first message.`,
                )
              }
              report={warn}
            />
          ) : (
            <textarea
              autoFocus={primary}
              rows={2}
              aria-label={gt`Your idea`}
              className={PROMPT_STYLE}
              placeholder={placeholder}
              value={text}
              ref={box}
              onChange={(e) => write(e.target.value)}
            />
          )}
          <div className={styles.tools + " flex min-h-8 min-w-0 flex-wrap items-center gap-1"}>
            {!site && !dashboard ? (
              <Choice
                size="sm"
                label={gt`Work on`}
                value={chosen}
                options={[
                  { id: "", name: gt`New site` },
                  ...sites.map((s) => ({ id: s.id, name: s.name })),
                ]}
                onChange={(v) => {
                  choose(v);
                  select(undefined);
                }}
              />
            ) : null}
            {!site && !dashboard && !target && products.length ? (
              <Choice
                size="sm"
                label={gt`Product to feature`}
                value={featured}
                options={[
                  { id: "", name: gt`Any product` },
                  ...products.map((item) => ({ id: item.id, name: item.title })),
                ]}
                onChange={feature}
                {...(products.length > 8 ? { search: gt`Search products` } : {})}
              />
            ) : null}
            {model ? (
              <StudioAgentModel
                environmentId={environmentId}
                setup={setup}
                selection={model}
                text={text}
                open={picking}
                onOpen={pick}
                configure={configure}
                change={(p) => {
                  if (p.text !== undefined) write(p.text);
                  if (p.selection) select(p.selection);
                }}
              />
            ) : null}
            <span className="ms-auto">
              {ready ? (
                <Button
                  variant="send"
                  size={primary ? "sm-pill" : "icon-sm-pill"}
                  data-studio-submit=""
                  aria-label={dashboard ? gt`Send to store chat` : gt`Send to site chat`}
                  disabled={(!text.trim() && !product) || opening}
                  onClick={submit}
                >
                  {opening ? (
                    <Activity />
                  ) : primary ? (
                    <>
                      {dashboard ? gt`Ask store` : target ? gt`Continue` : gt`Build site`}
                      <ArrowRightIcon />
                    </>
                  ) : (
                    <ArrowUpIcon />
                  )}
                </Button>
              ) : (
                <Button
                  size={primary ? "sm-pill" : "sm"}
                  variant={primary ? "send" : "outline"}
                  onClick={configure}
                >
                  {setup.canStart ? gt`Connect a provider` : gt`Open a workspace`}
                </Button>
              )}
            </span>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
      {notice || projects.error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {notice || projects.error}
        </p>
      ) : null}
    </div>
  );
}
