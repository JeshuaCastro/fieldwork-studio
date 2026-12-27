import type { StudioShop } from "@t3tools/contracts";
import { BUILD_SCOPES, shopDomainOf, shopPermissions } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import { ArrowRightIcon, CheckIcon, ExternalLinkIcon, CopyIcon } from "lucide-react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { ComposerSurface } from "../chat/ComposerSurface";
import { Dialog, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import styles from "../studio/studio.module.css";
import { PROMPT_STYLE } from "../studio/StudioAgentComposer";
import { Checkbox } from "../ui/checkbox";
import { ensureLocalApi } from "../../localApi";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEffect, useRef, useState } from "react";
import { BrandLogo } from "../studio/BrandLogo";
import type { useNewProject } from "../studio/newProject";
import { Activity } from "../studio/StudioLoading";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ToggleGroup, Toggle } from "../ui/toggle-group";

export function StoreConnect({
  projects,
  clientId,
  shop,
  want,
  close,
  connected,
}: {
  projects: ReturnType<typeof useNewProject>;
  clientId: string | null;
  shop?: StudioShop | undefined;
  /** Access the person was just asked to allow, ticked for them. */
  want?: "sales" | "files" | "build" | undefined;
  close?: () => void;
  connected?: (id: string) => void;
}) {
  const gt = useGT();
  const [domain, setDomain] = useState(shop?.domain ?? "");
  const {
    data: registration,
    error: registrationError,
    refresh,
  } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId: projects.environmentId,
      input: { type: "shop.signInStatus" },
    }),
  );
  const [picked, setKind] = useState<StudioShop["credential"]>();
  // A connected store has its address already.
  const known = shop && (registration || registrationError);
  const method = picked ?? (known ? (registration?.canSignIn ? "oauth" : "app") : undefined);
  const [productDrafts, setDrafts] = useState(shop?.scopes.includes("write_products") ?? true);
  const [sales, setSales] = useState(
    want === "sales" || (shop?.scopes.includes("read_orders") ?? true),
  );
  const [files, setFiles] = useState(
    want === "files" || (shop?.scopes.includes("write_files") ?? true),
  );
  const [build, setBuild] = useState(
    want === "build" || (shop?.scopes.includes("write_themes") ?? true),
  );
  const scopes = shopPermissions({
    productDrafts: productDrafts || build,
    sales,
    files,
    build,
  });
  const address = shopDomainOf(domain);
  const finish = (id: string) => {
    connected?.(id);
    close?.();
  };
  const attempt = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Stop checking the browser sign-in when this dialog closes.
  useEffect(() => {
    return () => {
      attempt.current++;
    };
  }, []);
  const [appId, setAppId] = useState("");
  const [secret, setSecret] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, report] = useState("");
  const save = async () => {
    if (saving) return;
    if (!address)
      return report(
        gt`Paste your Shopify admin link or the .myshopify.com address from Settings → Domains.`,
      );
    report("");
    if (!method) {
      setDomain(address);
      setKind(registration?.canSignIn ? "oauth" : "app");
      return;
    }
    setSaving(true);
    if (method === "oauth") {
      const current = ++attempt.current;
      try {
        const started = await projects.run({
          type: "shop.authorize",
          productDrafts: productDrafts || build,
          sales,
          files,
          build,
          clientId,
          domain: address,
        });
        if (!started?.url || !started.id || current !== attempt.current) return;
        await ensureLocalApi().shell.openExternal(started.url);
        while (current === attempt.current) {
          await new Promise((resolve) => setTimeout(resolve, 1200));
          if (current !== attempt.current) return;
          const result = await projects.run({
            type: "shop.connect",
            clientId,
            domain: address,
            timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
            credential: { type: "oauth", attempt: started.id },
          });
          if (!result || current !== attempt.current) return;
          if (result.id) {
            finish(result.id);
            return;
          }
        }
      } catch {
        if (current === attempt.current) report(gt`Could not open Shopify. Try again.`);
      } finally {
        if (current === attempt.current) setSaving(false);
      }
      return;
    }
    const result = await projects.run({
      type: "shop.connect",
      clientId,
      ...(clientId === null ? { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } : {}),
      domain: address,
      credential:
        method === "app"
          ? { type: "app", appId: appId.trim(), appSecret: secret.trim() }
          : { type: "token", token: secret.trim() },
    });
    setSaving(false);
    if (!result?.id) return;
    setSecret("");
    finish(result.id);
  };
  const change = (next?: StudioShop["credential"]) => {
    setKind(next);
    setSecret("");
    report("");
  };
  const problem = notice || projects.error;
  const [replacing, replace] = useState(false);
  if (shop?.credential === "app" && !shop.statusDetail && !replacing)
    return (
      <MoreAccess
        shop={shop}
        want={want}
        scopes={
          want
            ? scopes
            : shopPermissions({ productDrafts: true, sales: true, files: true, build: true })
        }
        run={projects.run}
        error={projects.error}
        done={() => finish(shop.id)}
        replace={() => replace(true)}
      />
    );
  if (shop && !method && !registrationError && !registration) return <Activity />;
  const linkStyle =
    "inline-flex items-center gap-1 text-foreground underline decoration-border underline-offset-4 hover:decoration-current";
  if (!method)
    return (
      <form
        className="grid gap-2"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <ComposerSurface.Shell>
          <ComposerSurface.Host
            className={
              styles.promptCard +
              " grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1 border border-transparent p-2 pt-3"
            }
          >
            <input
              aria-label={gt`Store address`}
              autoFocus
              required
              readOnly={!!shop}
              dir="ltr"
              spellCheck={false}
              className={PROMPT_STYLE + " pb-6"}
              placeholder={gt`Paste a Shopify admin link or your-store.myshopify.com`}
              value={domain}
              onChange={(event) => {
                setDomain(event.target.value);
                report("");
              }}
            />
            <div className={styles.tools + " flex min-h-8 min-w-0 items-center gap-1"}>
              <Button
                variant="ghost-muted"
                size="sm"
                type="button"
                render={
                  <a href="https://admin.shopify.com/" target="_blank" rel="noreferrer noopener" />
                }
              >
                <BrandLogo brand="shopify" />
                {gt`Open Shopify admin`}
                <ExternalLinkIcon />
              </Button>
              {address && domain !== address ? (
                <span className="truncate text-xs text-muted-foreground" dir="ltr">
                  {address}
                </span>
              ) : null}
              <span className="ms-auto">
                <Button
                  type="submit"
                  data-studio-submit=""
                  variant="send"
                  size="sm-pill"
                  disabled={!domain.trim() || (!registration && !registrationError)}
                >
                  {gt`Continue`}
                  <ArrowRightIcon />
                </Button>
              </span>
            </div>
          </ComposerSurface.Host>
        </ComposerSurface.Shell>
        {registrationError ? (
          <div role="alert" className="flex items-center justify-center gap-2 text-sm">
            {gt`Couldn’t check sign-in options.`}
            <Button type="button" size="sm" onClick={refresh}>{gt`Retry`}</Button>
          </div>
        ) : null}
        {problem ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            {problem}
          </p>
        ) : null}
        {!close ? (
          <p className="pt-1 text-center text-sm text-muted-foreground">
            {clientId === null
              ? gt`We’ll use the store’s name and currency to set up your company.`
              : gt`Use your catalog and edit a local copy of your pages. Connecting won’t change the live store.`}
          </p>
        ) : null}
      </form>
    );
  const access = (
    <div className="grid gap-3 rounded-xl border bg-muted/30 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{gt`Read products and edit store pages`}</span>
        {method === "app" ? <CopyScopes key={scopes} scopes={scopes} /> : null}
      </div>
      <label className="flex items-center gap-2">
        <Checkbox checked={productDrafts || build} disabled={build} onCheckedChange={setDrafts} />
        {gt`Create product drafts from CJ or by hand`}
      </label>
      <label className="flex items-center gap-2">
        <Checkbox checked={sales} onCheckedChange={setSales} />
        {gt`Read orders and visits to see what your posts sell`}
      </label>
      <label className="flex items-center gap-2">
        <Checkbox checked={files} onCheckedChange={setFiles} />
        {gt`Add Studio pictures and videos to your store’s files`}
      </label>
      <label className="flex items-center gap-2">
        <Checkbox checked={build} onCheckedChange={setBuild} />
        {gt`Build your store: theme, products on sale and menu`}
      </label>
    </div>
  );
  const form = (
    <form
      className="grid gap-5"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="flex items-center gap-3 pe-5">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl border bg-background shadow-xs">
          <BrandLogo brand="shopify" className="size-6" />
        </span>
        <div className="grid min-w-0">
          <h2 className="truncate text-xl font-semibold tracking-tight">
            {!shop
              ? gt`Connect Shopify`
              : shop.statusDetail
                ? gt`Reconnect ${{ name: shop.name }}`
                : gt`Access to ${{ name: shop.name }}`}
          </h2>
          <span dir="ltr" className="truncate text-sm text-muted-foreground">
            {address}
          </span>
        </div>
        {!shop ? (
          <span className="ms-auto">
            <Button
              type="button"
              size="sm"
              variant="ghost-muted"
              disabled={saving}
              onClick={() => change()}
            >{gt`Change store`}</Button>
          </span>
        ) : null}
      </div>
      {want ? (
        <p className="text-sm">
          {want === "build"
            ? gt`To build your store, Shopify has to let Fieldwork add a theme, put products on sale and change the menu.`
            : want === "files"
              ? gt`To put a picture or video on a page, Shopify has to let Fieldwork add it to your store’s files.`
              : gt`To show what each post sells, Shopify has to let Fieldwork read orders and visits.`}
        </p>
      ) : null}
      <fieldset disabled={saving} className="grid gap-4">
        <ToggleGroup
          size="sm"
          aria-label={gt`Sign in with`}
          value={[method]}
          onValueChange={([next]) => {
            if (next === "oauth" || next === "app" || next === "token") change(next);
          }}
        >
          {registration?.canSignIn ? <Toggle value="oauth">{gt`Shopify`}</Toggle> : null}
          <Toggle value="app">{gt`Your Shopify app`}</Toggle>
          <Toggle value="token">{gt`Admin API token`}</Toggle>
        </ToggleGroup>
        {method === "token" ? (
          <p className="text-sm text-muted-foreground">{gt`Use the Admin API access token from an existing custom app installed on this store.`}</p>
        ) : method === "oauth" ? (
          access
        ) : (
          <>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {gt`Use the credentials from your installed app’s Settings in the`}{" "}
              <a
                className={linkStyle}
                href="https://dev.shopify.com/dashboard"
                target="_blank"
                rel="noreferrer noopener"
              >
                {gt`Dev Dashboard`}
                <ExternalLinkIcon className="size-3" />
              </a>
              .
            </p>
            <details className="text-sm" open={want !== undefined}>
              <summary className="cursor-pointer font-medium">{gt`Set up an app or change permissions`}</summary>
              <div className="mt-3 grid gap-3">
                <p>{gt`Create or open Fieldwork in the same organization as your store.`}</p>
                {access}
                <p className="text-muted-foreground">{gt`Paste the scopes into a new version, release it and install the app on your store.`}</p>
              </div>
            </details>
          </>
        )}
        {method !== "oauth" ? (
          <div className="flex flex-wrap gap-3">
            {method === "app" ? (
              <label className="grid min-w-40 flex-1 gap-1.5 text-sm font-medium">
                {gt`Client ID`}
                <Input
                  required
                  dir="ltr"
                  spellCheck={false}
                  value={appId}
                  onChange={(e) => setAppId(e.target.value)}
                />
              </label>
            ) : null}
            <label className="grid min-w-40 flex-1 gap-1.5 text-sm font-medium">
              {method === "app" ? gt`Client secret` : gt`Access token`}
              <Input
                required
                type="password"
                autoComplete="new-password"
                value={secret}
                onChange={(event) => setSecret(event.target.value)}
              />
            </label>
          </div>
        ) : null}
      </fieldset>
      {method === "oauth" && saving ? (
        <p
          role="status"
          className="text-sm text-muted-foreground"
        >{gt`Approve access in your browser. This window will update automatically.`}</p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {method !== "oauth" ? (
          <span className="me-auto text-xs text-muted-foreground">{gt`Saved in Fieldwork’s secret storage.`}</span>
        ) : null}
        {close ? <Button type="button" variant="ghost" onClick={close}>{gt`Cancel`}</Button> : null}
        <Button
          type="submit"
          variant="send"
          disabled={
            saving || (method !== "oauth" && !secret.trim()) || (method === "app" && !appId.trim())
          }
        >
          {saving ? <Activity /> : null}
          {saving ? gt`Checking…` : method === "oauth" ? gt`Continue with Shopify` : gt`Connect`}
        </Button>
      </div>
    </form>
  );
  if (close) return form;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && (!saving || method === "oauth")) {
          attempt.current++;
          setSaving(false);
          change();
        }
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-xl">
        <DialogPanel>
          <DialogTitle className="sr-only">{gt`Shopify access`}</DialogTitle>
          {form}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/** A saved app keeps its keys, so more access takes a new version in Shopify and one check here. */
function MoreAccess({
  shop,
  want,
  scopes,
  run,
  error,
  done,
  replace,
}: {
  shop: StudioShop;
  want: "sales" | "files" | "build" | undefined;
  scopes: string;
  run: ReturnType<typeof useNewProject>["run"];
  error: string | null;
  done: () => void;
  replace: () => void;
}) {
  const gt = useGT();
  const [state, setState] = useState<"idle" | "checking" | "checked">("idle");
  const missing = (
    want === "build"
      ? ["write_products", ...BUILD_SCOPES]
      : want === "files"
        ? ["write_files"]
        : want === "sales"
          ? ["read_orders", "read_reports"]
          : scopes.split(/[\s,]+/u).filter(Boolean)
  ).filter(
    // Shopify leaves out a read permission that its write permission already covers.
    (scope) =>
      !shop.scopes.includes(scope) && !shop.scopes.includes(scope.replace(/^read_/u, "write_")),
  );
  const steps = [
    { text: gt`Copy the list of permissions.`, action: <CopyScopes scopes={scopes} /> },
    {
      text: gt`In your app, make a new version, paste the list into its scopes, release it and approve the update in your store.`,
      action: (
        <Button
          size="sm"
          variant="outline"
          render={
            <a href="https://dev.shopify.com/dashboard" target="_blank" rel="noreferrer noopener" />
          }
        >
          {gt`Open your app`}
          <ExternalLinkIcon />
        </Button>
      ),
    },
  ];
  return (
    <div className="grid gap-4 text-sm">
      <div className="grid gap-1 pe-6">
        <h2 className="text-lg font-semibold tracking-tight">
          {want === "build"
            ? gt`Let Fieldwork build your store`
            : want === "files"
              ? gt`Let Fieldwork add pictures and videos`
              : want === "sales"
                ? gt`Let Fieldwork see what sells`
                : gt`Give Fieldwork full access`}
        </h2>
        <p className="text-muted-foreground">
          {want
            ? gt`Your app stays connected. Shopify only needs to allow it a little more.`
            : gt`Products, sales and visits, and pictures for your pages. Your app stays connected.`}
        </p>
      </div>
      {missing.length ? (
        <ol className="grid gap-2">
          {steps.map(({ text, action }, index) => (
            <li key={text} className="flex items-center gap-3 rounded-xl bg-muted/50 p-3">
              <span className="w-4 shrink-0 text-center font-medium tabular-nums">{index + 1}</span>
              <span className="min-w-0 flex-1">{text}</span>
              {action}
            </li>
          ))}
        </ol>
      ) : (
        <p role="status" className="flex items-center gap-2">
          <CheckIcon className="size-4 text-success-foreground" />
          {gt`All set. ${{ name: shop.name }} allows it now.`}
        </p>
      )}
      {state === "checked" && missing.length ? (
        <p role="alert">{gt`Shopify still hasn’t allowed ${{ scopes: missing.join(", ") }}. A new version can take a minute.`}</p>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {missing.length ? (
          <>
            <span className="me-auto">
              <Button variant="ghost-muted" onClick={replace}>{gt`Use other credentials`}</Button>
            </span>
            <Button
              variant="send"
              disabled={state === "checking"}
              onClick={() => {
                setState("checking");
                void run({ type: "shop.refresh", shopId: shop.id }).then(() => setState("checked"));
              }}
            >
              {state === "checking" ? <Activity /> : null}
              {gt`I’ve updated it`}
            </Button>
          </>
        ) : (
          <>
            <span className="me-auto">
              <Button variant="ghost-muted" onClick={replace}>{gt`Use other credentials`}</Button>
            </span>
            <Button variant="send" onClick={done}>{gt`Done`}</Button>
          </>
        )}
      </div>
    </div>
  );
}

function CopyScopes({ scopes }: { scopes: string }) {
  const gt = useGT();
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  return (
    <Button variant="outline" size="sm" type="button" onClick={() => copyToClipboard(scopes)}>
      <CopyIcon />
      {isCopied ? gt`Copied` : gt`Copy scopes`}
    </Button>
  );
}
