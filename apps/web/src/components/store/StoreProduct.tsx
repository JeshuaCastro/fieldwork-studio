import type { StudioShop, StudioShopProduct, StudioSiteSummary } from "@t3tools/contracts";
import {
  variantLink,
  campaignLink,
  marginOf,
  moneyOf,
  sizedImage,
} from "@t3tools/shared/studio/storefront";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import {
  ClapperboardIcon,
  LayoutTemplateIcon,
  LinkIcon,
  MoreHorizontalIcon,
  ScissorsIcon,
} from "lucide-react";
import { useState } from "react";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Choice } from "../studio/Choice";
import { addToComposer } from "../studio/composerDrafts";
import { useOpenProject } from "../studio/openStudio";
import type { useNewProject } from "../studio/newProject";
import { Activity } from "../studio/StudioLoading";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../ui/menu";
import { useQuote } from "./SourceProduct";
import { usePageLink } from "./useLaunches";
import { useShopPhotos } from "./useShopPhotos";
import { UgcTest } from "./UgcTest";
import { useOpenStore } from "./openStore";

const Costs = Schema.Struct({
  product: Schema.optionalKey(Schema.String),
  shipping: Schema.String,
  feePercent: Schema.String,
  feeFixed: Schema.String,
});
const NO_COSTS: typeof Costs.Type = { shipping: "", feePercent: "", feeFixed: "" };
const amount = (text: string) => Math.max(0, Number(text) || 0);

function SaleMargin({
  shopId,
  product,
  variantId,
}: {
  shopId: string;
  product: StudioShopProduct;
  variantId: string;
}) {
  const gt = useGT();
  const sku = product.variants.find((v) => v.id === variantId)?.sku ?? "";
  const [quote] = useQuote(shopId, sku, product.currency);
  const [costs, save] = useLocalStorage(
    "fieldwork:sale-costs:" + shopId + ":" + variantId,
    quote.product ? { ...NO_COSTS, ...quote } : NO_COSTS,
    Costs,
  );
  const recorded = product.unitCosts.find((item) => item.variantId === variantId)?.amount;
  const paid = costs.product ?? recorded ?? "";
  const price = Number(product.variants.find((item) => item.id === variantId)?.price) || 0;
  const { left, share } = marginOf({
    price,
    product: amount(paid),
    shipping: amount(costs.shipping),
    feePercent: amount(costs.feePercent),
    feeFixed: amount(costs.feeFixed),
  });
  const field = (label: string, value: string, key: keyof typeof Costs.Type) => (
    <label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        type="number"
        size="sm"
        min="0"
        step="any"
        value={value}
        onChange={(event) => save({ ...costs, [key]: event.target.value })}
      />
    </label>
  );
  return (
    <details className="rounded-xl border p-3">
      <summary className="cursor-pointer text-sm font-medium">
        {gt`What one sale leaves`}
        {paid ? (
          <span className={cn("ms-2 tabular-nums", left < 0 && "text-destructive-foreground")}>
            {moneyOf(left, product.currency)}
          </span>
        ) : null}
      </summary>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {field(gt`Product cost`, paid, "product")}
        {field(gt`Shipping you pay`, costs.shipping, "shipping")}
        {field(gt`Fees, %`, costs.feePercent, "feePercent")}
        {field(gt`Fixed fee`, costs.feeFixed, "feeFixed")}
      </div>
      <p className="mt-3 text-sm text-muted-foreground" aria-live="polite">
        {paid
          ? gt`${{ amount: moneyOf(left, product.currency) }} of ${{ price: moneyOf(price, product.currency) }} (${{ percent: Math.round(share * 100) }}%) before advertising, refunds and tax. Based only on the costs entered here.`
          : gt`Enter what the product costs you. These numbers stay on this computer.`}
      </p>
    </details>
  );
}

