import type { StudioShop, StudioSite } from "@t3tools/contracts";
import { BUILD_SCOPES, designOf } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import type { RunStudio, useNewProject } from "../studio/newProject";
import { Activity } from "../studio/StudioLoading";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { StoreConnect } from "./StoreConnect";

const allows = (shop: StudioShop) =>
  ["write_products", ...BUILD_SCOPES.filter((scope) => scope.startsWith("write_"))].every((scope) =>
    shop.scopes.includes(scope),
  );

/** Takes the whole site to Shopify as a draft, and opens it to customers as a separate choice. */
export function BuildStore({
  projects,
  site,
  shop,
  run,
  error,
  download,
}: {
  projects: ReturnType<typeof useNewProject>;
  site: StudioSite;
  shop: StudioShop;
  run: RunStudio;
  error: string | null;
  /** The way in when Shopify does not let this app write themes. */
  download: () => void;
}) {
  const gt = useGT();
  const [open, show] = useState(false);
  const [doing, start] = useState<"build" | "launch" | null>(null);
  const [failed, fail] = useState(false);
  const [asking, ask] = useState(false);
  const [message, say] = useState("");
  const locked =
    !shop.themeAccess && (!!site.code || (failed && /write_themes/u.test(error ?? "")));
  const theme = site.theme?.shopId === shop.id ? site.theme : null;
  const design = designOf(site);
  const current = theme?.design === design;
  const live = !!theme?.live && current;
  const allowed = allows(shop);
  // Shopify never takes a theme of its own from an app like this, so there is no use in trying first.
  const custom = !!site.code;
  const products = site.pages.flatMap((page) => (page.product ? [page.product.title] : []));
  const act = async (what: "build" | "launch") => {
    start(what);
    fail(false);
    say("");
    const answer = await run(
      what === "build"
        ? { type: "site.build", siteId: site.id }
        : { type: "site.launch", siteId: site.id, replacesLiveTheme: true },
    );
    start(null);
    ask(false);
    fail(!answer);
    if (answer) say(answer.message);
  };
  const editor = theme
    ? `https://${shop.domain}/admin/themes/${theme.themeId.split("/").at(-1)}/editor`
    : null;
  const title = doing
    ? doing === "build"
      ? gt`Building your store`
      : gt`Opening your store`
    : asking
      ? gt`Make this your live store?`
      : live
        ? gt`Your store is live`
        : current
          ? gt`Your store is ready to check`
          : theme
            ? gt`Update your store`
            : gt`Build your store`;
  return (
    <>
      <Button size="sm" variant="send" onClick={() => show(true)}>
        {live ? gt`Store live` : current ? gt`Go live` : theme ? gt`Update store` : gt`Build store`}
      </Button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next || doing) return;
          show(false);
          ask(false);
          fail(false);
        }}
      >
        <DialogPopup data-studio-paper="" className="max-w-lg">
          {!allowed ? (
            <DialogPanel>
              <StoreConnect
                projects={projects}
                clientId={shop.clientId}
                shop={shop}
                want="build"
                close={() => {}}
              />
            </DialogPanel>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{title}</DialogTitle>
                <DialogDescription>
                  {doing
                    ? gt`This takes a minute. You can leave this open.`
                    : asking
                      ? gt`Customers of ${{ name: shop.name }} see it right away. Your current theme stays in Shopify, so you can switch back.`
                      : live
                        ? gt`Changes you make here reach customers when you update the store.`
                        : current
                          ? gt`It is a draft in Shopify. Open it, check it on a phone and a computer, then make it live.`
                          : custom
                            ? gt`Shopify’s own checker looks it over, then it is added next to your current theme. Customers see no change.`
                            : gt`Your home page and product pages go into a copy of your current theme. Customers see no change.`}
                </DialogDescription>
              </DialogHeader>
              <DialogPanel>
                {doing ? (
                  <div className="grid min-h-24 place-content-center">
                    <Activity />
                  </div>
                ) : locked ? (
                  <ThemeAccess
                    shop={shop}
                    run={run}
                    error={error}
                    download={download}
                    saved={() => void act("build")}
                  />
                ) : failed ? (
                  <div role="alert" className="grid justify-items-start gap-3 text-sm">
                    <p className="text-destructive-foreground">
                      {error ?? gt`Shopify did not finish this.`}
                    </p>
                    <p className="text-muted-foreground">
                      {gt`Your live store has not changed its theme. You can also download the theme and upload it in Shopify yourself.`}
                    </p>
                    <Button size="sm" variant="outline" onClick={download}>
                      {gt`Download theme`}
                    </Button>
                  </div>
                ) : (
                  <ul className="grid gap-2 text-sm">
                    <li>
                      {custom
                        ? gt`Every page, the cart and search in this site’s own design`
                        : gt`Home page and ${{ count: products.length }} product pages`}
                    </li>
                    {!custom ? (
                      <li>{gt`Your theme’s own header, cart, search and accounts`}</li>
                    ) : theme && !current ? (
                      <li>{gt`Replaces the draft, with changes made to it in Shopify’s editor`}</li>
                    ) : null}
                    {asking && products.length ? (
                      <li>{gt`Goes on sale: ${{ names: products.join(", ") }}`}</li>
                    ) : null}
                    {asking ? <li>{gt`Links to these pages in your main menu`}</li> : null}
                    {message && live ? <li role="status">{message}</li> : null}
                  </ul>
                )}
              </DialogPanel>
              <DialogFooter>
                <Button
                  variant="ghost"
                  disabled={doing !== null}
                  onClick={() => (asking ? ask(false) : show(false))}
                >
                  {asking ? gt`Back` : gt`Close`}
                </Button>
                {editor && !doing && !asking ? (
                  <Button
                    variant="outline"
                    render={<a href={editor} target="_blank" rel="noreferrer noopener" />}
                  >
                    <ExternalLinkIcon />
                    {gt`Open in Shopify`}
                  </Button>
                ) : null}
                {(live && !doing) || locked ? null : (
                  <Button
                    variant="send"
                    disabled={doing !== null}
                    onClick={() =>
                      asking ? void act("launch") : current ? ask(true) : void act("build")
                    }
                  >
                    {doing ? <Activity /> : null}
                    {asking
                      ? gt`Make it live`
                      : current
                        ? gt`Go live…`
                        : theme
                          ? gt`Update draft`
                          : gt`Build draft`}
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogPopup>
      </Dialog>
    </>
  );
}

/** Shopify writes themes for approved apps only. A store's owner can always do it with a password. */
function ThemeAccess({
  shop,
  run,
  error,
  download,
  saved,
}: {
  shop: StudioShop;
  run: RunStudio;
  error: string | null;
  download: () => void;
  saved: () => void;
}) {
  const gt = useGT();
  const [password, setPassword] = useState("");
  const [state, set] = useState<"idle" | "checking" | "refused">("idle");
  return (
    <form
      className="grid gap-4 text-sm"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        set("checking");
        void run({ type: "shop.themeAccess", shopId: shop.id, password: password.trim() }).then(
          (answer) => {
            set(answer ? "idle" : "refused");
            if (answer) saved();
          },
        );
      }}
    >
      <p>{gt`Shopify needs one more key for themes. It is free, works on this store only, and you can delete it any time.`}</p>
      <ol className="grid gap-2">
        <li className="flex items-center gap-3 rounded-xl bg-muted/50 p-3">
          <span className="min-w-0 flex-1">{gt`Add Shopify’s Theme Access app and create a theme password.`}</span>
          <Button
            size="sm"
            variant="outline"
            render={
              <a
                href="https://apps.shopify.com/theme-access"
                target="_blank"
                rel="noreferrer noopener"
              />
            }
          >
            {gt`Open`}
            <ExternalLinkIcon />
          </Button>
        </li>
        <li className="grid gap-2 rounded-xl bg-muted/50 p-3">
          <label htmlFor="theme-password">{gt`Open the link Shopify emails you and paste the password.`}</label>
          <Input
            id="theme-password"
            type="password"
            autoComplete="off"
            value={password}
            onChange={(event) => setPassword(event.currentTarget.value)}
          />
        </li>
      </ol>
      {state === "refused" && error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button type="button" size="sm" variant="ghost-muted" onClick={download}>
          {gt`Download theme instead`}
        </Button>
        <Button type="submit" variant="send" disabled={!password.trim() || state === "checking"}>
          {state === "checking" ? <Activity /> : null}
          {gt`Save and build`}
        </Button>
      </div>
    </form>
  );
}
