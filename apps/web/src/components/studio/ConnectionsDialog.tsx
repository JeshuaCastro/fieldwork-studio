import type {
  EnvironmentId,
  StudioChannelAccount,
  StudioConnection,
  StudioPostingChannel,
  StudioProvider,
} from "@t3tools/contracts";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { linkedServices, serviceNames } from "@t3tools/client-runtime/studio-files";
import { FileConnect, FileMark } from "./FileConnect";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useConnectionsStore, type ConnectTarget } from "../../connectionsStore";
import { PasteAddress, useAddCreative, useStatusText } from "../settings/CreativeProviderRow";
import { StoreConnect } from "../store/StoreConnect";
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
import { BrandLogo, ProviderMark } from "./BrandLogo";
import { ChannelConnect } from "./ChannelConnect";
import {
  CREATIVE_PROVIDERS,
  signInTo,
  useCreativeAccounts,
  type CreativeAccounts,
} from "./creativeAccounts";
import { useMidjourney } from "./useMidjourney";
import { MetaConnect } from "./MetaConnect";
import { useNewProject } from "./newProject";
import { Activity, StudioLoading } from "./StudioLoading";
import { useChannels } from "./studioNames";

const POSTING = [
  "instagram",
  "facebook",
  "tiktok",
  "youtube",
] as const satisfies StudioPostingChannel[];

type Standing = "on" | "waiting" | "problem" | "off";

function Row({
  mark,
  name,
  status,
  standing,
  action,
  children,
  bare,
}: {
  mark: ReactNode;
  name: string;
  status: string;
  standing: Standing;
  action: ReactNode;
  /** The form or next step, opened under the row. */
  children?: ReactNode;
  /** For a form that names what it connects itself. */
  bare?: boolean;
}) {
  if (bare && children) return <li>{children}</li>;
  return (
    <li className="grid gap-3 px-4 py-3 text-sm">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl border bg-background shadow-xs">
          {mark}
        </span>
        <span className="grid min-w-0 flex-1">
          <span className="truncate font-medium" dir="auto">
            {name}
          </span>
          <span
            aria-live="polite"
            className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground tabular-nums"
          >
            {standing === "waiting" ? (
              <Activity />
            ) : standing === "problem" ? (
              <CircleAlertIcon className="size-3.5 shrink-0 text-warning-foreground" />
            ) : standing === "on" ? (
              <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-success" />
            ) : null}
            <span className="line-clamp-2" dir="auto">
              {status}
            </span>
          </span>
        </span>
        {children && standing !== "waiting" ? null : action}
      </div>
      {children}
    </li>
  );
}

const standingOf = (account: StudioConnection | undefined): Standing =>
  !account || (account.status === "disconnected" && !account.statusDetail)
    ? "off"
    : account.status === "connected"
      ? "on"
      : account.status === "authorizing"
        ? "waiting"
        : "problem";

function CreativeRow({
  creative,
  provider,
  open,
  toggle,
  connect,
  manage,
}: {
  creative: CreativeAccounts;
  provider: (typeof CREATIVE_PROVIDERS)[number];
  open: boolean;
  toggle: (open: boolean) => void;
  connect: () => void;
  manage: () => void;
}) {
  const gt = useGT();
  const { id, name, proofs } = provider;
  const mine = creative.accounts.filter((a) => a.provider === id);
  const account = mine.find((a) => a.status === "connected") ?? mine[0];
  const status = useStatusText(account);
  const standing = standingOf(account);
  const add = useAddCreative(creative, id, () => toggle(false));
  const off = !creative.canManage || creative.busy;
  return (
    <Row
      mark={<ProviderMark provider={id} className="size-5" />}
      name={account?.label ?? name}
      status={status}
      standing={standing}
      action={
        standing === "on" || account?.keyed ? (
          <Button size="sm" variant="ghost-muted" onClick={manage}>{gt`Manage`}</Button>
        ) : standing === "waiting" ? (
          <Button size="sm" variant="outline" disabled={off} onClick={connect}>
            {gt`Open the page again`}
          </Button>
        ) : account || !proofs.length ? (
          <Button size="sm" variant="secondary" disabled={off} onClick={connect}>
            {account ? gt`Sign in` : gt`Connect`}
          </Button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            aria-expanded={open}
            disabled={off}
            onClick={() => toggle(!open)}
          >{gt`Connect`}</Button>
        )
      }
    >
      {account && standing === "waiting" ? (
        <PasteAddress creative={creative} account={account} />
      ) : open && !account && add ? (
        <div className="-mt-4 grid gap-3">
          {add.fields}
          <span className="justify-self-end">{add.button}</span>
        </div>
      ) : null}
    </Row>
  );
}

