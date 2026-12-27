import type {
  EnvironmentId,
  PrintfulProduct,
  PrintfulVariant,
  StudioFileAccount,
  StudioFileChoice,
} from "@t3tools/contracts";
import { moneyOf } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  RefreshCwIcon,
  SearchIcon,
  Settings2Icon,
  ShirtIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import { Activity } from "./StudioLoading";

type Pick = (
  product: PrintfulProduct,
  variant: PrintfulVariant,
  photo: StudioFileChoice,
  coverOnly: boolean,
) => ReactNode;
type Props = {
  environmentId: EnvironmentId;
  account: StudioFileAccount;
  manage: () => void;
  renderAction?: Pick;
  selected?: readonly StudioFileChoice[];
  toggle?: (item: StudioFileChoice) => void;
  disabled?: (item: StudioFileChoice) => boolean;
};

function Picture({ url }: { url: string | undefined }) {
  const [failed, fail] = useState(false);
  return url && !failed ? (
    <img
      loading="lazy"
      alt=""
      className="size-full object-contain"
      src={url}
      referrerPolicy="no-referrer"
      onError={() => fail(true)}
    />
  ) : (
    <ShirtIcon className="size-8 text-icon-muted" />
  );
}
const photoClass =
  "grid aspect-square w-full min-w-0 place-items-center overflow-hidden rounded-xl border bg-white";

