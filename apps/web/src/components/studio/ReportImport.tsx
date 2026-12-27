import type {
  StudioAdLink,
  StudioAdNetwork,
  StudioCsvKind,
  StudioImportPreview,
  StudioWindow,
} from "@t3tools/contracts";
import {
  adAccount,
  adExample,
  adNetworks,
  inspectAdReport,
  normalizeAdId,
} from "@t3tools/shared/studio/csv";
import { useGT } from "gt-react";
import { DownloadIcon, FileUpIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { BrandLogo } from "./BrandLogo";
import { Choice } from "./Choice";
import { IconAction } from "./IconAction";
import type { Session } from "./useStudio";

export type ReportFile = {
  name: string;
  text: string;
  kind: StudioCsvKind;
  network?: StudioAdNetwork;
};
export const reportTypes = ".csv,.tsv,text/csv,text/tab-separated-values";

export function AdReports({
  load,
  close,
  currency,
  timezone,
}: {
  load: (file: File, network?: StudioAdNetwork) => void;
  close: () => void;
  currency: string;
  timezone: string;
}) {
  const gt = useGT();
  const input = useRef<HTMLInputElement>(null);
  const [network, select] = useState<StudioAdNetwork>("tiktok_ads");
  const download = () => {
    const href = URL.createObjectURL(
      new Blob([adExample(network, currency)], { type: "text/csv;charset=utf-8" }),
    );
    const a = document.createElement("a");
    a.href = href;
    a.download = network + "-example.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
  };
  return (
    <section className="grid min-w-0 gap-3 rounded-xl border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-1">
        {(["tiktok_ads", "google_ads"] as const).map((id) => (
          <Button
            size="sm"
            key={id}
            variant={id === network ? "secondary" : "ghost-muted"}
            aria-pressed={id === network}
            onClick={() => select(id)}
          >
            <BrandLogo brand={id} />
            {adNetworks[id]}
          </Button>
        ))}
        <span className="ms-auto">
          <IconAction label={gt`Close`} onClick={close}>
            <XIcon />
          </IconAction>
        </span>
      </div>
      <p className="max-w-prose leading-relaxed">{gt`Export one row per ad and day, with the original ad ID, spend and impressions. Use ${{ currency }} and ${{ timezone }}.`}</p>
      <p className="max-w-prose text-xs leading-relaxed text-muted-foreground">
        {network === "tiktok_ads"
          ? gt`Use a custom report in Ads Manager. Include destination clicks, two-second video views, website purchases and purchase value where available.`
          : gt`In Report Editor, add Day and Ad ID. Include purchase-only columns if available. General conversions can include leads and signups.`}
      </p>
      <div className="flex flex-wrap gap-2">
        <input
          hidden
          type="file"
          ref={input}
          accept={reportTypes}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) load(file, network);
          }}
        />
        <Button variant="send" size="sm" onClick={() => input.current?.click()}>
          <FileUpIcon />
          {gt`Choose report`}
        </Button>
        <Button variant="outline" size="sm" onClick={download}>
          <DownloadIcon />
          {gt`Sample CSV`}
        </Button>
      </div>
    </section>
  );
}