export function StoreProduct({
  projects,
  clientId,
  shop,
  sites,
  productId,
  inline = false,
  match,
}: {
  inline?: boolean;
  match?: { sku: string; existing: boolean } | null;
  projects: ReturnType<typeof useNewProject>;
  clientId: string;
  shop: StudioShop;
  sites: ReadonlyArray<StudioSiteSummary>;
  productId: string;
}) {
  const gt = useGT();
  const { environmentId } = projects;
  const { data, error, isPending, refresh } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId,
      input: { type: "shop.product", shopId: shop.id, productId },
    }),
  );
  const product = data?.shopProduct;
  if (!product) {
    const status = (
      <div className="grid min-h-48 place-content-center justify-items-center gap-3 text-sm">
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
    return inline ? (
      <div className="grid min-h-72 rounded-2xl border bg-card">{status}</div>
    ) : (
      <DialogPanel>
        <DialogTitle className="sr-only">{gt`Product`}</DialogTitle>
        {status}
      </DialogPanel>
    );
  }
  return (
    <Details
      inline={inline}
      match={match ?? null}
      projects={projects}
      clientId={clientId}
      shop={shop}
      sites={sites}
      product={product}
    />
  );
}

function Details({
  inline,
  projects,
  clientId,
  shop,
  sites,
  product,
  match,
}: {
  inline: boolean;
  match: { sku: string; existing: boolean } | null;
  projects: ReturnType<typeof useNewProject>;
  clientId: string;
  shop: StudioShop;
  sites: ReadonlyArray<StudioSiteSummary>;
  product: StudioShopProduct;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const openStore = useOpenStore();
  const { environmentId } = projects;
  const openProject = useOpenProject(environmentId);
  const { run, error } = projects;
  const photos = useShopPhotos(environmentId);
  const [testing, test] = useState(false);
  const [showPrice, setShowPrice] = useState(false);
  const { copyToClipboard, isCopied } = useCopyToClipboard();
  const [picked, pick] = useState<readonly string[]>(() =>
    product.images.slice(0, 1).map((image) => image.url),
  );
  const [variantId, chooseVariant] = useState(
    () =>
      (
        product.variants.find((v) => match && v.sku?.toLowerCase() === match.sku.toLowerCase()) ??
        product.variants.find((item) => item.available) ??
        product.variants[0]
      )?.id ?? "",
  );
  const [busy, setBusy] = useState(false);
  const [notice, report] = useState("");
  const variant = product.variants.find((item) => item.id === variantId);
  const named =
    variant && product.variants.length > 1 ? `${product.title} (${variant.title})` : product.title;

  const destination =
    product.variants.length > 1 ? variantLink(product.url, variantId) : product.url;
  const price =
    variant?.available && named.length <= 80 && !/\p{Cc}/u.test(named)
      ? moneyOf(variant.price, product.currency)
      : null;
  const make = async (mode: "video" | "image" | "agent" | "edit") => {
    if (busy) return;
    setBusy(true);
    report("");
    const files = await photos(shop.id, picked);
    if (typeof files === "string") {
      setBusy(false);
      return report(files);
    }
    const link =
      mode === "edit" && product.variants.length <= 1 ? (landing ?? destination) : destination;
    const facts = [
      gt`Product: ${{ name: named }}`,
      ...(variant ? [gt`Price: ${{ price: moneyOf(variant.price, product.currency) }}`] : []),
      ...(product.description
        ? [gt`From the product page: ${{ text: product.description.slice(0, 1200) }}`]
        : []),
      ...product.points.slice(0, 8).map((point) => "- " + point),
      ...(link ? [gt`Page it leads to: ${{ url: link }}`] : []),
    ].join("\n");
    if (mode === "edit") {
      projects.chooseCompany(clientId);
      const campaignId = await projects.startEdit({
        name: gt`${{ name: named.slice(0, 44) }} · Product video`,
        brief: facts,
        brandId: clientId,
        files,
        landingUrl: link,
        product: {
          title: named,
          ...(price && showPrice ? { price } : {}),
          labels: picked.map((url) => product.images.find((image) => image.url === url)?.alt ?? ""),
        },
      });
      setBusy(false);
      if (campaignId) openProject(campaignId, { view: "edit" });
      return;
    }
    addToComposer(environmentId, clientId, {
      mode,
      files,
      product: destination ? { title: named, url: destination } : undefined,
      text:
        mode === "agent"
          ? gt`Plan five original openings for short organic videos about this product. Give each a different reason to stop scrolling, not five wordings of one idea. Show the product early, keep each promise to what the product page says, and use no invented reviews, results or numbers. Then draft one shot for each opening in this project. Do not generate anything yet.` +
            "\n\n" +
            facts
          : mode === "video"
            ? gt`${{ name: named }} in use, in a real place, filmed on a phone. Keep the product exactly as it looks in the picture.`
            : gt`A photo of ${{ name: named }} in use, in a real place. Keep the product exactly as it looks in the picture.`,
    });
    void navigate({ to: "/studio" });
  };
  const build = async (siteId?: string) => {
    if (busy) return;
    setBusy(true);
    const made = await run(
      siteId
        ? { type: "site.product", siteId, productId: product.id }
        : {
            type: "site.create",
            custom: true,
            clientId,
            shopId: shop.id,
            name: product.title.slice(0, 64).trim(),
            productIds: [product.id],
          },
    );
    setBusy(false);
    if (made?.id)
      openStore(siteId ?? made.id, siteId ? made.id : (made.firstProductPageId ?? null));
  };
  const copy = (source: string) => {
    if (destination) copyToClipboard(campaignLink(destination, source, product.handle));
  };
  const landing = usePageLink(environmentId, shop, product.handle);
  const own = sites.filter((site) => site.shopId === shop.id);
  const problem = notice || error;
  const cover = product.images.find((image) => picked.includes(image.url)) ?? product.images[0];
  const body = (
    <>
      {match ? (
        <p role="status" className="mb-3 text-sm text-muted-foreground">
          {match.existing
            ? gt`This SKU is already in Shopify. Nothing was changed.`
            : gt`Unpublished draft saved in Shopify. Photos may take a moment to appear.`}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {variant ? (
          <span className="text-base font-medium tabular-nums">
            {moneyOf(variant.price, product.currency)}
          </span>
        ) : null}
        {product.variants.length > 1 ? (
          <Choice
            size="sm"
            label={gt`Variant`}
            value={variantId}
            options={product.variants.map((item) => ({
              id: item.id,
              name: item.available ? item.title : gt`${{ name: item.title }} · Sold out`,
            }))}
            onChange={chooseVariant}
            {...(product.variants.length > 10 ? { search: gt`Search variants` } : {})}
          />
        ) : null}
        {variant && !variant.available ? <span>{gt`Sold out`}</span> : null}
        {product.url ? null : (
          <span className="text-muted-foreground">{gt`Not on the online store yet`}</span>
        )}
        {product.url ? (
          <span className="ms-auto">
            <Menu>
              <MenuTrigger render={<Button size="sm" variant="ghost-muted" />}>
                <LinkIcon />
                {isCopied ? gt`Copied` : gt`Copy link`}
              </MenuTrigger>
              <MenuPopup>
                {["TikTok", "Instagram", "YouTube", "Facebook"].map((place) => (
                  <MenuItem key={place} onClick={() => copy(place.toLowerCase())}>
                    {place}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          </span>
        ) : null}
      </div>
      {product.images.length && (!inline || product.images.length > 1) ? (
        <div className="grid gap-2">
          <div
            role="group"
            aria-label={gt`Pictures to use`}
            className={
              inline
                ? "flex gap-1 overflow-x-auto *:size-14 *:shrink-0"
                : "grid grid-cols-[repeat(auto-fill,minmax(5.5rem,1fr))] gap-2"
            }
          >
            {product.images.map((image, index) => {
              const chosen = picked.includes(image.url);
              return (
                <button
                  key={image.url}
                  type="button"
                  aria-pressed={chosen}
                  aria-label={gt`Picture ${{ number: index + 1 }}`}
                  onClick={() =>
                    pick(
                      chosen
                        ? picked.filter((url) => url !== image.url)
                        : [...picked, image.url].slice(-8),
                    )
                  }
                  className={cn(
                    "aspect-square cursor-pointer overflow-hidden rounded-xl border-2 bg-muted p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    chosen ? "border-foreground" : "border-transparent opacity-70",
                  )}
                >
                  <img
                    src={sizedImage(image.url, 240)}
                    alt={image.alt}
                    loading="lazy"
                    className="size-full rounded-lg object-cover"
                  />
                </button>
              );
            })}
          </div>
          <span className="text-xs text-muted-foreground">{gt`${{ count: picked.length }} selected for your video or image`}</span>
          {price && picked.length ? (
            <label className="flex items-center gap-2 text-xs">
              <Checkbox checked={showPrice} disabled={busy} onCheckedChange={setShowPrice} />
              {gt`Show the product name and ${{ price }} on the last clip in Edit`}
            </label>
          ) : null}
        </div>
      ) : null}
      {product.description ? (
        <p className="line-clamp-4 text-sm text-muted-foreground" dir="auto">
          {product.description}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="send" disabled={busy} onClick={() => test(true)}>
          <ClapperboardIcon />
          {gt`Make UGC`}
        </Button>
        <Button
          variant="outline"
          disabled={busy || projects.opening}
          onClick={() => void make("edit")}
        >
          <ScissorsIcon />
          {gt`Edit product video`}
        </Button>
        {own.length ? (
          <Menu>
            <MenuTrigger render={<Button variant="outline" disabled={busy} />}>
              <LayoutTemplateIcon />
              {gt`Build a page`}
            </MenuTrigger>
            <MenuPopup>
              {own.map((site) => (
                <MenuItem key={site.id} onClick={() => void build(site.id)}>
                  {gt`Add to ${{ name: site.name }}`}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem onClick={() => void build()}>{gt`New site`}</MenuItem>
            </MenuPopup>
          </Menu>
        ) : (
          <Button variant="outline" disabled={busy} onClick={() => void build()}>
            <LayoutTemplateIcon />
            {gt`Build a page`}
          </Button>
        )}
        <Menu>
          <MenuTrigger
            render={
              <Button
                size="icon"
                variant="ghost-muted"
                disabled={busy}
                aria-label={gt`More ways to create`}
              />
            }
          >
            <MoreHorizontalIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => void make("video")}>{gt`Make a video`}</MenuItem>
            <MenuItem onClick={() => void make("image")}>{gt`Make an image`}</MenuItem>
            <MenuItem
              onClick={() => void make("agent")}
            >{gt`Plan openings with an agent`}</MenuItem>
          </MenuPopup>
        </Menu>
        {testing ? (
          <UgcTest
            projects={projects}
            shop={shop}
            product={product}
            landingUrl={landing ?? destination}
            close={() => test(false)}
          />
        ) : null}
      </div>
      {busy ? (
        <span role="status" className="flex items-center gap-2 text-sm">
          <Activity />
          {gt`Preparing…`}
        </span>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {problem}
        </p>
      ) : null}
      <SaleMargin shopId={shop.id} key={variantId} product={product} variantId={variantId} />
    </>
  );
  if (inline)
    return (
      <article className="flex flex-wrap items-stretch gap-5 rounded-2xl border bg-card p-3 shadow-xs">
        {cover ? (
          <div className="relative min-h-64 flex-[1_1_14rem] overflow-hidden rounded-xl bg-muted">
            <img
              className="absolute inset-0 size-full object-contain"
              src={sizedImage(cover.url, 800)}
              alt={cover.alt}
            />
          </div>
        ) : null}
        <div className="grid min-w-0 flex-[2_1_30rem] content-center gap-4 p-3">
          <h3 className="text-xl font-semibold tracking-tight" dir="auto">
            {product.title}
          </h3>
          {body}
        </div>
      </article>
    );
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <span dir="auto">{product.title}</span>
        </DialogTitle>
      </DialogHeader>
      <DialogPanel>{body}</DialogPanel>
    </>
  );
}
