import * as DateTime from "effect/DateTime";
import type { StudioCampaignView, StudioConnection, StudioCreditDay } from "@t3tools/contracts";

// Scope spend to the payer selected at submission, even if the workspace changes mid-job.
export function billingKey(
  account: Pick<StudioConnection, "account" | "workspaceId" | "id" | "billingSession">,
) {
  const payer =
    account.account ?? (account.billingSession ? { signIn: account.billingSession } : null);
  return JSON.stringify([account.id, payer, account.workspaceId]);
}

export function creditDays(
  campaigns: readonly StudioCampaignView[],
  connections: readonly StudioConnection[],
  now: number,
): StudioCreditDay[] {
  const payers = new Map(
    connections.filter((c) => c.mode === "live").map((c) => [c.id, billingKey(c)]),
  );
  const days = new Map<string, StudioCreditDay>();
  const since = DateTime.formatIsoDateUtc(DateTime.makeUnsafe(now - 35 * 86400000));
  function count(
    connectionId: string,
    key: string | undefined,
    at: string,
    charged: number | null,
    quote: number | null,
  ) {
    const day = at.slice(0, 10);
    if (day < since || key === undefined || payers.get(connectionId) !== key) return;
    const id = day + connectionId;
    const before = days.get(id);
    days.set(id, {
      connectionId,
      day,
      requests: (before?.requests ?? 0) + 1,
      charged: (before?.charged ?? 0) + (charged ?? 0),
      estimated: (before?.estimated ?? 0) + (charged === null ? (quote ?? 0) : 0),
      unconfirmed: (before?.unconfirmed ?? 0) + (charged === null ? 1 : 0),
    });
  }
  for (const c of campaigns) {
    if (c.client.demo) continue;
    for (const r of c.runs)
      if (!r.simulated)
        count(r.connectionId, r.billingKey, r.createdAt, r.chargedCredits, r.quotedCredits);
    for (const call of c.toolCalls ?? [])
      count(call.accountId, call.billingKey, call.at, call.charged, call.estimate);
  }
  return [...days.values()];
}

/** What Fieldwork itself spent on an account since the first of the month, in UTC. */
export function creditUsage(
  account: Pick<StudioConnection, "id">,
  days: readonly StudioCreditDay[],
  now: number,
) {
  const month = DateTime.formatIsoDateUtc(DateTime.makeUnsafe(now)).slice(0, 7);
  let charged = 0,
    estimated = 0,
    unconfirmed = 0;
  for (const d of days) {
    if (d.connectionId !== account.id || !d.day.startsWith(month)) continue;
    charged += d.charged;
    estimated += d.estimated;
    unconfirmed += d.unconfirmed;
  }
  return { charged, estimated, unconfirmed };
}
