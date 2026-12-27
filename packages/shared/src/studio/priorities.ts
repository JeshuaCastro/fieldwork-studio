import type { StudioCampaignView, StudioPriority, StudioFinding } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { currentItems, isReplaced, itemSignOff } from "./clientReview.ts";
import { shotsOf } from "./directions.ts";
import { currentFinding } from "./metrics.ts";
import { roundStatus } from "./rounds.ts";
import { inputsOf } from "./graph.ts";
import { clipsOf } from "./versions.ts";

type Campaign = Pick<
  StudioCampaignView,
  | "id"
  | "threadId"
  | "draft"
  | "client"
  | "imports"
  | "goalSince"
  | "assets"
  | "characters"
  | "reviews"
  | "runs"
  | "versions"
  | "releases"
  | "findings"
  | "plan"
  | "clientReviews"
  | "series"
>;

const TONE_ORDER = { blocked: 0, due: 1, decide: 2, result: 3 } as const;
const HOUR_MS = 3_600_000;

/** Drafts need advance review. Approved posts only need a reminder close to posting. */
export const releaseReminderAt = (at: number, status: "draft" | "approved") =>
  at - (status === "draft" ? 48 : 12) * HOUR_MS;

/** Recheck active tests once attribution has had two more days to settle. */
export const recheckTime = (campaign: Pick<Campaign, "releases">, finding: StudioFinding) => {
  const arms = campaign.releases.filter(
    (r) => r.id === finding.controlReleaseId || r.id === finding.comparedReleaseId,
  );
  if (
    finding.descriptive ||
    arms.length !== 2 ||
    finding.status === "used" ||
    (finding.confidence !== "inconclusive" && finding.status !== "dismissed")
  )
    return null;
  if (!finding.evidence.settling && arms.every((r) => r.status === "ended")) return null;
  return DateTime.formatIso(DateTime.makeUnsafe(Date.parse(finding.createdAt) + 48 * HOUR_MS));
};

export const posterOf = (campaign: Campaign, assetId: string | null) => {
  const asset = campaign.assets.find((candidate) => candidate.id === assetId);
  return asset === undefined ||
    asset.simulated ||
    (asset.kind !== "image" && asset.kind !== "video")
    ? null
    : (asset.posterAssetId ?? asset.id);
};

export const campaignPoster = (campaign: Campaign & Pick<StudioCampaignView, "takes">) =>
  posterOf(
    campaign,
    clipsOf(campaign.draft, campaign).find((clip) => clip.assetId !== null)?.assetId ?? null,
  ) ??
  recentWork(campaign)[0] ??
  posterOf(campaign, campaign.versions.at(-1)?.masterAssetId ?? null) ??
  campaign.draft.shots.flatMap((shot) =>
    shot.nodes.flatMap((node) =>
      inputsOf(node).flatMap(({ input }) =>
        input.type === "asset" ? (posterOf(campaign, input.assetId) ?? []) : [],
      ),
    ),
  )[0] ??
  null;

/** The newest pictures and clips, so a list can show the work instead of naming it. */
export const recentWork = (campaign: Campaign & Pick<StudioCampaignView, "takes">, most = 4) =>
  [...new Set(campaign.takes.toReversed().flatMap((take) => take.assetIds))]
    .flatMap((id) => posterOf(campaign, id) ?? [])
    .slice(0, most);

