import type { StudioCharacter, StudioShop, StudioShopProductRow } from "@t3tools/contracts";
import { sizedImage } from "@t3tools/shared/studio/storefront";
import { useGT } from "gt-react";
import { CheckIcon, CopyPlusIcon, LayersIcon, PlusIcon, StoreIcon, WandIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useBatchDraft } from "./batches";
import { useCastSlots, type CastSlot } from "./CastPicker";
import { CastSheet } from "./CastSheet";
import { useConnect } from "./creativeAccounts";
import { readyMade, creatorPicture, CREATORS, useCreatorPerson, type Creator } from "./creators";
import { IconAction } from "./IconAction";
import { MakeCast } from "./MakeCast";
import type { StepProps } from "./StepControls";
import { Activity } from "./StudioLoading";
import { Frame, PictureButton } from "./StudioMedia";
import { stepCast } from "./stepCast";
import { useProducts } from "./useProducts";
import { useStudioCommands } from "./useStudio";

function Card({
  name,
  picked = false,
  disabled,
  working = false,
  onClick,
  corner,
  children,
}: {
  name: string;
  picked?: boolean;
  disabled: boolean;
  working?: boolean;
  onClick: () => void;
  corner?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="group/card grid min-w-0 content-start gap-1.5 text-center text-xs">
      <span className="relative">
        <PictureButton
          label={name}
          picked={picked}
          disabled={disabled}
          onClick={onClick}
          className="block aspect-[3/4] w-full rounded-xl opacity-100"
        >
          {working ? (
            <span className="grid size-full place-items-center">
              <Activity />
            </span>
          ) : (
            children
          )}
        </PictureButton>
        {picked ? (
          <span className="pointer-events-none absolute start-2 top-2 grid size-5 place-items-center rounded-full bg-foreground text-background">
            <CheckIcon className="size-3" />
          </span>
        ) : null}
        {corner}
      </span>
      <span className="truncate" dir="auto">
        {name}
      </span>
    </div>
  );
}

/** Anything that is not a picture of someone, drawn as an empty card. */
function Blank({
  name,
  picked = false,
  disabled,
  onClick,
  children,
}: {
  name: string;
  picked?: boolean;
  disabled: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      disabled={disabled}
      onClick={onClick}
      className="group/blank grid min-w-0 cursor-pointer content-start gap-1.5 text-center text-xs outline-none disabled:cursor-default disabled:opacity-50"
    >
      <span
        className={cn(
          "grid aspect-[3/4] w-full place-items-center rounded-xl border border-dashed border-foreground/20 text-muted-foreground group-hover/blank:bg-accent group-focus-visible/blank:ring-2 group-focus-visible/blank:ring-inset group-focus-visible/blank:ring-ring",
          picked && "border-2 border-solid border-foreground text-foreground",
        )}
      >
        {children}
      </span>
      <span className="line-clamp-2">{name}</span>
    </button>
  );
}

/** What a connected store sells and the company has not saved yet. One tap brings it over. */
function StoreCards({
  session,
  shop,
  known,
  disabled,
  working,
  pick,
}: {
  session: StepProps["session"];
  shop: StudioShop;
  known: ReadonlySet<string>;
  disabled: boolean;
  working: string | null;
  pick: (row: StudioShopProductRow) => void;
}) {
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioLook({
      environmentId: session.environmentId,
      input: { type: "shop.products", shopId: shop.id, query: "" },
    }),
  );
  return (data?.shopProducts?.items ?? [])
    .filter((row) => row.image && !known.has(row.title.trim().slice(0, 80).toLowerCase()))
    .map((row) => (
      <Card
        key={row.id}
        name={row.title}
        disabled={disabled}
        working={working === row.id}
        onClick={() => pick(row)}
        corner={
          <span className="pointer-events-none absolute end-2 top-2 grid size-5 place-items-center rounded-full bg-background/85 text-foreground">
            <StoreIcon className="size-3" />
          </span>
        }
      >
        <img
          src={sizedImage(row.image?.url ?? "", 400)}
          alt=""
          loading="lazy"
          className="size-full object-cover"
        />
      </Card>
    ));
}

