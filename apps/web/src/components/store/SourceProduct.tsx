import type { StudioShop, SupplierItem, SupplierShipping } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ClapperboardIcon, ImageIcon } from "lucide-react";
import { addToComposer } from "../studio/composerDrafts";
import { moneyOf } from "@t3tools/shared/studio/storefront";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { useState } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Choice } from "../studio/Choice";
import type { useNewProject } from "../studio/newProject";
import { Activity } from "../studio/StudioLoading";
import { Button } from "../ui/button";
import { DialogHeader, DialogPanel, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { ToggleGroup, Toggle } from "../ui/toggle-group";

export const shopAdmin = (shop: StudioShop) =>
  "https://admin.shopify.com/store/" + shop.domain.split(".")[0];

type Projects = ReturnType<typeof useNewProject>;
const Lane = Schema.Struct({ from: Schema.String, to: Schema.String });
const Quote = Schema.Struct({ product: Schema.String, shipping: Schema.String });
export const useQuote = (shopId: string, sku: string, currency: string) =>
  useLocalStorage(
    "fieldwork:quote:" + shopId + ":" + currency + ":" + sku.toLowerCase(),
    { product: "", shipping: "" },
    Quote,
  );

export function SourceProduct({
  projects,
  shop,
  initial,
  initialMode,
  loaded,
  failed,
  open,
  close,
}: {
  projects: Projects;
  shop: StudioShop;
  initial: string;
  initialMode?: "manual" | "cj" | undefined;
  loaded: SupplierItem | null;
  failed: boolean;
  open: (id: string, sku: string, existing: boolean) => void;
  close: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const [mode, modeOf] = useState<string>(
    initialMode ?? (shop.cjConnected || initial || loaded ? "cj" : "manual"),
  );
  const canDraft = shop.scopes.includes("write_products");
  const [key, setKey] = useState("");
  const [reference, change] = useState(initial);
  const [item, found] = useState<SupplierItem | null>(loaded);
  const [selected, pick] = useState(loaded?.variants[0]?.id ?? "");
  const [title, rename] = useState(
    (shop.sourcing?.sku === initial ? shop.sourcing.title : "") || loaded?.title || "",
  );
  const [sku, setSku] = useState("");
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [rates, setRates] = useState<readonly SupplierShipping[] | null>(null);
  const [rate, setRate] = useState(0);
  const [lane, setLane] = useLocalStorage(
    "fieldwork:lane:" + shop.id,
    { from: "CN", to: "US" },
    Lane,
  );
  const [manualCost, setCost] = useState("");
  const [manualShipping, setShipping] = useState("");
  const [review, setReview] = useState(false);
  const [touched, touch] = useState(failed);
  const cj = mode === "cj";
  const variant = cj ? item?.variants.find((v) => v.id === selected) : null;
  const code = variant?.sku ?? sku.trim();
  const [, save] = useQuote(shop.id, code, shop.currency);
  const fee = rates?.[rate];
  const cost = cj ? variant?.costUSD : manualCost ? Number(manualCost) : null;
  const postage = cj ? fee?.priceUSD : manualShipping ? Number(manualShipping) : null;
  const comparable = !cj || shop.currency === "USD";
  const left =
    cost != null && postage != null && price && comparable ? Number(price) - cost - postage : null;
  const ready =
    (cost == null || cost >= 0) &&
    (postage == null || postage >= 0) &&
    (!cj || !!variant) &&
    !!title.trim() &&
    /^[a-z0-9][a-z0-9._+ -]{0,99}$/iu.test(code) &&
    /^\d{1,9}(?:\.\d{1,2})?$/u.test(price) &&
    Number(price) > 0;
  const run = async (input: Parameters<Projects["run"]>[0]) => {
    touch(true);
    setBusy(true);
    const answer = await projects.run(input);
    setBusy(false);
    return answer;
  };
  const lookup = async () => {
    if (busy || !reference.trim()) return;
    const answer = await run({ type: "shop.source", shopId: shop.id, reference: reference.trim() });
    if (!answer?.supplierItem) return;
    const result = answer.supplierItem;
    found(result);
    pick(result.variants[0]?.id ?? "");
    setRates(null);
    rename((shop.sourcing?.sku === reference.trim() ? shop.sourcing.title : "") || result.title);
  };
  const connect = async () => {
    if (!key.trim() || busy) return;
    const ok = await run({ type: "shop.cj", shopId: shop.id, apiKey: key.trim() });
    setKey("");
    if (ok && reference.trim()) await lookup();
  };
  const make = async (mode: "image" | "video") => {
    if (busy || (cj ? !variant : !title.trim())) return;
    const files: File[] = [];
    if (variant?.image) {
      const image = (await run({ type: "shop.image", shopId: shop.id, url: variant.image }))
        ?.shopImage;
      if (!image) return;
      const bytes = Uint8Array.from(atob(image.base64), (c) => c.charCodeAt(0));
      files.push(new File([bytes], image.name, { type: image.mimeType, lastModified: 0 }));
    }
    const name = (title.trim() || item?.title || code) + (variant ? " (" + variant.name + ")" : "");
    addToComposer(projects.environmentId, shop.clientId, {
      mode,
      files,
      product: undefined,
      text:
        mode === "image"
          ? gt`A photo of ${{ name }} in use, in a real place.`
          : gt`${{ name }} in use, in a real place, filmed on a phone.`,
    });
    void navigate({ to: "/studio" });
  };
  const draft = async () => {
    if (!ready || busy || !canDraft) return;
    const answer = await run({
      type: "shop.draft",
      shopId: shop.id,
      title: title.trim(),
      price,
      currency: shop.currency,
      sku: code,
      image: variant?.image ?? null,
    });
    if (answer?.id) {
      if (comparable && cost != null)
        save({ product: String(cost), shipping: postage == null ? "" : String(postage) });
      open(answer.id, code, !!answer.existing);
    }
  };
  const field = (label: string, value: string, update: (v: string) => void, amount = false) => (
    <label className="grid min-w-0 gap-1.5 text-xs text-muted-foreground">
      {label}
      <Input
        value={value}

        maxLength={amount ? 12 : 255}
        {...(amount ? { type: "number", min: 0, step: "0.01" } : {})}
        onChange={(e) => update(e.target.value)}
      />
    </label>
  );
  const country = (label: string, k: "from" | "to") =>
    field(label, lane[k], (v) => {
      setRates(null);
      setLane({
        ...lane,
        [k]: v
          .toUpperCase()
          .replace(/[^A-Z]/gu, "")
          .slice(0, 2),
      });
    });
  const showForm = !cj || !!variant;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{review ? gt`Review Shopify draft` : gt`Add product`}</DialogTitle>
      </DialogHeader>
      <DialogPanel>
        <fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm">
          {review ? (
            <>
              <div className="flex items-center gap-4 rounded-xl border p-4">
                {variant?.image ? (
                  <img
                    className="size-20 rounded-lg object-cover"
                    referrerPolicy="no-referrer"
                    src={variant.image}
                    alt=""
                  />
                ) : null}
                <div className="grid min-w-0 flex-1 gap-1">
                  <strong className="break-words">{title}</strong>
                  <span className="text-muted-foreground">{code}</span>
                  <span>{moneyOf(price, shop.currency)}</span>
                </div>
              </div>
              <p>{gt`Create an unpublished product in ${{ store: shop.name }}. If this SKU exists, Fieldwork opens it without changing it.`}</p>
              <p className="text-xs text-muted-foreground">{gt`Costs stay here. Check stock and connect fulfillment with your supplier before publishing.`}</p>
              <div className="flex justify-between">
                <Button variant="ghost" onClick={() => setReview(false)}>{gt`Back`}</Button>
                <Button onClick={() => void draft()}>{gt`Create Shopify draft`}</Button>
              </div>
            </>
          ) : (
            <>
              <ToggleGroup
                aria-label={gt`Product source`}
                size="sm"
                value={[mode]}
                onValueChange={([v]) => {
                  if (v) {
                    modeOf(v);
                    touch(false);
                    setPrice("");
                    rename(v === "cj" ? (item?.title ?? "") : "");
                    setKey("");
                  }
                }}
              >
                <Toggle value="cj">{gt`CJdropshipping`}</Toggle>
                <Toggle value="manual">{gt`Quick entry`}</Toggle>
              </ToggleGroup>
              {cj ? (
                <>
                  {!shop.cjConnected ? (
                    <div className="grid gap-2">
                      <div className="flex items-center justify-between">
                        <label htmlFor="cj-key">{gt`CJ API key`}</label>
                        <a
                          href="https://www.cjdropshipping.com/my.html#/authorize/API"
                          className="text-xs underline underline-offset-4"
                          target="_blank"
                          rel="noopener noreferrer"
                        >{gt`Get a key from CJ`}</a>
                      </div>
                      <div className="flex gap-2">
                        <Input
                          id="cj-key"
                          type="password"
                          autoComplete="off"
                          value={key}
                          maxLength={200}
                          onChange={(e) => setKey(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") void connect();
                          }}
                        />
                        <Button
                          onClick={() => void connect()}
                          disabled={!key.trim()}
                        >{gt`Connect CJ`}</Button>
                      </div>
                      <p className="text-xs text-muted-foreground">{gt`Connect once for ${{ store: shop.name }}. Only the access token is kept in secret storage.`}</p>
                    </div>
                  ) : null}
                  <div className="flex items-center gap-2">
                    <Input
                      aria-label={gt`CJ link or SKU`}
                      placeholder={gt`Paste a CJ product link, ID or SKU`}
                      value={reference}
                      maxLength={1000}
                      onChange={(e) => {
                        change(e.target.value);
                        found(null);
                        setPrice("");
                        setRates(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && shop.cjConnected) void lookup();
                      }}
                    />
                    <Button
                      variant="outline"
                      disabled={!reference.trim() || !shop.cjConnected}
                      onClick={() => void lookup()}
                    >{gt`Look up`}</Button>
                  </div>
                  {variant && item ? (
                    <div className="flex min-w-0 items-center gap-3 rounded-xl bg-muted/50 p-3">
                      {variant.image ? (
                        <img
                          className="size-16 rounded-lg object-cover"
                          src={variant.image}
                          referrerPolicy="no-referrer"
                          alt=""
                        />
                      ) : null}
                      <div className="grid min-w-0 justify-items-start gap-1">
                        <Choice
                          label={gt`Variant`}
                          search={gt`Search variants`}
                          value={selected}
                          options={item.variants.map((v) => ({ id: v.id, name: v.name }))}
                          onChange={(id) => {
                            pick(id);
                            setRates(null);
                          }}
                        />
                        <span className="break-all text-xs text-muted-foreground">{code}</span>
                      </div>
                      <span className="ms-auto shrink-0 font-medium tabular-nums">
                        {cost == null ? gt`Cost unknown` : moneyOf(cost, "USD") + " USD"}
                      </span>
                    </div>
                  ) : null}
                </>
              ) : (
                <div className="grid gap-2">
                  <p className="text-xs text-muted-foreground">{gt`Paste one spreadsheet row in this order or enter the fields below.`}</p>
                  <Input
                    aria-label={gt`Spreadsheet row`}
                    placeholder={gt`SKU · Title · Price · Cost · Shipping`}
                    onPaste={(event) => {
                      const raw = event.clipboardData.getData("text/plain").trim();
                      const parts = raw.split("\t").map((x) => x.trim());
                      if (parts.length < 3 || parts.length > 5 || /[\r\n]/u.test(raw)) return;
                      event.preventDefault();
                      setSku(parts[0] ?? "");
                      rename(parts[1] ?? "");
                      setPrice(parts[2] ?? "");
                      setCost(parts[3] ?? "");
                      setShipping(parts[4] ?? "");
                    }}
                  />
                  {field(gt`SKU`, sku, setSku)}
                </div>
              )}
              {showForm ? (
                <>
                  {field(gt`Product title`, title, rename)}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      disabled={!variant && !title.trim()}
                      size="sm"
                      variant="outline"
                      onClick={() => void make("video")}
                    >
                      <ClapperboardIcon />
                      {gt`Make a video`}
                    </Button>
                    <Button
                      disabled={!variant && !title.trim()}
                      size="sm"
                      variant="outline"
                      onClick={() => void make("image")}
                    >
                      <ImageIcon />
                      {gt`Make an image`}
                    </Button>
                    {!variant?.image ? (
                      <span className="text-xs text-muted-foreground">{gt`Add photos in Studio`}</span>
                    ) : null}
                  </div>
                  {cj && variant ? (
                    <div className="grid gap-2">
                      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                        {country(gt`Ships from`, "from")}
                        {country(gt`Ships to`, "to")}
                        <Button
                          variant="outline"
                          disabled={lane.from.length !== 2 || lane.to.length !== 2}
                          onClick={async () => {
                            setRates(null);
                            const answer = await run({
                              type: "shop.shipping",
                              shopId: shop.id,
                              variant: variant.id,
                              ...lane,
                            });
                            setRates(answer?.shippingOptions ?? null);
                            setRate(0);
                          }}
                        >{gt`Check shipping`}</Button>
                      </div>
                      {rates?.length ? (
                        <Choice
                          label={gt`Shipping for one`}
                          value={String(rate)}
                          options={rates.map((q, i) => ({
                            id: String(i),
                            name: [
                              q.name,
                              q.days ? gt`${{ days: q.days }} days` : "",
                              moneyOf(q.priceUSD, "USD") + " USD",
                            ]
                              .filter(Boolean)
                              .join(" · "),
                          }))}
                          onChange={(v) => setRate(Number(v))}
                        />
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          {rates
                            ? gt`No rates for this route. Try a different origin.`
                            : gt`Use two-letter country codes. Check the warehouse and stock in CJ.`}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      {field(gt`Unit cost`, manualCost, setCost, true)}
                      {field(gt`Shipping`, manualShipping, setShipping, true)}
                    </div>
                  )}
                  <div className="grid grid-cols-2 items-end gap-3">
                    {field(
                      gt`Selling price (${{ currency: shop.currency }})`,
                      price,
                      setPrice,
                      true,
                    )}
                    {canDraft ? (
                      <Button
                        disabled={!ready}
                        onClick={() => setReview(true)}
                      >{gt`Review draft`}</Button>
                    ) : (
                      <Button
                        variant="outline"
                        render={
                          <a
                            href={shopAdmin(shop) + "/products/new"}
                            target="_blank"
                            rel="noreferrer noopener"
                          />
                        }
                      >{gt`Add in Shopify`}</Button>
                    )}
                  </div>
                  {!canDraft ? (
                    <p className="text-xs text-muted-foreground">{gt`Studio works with read-only product access. To save drafts here, allow product creation in Store options → Manage access.`}</p>
                  ) : null}
                  {!comparable ? (
                    <p className="text-xs text-muted-foreground">{gt`CJ quotes in USD. Enter the selling price in your store currency. No conversion is applied.`}</p>
                  ) : left !== null ? (
                    <p
                      aria-live="polite"
                      className="text-xs text-muted-foreground"
                    >{gt`${{ amount: moneyOf(left, shop.currency) }} left per sale before fees, advertising, tax and returns.`}</p>
                  ) : null}
                </>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                {shop.cjConnected && cj ? (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    onClick={async () => {
                      if (await run({ type: "shop.cj", shopId: shop.id, apiKey: null })) close();
                    }}
                  >{gt`Disconnect CJ`}</Button>
                ) : null}
                {shop.sourcing ? (
                  <Button
                    size="sm"
                    variant="ghost-muted"
                    onClick={async () => {
                      if (await run({ type: "shop.prepare", shopId: shop.id, item: null })) close();
                    }}
                  >{gt`Dismiss suggestion`}</Button>
                ) : null}
              </div>
            </>
          )}
          {busy ? <Activity /> : null}
          {touched && projects.error ? (
            <p role="alert" className="text-destructive-foreground">
              {projects.error}
            </p>
          ) : null}
        </fieldset>
      </DialogPanel>
    </>
  );
}
