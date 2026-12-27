import type {
  StudioChannelAccount,
  StudioAdNetwork,
  StudioPostingChannel,
  StudioReport,
  StudioReportRow,
  StudioShop,
  StudioSource,
  StudioSourceKind,
  StudioWindow,
} from "@t3tools/contracts";
import { postsItself } from "@t3tools/shared/studio/posting";
import { bytesToReport, csvKindOf } from "@t3tools/shared/studio/csv";
import { useGT } from "gt-react";
import { CircleAlertIcon, FileUpIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { AdReports, CheckExport, reportTypes, type ReportFile } from "./ReportImport";
import { Input } from "../ui/input";
import { BrandLogo } from "./BrandLogo";
import { ChannelConnect } from "./ChannelConnect";
import { IconAction } from "./IconAction";
import { MetaConnect } from "./MetaConnect";
import { ImportButton } from "./StudioMedia";
import { SOURCE_NAMES, useChannels } from "./studioNames";
import type { Session } from "./useStudio";

/** Orders of a store, by its own token or the one Store already has. */
function OrdersForm({
  session,
  source,
  shop,
  close,
}: {
  /** A store already connected in Store, whose credentials can be reused. */
  shop?: StudioShop | undefined;
  session: Session;
  source: StudioSource | null;
  close: () => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const [accountId, setAccountId] = useState(source?.accountId ?? shop?.domain ?? "");
  const [token, setToken] = useState("");
  const kept = source?.hasToken || (!!shop && accountId.trim().toLowerCase() === shop.domain);
  const save = async () => {
    const result = await run({
      type: "source.save",
      campaignId: c.id,
      ...(source ? { sourceId: source.id } : {}),
      kind: "shopify",
      name: source?.name ?? accountId.trim(),
      accountId: accountId.trim(),
      purchaseAction: "",
      pageId: null,
      adSetId: null,
      ...(token.trim() ? { token: token.trim() } : {}),
    });
    if (result) close();
  };
  return (
    <form
      className="grid gap-2 rounded-xl border p-4"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <span className="flex items-center gap-2 font-medium">
        <BrandLogo brand="shopify" />
        {SOURCE_NAMES.shopify}
      </span>
      <Input
        required
        aria-label={gt`Store address`}
        placeholder="brand.myshopify.com"
        value={accountId}
        onChange={(e) => setAccountId(e.target.value)}
      />
      <Input
        type="password"
        autoComplete="new-password"
        required={!kept}
        aria-label={gt`Access token`}
        placeholder={kept ? "••••••••" : gt`Access token`}
        value={token}
        onChange={(e) => setToken(e.target.value)}
      />
      <p className="text-xs text-muted-foreground">
        {kept
          ? gt`Uses the access you already gave.`
          : gt`An Admin API token with read_orders. Orders older than 60 days also need read_all_orders.`}
      </p>
      <div className="flex justify-end gap-1">
        {source ? (
          <span className="me-auto">
            <Button
              variant="ghost-destructive"
              disabled={busy}
              onClick={() =>
                void run({ type: "source.remove", campaignId: c.id, sourceId: source.id }).then(
                  (result) => {
                    if (result) close();
                  },
                )
              }
            >{gt`Disconnect`}</Button>
          </span>
        ) : null}
        <Button variant="ghost" onClick={close}>{gt`Cancel`}</Button>
        <Button variant="send" type="submit" disabled={busy || !accountId.trim()}>
          {source ? gt`Save` : gt`Connect`}
        </Button>
      </div>
    </form>
  );
}

export function ResultSources({
  report,
  session,
  window,
  onRead,
}: {
  session: Session;
  window: StudioWindow;
  report?: StudioReport | undefined;
  onRead: (imported?: StudioWindow) => void;
}) {
  const gt = useGT();
  const { campaign: c, run, busy } = session;
  const [editing, setEditing] = useState<StudioSource | StudioSourceKind | null>(null);
  const [file, setFile] = useState<ReportFile | null>(null);
  const [guide, show] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const names = useChannels();
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The brand record says whether this is the example.
  const { client: brand } = c;
  const overview = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId: session.environmentId, input: {} }),
  );
  const shop = overview.data?.shops?.find(
    (item) => item.clientId === brand.id && item.scopes.includes("read_orders"),
  );
  const profiles = overview.data?.channels?.filter((item) => item.clientId === brand.id) ?? [];
  const posted = [
    ...new Set(c.releases.map((r) => r.channel).filter((channel) => postsItself(channel))),
  ];
  const [channel, manage] = useState<StudioChannelAccount | StudioPostingChannel | null>(null);
  if (brand.demo) return null;
  if (channel) {
    const known = typeof channel === "string" ? undefined : channel;
    return (
      <ChannelConnect
        environmentId={session.environmentId}
        clientId={brand.id}
        channel={typeof channel === "string" ? channel : channel.channel}
        account={known}
        run={run}
        error={session.error}
        close={(id) => {
          manage(null);
          if (id) void readViews();
        }}
      />
    );
  }
  if (editing && (typeof editing === "string" ? editing : editing.kind) === "meta_ads")
    return (
      <MetaConnect
        clientId={brand.id}
        campaignId={c.id}
        source={typeof editing === "string" ? undefined : editing}
        profiles={profiles}
        run={run}
        error={session.error}
        close={() => setEditing(null)}
      />
    );
  if (editing)
    return (
      <OrdersForm
        shop={shop}
        session={session}
        source={typeof editing === "string" ? null : editing}
        close={() => setEditing(null)}
      />
    );
  if (file)
    return (
      <CheckExport
        session={session}
        file={file}
        window={window}
        close={(saved) => {
          setFile(null);
          if (saved) {
            show(false);
            onRead(saved.from && saved.to ? { from: saved.from, to: saved.to } : undefined);
          }
        }}
      />
    );
  const load = async (picked: File, network?: StudioAdNetwork) => {
    setProblem(null);
    if (picked.size > 16_000_000) {
      setProblem(gt`Choose a file smaller than 16 MB.`);
      return;
    }
    const text = await picked
      .arrayBuffer()
      .then((b) => bytesToReport(new Uint8Array(b)))
      .catch(() => "");
    const kind = csvKindOf(text);
    if (network && kind !== "ads_csv")
      setProblem(gt`Choose a daily ad report with Ad ID and Day columns.`);
    else if (kind) setFile({ name: picked.name, text, kind, ...(network ? { network } : {}) });
    else setProblem(gt`This file has no ads, posts or orders in it.`);
  };
  async function readViews() {
    await run({ type: "channel.read", clientId: brand.id });
    onRead();
  }
  const refresh = async () => {
    for (const source of c.sources)
      if (source.hasToken)
        await run({ type: "source.sync", campaignId: c.id, sourceId: source.id, window });
    if (profiles.length) return readViews();
    onRead();
  };
  const missing = (["meta_ads", "shopify"] as const).filter(
    (kind) => !c.sources.some((s) => s.kind === kind),
  );
  return (
    <div className="grid gap-2 border-t pt-3">
      <div className="flex flex-wrap items-center gap-1">
        {c.sources.map((source) => (
          <Button key={source.id} size="sm" variant="ghost" onClick={() => setEditing(source)}>
            {source.status === "failed" || source.status === "needs_token" ? (
              <CircleAlertIcon />
            ) : (
              <span className="size-2 rounded-full bg-success" />
            )}
            <BrandLogo brand={source.kind} />
            {SOURCE_NAMES[source.kind]}
          </Button>
        ))}
        {missing.map((kind) => (
          <Button key={kind} size="sm" variant="outline" onClick={() => setEditing(kind)}>
            <BrandLogo brand={kind} />
            {SOURCE_NAMES[kind]}
          </Button>
        ))}
        {profiles.map((profile) => (
          <Button key={profile.id} size="sm" variant="ghost" onClick={() => manage(profile)}>
            {profile.status === "needs_attention" ? (
              <CircleAlertIcon />
            ) : (
              <span className="size-2 rounded-full bg-success" />
            )}
            <BrandLogo brand={profile.channel} />
            <span className="max-w-32 truncate" dir="auto">
              {profile.name}
            </span>
          </Button>
        ))}
        {posted
          .filter((id) => !profiles.some((profile) => profile.channel === id))
          .map((id) => (
            <Button key={id} size="sm" variant="outline" onClick={() => manage(id)}>
              <BrandLogo brand={id} />
              {names.find((item) => item.id === id)?.name}
            </Button>
          ))}
        <Button size="sm" variant="outline" aria-expanded={guide} onClick={() => show(!guide)}>
          <FileUpIcon />
          {gt`Ad reports`}
        </Button>
        <span className="ms-auto flex">
          <ImportButton
            label={gt`Add a CSV file`}
            accept={reportTypes}
            disabled={busy}
            onFile={(picked) => void load(picked)}
          >
            <FileUpIcon />
          </ImportButton>
          {c.sources.length > 0 || profiles.length > 0 ? (
            <IconAction label={gt`Refresh`} disabled={busy} onClick={() => void refresh()}>
              <RefreshCwIcon />
            </IconAction>
          ) : null}
        </span>
      </div>
      {guide ? (
        <AdReports
          currency={brand.currency}
          timezone={brand.timezone}
          load={(f, n) => void load(f, n)}
          close={() => show(false)}
        />
      ) : null}
      {problem ? (
        <p role="alert" className="text-destructive-foreground">
          {problem}
        </p>
      ) : null}
      {profiles.map((profile) =>
        profile.statusDetail ? <p key={profile.id}>{profile.statusDetail}</p> : null,
      )}
      {c.sources.map((source) =>
        source.statusDetail ? <p key={source.id}>{source.statusDetail}</p> : null,
      )}
      {report && !report.simulated && report.rows.some((row) => row.releaseId !== null) ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{gt`Verify against account totals`}</summary>
          <p className="mt-2">
            {report.definition} · {report.timezone} · {report.currency}
          </p>
          <p>{gt`Use the same dates, purchase event and ad IDs. Count only eligible store orders tagged to this cut. These checks stay on this screen.`}</p>
          {report.rows.map((row) => {
            const release = c.releases.find((r) => r.id === row.releaseId);
            if (!release) return null;
            const dates = report.daily
              .filter((d) => d.releaseId === row.releaseId)
              .map((d) => d.day)
              .sort();
            const from = report.window.match ? dates[0] : report.window.from;
            const to = report.window.match ? dates.at(-1) : report.window.to;
            const bindings = release.bindings.filter(
              (b) =>
                from && to && b.effectiveFrom <= to && (!b.effectiveTo || b.effectiveTo >= from),
            );
            return (
              <div key={release.id} className="mt-3 grid gap-1 border-t pt-2">
                <bdi className="font-medium text-foreground">
                  {row.name} · {from} – {to}
                </bdi>
                {bindings.map((b) => (
                  <bdi key={b.id} className="break-all">
                    {b.accountId} / {b.externalId} · {release.tag}
                  </bdi>
                ))}
                {bindings.length > 0 && (
                  <VerifyRow key={JSON.stringify([from, to, row, bindings])} row={row} />
                )}
              </div>
            );
          })}
        </details>
      ) : null}
    </div>
  );
}