/** What someone has to decide or fix, most pressing first. Unchanged work stays quiet. */
export const prioritiesOf = (campaign: Campaign, now: string): ReadonlyArray<StudioPriority> => {
  const nowMs = Date.parse(now);
  const items: Array<StudioPriority> = [];
  const push = (
    item: Omit<StudioPriority, "campaignId" | "threadId" | "dueAt" | "posterAssetId"> &
      Partial<Pick<StudioPriority, "dueAt" | "posterAssetId">>,
  ) =>
    items.push({
      campaignId: campaign.id,
      threadId: campaign.threadId,
      dueAt: null,
      posterAssetId: null,
      ...item,
    });

  for (const run of campaign.runs) {
    if (run.status !== "uncertain" && run.status !== "failed") continue;
    // A later run of the same step makes an old failure moot.
    if (
      run.status === "failed" &&
      campaign.runs.some((other) => other.nodeId === run.nodeId && other.createdAt > run.createdAt)
    ) {
      continue;
    }
    const shot = shotsOf(campaign.draft).find((candidate) => candidate.id === run.shotId);
    if (shot === undefined) continue;
    push({
      id: `run-${run.id}`,
      tone: "blocked",
      title:
        run.status === "uncertain" ? `Check a ${shot.name} run` : `${shot.name} did not finish`,
      detail: run.detail ?? "",
      action: run.status === "uncertain" ? "Check status" : "Open shot",
      target: "canvas",
      refId: run.id,
    });
  }
  for (const round of campaign.draft.rounds ?? []) {
    const { toMake, priced, credits, unpriced, working, versions, kept } = roundStatus(
      campaign,
      round,
    );
    const shared = { tone: "decide", target: "round", refId: round.id } as const;
    const poster = posterOf(
      campaign,
      versions.find((v) => v.node.selected)?.node.selected?.assetId ?? null,
    );
    const count = `${priced.length} version${priced.length === 1 ? "" : "s"}`;
    if (priced.length > 0)
      push({
        ...shared,
        id: `round-${round.id}`,
        title: `Approve ${round.name}`,
        detail: unpriced ? `${count}, some without a price` : `${count}, about ${credits} credits`,
        action: "See the cost",
        posterAssetId: poster,
      });
    else if (toMake.length > 0 && round.seriesId && working === 0)
      push({
        ...shared,
        id: `round-${round.id}`,
        title: `Make ${round.name}`,
        detail: "Its versions are written and waiting.",
        action: "Open round",
      });
    else if (
      toMake.length === 0 &&
      working === 0 &&
      kept.length === 0 &&
      versions.some((v) => v.verdict === "open")
    )
      push({
        ...shared,
        id: `round-${round.id}`,
        title: `Pick from ${round.name}`,
        detail: `${versions.length} version${versions.length === 1 ? "" : "s"} ready to compare.`,
        action: "Compare",
        posterAssetId: poster,
      });
  }
  for (const series of campaign.series ?? []) {
    const low = series.ideas.length < series.perEpisode;
    if (series.problem === null && (!low || series.nextAt === null)) continue;
    push({
      id: `series-${series.id}`,
      tone: series.problem === null ? "due" : "blocked",
      title: series.problem === null ? `${series.name} needs more ideas` : `${series.name} stopped`,
      detail:
        series.problem ??
        (series.ideas.length === 0
          ? "None left for the next episode."
          : "The next episode will be short."),
      action: low ? "Add ideas" : "Open series",
      target: "series",
      refId: series.id,
      dueAt: series.problem === null ? series.nextAt : null,
    });
  }
  for (const review of campaign.clientReviews ?? [])
    for (const item of currentItems(review)) {
      const waiting = review.notes.filter(
        (note) => note.itemId === item.id && note.state === "open",
      ).length;
      if (waiting === 0 && itemSignOff(review, item.id).status !== "changes") continue;
      push({
        id: `client-${item.id}`,
        tone: "decide",
        title: `The client answered on ${item.name}`,
        detail:
          waiting === 0 ? "They asked for changes." : `${waiting} note${waiting === 1 ? "" : "s"}`,
        action: "Read it",
        target: "release",
        refId: item.versionId,
      });
    }
  const unseen = campaign.versions.filter(
    (version) =>
      version.approval === "none" &&
      (version.masterAssetId ?? version.renderAssetId) !== null &&
      !isReplaced(version, campaign.versions) &&
      !campaign.releases.some((release) => release.versionId === version.id),
  );
  const newest = unseen.at(-1);
  if (newest)
    push({
      id: `videos-${campaign.id}`,
      tone: "decide",
      title: unseen.length === 1 ? `Review ${newest.name}` : `Review ${unseen.length} videos`,
      detail: "Finished and waiting for your approval.",
      action: "Watch",
      target: "release",
      refId: newest.id,
      posterAssetId: posterOf(
        campaign,
        newest.masterAssetId ?? newest.renderAssetId ?? newest.clips[0]?.assetId ?? null,
      ),
    });
  for (const release of campaign.releases) {
    const version = campaign.versions.find((candidate) => candidate.id === release.versionId);
    const poster = posterOf(
      campaign,
      version?.masterAssetId ?? version?.renderAssetId ?? version?.clips[0]?.assetId ?? null,
    );
    if (release.status === "failed") {
      push({
        id: `release-${release.id}`,
        tone: "blocked",
        title: `${release.name} did not publish`,
        detail: release.statusDetail ?? "",
        action: "Open it",
        target: "release",
        refId: release.id,
        posterAssetId: poster,
      });
    } else if (release.status === "awaiting_confirmation") {
      push({
        id: `release-${release.id}`,
        tone: "decide",
        title: `Link ${release.name} to its post`,
        detail: "Results start once the platform ID is confirmed.",
        action: "Add the ID",
        target: "release",
        refId: release.id,
        posterAssetId: poster,
      });
    } else if (
      (release.status === "draft" || release.status === "approved") &&
      release.scheduledAt !== null &&
      !(release.status === "approved" && release.publisher === "channel")
    ) {
      const until = Date.parse(release.scheduledAt) - nowMs;
      // Something approved only needs its hour. A draft needs time to be looked at first.
      if (nowMs >= releaseReminderAt(Date.parse(release.scheduledAt), release.status)) {
        push({
          id: `release-${release.id}`,
          tone: until < 0 ? "blocked" : "due",
          title: release.status === "draft" ? `Approve ${release.name}` : `Post ${release.name}`,
          detail: until < 0 ? "Its scheduled time has passed." : "Scheduled soon.",
          action: release.status === "draft" ? "Review" : "Post it",
          target: "release",
          refId: release.id,
          dueAt: release.scheduledAt,
          posterAssetId: poster,
        });
      }
    } else if (
      (release.status === "live" || release.status === "ended") &&
      release.liveAt !== null &&
      release.controlReleaseId !== null
    ) {
      const dueMs = Date.parse(release.liveAt) + release.checkpointDays * 24 * HOUR_MS;
      const measured = campaign.findings.findLast(
        (finding) =>
          [finding.controlReleaseId, finding.comparedReleaseId].includes(release.id) &&
          [finding.controlReleaseId, finding.comparedReleaseId].includes(
            release.controlReleaseId,
          ) &&
          Date.parse(finding.createdAt) >=
            Math.max(dueMs, campaign.goalSince ? Date.parse(campaign.goalSince) : 0) &&
          finding.metric === campaign.draft.primaryMetric,
      );
      if (dueMs <= nowMs && !measured) {
        push({
          id: `measure-${release.id}`,
          tone: "result",
          title: `Compare ${release.name} with its control`,
          detail: `${release.checkpointDays} days are in.`,
          action: "See results",
          target: "report",
          refId: release.id,
          dueAt: DateTime.formatIso(DateTime.makeUnsafe(dueMs)),
          posterAssetId: poster,
        });
      }
    }
  }
  for (const finding of campaign.findings) {
    if (
      finding.status === "used" ||
      finding.metric !== campaign.draft.primaryMetric ||
      (campaign.goalSince && finding.createdAt < campaign.goalSince)
    )
      continue;
    const pair = [finding.controlReleaseId, finding.comparedReleaseId];
    const latest = campaign.findings.findLast(
      (f) =>
        f.metric === finding.metric &&
        pair.includes(f.controlReleaseId) &&
        pair.includes(f.comparedReleaseId),
    );
    if (finding !== latest) continue;
    const recheck = recheckTime(campaign, finding);
    if (recheck) {
      const due = Date.parse(recheck) <= nowMs;
      push({
        id: `recheck-${finding.id}`,
        tone: "result",
        title: due ? "Compare updated results" : "Recheck results",
        detail: finding.detail || "Check the next two days of delivery.",
        action: "See results",
        target: "report",
        refId: finding.id,
        dueAt: recheck,
      });
      continue;
    }
    if (finding.status !== "open") continue;
    const current = currentFinding(campaign, finding);
    const row = finding.evidence.rows.find(
      (candidate) => candidate.releaseId === finding.controlReleaseId,
    );
    push({
      id: `finding-${finding.id}`,
      tone: "decide",
      title: current ? finding.headline : "Review updated results",
      detail: current ? finding.detail : "The data or placements changed since the last read.",
      action:
        !current || finding.confidence === "inconclusive" ? "Review data" : "Try a new opening",
      target: "report",
      refId: finding.id,
      posterAssetId: row?.posterAssetId ?? null,
    });
  }
  for (const item of campaign.plan) {
    if (item.done || Date.parse(item.dueAt) - nowMs > 48 * HOUR_MS) continue;
    push({
      id: `plan-${item.id}`,
      tone: "due",
      title: item.title,
      detail: Date.parse(item.dueAt) < nowMs ? "Overdue." : "Due soon.",
      action: "Open campaign",
      target: "thread",
      refId: item.id,
      dueAt: item.dueAt,
    });
  }
  const waiting = campaign.draft.shots.filter((shot) => shot.approval === "requested");
  if (waiting.length > 0) {
    push({
      id: `approval-${campaign.id}`,
      tone: "decide",
      title: `Review ${waiting.map((shot) => shot.name).join(", ")}`,
      detail: "Waiting for approval.",
      action: "Open board",
      target: "canvas",
      refId: waiting[0]?.id ?? null,
    });
  }
  return items.toSorted(
    (a, b) =>
      TONE_ORDER[a.tone] - TONE_ORDER[b.tone] || (a.dueAt ?? "~").localeCompare(b.dueAt ?? "~"),
  );
};
