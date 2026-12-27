import {
  type CatalogProduct,
  type ProductCatalog,
  catalogPrice,
  matchProductMedia,
  maxCatalogBytes,
  readCatalog,
  sampleCatalog,
} from "@t3tools/shared/studio/catalog";
import { bytesToReport } from "@t3tools/shared/studio/csv";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  FileSpreadsheetIcon,
  ImagesIcon,
  ScissorsIcon,
  VideoIcon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "../ui/dialog";
import { Input } from "../ui/input";
import { Activity } from "../studio/StudioLoading";
import { IconAction } from "../studio/IconAction";
import { useOpenProject } from "../studio/openStudio";
import { useFileDrop } from "../studio/useFileDrop";
import type { useNewProject } from "../studio/newProject";

type Projects = ReturnType<typeof useNewProject>;
const mediaTypes = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "video/quicktime",
  "video/webm",
];
const maxClips = 8;
const pageSize = 40;
const keyOf = (file: File) => [file.name, file.size, file.lastModified].join(":");
const displayTitle = (product: CatalogProduct) =>
  [product.title, product.option].filter(Boolean).join(" · ");

function Preview({ file, remove }: { file: File; remove: () => void }) {
  const gt = useGT();
  return (
    <div className="relative size-20 shrink-0 overflow-hidden rounded-xl border bg-muted">
      {file.type.startsWith("video/") ? (
        <span className="grid h-full place-items-center gap-0.5 px-1 pt-4">
          <VideoIcon className="size-4" />
          <span className="w-full truncate text-center text-2xs">{file.name}</span>
        </span>
      ) : (
        <img
          alt={file.name}
          className="size-full object-cover"
          ref={(element) => {
            if (!element) return;
            const src = URL.createObjectURL(file);
            element.src = src;
            return () => URL.revokeObjectURL(src);
          }}
        />
      )}
      <span className="absolute end-1 top-1">
        <IconAction
          variant="media-close"
          size="icon-micro"
          label={gt`Remove ${{ name: file.name }}`}
          onClick={remove}
        >
          <XIcon />
        </IconAction>
      </span>
    </div>
  );
}

