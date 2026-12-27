import type { StudioShop, StudioShopProductRow, StudioSize } from "@t3tools/contracts";
import { sizedImage } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import { ImagePlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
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
import { Input } from "../ui/input";
import { IconAction } from "./IconAction";
import { SizeFields } from "./SizeFields";
import { Activity } from "./StudioLoading";
import { useFileDrop } from "./useFileDrop";
import { useProducts } from "./useProducts";
import type { Session } from "./useStudio";

const MOST_PHOTOS = 8;
interface Photo {
  readonly file: File;
  readonly url: string;
}

/** Products already in a connected store, so nobody uploads what Shopify has. */
function FromStore({
  session,
  shop,
  picked,
  pick,
}: {
  session: Session;
  shop: StudioShop;
  picked: string | null;
  pick: (row: StudioShopProductRow) => void;
}) {
  const gt = useGT();
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId: session.environmentId,
      input: { type: "shop.products", shopId: shop.id, query: "" },
    }),
  );
  const items = data?.shopProducts?.items.filter((item) => item.image) ?? [];
  if (items.length === 0) return null;
  return (
    <div className="grid gap-1.5" role="group" aria-label={gt`From ${{ store: shop.name }}`}>
      <span className="text-xs text-muted-foreground">{gt`From ${{ store: shop.name }}`}</span>
      <div className="flex gap-2 overflow-x-auto">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={picked === item.id}
            onClick={() => pick(item)}
            className="grid w-18 shrink-0 cursor-pointer gap-1 rounded-lg text-center outline-none focus-visible:ring-2 focus-visible:ring-inset"
          >
            <span
              className={cn(
                "block aspect-square overflow-hidden rounded-lg border-2 border-transparent bg-muted",
                picked === item.id && "border-foreground",
              )}
            >
              <img
                src={sizedImage(item.image?.url ?? "", 160)}
                alt=""
                className="size-full object-cover"
              />
            </span>
            <span className="truncate text-xs" dir="auto">
              {item.title}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A product for the company's videos: what it looks like, what it is called and how big it is. */
export function NewProduct({
  session,
  added,
  close,
  details,
}: {
  session: Session;
  added: (id: string) => void;
  close: () => void;
  /** Opens the full profile instead. */
  details?: () => void;
}) {
  const gt = useGT();
  const { environmentId, campaign: c, error } = session;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the current company.
  const { client: company } = c;
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId, input: {} }),
  );
  const shops = data?.shops?.filter((shop) => shop.clientId === company.id) ?? [];
  const products = useProducts(session);
  const [photos, setPhotos] = useState<ReadonlyArray<Photo>>([]);
  const [listed, setListed] = useState<{ id: string; description: string } | null>(null);
  const [name, setName] = useState("");
  const [size, measure] = useState<StudioSize | null>(null);
  const [working, wait] = useState<"read" | "save" | null>(null);
  const [problem, report] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  const add = (files: ReadonlyArray<File>) =>
    setPhotos((now) =>
      [
        ...now,
        ...files
          .filter((file) => file.type.startsWith("image/"))
          .map((file) => ({ file, url: URL.createObjectURL(file) })),
      ].slice(0, MOST_PHOTOS),
    );
  const drop = useFileDrop(add);
  const fromStore = async (shop: StudioShop, row: StudioShopProductRow) => {
    if (working) return;
    wait("read");
    report("");
    const found = await products.read(shop.id, row);
    wait(null);
    if (typeof found === "string") return report(found);
    setPhotos([]);
    add(found.files);
    setName(row.title);
    setListed({ id: row.id, description: found.description });
  };
  const save = async () => {
    if (!name.trim() || photos.length === 0 || working) return;
    wait("save");
    const id = await products.save({
      name: name.trim(),
      description: listed?.description ?? "",
      files: photos.map(({ file }) => file),
      size,
    });
    wait(null);
    if (id) added(id);
  };
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && working !== "save") close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`New product`}</DialogTitle>
            <DialogDescription>{gt`Save it once and it looks the same, at its real size, in everything you make.`}</DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="grid gap-4 text-sm" inert={working === "save"}>
              {shops.map((shop) => (
                <FromStore
                  key={shop.id}
                  session={session}
                  shop={shop}
                  picked={listed?.id ?? null}
                  pick={(row) => void fromStore(shop, row)}
                />
              ))}
              <input
                ref={picker}
                type="file"
                hidden
                multiple
                accept="image/png,image/jpeg,image/webp"
                aria-label={gt`Photos of it`}
                onChange={(event) => {
                  add([...(event.target.files ?? [])]);
                  event.target.value = "";
                }}
              />
              {photos.length ? (
                <div {...drop.handlers} className="grid grid-cols-5 gap-2">
                  {photos.map((photo, index) => (
                    <span
                      key={photo.url}
                      className="relative aspect-square overflow-hidden rounded-xl bg-muted"
                    >
                      <img
                        src={photo.url}
                        alt={gt`Photo ${{ number: index + 1 }}`}
                        className="size-full object-cover"
                      />
                      <span className="absolute end-1 top-1">
                        <IconAction
                          label={gt`Remove photo ${{ number: index + 1 }}`}
                          variant="media-close"
                          size="icon-micro"
                          onClick={() => setPhotos(photos.filter((item) => item !== photo))}
                        >
                          <XIcon />
                        </IconAction>
                      </span>
                    </span>
                  ))}
                  {photos.length < MOST_PHOTOS ? (
                    <button
                      type="button"
                      aria-label={gt`Add another photo`}
                      onClick={() => picker.current?.click()}
                      className="grid aspect-square cursor-pointer place-items-center rounded-xl border border-dashed border-foreground/25 text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                    >
                      <ImagePlusIcon className="size-5" />
                    </button>
                  ) : null}
                </div>
              ) : (
                <button
                  type="button"
                  {...drop.handlers}
                  onClick={() => picker.current?.click()}
                  className={cn(
                    "grid h-36 cursor-pointer place-content-center justify-items-center gap-1.5 rounded-2xl border border-dashed border-foreground/25 text-center outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset",
                    drop.over && "border-solid border-foreground bg-accent",
                  )}
                >
                  {working === "read" ? (
                    <Activity />
                  ) : (
                    <>
                      <ImagePlusIcon className="size-5 text-muted-foreground" />
                      {gt`Drop photos or choose them`}
                      <span className="text-xs text-muted-foreground">{gt`One is enough. More sides keep it accurate.`}</span>
                    </>
                  )}
                </button>
              )}
              <label className="grid gap-1.5 font-medium">
                {gt`Name`}
                <Input
                  required
                  maxLength={80}
                  placeholder={gt`What it is called`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              <div className="grid gap-1.5">
                <span className="font-medium">{gt`Real size`}</span>
                <SizeFields person={false} size={size ?? undefined} change={measure} />
                <p className="text-xs text-muted-foreground">{gt`Models guess size when nobody tells them. Height alone is enough.`}</p>
              </div>
              {problem || error ? (
                <p role="alert" className="text-destructive-foreground">
                  {problem || error}
                </p>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            {details && !name.trim() ? (
              <span className="me-auto">
                <Button type="button" variant="ghost-muted" onClick={details}>
                  {gt`Full profile`}
                </Button>
              </span>
            ) : null}
            <Button type="button" variant="ghost" onClick={close}>{gt`Cancel`}</Button>
            <Button
              type="submit"
              variant="send"
              disabled={!name.trim() || photos.length === 0 || working !== null}
            >
              {working === "save" ? <Activity /> : null}
              {gt`Save product`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