/** Pick what is shown and who shows it, with one tap each. Everything else is decided for you. */
export function CastGallery({
  only,
  chosen,
  ...props
}: StepProps & {
  /** Just this kind, when that is all somebody came to change. */
  only?: CastSlot["id"];
  chosen?: () => void;
}) {
  const gt = useGT();
  const { session, shot, step } = props;
  const { campaign: c, environmentId, busy, error } = session;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The client here is the current brand record.
  const { client: company } = c;
  const cast = stepCast(props);
  const connect = useConnect(environmentId);
  const products = useProducts(session);
  const { addPerson } = useStudioCommands(environmentId);
  const creatorPerson = useCreatorPerson();
  const [draft, change] = useBatchDraft(shot.id, step.id);
  const [making, make] = useState<CastSlot | null>(null);
  const [sheet, openSheet] = useState<string | null>(null);
  const [arriving, setArriving] = useState<string | null>(null);
  const [problem, report] = useState("");
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId, input: {} }),
  );
  const shops = data?.shops?.filter((shop) => shop.clientId === company.id) ?? [];
  const also = draft.also ?? [];
  const locked = shot.locked || busy || arriving !== null;
  const shown = c.characters.find((item) => item.id === sheet);
  const names = {
    product: gt`What is it about?`,
    person: gt`Who shows it?`,
    place: gt`Where?`,
  };
  const pick = async (slot: CastSlot, id: string | null) => {
    // With nobody picked there is nothing to make another version of.
    const others = also.filter((other) =>
      id
        ? other !== id
        : !c.characters.some((item) => item.id === other && slot.kinds.includes(item.kind)),
    );
    if (others.length < also.length) change({ also: others });
    if (await cast.choose(slot, id)) chosen?.();
  };
  /** Saves someone or something new for the company, then puts it in the shot. */
  const bring = async (slot: CastSlot, key: string, save: () => Promise<string | null>) => {
    if (locked) return;
    report("");
    setArriving(key);
    const id = await save().catch(() => null);
    if (id) await pick(slot, id);
    setArriving(null);
  };
  const fromStore = (slot: CastSlot, shop: StudioShop, row: StudioShopProductRow) =>
    bring(slot, row.id, async () => {
      const found = await products.read(shop.id, row);
      if (typeof found === "string") {
        report(found);
        return null;
      }
      return products.save({ ...found, name: row.title.trim().slice(0, 80), size: null });
    });
  const fromCreators = (slot: CastSlot, creator: Creator) =>
    bring(slot, creator.id, async () => {
      const person = await creatorPerson(creator, company.id);
      return (person && (await addPerson(person))?.id) ?? null;
    });
  const saved = (item: StudioCharacter, slot: CastSlot) => {
    const picked = cast.has(item.id);
    const trying = !picked && also.includes(item.id);
    return (
      <Card
        key={item.id}
        name={item.name}
        picked={picked}
        disabled={locked}
        onClick={() => void pick(slot, picked ? null : item.id)}
        corner={
          <>
            <span className="absolute end-2 top-2 rounded-full bg-background opacity-0 shadow-sm group-focus-within/card:opacity-100 group-hover/card:opacity-100">
              <IconAction
                label={gt`Open the sheet of ${{ name: item.name }}`}
                size="icon-xs-pill"
                variant="outline"
                onClick={() => openSheet(item.id)}
              >
                <LayersIcon />
              </IconAction>
            </span>
            {!picked && cast.of(slot).length > 0 ? (
              <span
                className={cn(
                  "absolute end-2 bottom-2 rounded-full bg-background shadow-sm",
                  !trying &&
                    "opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100 pointer-coarse:opacity-100",
                )}
              >
                <IconAction
                  label={
                    trying
                      ? gt`Stop trying ${{ name: item.name }}`
                      : gt`Also make a version with ${{ name: item.name }}`
                  }
                  size="icon-xs-pill"
                  variant={trying ? "send" : "outline"}
                  pressed={trying}
                  disabled={shot.locked}
                  onClick={() =>
                    change({
                      also: trying ? also.filter((id) => id !== item.id) : [...also, item.id],
                    })
                  }
                >
                  {trying ? <CheckIcon /> : <CopyPlusIcon />}
                </IconAction>
              </span>
            ) : null}
          </>
        }
      >
        <Frame
          environmentId={environmentId}
          asset={c.assets.find((asset) => asset.id === item.primaryAssetId)}
          thumbnail
        />
      </Card>
    );
  };
  const slots = useCastSlots().filter(({ id }) => !only || id === only);
  return (
    <div className="grid content-start gap-6 text-sm">
      {problem || (only && error) ? (
        <p role="alert" className="text-destructive-foreground">
          {problem || error}
        </p>
      ) : null}
      {slots.map((slot) => {
        const mine = c.characters.filter((item) => slot.kinds.includes(item.kind));
        const known = new Set(mine.map((item) => item.name.trim().toLowerCase()));
        return (
          <section key={slot.id} aria-label={slot.name} className="@container/cast grid gap-2.5">
            {only ? null : <h2 className="font-medium">{names[slot.id]}</h2>}
            <div className="grid grid-cols-3 gap-3 @min-[22rem]/cast:grid-cols-4 @min-[38rem]/cast:grid-cols-6">
              {slot.id === "place" ? (
                <Blank
                  name={gt`Any place`}
                  picked={cast.of(slot).length === 0}
                  disabled={locked}
                  onClick={() => void pick(slot, null)}
                >
                  <WandIcon className="size-5" />
                </Blank>
              ) : null}
              {mine
                .filter((item) => slot.id !== "person" || !readyMade(item))
                .map((item) => saved(item, slot))}
              {slot.id === "product"
                ? shops.map((shop) => (
                    <StoreCards
                      key={shop.id}
                      session={session}
                      shop={shop}
                      known={known}
                      disabled={locked}
                      working={arriving}
                      pick={(row) => void fromStore(slot, shop, row)}
                    />
                  ))
                : null}
              {slot.id === "person"
                ? CREATORS.map((creator) => {
                    // Saving one keeps its place, so nothing moves under the pointer.
                    const own = mine.filter((item) => readyMade(item) === creator);
                    if (own.length > 0) return own.map((item) => saved(item, slot));
                    return (
                      <Card
                        key={creator.id}
                        name={creator.name}
                        disabled={locked}
                        working={arriving === creator.id}
                        onClick={() => void fromCreators(slot, creator)}
                      >
                        <img
                          src={creatorPicture(creator)}
                          alt=""
                          draggable={false}
                          className="size-full object-cover"
                        />
                      </Card>
                    );
                  })
                : null}
              <Blank name={slot.make} disabled={locked} onClick={() => make(slot)}>
                <PlusIcon className="size-5" />
              </Blank>
              {slot.id === "product" && data && shops.length === 0 ? (
                <Blank
                  name={gt`From your Shopify store`}
                  disabled={locked}
                  onClick={() => connect("shopify")}
                >
                  <StoreIcon className="size-5" />
                </Blank>
              ) : null}
            </div>
          </section>
        );
      })}
      {shown ? <CastSheet session={session} who={shown} close={() => openSheet(null)} /> : null}
      {making ? (
        <MakeCast
          session={session}
          slot={making}
          ready={false}
          close={() => make(null)}
          added={(id, drawn) => {
            const slot = making;
            make(null);
            if (drawn) openSheet(id);
            void pick(slot, id);
          }}
        />
      ) : null}
    </div>
  );
}