function ProductCut({
  projects,
  source,
  item,
  matches,
  back,
  close,
}: {
  projects: Projects;
  source: ProductCatalog["source"];
  item: CatalogProduct;
  matches: readonly File[];
  back: () => void;
  close: () => void;
}) {
  const gt = useGT();
  const open = useOpenProject(projects.environmentId);
  const [title, rename] = useState(displayTitle(item));
  const [link, enter] = useState("");
  const [currency, setCurrency] = useState(projects.company?.currency ?? "USD");
  const [showPrice, include] = useState(false);
  const [files, select] = useState<readonly File[]>(() => matches.slice(0, maxClips));
  const [error, report] = useState("");
  const media = useRef<HTMLInputElement>(null);
  const price = catalogPrice(item, currency);
  const url = URL.parse(link.trim());
  const invalid =
    !!link.trim() &&
    (!url ||
      url.protocol !== "https:" ||
      url.username !== "" ||
      url.password !== "" ||
      url.href.length > 1600);
  const canShow = !!price && title.trim().length <= 80 && files.length > 0;
  const submit = async () => {
    if (invalid || !title.trim() || projects.opening) return;
    const name = title.trim();
    const detail = canShow && showPrice ? price : undefined;
    const brief = [
      gt`Product: ${{ name }}`,
      source + (item.sku ? " · SKU " + item.sku : ""),
      ...(detail ? [gt`Price: ${{ price }}`] : []),
      ...(url ? [gt`Page it leads to: ${{ url: url.href }}`] : []),
    ].join("\n");
    const id = await projects.startEdit({
      brandId: projects.company?.id ?? null,
      brief,
      name: gt`${{ name: name.slice(0, 44) }} · Product video`,
      files,
      landingUrl: url?.href,
      product: { title: name, labels: [], ...(detail ? { price: detail } : {}) },
    });
    if (id) {
      close();
      open(id, { view: "edit" });
    }
  };
  const append = (added: readonly File[]) => {
    report("");
    if (added.some((f) => !mediaTypes.includes(f.type) || f.size === 0))
      return report(gt`Use a JPG, PNG, GIF, WebP, MP4, MOV or WebM file with content.`);
    const next = [...new Map([...files, ...added].map((f) => [keyOf(f), f])).values()];
    if (next.length > maxClips) return report(gt`Choose up to eight photos or clips for this cut.`);
    select(next);
  };
  const drop = useFileDrop(append);
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost-muted" onClick={back}>
          <ArrowLeftIcon />
          {gt`All products`}
        </Button>
        <span className="min-w-0 truncate text-sm text-muted-foreground" dir="auto">
          {[source, item.sku ? "SKU " + item.sku : ""].filter(Boolean).join(" · ")}
        </span>
      </div>
      <label className="grid gap-1.5 text-sm font-medium">
        {gt`Product name`}
        <Input value={title} maxLength={520} onChange={(e) => rename(e.target.value)} />
      </label>
      <div
        className={cn(
          "grid min-w-0 gap-2 rounded-xl border border-dashed p-3",
          drop.over && "bg-accent",
        )}
        {...drop.handlers}
      >
        {files.length ? (
          <div className="flex flex-wrap gap-2">
            {files.map((f) => (
              <Preview
                key={keyOf(f)}
                file={f}
                remove={() => select(files.filter((other) => other !== f))}
              />
            ))}
          </div>
        ) : null}
        <input
          type="file"
          hidden
          multiple
          accept={mediaTypes.join(",")}
          ref={media}
          onChange={(e) => {
            append([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={files.length >= maxClips}
            onClick={() => media.current?.click()}
          >
            <ImagesIcon />
            {gt`Add photos or clips`}
          </Button>
          <span className="text-xs text-muted-foreground">{gt`${{ count: files.length }} of 8`}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {files.length
            ? gt`Check that every view matches this variant. You can reorder the shots in Edit.`
            : gt`Drop media here or start with an empty timeline and add footage in Edit.`}
        </p>
        {matches.length > maxClips ? (
          <p className="text-xs">{gt`Only the first eight matching files are included.`}</p>
        ) : null}
      </div>
      {item.published === false || item.inStock === false ? (
        <p className="text-sm text-muted-foreground">
          {item.published === false
            ? gt`This listing is hidden or unpublished. Check its status before posting.`
            : gt`The export shows no stock. Check availability before posting.`}
        </p>
      ) : item.price ? (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              {source === "WooCommerce" ? gt`Regular price` : gt`Base price`} · {item.price}
            </span>
            <Input
              size="sm"
              aria-label={gt`Price currency`}
              className="w-20"
              value={currency}
              maxLength={3}
              onChange={(e) => {
                setCurrency(e.target.value.toUpperCase().replace(/[^A-Z]/gu, ""));
                include(false);
              }}
            />
          </div>
          {canShow ? (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={showPrice} onCheckedChange={(v) => include(v)} />
              {gt`Show ${{ price }} on the last shot`}
            </label>
          ) : null}
          <p className="text-xs text-muted-foreground">
            {!price
              ? gt`Enter a currency that can display the exact price.`
              : title.trim().length > 80
                ? gt`Shorten the name to 80 characters to add a price.`
                : !files.length
                  ? gt`Add a photo or clip to show a price.`
                  : gt`Confirm the price and currency against your store. Sales and regional prices are excluded.`}
          </p>
        </div>
      ) : null}
      <Input
        aria-label={gt`Product page (optional)`}
        type="url"
        placeholder={gt`Product page (optional)`}
        maxLength={1600}
        aria-invalid={invalid}
        value={link}
        onChange={(e) => enter(e.target.value)}
      />
      {invalid ? (
        <p className="text-sm text-destructive-foreground">{gt`Enter an HTTPS product link.`}</p>
      ) : null}
      {error || projects.error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error || projects.error}
        </p>
      ) : null}
      <Button
        variant="send"
        disabled={projects.opening || invalid || !title.trim()}
        onClick={() => void submit()}
      >
        {projects.opening ? <Activity /> : <ScissorsIcon />}
        {gt`Edit product video`}
      </Button>
      <p className="text-xs text-muted-foreground">{gt`Only the selected product details and media go to your Fieldwork host. Nothing changes in your store.`}</p>
    </div>
  );
}

export default function ImportCatalog({
  projects,
  close,
}: {
  projects: Projects;
  close: () => void;
}) {
  const gt = useGT();
  const [catalog, setCatalog] = useState<ProductCatalog | null>(null);
  const [pool, choosePool] = useState<readonly File[]>([]);
  const [selected, select] = useState<CatalogProduct | null>(null);
  const [query, search] = useState("");
  const [limit, show] = useState(pageSize);
  const [error, report] = useState("");
  const [busy, working] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const mediaRef = useRef<HTMLInputElement>(null);
  const locked = busy || projects.opening;
  const read = async (files: readonly File[]) => {
    if (locked) return;
    if (files.length !== 1 || !files[0]?.name.toLowerCase().endsWith(".csv"))
      return report(gt`Choose one product CSV file.`);
    const file = files[0];
    if (file.size > maxCatalogBytes)
      return report(gt`Choose a CSV under 4 MB. You can export a smaller group of products.`);
    working(true);
    report("");
    try {
      const result = readCatalog(bytesToReport(new Uint8Array(await file.arrayBuffer())));
      if (result === "format")
        return report(
          gt`Use a Shopify or WooCommerce product CSV with English column names. Check for missing or repeated headers.`,
        );
      if (result === "rows")
        return report(
          gt`Check for uneven columns, broken quotes or duplicate handles. Try a smaller export with up to 10,000 rows and 256 columns.`,
        );
      if (result === "empty")
        return report(
          gt`No usable products found. Include titles and export variations with their parent products.`,
        );
      setCatalog(result);
      search("");
      show(pageSize);
      select(null);
      choosePool([]);
    } catch {
      report(gt`Could not read this file. Save the CSV as UTF-8 and try again.`);
    } finally {
      working(false);
    }
  };
  const drop = useFileDrop((files) => void read(files));
  const term = query.trim().toLowerCase();
  const products = (catalog?.products ?? []).filter(
    (p) =>
      !term ||
      [p.title, p.option, p.sku, p.handle].some((value) => value.toLowerCase().includes(term)),
  );
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !locked) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-xl" showCloseButton={!locked}>
        <DialogHeader>
          <DialogTitle>{selected ? gt`Product video` : gt`Import products`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div inert={locked} className="grid min-w-0 gap-4 pb-1">
            {catalog && selected ? (
              <ProductCut
                key={selected.row}
                projects={projects}
                item={selected}
                source={catalog.source}
                back={() => select(null)}
                close={close}
                matches={matchProductMedia(selected, pool)}
              />
            ) : (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,text/csv"
                  hidden
                  onChange={(e) => {
                    if (e.target.files?.length) void read([...e.target.files]);
                    e.target.value = "";
                  }}
                />
                {catalog ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span className="font-medium">
                        {catalog.source} ·{" "}
                        {catalog.products.length === 1
                          ? gt`1 item`
                          : gt`${{ count: catalog.products.length }} items`}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost-muted"
                        onClick={() => fileRef.current?.click()}
                      >{gt`Change CSV`}</Button>
                    </div>
                    {catalog.skipped ? (
                      <p className="text-sm text-muted-foreground">
                        {catalog.skipped === 1
                          ? gt`Skipped one unsupported or incomplete row.`
                          : gt`Skipped ${{ count: catalog.skipped }} unsupported or incomplete rows.`}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        hidden
                        multiple
                        type="file"
                        ref={mediaRef}
                        accept={mediaTypes.join(",")}
                        onChange={(e) => {
                          const files = [...(e.target.files ?? [])];
                          if (files.length > 0) {
                            if (files.some((file) => !mediaTypes.includes(file.type) || !file.size))
                              report(
                                gt`Use a JPG, PNG, GIF, WebP, MP4, MOV or WebM file with content.`,
                              );
                            else {
                              choosePool(files);
                              report("");
                            }
                          }
                          e.target.value = "";
                        }}
                      />
                      <Button size="sm" variant="outline" onClick={() => mediaRef.current?.click()}>
                        <ImagesIcon />
                        {pool.length ? gt`Replace media` : gt`Match local media`}
                      </Button>
                      <span className="text-xs text-muted-foreground">
                        {pool.length
                          ? pool.length === 1
                            ? gt`1 file to match`
                            : gt`${{ count: pool.length }} files to match`
                          : gt`Optional · matches image filenames and SKUs`}
                      </span>
                      {pool.length ? (
                        <Button
                          size="sm"
                          variant="ghost-muted"
                          onClick={() => choosePool([])}
                        >{gt`Clear`}</Button>
                      ) : null}
                    </div>
                    <Input
                      type="search"
                      aria-label={gt`Search products or SKUs`}
                      placeholder={gt`Search products or SKUs`}
                      value={query}
                      onChange={(e) => {
                        search(e.target.value);
                        show(pageSize);
                      }}
                    />
                    <div className="grid min-w-0 divide-y">
                      {products.slice(0, limit).map((item) => (
                        <button
                          type="button"
                          key={item.row}
                          className="grid min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-lg px-2 py-2.5 text-start hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          onClick={() => {
                            report("");
                            select(item);
                          }}
                        >
                          <span className="grid min-w-0 gap-1">
                            <span className="truncate font-medium" dir="auto">
                              {displayTitle(item)}
                            </span>
                            <span className="truncate text-xs text-muted-foreground" dir="auto">
                              {[
                                item.sku ? "SKU " + item.sku : item.handle,
                                item.published === false
                                  ? gt`Unpublished`
                                  : item.inStock === false
                                    ? gt`Out of stock`
                                    : item.price,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                          </span>
                          <ChevronRightIcon aria-hidden className="size-4 text-muted-foreground" />
                        </button>
                      ))}
                      {!products.length ? (
                        <p className="text-sm text-muted-foreground">{gt`No matching products.`}</p>
                      ) : null}
                    </div>
                    {products.length > limit ? (
                      <Button
                        variant="outline"
                        onClick={() => show(limit + pageSize)}
                      >{gt`Show more`}</Button>
                    ) : null}
                  </>
                ) : (
                  <>
                    <div
                      {...drop.handlers}
                      className={cn(
                        "grid place-items-center gap-3 rounded-2xl border border-dashed px-5 py-8 text-center",
                        drop.over ? "border-foreground bg-accent" : "bg-muted/25",
                      )}
                    >
                      <FileSpreadsheetIcon className="size-7 text-muted-foreground" />
                      <p className="font-medium">{gt`Drop a Shopify or WooCommerce product CSV here`}</p>
                      <Button variant="send" onClick={() => fileRef.current?.click()}>
                        {busy ? <Activity /> : null}
                        {gt`Choose CSV`}
                      </Button>
                      <p className="text-xs text-muted-foreground">{gt`English headers · up to 4 MB and 10,000 rows`}</p>
                    </div>
                    <div className="grid gap-2 text-sm text-muted-foreground">
                      <p>{gt`Pick a variant, pair it with photos or video, then open a new cut. The CSV stays in this browser. Fieldwork never visits links in the file.`}</p>
                      <a
                        className="w-fit underline underline-offset-4"
                        href={"data:text/csv;charset=utf-8," + encodeURIComponent(sampleCatalog)}
                        download="fieldwork-products.csv"
                      >{gt`Download a sample CSV`}</a>
                    </div>
                  </>
                )}
                {error ? (
                  <p role="alert" className="text-sm text-destructive-foreground">
                    {error}
                  </p>
                ) : null}
              </>
            )}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
