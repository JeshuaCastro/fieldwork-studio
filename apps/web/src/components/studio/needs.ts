import type { StudioOverview } from "@t3tools/contracts";

/** What someone has to do now. A result that is only coming up can wait in the week below. */
export const needsOf = (data: StudioOverview, now: number) => {
  const own = new Set(data.clients.filter((c) => !c.demo).map((c) => c.id));
  const mine = new Set(data.campaigns.filter((c) => own.has(c.clientId)).map((c) => c.id));
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 0, 0, 0);
  // An approved post belongs in the schedule until its day. Drafts still need advance review.
  const approved = new Set(
    data.schedule.filter((i) => i.kind === "release" && i.status === "approved").map((i) => i.id),
  );
  return data.priorities.filter(
    (p) =>
      mine.has(p.campaignId) &&
      !(
        p.tone === "due" &&
        p.dueAt &&
        Date.parse(p.dueAt) >= tomorrow.getTime() &&
        (p.target === "thread" || (p.target === "release" && p.refId && approved.has(p.refId)))
      ) &&
      (p.tone !== "result" || !p.dueAt || Date.parse(p.dueAt) <= now),
  );
};

export const accountsNeedingSignIn = (data: StudioOverview) =>
  data.connections.filter(
    (a) => a.mode === "live" && a.status !== "connected" && a.status !== "disconnected",
  );