function Connections({
  environmentId,
  to,
  want,
  close,
}: {
  environmentId: EnvironmentId;
  to: ConnectTarget;
  want?: "sales" | "files" | undefined;
  close: () => void;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const projects = useNewProject(environmentId);
  const creative = useCreativeAccounts(environmentId, false);
  const channels = useChannels();
  const midjourney = useMidjourney();
  const { data, company, run } = projects;
  const [target, aim] = useState(to);
  const [opened, open] = useState<string | null>(to);
  const fileApps = useEnvironmentQuery(
    company &&
      creative.canManage &&
      (target === "any" || target === "files" || linkedServices.some((id) => id === target))
      ? serverEnvironment.studioFreshLook({
          environmentId,
          input: { type: "files.list", clientId: company.id },
        })
      : null,
  );
  const signIn = async (provider: StudioProvider) => {
    const known = creative.accounts.find((a) => a.provider === provider);
    const id =
      known?.id ?? (await creative.run({ type: "connection.create", provider, mode: "live" }))?.id;
    if (id) await signInTo(creative.run, id);
  };
  const direct = CREATIVE_PROVIDERS.find((p) => p.id === to && !p.proofs.length);
  const begun = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- "Connect Higgsfield" was the click, so its page opens without a second one.
  useEffect(() => {
    if (!direct || !creative.ready || !creative.canManage || begun.current) return;
    begun.current = true;
    if (!creative.accounts.some((a) => a.provider === direct.id && a.status === "connected"))
      void signIn(direct.id);
  });
  if (!data) return <StudioLoading view="studio" label={gt`Loading your accounts…`} />;
  const shows = (id: ConnectTarget, group?: ConnectTarget) =>
    target === "any" || target === id || target === group;
  const shops = data.shops ?? [];
  const profiles = (data.channels ?? []).filter((p) => p.clientId === company?.id);
  const ads = data.sources?.find((s) => s.kind === "meta_ads" && s.clientId === company?.id);
  const project = data.campaigns.find((c) => c.clientId === company?.id);
  /** Posting belongs to a company, so the first profile makes one. */
  const forCompany = async (key: string) => {
    if (opened === key) return open(null);
    if (
      !company &&
      !(await run({
        type: "client.save",
        name: gt`My brand`,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        currency: "USD",
      }))
    )
      return;
    open(key);
  };
  const posting = (channel: StudioPostingChannel, profile?: StudioChannelAccount) => {
    const key = profile?.id ?? channel;
    const name = channels.find((c) => c.id === channel)?.name ?? "";
    const asleep = profile?.status === "needs_attention";
    return (
      <Row
        bare
        key={key}
        mark={<BrandLogo brand={channel} className="size-5" />}
        name={name}
        status={
          profile
            ? asleep
              ? (profile.statusDetail ?? profile.name)
              : profile.name
            : gt`Not connected`
        }
        standing={!profile ? "off" : asleep ? "problem" : "on"}
        action={
          <Button
            size="sm"
            variant={profile && !asleep ? "ghost-muted" : "secondary"}
            aria-expanded={opened === key}
            onClick={() => void forCompany(key)}
          >
            {!profile ? gt`Connect` : asleep ? gt`Sign in` : gt`Manage`}
          </Button>
        }
      >
        {opened === key && company ? (
          <ChannelConnect
            environmentId={environmentId}
            clientId={company.id}
            channel={channel}
            account={profile}
            run={run}
            error={projects.error}
            close={() => open(null)}
          />
        ) : null}
      </Row>
    );
  };
  const groups = [
    {
      id: "make",
      name: gt`Images, video and voice`,
      rows: CREATIVE_PROVIDERS.filter((p) => shows(p.id, "make"))
        .map((provider) => (
          <CreativeRow
            key={provider.id}
            creative={creative}
            provider={provider}
            open={opened === provider.id}
            toggle={(next) => open(next ? provider.id : null)}
            connect={() => void signIn(provider.id)}
            manage={() => {
              close();
              void navigate({
                to: "/settings/providers",
                search: { environmentId, creative: provider.id },
              });
            }}
          />
        ))
        .concat(
          target === "any" || target === "make"
            ? [
                <Row
                  key="midjourney"
                  mark={<BrandLogo brand="midjourney" className="size-5" />}
                  name="Midjourney"
                  status={gt`You draw there with your own account, and the pictures land here`}
                  standing="off"
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        close();
                        void midjourney({ asks: [] });
                      }}
                    >{gt`Open`}</Button>
                  }
                />,
              ]
            : [],
        ),
    },
    {
      id: "files",
      name: gt`Media and product catalogs`,
      rows: linkedServices
        .filter((service) => shows(service, "files"))
        .map((service) => {
          const account = fileApps.data?.fileAccounts?.find(
            (a) => a.clientId === company?.id && a.service === service,
          );
          return (
            <Row
              key={service}
              bare
              mark={<FileMark service={service} />}
              name={serviceNames[service]}
              standing={account ? (account.needsSignIn ? "problem" : "on") : "off"}
              status={
                account
                  ? account.needsSignIn
                    ? gt`Sign in again`
                    : account.label === serviceNames[service]
                      ? gt`Connected`
                      : account.label
                  : service === "drive" || service === "dropbox"
                    ? gt`Import footage and upload cuts`
                    : service === "printful"
                      ? gt`Use product mockups in Studio`
                      : gt`Find stock footage and photos`
              }
              action={
                <Button
                  size="sm"
                  variant={account ? "ghost-muted" : "secondary"}
                  disabled={!creative.canManage || projects.opening}
                  aria-expanded={opened === service}
                  onClick={() => void forCompany(service)}
                >
                  {account ? gt`Manage` : gt`Connect`}
                </Button>
              }
            >
              {opened === service && company ? (
                <FileConnect
                  key={company.id + String(fileApps.data?.fileApps?.includes(service) ?? false)}
                  configured={fileApps.data?.fileApps?.includes(service) ?? false}
                  clientId={company.id}
                  account={account}
                  service={service}
                  run={run}
                  error={fileApps.error ?? projects.error}
                  done={() => {
                    fileApps.refresh();
                    open(null);
                  }}
                  cancel={() => open(null)}
                />
              ) : null}
            </Row>
          );
        }),
    },
    {
      id: "sell",
      name: gt`Store`,
      rows: !shows("shopify")
        ? []
        : (shops.length ? shops : [undefined]).map((shop) => {
            const key = shop?.id ?? "shopify";
            const shown = opened === key || (opened === "shopify" && shop === shops[0]);
            return (
              <Row
                bare
                key={key}
                mark={<BrandLogo brand="shopify" className="size-5" />}
                name={shop?.name ?? "Shopify"}
                status={shop ? (shop.statusDetail ?? shop.domain) : gt`Not connected`}
                standing={!shop ? "off" : shop.statusDetail ? "problem" : "on"}
                action={
                  <Button
                    size="sm"
                    variant={shop && !shop.statusDetail ? "ghost-muted" : "secondary"}
                    aria-expanded={shown}
                    onClick={() => open(shown ? null : key)}
                  >
                    {!shop ? gt`Connect` : shop.statusDetail ? gt`Reconnect` : gt`Access`}
                  </Button>
                }
              >
                {shown ? (
                  <StoreConnect
                    projects={projects}
                    clientId={company?.id ?? null}
                    shop={shop}
                    want={shop ? want : undefined}
                    close={() => open(null)}
                  />
                ) : null}
              </Row>
            );
          }),
    },
    {
      id: "post",
      name: gt`Posting`,
      rows: POSTING.filter((channel) => shows(channel, "post")).flatMap((channel) => {
        const mine = profiles.filter((p) => p.channel === channel);
        return mine.length ? mine.map((p) => posting(channel, p)) : [posting(channel)];
      }),
    },
    {
      id: "ads",
      name: gt`Ad results`,
      rows: !shows("meta_ads")
        ? []
        : [
            <Row
              bare
              key="meta_ads"
              mark={<BrandLogo brand="meta_ads" className="size-5" />}
              name="Meta Ads"
              status={
                ads
                  ? (ads.statusDetail ?? ads.name)
                  : project
                    ? gt`Not connected`
                    : gt`Ready once you have a first project`
              }
              standing={
                !ads ? "off" : ["failed", "needs_token"].includes(ads.status) ? "problem" : "on"
              }
              action={
                <Button
                  size="sm"
                  variant={ads ? "ghost-muted" : "secondary"}
                  disabled={!project}
                  aria-expanded={opened === "meta_ads"}
                  onClick={() => open(opened === "meta_ads" ? null : "meta_ads")}
                >
                  {ads ? gt`Manage` : gt`Connect`}
                </Button>
              }
            >
              {opened === "meta_ads" && project && company ? (
                <MetaConnect
                  clientId={company.id}
                  campaignId={project.id}
                  source={ads}
                  profiles={profiles}
                  run={run}
                  error={projects.error}
                  close={() => open(null)}
                />
              ) : null}
            </Row>,
          ],
    },
  ].filter((group) => group.rows.length);
  // An open form gets the dialog to itself, so nobody scrolls to find it.
  const focus = opened === "shopify" ? (shops[0]?.id ?? opened) : opened;
  const focused = groups
    .map((group) => ({ ...group, rows: group.rows.filter((row) => row.key === focus) }))
    .filter((group) => group.rows.length);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{gt`Connections`}</DialogTitle>
        <DialogDescription>
          {gt`Everything Fieldwork can work with. Sign-ins stay on this computer.`}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <div className="grid gap-5">
          {(focused.length ? focused : groups).map((group) => (
            <section key={group.id} aria-label={group.name} className="grid gap-2">
              <h3 className="text-xs font-medium text-muted-foreground">{group.name}</h3>
              <ul
                className={
                  focused.length && group.id !== "make"
                    ? undefined
                    : "divide-y rounded-2xl border bg-card shadow-xs"
                }
              >
                {group.rows}
              </ul>
            </section>
          ))}
          {creative.error ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {creative.error}
            </p>
          ) : null}
        </div>
      </DialogPanel>
      <DialogFooter>
        {target === "any" && !focused.length ? null : (
          <span className="me-auto">
            <Button
              variant="ghost-muted"
              onClick={() => {
                aim("any");
                open(null);
              }}
            >
              {gt`All connections`}
            </Button>
          </span>
        )}
        <Button variant="outline" onClick={close}>{gt`Done`}</Button>
      </DialogFooter>
    </>
  );
}

export default function ConnectionsDialog() {
  const { open, close } = useConnectionsStore();
  return (
    <Dialog
      open={open !== null}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      <DialogPopup data-studio-paper="" className="max-w-xl">
        {open ? (
          <Connections
            key={open.environmentId + open.to}
            environmentId={open.environmentId}
            to={open.to}
            want={open.want}
            close={close}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