function Product({
  product,
  renderAction,
  selected,
  disabled,
  toggle,
}: Props & { product: PrintfulProduct }) {
  const gt = useGT();
  const [id, choose] = useState("");
  const [image, show] = useState(0);
  const { summary, variants } = product;
  const variant =
    variants.find((v) => v.id === id) ??
    variants.find((v) => v.status === "active" && v.photos.length) ??
    variants.find((v) => v.status === "active") ??
    variants[0];
  if (!variant)
    return <p className="text-sm text-muted-foreground">{gt`This product has no variants.`}</p>;
  const shortTitle = (title: string) =>
    title.startsWith(summary.title)
      ? title.slice(summary.title.length).replace(/^[\s·/|–—-]+/u, "") || title
      : title;
  const coverOnly = !variant.photos.length;
  const photos = coverOnly && product.cover ? [product.cover] : variant.photos;
  const file = photos[image] ?? photos[0];
  const order = file ? (selected?.findIndex((v) => v.pick === file.pick) ?? -1) : -1;
  return (
    <div className="grid min-w-0 gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] sm:gap-6">
      <div className="grid min-w-0 content-start gap-2">
        <div
          className={cn(
            photoClass,
            renderAction
              ? "mx-auto max-w-[min(22rem,35dvh)] sm:max-w-none"
              : "mx-auto max-w-[min(16rem,26dvh)] sm:max-w-none",
          )}
        >
          <Picture key={file?.pick} url={file?.preview} />
        </div>
        {photos.length > 1 ? (
          <div className="flex gap-2 overflow-x-auto p-1">
            {photos.map((p, i) => (
              <button
                key={p.pick}
                type="button"
                aria-label={gt`Mockup ${{ number: i + 1 }}`}
                aria-pressed={file === p}
                onClick={() => show(i)}
                className={cn(
                  photoClass,
                  "size-14 shrink-0 cursor-pointer rounded-lg aria-pressed:ring-2 aria-pressed:ring-inset aria-pressed:ring-foreground",
                )}
              >
                <Picture url={p.preview} />
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <div className="grid min-w-0 content-center gap-3 text-sm">
        <div className="grid gap-1">
          <h3 dir="auto" className="text-lg leading-snug font-medium break-words">
            {summary.title}
          </h3>
          {variant.price ? (
            <p className="font-medium tabular-nums">
              {moneyOf(variant.price, variant.currency)}{" "}
              <span className="text-xs font-normal text-muted-foreground">
                {variant.currency} · {gt`Retail price`}
              </span>
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <Choice
            label={gt`Variant`}
            value={variant.id}
            options={variants.map((v) => ({
              id: v.id,
              name: [shortTitle(v.title), v.sku].filter(Boolean).join(" · "),
            }))}
            onChange={(v) => {
              choose(v);
              show(0);
            }}
            search={gt`Search by variant or SKU`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {variant.sku ? (
            <span className="break-all select-text" dir="ltr">
              SKU {variant.sku}
            </span>
          ) : null}
          <span>
            {variant.status === "active"
              ? gt`Active on Printful`
              : variant.status === "unsynced"
                ? gt`Not synced`
                : variant.status === "unavailable"
                  ? gt`Unavailable on Printful`
                  : gt`Availability unknown`}
          </span>
        </div>
        {coverOnly && file ? (
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`Only the product cover is available. Check the color and design against this variant.`}</p>
        ) : null}
        {file ? (
          renderAction ? (
            renderAction(product, variant, file, coverOnly)
          ) : (
            <Button
              variant={order >= 0 ? "outline" : "send"}
              disabled={disabled?.(file)}
              onClick={() => toggle?.(file)}
              aria-pressed={order >= 0}
            >
              {order >= 0 ? (
                <>
                  <CheckIcon />
                  {gt`Selected`} · {order + 1}
                </>
              ) : coverOnly ? (
                gt`Select product cover`
              ) : (
                gt`Select mockup`
              )}
            </Button>
          )
        ) : (
          <p className="text-xs leading-relaxed text-muted-foreground">{gt`No finished mockup is available for this variant. Try another variant.`}</p>
        )}
      </div>
    </div>
  );
}

export function PrintfulPicker(props: Props) {
  const { environmentId, account, manage } = props;
  const gt = useGT();
  const [term, search] = useState("");
  const [request, submit] = useState({ query: "", offset: 0 });
  const [pages, save] = useState<number[]>([]);
  const [item, open] = useState("");
  const of = { clientId: account.clientId, accountId: account.id };
  const { data, error, isPending, refresh } = useEnvironmentQuery(
    serverEnvironment.studioFreshLook({
      environmentId,
      input: item
        ? { type: "files.product", ...of, productId: item }
        : { type: "files.products", ...of, ...request },
    }),
  );
  const list = data?.printfulProducts;
  const product = data?.printfulProduct;
  return (
    <div className="grid min-w-0 gap-4">
      <div className="flex min-w-0 items-center gap-2">
        {item ? (
          <Button variant="ghost-muted" size="sm" onClick={() => open("")}>
            <ArrowLeftIcon />
            {gt`Products`}
          </Button>
        ) : (
          <form
            className="flex min-w-0 flex-1 items-center gap-1"
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              save([]);
              if (!request.offset && request.query === term.trim()) refresh();
              else submit({ offset: 0, query: term.trim() });
            }}
          >
            <Input
              type="search"
              maxLength={120}
              placeholder={gt`Search Printful`}
              aria-label={gt`Search Printful`}
              value={term}
              onChange={(e) => search(e.target.value)}
            />
            <Button type="submit" size="icon-sm" variant="outline" aria-label={gt`Search`}>
              <SearchIcon />
            </Button>
          </form>
        )}
        <span className="ms-auto hidden max-w-40 truncate text-xs text-muted-foreground sm:block">
          {account.label}
        </span>
        <IconAction label={gt`Refresh`} onClick={refresh} disabled={isPending}>
          <RefreshCwIcon />
        </IconAction>
        <IconAction label={gt`Manage account`} onClick={manage}>
          <Settings2Icon />
        </IconAction>
      </div>
      {error ? (
        <p role="alert" className="text-sm break-words text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {isPending && !data ? (
        <div className="flex justify-center py-6">
          <Activity />
        </div>
      ) : null}
      {product ? <Product key={product.summary.id} product={product} {...props} /> : null}
      {list ? (
        <>
          <div className="grid min-w-0 grid-cols-2 gap-4 sm:grid-cols-3">
            {list.items.map((p) => (
              <button
                type="button"
                key={p.id}
                onClick={() => open(p.id)}
                className="group grid min-w-0 cursor-pointer content-start gap-1 rounded-xl text-start"
              >
                <div
                  className={cn(
                    photoClass,
                    "mb-1 transition-colors group-hover:border-foreground/60",
                  )}
                >
                  <Picture key={p.preview} url={p.preview} />
                </div>
                <span className="truncate text-sm font-medium" dir="auto">
                  {p.title}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">{gt`${{ synced: p.synced }} of ${{ count: p.variants }} variants synced`}</span>
              </button>
            ))}
          </div>
          {!list.items.length ? (
            <p className="py-4 text-center text-sm text-muted-foreground">{gt`No matching products in this Printful store.`}</p>
          ) : null}
          {pages.length || list.next !== undefined ? (
            <nav
              aria-label={gt`Products`}
              className="flex items-center justify-center gap-3 text-xs tabular-nums"
            >
              <IconAction
                label={gt`Previous page`}
                disabled={!pages.length}
                onClick={() => {
                  submit({ ...request, offset: pages.at(-1) ?? 0 });
                  save(pages.slice(0, -1));
                }}
              >
                <ArrowLeftIcon />
              </IconAction>
              {request.offset + 1}–{request.offset + list.items.length} / {list.total}
              <IconAction
                label={gt`Next page`}
                disabled={list.next === undefined}
                onClick={() => {
                  save([...pages, request.offset]);
                  submit({ ...request, offset: list.next ?? 0 });
                }}
              >
                <ArrowRightIcon />
              </IconAction>
            </nav>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
