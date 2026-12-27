import type {
  StudioChannelAccount,
  StudioCommand,
  StudioCommandResult,
  StudioMetaChoices,
  StudioSource,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { ExternalLinkIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { BrandLogo } from "./BrandLogo";
import { Choice } from "./Choice";
import { Activity } from "./StudioLoading";
import { SOURCE_NAMES } from "./studioNames";

const PURCHASE = "offsite_conversion.fb_pixel_purchase";
const NONE = "";

/** Reads a token once and offers the accounts it reaches, so nobody copies account numbers. */
export function MetaConnect({
  clientId,
  campaignId,
  source,
  profiles,
  run,
  error,
  close,
}: {
  clientId: string;
  /** Any of the company's projects. The account belongs to the company. */
  campaignId: string;
  source?: StudioSource | undefined;
  profiles: ReadonlyArray<StudioChannelAccount>;
  run: (input: StudioCommand) => Promise<StudioCommandResult | null>;
  error: string | null;
  close: () => void;
}) {
  const gt = useGT();
  const instagram = profiles.find((p) => p.clientId === clientId && p.channel === "instagram");
  const [token, setToken] = useState("");
  const [via, use] = useState<{ channelId: string } | { token: string } | null>(null);
  const [found, setFound] = useState<StudioMetaChoices>();
  const [accountId, setAccountId] = useState(source?.accountId ?? NONE);
  const [pageId, setPageId] = useState(source?.pageId ?? NONE);
  const [adSetId, setAdSetId] = useState(source?.adSetId ?? NONE);
  const [purchaseAction, setPurchaseAction] = useState(source?.purchaseAction || PURCHASE);
  const [busy, wait] = useState(false);
  const look = async (access: NonNullable<typeof via>, account = accountId) => {
    wait(true);
    let choices = (
      await run({
        type: "source.choices",
        clientId,
        ...access,
        ...(account ? { accountId: account } : {}),
      })
    )?.metaChoices;
    const [only] = choices?.accounts ?? [];
    if (!account && only && choices?.accounts.length === 1) {
      setAccountId(only.id);
      choices =
        (await run({ type: "source.choices", clientId, ...access, accountId: only.id }))
          ?.metaChoices ?? choices;
    }
    wait(false);
    if (!choices) return;
    use(access);
    setFound(choices);
    if (choices.pages.length === 1) setPageId((now) => now || (choices.pages[0]?.id ?? NONE));
  };
  const save = async () => {
    wait(true);
    const saved = await run({
      type: "source.save",
      campaignId,
      ...(source ? { sourceId: source.id } : {}),
      kind: "meta_ads",
      name: found?.accounts.find((a) => a.id === accountId)?.name ?? source?.name ?? "Meta Ads",
      accountId,
      purchaseAction: purchaseAction.trim(),
      pageId: pageId || null,
      adSetId: adSetId || null,
      ...via,
    });
    wait(false);
    if (saved) close();
  };
  const picker = (
    label: string,
    value: string,
    options: StudioMetaChoices["pages"],
    change: (id: string) => void,
    empty?: string,
  ) => (
    <div className="flex min-h-8 items-center justify-between gap-3">
      {label}
      <Choice
        size="sm"
        label={label}
        value={value}
        options={[
          ...(empty ? [{ id: NONE, name: empty }] : value ? [] : [{ id: NONE, name: gt`Choose` }]),
          ...options,
        ]}
        onChange={change}
        {...(options.length > 8 ? { search: gt`Search` } : {})}
      />
    </div>
  );
  return (
    <form
      className="grid gap-3 rounded-xl border p-4 text-sm"
      autoComplete="off"
      onSubmit={(event) => {
        event.preventDefault();
        void (found ? save() : look({ token: token.trim() }));
      }}
    >
      <span className="flex items-center gap-2 font-medium">
        <BrandLogo brand="meta_ads" />
        {source?.name ?? SOURCE_NAMES.meta_ads}
      </span>
      {source?.statusDetail ? <p role="alert">{source.statusDetail}</p> : null}
      {found ? (
        <>
          {found.accounts.length ? (
            picker(gt`Ad account`, accountId, found.accounts, (id) => {
              setAccountId(id);
              setAdSetId(NONE);
              if (via) void look(via, id);
            })
          ) : (
            <p>{gt`This token reaches no ad account. Give its system user an ad account in Meta Business settings.`}</p>
          )}
          {found.pages.length
            ? picker(gt`Page that posts the ads`, pageId, found.pages, setPageId, gt`Not now`)
            : null}
          {found.adSets.length
            ? picker(gt`Ad set for new ads`, adSetId, found.adSets, setAdSetId, gt`Not now`)
            : null}
          <details>
            <summary className="cursor-pointer text-muted-foreground">{gt`Purchase event`}</summary>
            <div className="mt-2">
              <Input
                required
                aria-label={gt`Purchase event`}
                value={purchaseAction}
                onChange={(event) => setPurchaseAction(event.target.value)}
              />
            </div>
          </details>
        </>
      ) : (
        <>
          {instagram ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 py-2 ps-3 pe-2">
              <span className="min-w-0 flex-1">{gt`${{ name: instagram.name }} is already connected with a Meta token.`}</span>
              <Button
                type="button"
                size="sm"
                variant="send"
                disabled={busy}
                onClick={() => void look({ channelId: instagram.id })}
              >
                {busy ? <Activity /> : null}
                {gt`Use it for ads`}
              </Button>
            </div>
          ) : null}
          <Input
            required
            type="password"
            autoComplete="new-password"
            aria-label={gt`Access token`}
            placeholder={instagram ? gt`Or paste another access token` : gt`Access token`}
            value={token}
            onChange={(event) => setToken(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {gt`A system user token with ads_read. Add ads_management and pages_show_list to create paused ads from here.`}{" "}
            <a
              className="inline-flex items-center gap-1 text-foreground underline underline-offset-4"
              href="https://business.facebook.com/latest/settings/system_users"
              target="_blank"
              rel="noreferrer noopener"
            >
              {gt`Make a token`}
              <ExternalLinkIcon className="size-3" />
            </a>
          </p>
        </>
      )}
      {error ? (
        <p role="alert" className="text-destructive-foreground">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-1">
        {source ? (
          <span className="me-auto">
            <Button
              type="button"
              variant="ghost-destructive"
              disabled={busy}
              onClick={() =>
                void run({ type: "source.remove", campaignId, sourceId: source.id }).then(
                  (removed) => {
                    if (removed) close();
                  },
                )
              }
            >{gt`Disconnect`}</Button>
          </span>
        ) : null}
        <Button type="button" variant="ghost" onClick={close}>{gt`Cancel`}</Button>
        <Button
          type="submit"
          variant="send"
          disabled={busy || (found ? !accountId : !token.trim())}
        >
          {busy ? <Activity /> : null}
          {found ? (source ? gt`Save` : gt`Connect`) : gt`Find my accounts`}
        </Button>
      </div>
    </form>
  );
}