function VerifyRow({ row }: { row: StudioReportRow }) {
  const gt = useGT();
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <div className="grid gap-1">
      {(
        [
          ["spend", gt`Ad spend`, row.spendCents, 100],
          ["purchases", gt`Platform purchases`, row.platformPurchases, 1],
          ["orders", gt`Tagged orders`, row.storeOrders, 1],
        ] as const
      ).map(([id, label, actual, scale]) => {
        const value = values[id] ?? "";
        const delta = Number(value) * scale;
        const valid =
          Number.isFinite(delta) && delta >= 0 && Math.abs(delta - Math.round(delta)) < 0.00001;
        const difference = actual === null ? null : (actual - Math.round(delta)) / scale;
        return (
          <label key={id} className="flex flex-wrap items-center gap-2">
            <span className="min-w-28 flex-1">{label}</span>
            {actual === null ? (
              <span>{gt`No data`}</span>
            ) : (
              <>
                <span className="tabular-nums">{(actual / scale).toLocaleString()}</span>
                <Input
                  type="number"
                  min="0"
                  step={1 / scale}
                  className="w-24"
                  placeholder={gt`External`}
                  value={value}
                  onChange={(e) => setValues({ ...values, [id]: e.currentTarget.value })}
                />
                <span aria-live="polite" className="min-w-20 tabular-nums">
                  {value === ""
                    ? ""
                    : !valid
                      ? gt`Check input`
                      : difference === 0
                        ? gt`Matches`
                        : gt`Gap ${{ difference }}`}
                </span>
              </>
            )}
          </label>
        );
      })}
    </div>
  );
}