type Format = "meta_ads" | StudioAdNetwork;
export function CheckExport({
  session,
  file,
  window,
  close,
}: {
  session: Session;
  file: ReportFile;
  window: StudioWindow;
  close: (saved?: StudioImportPreview) => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The campaign client holds its reporting units.
  const { client: brand } = c;
  const orders = file.kind === "orders_csv";
  const paid = file.kind === "ads_csv";
  const [info] = useState(() => (paid ? inspectAdReport(file.text) : null));
  const [platform, select] = useState<Format>(file.network ?? info?.network ?? "meta_ads");
  const native = paid && platform !== "meta_ads" ? platform : null;
  const suggest = (network: Format) =>
    network === "meta_ads"
      ? orders || paid
        ? (c.sources.find((s) => s.kind === (orders ? "shopify" : "meta_ads"))?.accountId ?? "")
        : ""
      : adAccount(
          network,
          (network === "google_ads" ? info?.customer : info?.advertiser) ||
            c.releases.findLast((r) => r.channel === network)?.accountId ||
            "",
        );
  const [account, setAccount] = useState(() => suggest(platform));
  const [complete, setComplete] = useState(false);
  const [decimalComma, comma] = useState(info?.decimalComma ?? false);
  const [dayFirst, dateOrder] = useState(false);
  const [purchaseConversions, purchases] = useState(false);
  const [preview, show] = useState<StudioImportPreview | null>(null);
  const [candidates, save] = useState<NonNullable<StudioImportPreview["unlinkedAds"]>>([]);
  const [links, link] = useState<readonly StudioAdLink[]>([]);
  const [checkAgain, recheck] = useState(false);
  const [sending, wait] = useState(false);
  const checking = !preview || checkAgain;
  const off =
    busy ||
    sending ||
    !account.trim() ||
    !!(native && !normalizeAdId(adAccount(native, account))) ||
    !!(preview && (preview.rows === 0 || preview.blocked || preview.conflicts > 0));
  const title = orders
    ? gt`Store`
    : native === "google_ads"
      ? gt`Customer ID`
      : native === "tiktok_ads"
        ? gt`Advertiser ID`
        : gt`Account ID`;
  const send = async () => {
    if (off) return;
    wait(true);
    const result = await run({
      type: "results.import",
      campaignId: c.id,
      kind: file.kind,
      text: file.text,
      name: file.name,
      accountId: account.trim(),
      preview: checking,
      ...(native
        ? {
            ad: { network: native, decimalComma, dayFirst, purchaseConversions },
            ...(links.length ? { linkAds: links } : {}),
          }
        : {}),
      ...(orders && complete ? { completeWindow: window } : {}),
    });
    wait(false);
    if (!result) return;
    if (!checking && preview) {
      close(preview);
      return;
    }
    if (!preview) save(result.preview?.unlinkedAds ?? []);
    recheck(false);
    show(result.preview);
  };
  const pending = c.releases.filter(
    (r) =>
      r.channel === native &&
      r.publisher === "manual" &&
      r.status === "awaiting_confirmation" &&
      r.frozen &&
      native &&
      r.accountId === adAccount(native, account),
  );
  const formats = [
    { id: "meta_ads" as const, name: "Meta Ads" },
    { id: "tiktok_ads" as const, name: adNetworks.tiktok_ads },
    { id: "google_ads" as const, name: adNetworks.google_ads },
  ];
  return (
    <form
      className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        void send();
      }}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {paid ? <BrandLogo brand={platform} /> : null}
        <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
          {file.name}
        </span>
        {native ? (
          <span className="text-xs text-muted-foreground">
            {adNetworks[native]} · {brand.currency}
          </span>
        ) : null}
      </div>
      {preview ? (
        <div className="grid min-w-0 gap-2">
          {preview.blocked ? (
            <p role="alert" className="text-destructive-foreground">
              {preview.blocked}
            </p>
          ) : (
            <>
              <p>
                {[
                  gt`${{ count: preview.rows }} rows`,
                  ...(preview.from && preview.to ? [preview.from + " – " + preview.to] : []),
                  ...(!native ? preview.totals.map((t) => t.label + " " + t.value) : []),
                ].join(" · ")}
              </p>
              {native ? (
                <dl className="grid grid-cols-2 gap-3 rounded-xl bg-background p-3 tabular-nums sm:grid-cols-3">
                  {preview.totals.map((t) => (
                    <div key={t.label}>
                      <dt className="text-xs text-muted-foreground">{t.label}</dt>
                      <dd className="text-base font-medium">{t.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {preview.linked !== undefined && !checkAgain ? (
                <p className="text-xs text-muted-foreground">{gt`${{ linked: preview.linked }} of ${{ count: preview.rows }} daily rows linked to videos.`}</p>
              ) : null}
              {preview.replacements ? (
                <p className="text-xs">{gt`This replaces ${{ count: preview.replacements }} saved rows for the same ads and dates.`}</p>
              ) : null}
            </>
          )}
          {preview.conflicts > 0 ? (
            <p
              role="alert"
              className="text-destructive-foreground"
            >{gt`${{ count: preview.conflicts }} rows disagree with each other. Fix the file and try again.`}</p>
          ) : null}
          {preview.problems.map((m) => (
            <p key={m} className="text-xs leading-relaxed text-muted-foreground">
              {m}
            </p>
          ))}
          {preview.unmatched.length > 0 && !checkAgain ? (
            <p className="text-xs break-words">{gt`Not linked to a post here: ${{ ids: preview.unmatched.slice(0, 4).join(", ") }}`}</p>
          ) : null}
          {!!candidates.length && native ? (
            <div className="grid gap-2 border-t pt-2">
              <p className="text-xs text-muted-foreground">
                {pending.length
                  ? gt`Match an ad only if the exact approved video is live. Set its first live day. Saving confirms the match without posting anything.`
                  : gt`Only ads linked to approved videos count in comparisons. Link the ad ID in Videos after publishing.`}
              </p>
              {pending.length
                ? candidates.map((item) => {
                    const chosen = links.find((l) => l.externalId === item.id);
                    const available = pending.filter(
                      (r) => !links.some((l) => l.releaseId === r.id && l.externalId !== item.id),
                    );
                    return (
                      <div key={item.id} className="grid min-w-0 gap-1 rounded-lg border p-2">
                        <span className="truncate text-xs" dir="auto">
                          {[item.name, item.id].filter(Boolean).join(" · ")}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          <Choice
                            label={gt`Match video`}
                            value={chosen?.releaseId ?? ""}
                            options={[
                              { id: "", name: gt`Leave unlinked` },
                              ...available.map((r) => ({ id: r.id, name: r.name })),
                            ]}
                            onChange={(id) => {
                              const rest = links.filter((l) => l.externalId !== item.id);
                              link(
                                id
                                  ? [
                                      ...rest,
                                      { releaseId: id, firstDay: item.from, externalId: item.id },
                                    ]
                                  : rest,
                              );
                              recheck(true);
                            }}
                          />
                          {chosen ? (
                            <div className="w-38">
                              <Input
                                type="date"
                                size="sm"
                                required
                                aria-label={gt`First day live`}
                                value={chosen.firstDay}
                                max={item.from}
                                onChange={(e) => {
                                  link(
                                    links.map((l) =>
                                      l === chosen ? { ...l, firstDay: e.target.value } : l,
                                    ),
                                  );
                                  recheck(true);
                                }}
                              />
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                : null}
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {paid ? (
              <Choice<Format>
                label={gt`Report source`}
                value={platform}
                options={formats}
                onChange={(v) => {
                  select(v);
                  setAccount(suggest(v));
                  purchases(false);
                }}
              />
            ) : null}
            <div className="min-w-36 flex-1">
              <Input
                required
                aria-label={title}
                placeholder={title}
                value={account}
                onChange={(e) => setAccount(e.target.value)}
              />
            </div>
          </div>
          {native ? (
            <div className="grid gap-2 text-xs">
              <p className="text-muted-foreground">{gt`One account, one row per ad and day. Check the export uses ${{ currency: brand.currency }} and ${{ zone: brand.timezone }}.`}</p>
              {native === "google_ads" && info?.generic ? (
                <label className="flex items-center gap-2">
                  <Checkbox checked={purchaseConversions} onCheckedChange={purchases} />
                  {gt`I filtered Conversions to purchases only`}
                </label>
              ) : null}
              {info?.regionalDate ? (
                <label className="flex items-center gap-2">
                  <Checkbox checked={dayFirst} onCheckedChange={dateOrder} />
                  {gt`Day comes before month in this file`}
                </label>
              ) : null}
              <label className="flex items-center gap-2">
                <Checkbox checked={decimalComma} onCheckedChange={comma} />
                {gt`Comma decimal separator (12,50)`}
              </label>
            </div>
          ) : null}
          {orders ? (
            <label className="flex items-center gap-2">
              <Checkbox checked={complete} onCheckedChange={setComplete} />
              {gt`This is every order from ${{ from: window.from }} to ${{ to: window.to }}`}
            </label>
          ) : null}
        </>
      )}
      {session.error ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {session.error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-1">
        <Button
          type="button"
          variant="ghost"
          disabled={sending}
          onClick={() => close()}
        >{gt`Cancel`}</Button>
        {preview ? (
          <Button
            type="button"
            variant="outline"
            disabled={sending}
            onClick={() => {
              show(null);
              save([]);
              link([]);
              recheck(false);
            }}
          >{gt`Back`}</Button>
        ) : null}
        <Button variant="send" type="submit" disabled={off}>
          {checking ? gt`Check` : links.length ? gt`Link and import` : gt`Add`}
        </Button>
      </div>
    </form>
  );
}
