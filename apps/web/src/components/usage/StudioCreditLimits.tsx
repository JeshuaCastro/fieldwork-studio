import { useImperativeHandle, useEffect, useEffectEvent, useRef, type Ref } from "react";
import { useGT } from "gt-react";
import { useClientSettings } from "../../hooks/useSettings";
import {
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type StudioConnection,
  type StudioCreditDay,
} from "@t3tools/contracts";
import { billingKey, creditUsage } from "@t3tools/shared/studio/credits";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderMark } from "../studio/BrandLogo";
import { LimitCard } from "./LimitCard";

const digits = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });

type LimitsProps = {
  refreshRef: Ref<() => Promise<void>>;
  environmentId: EnvironmentId;
  name: string;
  now: number;
};
export function StudioCreditLimits(props: LimitsProps) {
  const allowed = useEnvironmentScope(props.environmentId, AuthOrchestrationReadScope);
  return allowed ? <ConnectedLimits {...props} /> : null;
}

function ConnectedLimits({ environmentId, name, now, refreshRef }: LimitsProps) {
  const { data } = useEnvironmentQuery(
    serverEnvironment.studioOverview({ environmentId, input: {} }),
  );
  const manage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const operate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const accounts = data?.connections.filter((a) => a.mode === "live" && a.status !== "authorizing");
  const execute = useAtomCommand(serverEnvironment.studioExecute, {
    label: "refresh creative balances",
  });
  const checked = useRef(new Set<string>());
  const refresh = async (automatic = false) => {
    if (!manage || !operate || !accounts) return;
    await Promise.all(
      accounts
        .filter((a) => a.status === "connected")
        .filter((a) => !automatic || !checked.current.has(billingKey(a)))
        .map((a) => {
          checked.current.add(billingKey(a));
          return execute({
            environmentId,
            input: { type: "connection.balance", connectionId: a.id },
          });
        }),
    );
  };
  useImperativeHandle(refreshRef, () => refresh);
  const sync = useEffectEvent(() => void refresh(true));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Read the account balance once as each billing account becomes available.
  useEffect(() => {
    if (accounts?.length && manage && operate) sync();
  }, [accounts, manage, operate]);
  if (!accounts?.length) return null;
  return (
    <div className="mb-8 grid gap-8 @container/pool">
      {accounts.map((account) => (
        <CreditAccount
          key={billingKey(account)}
          account={account}
          days={data?.creditDays ?? []}
          now={now}
          name={name}
        />
      ))}
    </div>
  );
}

function CreditAccount({
  name,
  account,
  days,
  now,
}: {
  name: string;
  account: StudioConnection;
  days: readonly StudioCreditDay[];
  now: number;
}) {
  const gt = useGT();
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const { charged, estimated, unconfirmed } = creditUsage(account, days, now);
  const balance = account.status === "connected" ? account.credits : null;
  // This comparison only covers Fieldwork charges. It is never presented as a plan allowance.
  const basis = (balance ?? 0) + charged;
  const fraction =
    basis > 0 && balance !== null
      ? Math.min(100, Math.max(0, (100 * (showUsed ? charged : balance)) / basis))
      : null;
  const detail = [account.account, account.payer !== account.label ? account.payer : null, name]
    .filter(Boolean)
    .join(" · ");
  const amount = showUsed ? charged : balance;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="flex items-center gap-2 text-sm font-medium text-foreground">
        <ProviderMark provider={account.provider} className="size-5" />
        {account.label}
        {detail ? (
          <span className="truncate text-xs font-normal text-muted-foreground">{detail}</span>
        ) : null}
      </h2>
      <LimitCard>
        <div className="flex flex-col gap-1">
          <span className="text-sm font-medium">{gt`Credits`}</span>
          <div className="flex items-baseline gap-2">
            {amount !== null ? (
              <>
                <span className="text-3xl font-semibold tabular-nums">{digits.format(amount)}</span>
                <span className="text-sm text-muted-foreground">
                  {showUsed ? gt`used here` : gt`left`}
                </span>
              </>
            ) : (
              <span className="text-sm text-muted-foreground">
                {account.status === "connected" ? gt`Balance unavailable` : gt`Check connection`}
              </span>
            )}
          </div>
        </div>
        <div className="relative flex h-5 items-center justify-end overflow-hidden rounded-md bg-muted @2xl/pool:h-8">
          {fraction !== null ? (
            <>
              <div
                aria-hidden
                className="absolute inset-y-0 left-0 rounded-md bg-foreground/35"
                style={{ width: fraction + "%" }}
              />
              <div
                aria-hidden
                className="absolute inset-y-0 right-0 opacity-20"
                style={{
                  width: 100 - fraction + "%",
                  backgroundImage:
                    "repeating-linear-gradient(135deg,transparent 0 1px,currentColor 1px 2px,transparent 2px 50%)",
                  backgroundSize: "7px 7px",
                }}
              />
            </>
          ) : null}
          <span className="relative me-2 rounded bg-background/70 px-1.5 text-xs tabular-nums">
            {showUsed && balance !== null
              ? gt`${{ count: digits.format(balance) }} left`
              : gt`${{ count: digits.format(charged) }} used here this month`}
          </span>
        </div>
        {unconfirmed > 0 ? (
          <p className="text-xs text-muted-foreground md:col-span-2">{gt`${{ unconfirmed }} unconfirmed · ≈ ${{ credits: digits.format(estimated) }} credits`}</p>
        ) : null}
      </LimitCard>
    </section>
  );
}
