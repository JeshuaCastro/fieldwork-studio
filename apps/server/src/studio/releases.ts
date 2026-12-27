import { activateHook } from "@t3tools/shared/studio/ugc";
import { StudioActor } from "./actor.ts";
import {
  postIdOf,
  postProblem,
  postsItself,
  type PostProblem,
} from "@t3tools/shared/studio/posting";
import { clearanceProblem } from "@t3tools/shared/studio/rights";
import {
  StudioError,
  type StudioCampaignView,
  type StudioCommand,
  type StudioDraft,
  type StudioRelease,
  type StudioVersion,
} from "@t3tools/contracts";
import {
  accountKey,
  adAccount,
  factAccount,
  isAdNetwork,
  isNetworkAccount,
  normalizeAdId,
} from "@t3tools/shared/studio/csv";
import { applyEdits, makeNode, makeShot } from "@t3tools/shared/studio/draft";
import { timelineIssue } from "@t3tools/shared/studio/timeline";
import {
  clientSignOff,
  fileIdOf,
  needsClient,
  postedOpening,
} from "@t3tools/shared/studio/clientReview";
import { flatDraft, type RevisedVideo } from "@t3tools/shared/studio/revise";
import { clipsOf, totalFrames, trackedUrl, versionChanges } from "@t3tools/shared/studio/versions";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type { Change } from "./campaign.ts";

export const validDay = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/u.test(day) &&
  Number.isFinite(Date.parse(day)) &&
  DateTime.formatIsoDateUtc(DateTime.makeUnsafe(Date.parse(day))) === day;

type VersionAction = Extract<
  StudioCommand,
  {
    type:
      | "version.create"
      | "version.open"
      | "version.master"
      | "version.approve"
      | "version.label";
  }
>;
const cutFrom = Effect.fn("Studio.cutFrom")(function* (
  c: StudioCampaignView,
  draft: StudioDraft,
  made: Pick<StudioVersion, "id" | "number" | "name" | "createdBy" | "createdAt">,
): Effect.fn.Return<StudioVersion, StudioError> {
  const clips = clipsOf(draft, c).map(({ placeholder: _, ...clip }) => clip);
  const durationFrames = totalFrames(clips);
  if (
    draft.captions.some(
      (cue) =>
        cue.startFrame < 0 ||
        cue.endFrame <= cue.startFrame ||
        cue.endFrame > durationFrames ||
        !cue.text.trim(),
    )
  )
    return yield* new StudioError({
      code: "invalid",
      message: "Check caption text and timing against the current video before saving.",
    });
  const parent = c.versions.find((v) => v.id === draft.parentVersionId) ?? null;
  const content = {
    clips,
    format: draft.format,
    captions: draft.captions,
    audioAssetId: draft.audioAssetId,
    ...(draft.audioGain !== undefined ? { audioGain: draft.audioGain } : {}),
    masterAssetId: null,
  };
  return {
    ...made,
    campaignId: c.id,
    parentId: parent?.id ?? null,
    ...content,
    durationFrames,
    changes: versionChanges(parent, content, c.takes),
    test: draft.test,
    renderAssetId: null,
    renderStatus: "none",
    renderDetail: null,
    shotMapping: "exact",
    approval: "none",
    exports: [],
  };
});

/** The same cut once per clip, with one shot's footage swapped. The draft itself stays as it is. */
export const makeVariations = Effect.fn("Studio.makeVariations")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { type: "version.variations" }>,
  ids: ReadonlyArray<string>,
  now: string,
) {
  const invalid = (message: string) => new StudioError({ code: "invalid", message });
  const shot = c.draft.shots.find((s) => s.id === cmd.shotId);
  const node = shot?.nodes.find((n) => n.id === shot.outputNodeId);
  if (!shot || !node || node.kind === "reference")
    return yield* invalid("Choose a shot whose image or video step plays in the video.");
  if (cmd.assetIds.length === 0 || cmd.assetIds.length > 48)
    return yield* invalid("Choose between 1 and 48 takes.");
  if (new Set(cmd.assetIds).size !== cmd.assetIds.length)
    return yield* invalid("Choose each take once.");
  const openings = cmd.openingNodeIds;
  if (
    openings &&
    (openings.length !== cmd.assetIds.length ||
      new Set(openings).size !== openings.length ||
      shot.voiceAssetId ||
      shot.sourceInFrame !== 0)
  )
    return yield* invalid("Use distinct openings without a shared voice track or trim.");
  const saved: Array<{ version: StudioVersion; draft: StudioDraft }> = [];
  for (const [index, assetId] of cmd.assetIds.entries()) {
    const target = openings
      ? shot.nodes.find((n) => n.id === openings[index] && n.kind === "video")
      : node;
    const asset = c.assets.find((item) => item.id === assetId);
    if (
      !target ||
      (openings &&
        (target.selected?.assetId !== assetId ||
          asset?.kind !== "video" ||
          Math.round((asset.durationSeconds ?? 0) * c.draft.format.fps) < shot.durationFrames))
    )
      return yield* invalid("Each opening needs its own selected video long enough for the shot.");
    const takes = c.takes.filter((t) => t.shotId === shot.id && t.nodeId === target.id);
    const take = takes.findLast((t) => t.assetIds.includes(assetId));
    const id = ids[index];
    if (!take || id === undefined)
      return yield* invalid("Import each clip as a take of this shot first.");
    const edited = applyEdits(
      c.draft,
      openings
        ? [activateHook(shot, target)]
        : [{ type: "node.select", shotId: shot.id, nodeId: node.id, takeId: take.id, assetId }],
      c,
    );
    if (!edited.ok) return yield* new StudioError({ code: edited.code, message: edited.message });
    const number = c.versions.length + index + 1;
    const round = c.draft.rounds?.find((r) => r.versions.some((v) => v.nodeId === target.id));
    // What is said or done in it tells a video apart. The model is added when two say the same.
    const words =
      round && round.variable !== "model"
        ? (round.versions.find((v) => v.nodeId === target.id)?.value.slice(0, 80) ?? "")
        : "";
    const taken = [...c.versions, ...saved.map((s) => s.version)].some((v) => v.name === words);
    const maker = take.snapshot?.modelName;
    const version = yield* cutFrom(c, edited.draft, {
      id,
      number,
      name: words
        ? taken
          ? `${words} · ${maker ?? number}`
          : words
        : openings
          ? `Video ${number} · ${target.name}`
          : `Video ${number} · ${shot.name}, take ${takes.indexOf(take) + 1}`,
      createdBy: "automation",
      createdAt: now,
    });
    saved.push({ version, draft: edited.draft });
  }
  const change: Change = {
    next: { ...c, versions: [...c.versions, ...saved.map(({ version }) => version)] },
    kind: "version",
    label: `Save ${saved.length} variation${saved.length === 1 ? "" : "s"} of ${shot.name}`,
  };
  return { saved, change };
});

/** Changed copies of saved videos. The board, the originals and everything posted stay as they are. */
export const makeRevisions = Effect.fn("Studio.makeRevisions")(function* (
  c: StudioCampaignView,
  videos: ReadonlyArray<RevisedVideo & { readonly id: string }>,
  replace: boolean,
  now: string,
) {
  const createdBy = yield* StudioActor;
  const saved: Array<{ version: StudioVersion; draft: StudioDraft }> = [];
  for (const [index, { base, draft, market, name, id }] of videos.entries()) {
    const version = yield* cutFrom(c, draft, {
      id,
      number: c.versions.length + index + 1,
      name,
      createdBy,
      createdAt: now,
    });
    saved.push({
      version: { ...version, replacesId: replace ? base.id : null, ...(market ? { market } : {}) },
      draft,
    });
  }
  const change: Change = {
    next: { ...c, versions: [...c.versions, ...saved.map(({ version }) => version)] },
    kind: "version",
    ...(saved[0] ? { id: saved[0].version.id } : {}),
    label: `Save ${saved.length} changed video${saved.length === 1 ? "" : "s"}`,
  };
  return { saved, change };
});

/** Every saved edit has a separate snapshot. It never mutates the board or a published cut. */
export const assembleCut = Effect.fn("Studio.assembleCut")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { type: "version.assemble" }>,
  id: string,
  now: string,
  parent: StudioDraft | null,
) {
  const timeline = cmd.timeline;
  const problem = timelineIssue(timeline, c);
  if (problem) return yield* new StudioError({ code: "invalid", message: problem });
  const base = parent ?? c.draft;
  const existing = clipsOf(base, c);
  const shots = timeline.clips.map((clip) => {
    const index = existing.findIndex(
      (item) => item.shotId === clip.id && item.assetId === clip.assetId,
    );
    const previous = base.shots[index];
    const file = {
      ...makeNode(clip.id + "-file", "reference", "Source"),
      source: { type: "asset" as const, assetId: clip.assetId },
    };
    const source = previous ?? {
      ...makeShot(clip.id, clip.name, clip.durationFrames),
      nodes: [file],
      outputNodeId: file.id,
    };
    const {
      crop: _crop,
      overlay: _overlay,
      gain: _gain,
      voiceInFrame: _offset,
      voiceAssetId: _voice,
      ...shot
    } = source;
    const { assetId: _asset, ...timing } = clip;
    return { ...shot, ...timing, approval: "none" as const };
  });
  const {
    audioGain: _gain,
    direction: _direction,
    directions: _directions,
    rounds: _rounds,
    ...metadata
  } = c.draft;
  const { clips: _clips, ...settings } = timeline;
  const draft: StudioDraft = { ...metadata, ...settings, shots, test: null };
  const version = yield* cutFrom(c, draft, {
    id,
    name: cmd.name,
    number: c.versions.length + 1,
    createdAt: now,
    createdBy: yield* StudioActor,
  });
  const change: Change = {
    next: { ...c, versions: [...c.versions, version] },
    id,
    kind: "version",
    label: "Edit " + version.name,
  };
  return { draft, change };
});

/** Only a verified render of this exact timeline can carry its shots into a new finished version. */
export const addFinished = Effect.fn("Studio.addFinished")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { type: "version.add" }>,
  id: string,
  now: string,
  original: StudioDraft | null,
) {
  const asset = c.assets.find((item) => item.id === cmd.assetId && item.kind === "video");
  if (!asset || !asset.durationSeconds)
    return yield* new StudioError({
      code: "invalid",
      message: "Choose a movie from the client's library.",
    });
  if (c.versions.some((version) => fileIdOf(version) === asset.id))
    return yield* new StudioError({ code: "invalid", message: "This movie is already here." });
  const draft = original ?? flatDraft(c.draft, asset, id);
  const number = c.versions.length + 1;
  const version = yield* cutFrom(c, draft, {
    id,
    number,
    name: cmd.name.trim() || "Video " + number,
    createdBy: yield* StudioActor,
    createdAt: now,
  });
  const change: Change = {
    next: {
      ...c,
      versions: [
        ...c.versions,
        {
          ...version,
          masterAssetId: asset.id,
          ...(original
            ? {
                shotMapping: "confirmed" as const,
                changes: versionChanges(
                  c.versions.find((v) => v.id === version.parentId) ?? null,
                  { ...version, masterAssetId: asset.id },
                  c.takes,
                ),
              }
            : {}),
          ...(cmd.market?.trim() ? { market: cmd.market.trim() } : {}),
        },
      ],
    },
    id,
    kind: "version",
    label: "Bring in " + version.name,
  };
  return { change, draft };
});

/** Keep the raw draft in timelines so reopening it is lossless. The checkpoint's
 * playable cut can only include caption ranges that still exist after a trim. */
export const checkpointCampaign = (c: StudioCampaignView): StudioCampaignView => {
  const end = totalFrames(c.draft.shots);
  const captions = c.draft.captions.flatMap((cue) => {
    const startFrame = Math.max(cue.startFrame, 0);
    const endFrame = Math.min(cue.endFrame, end);
    return cue.text.trim() && startFrame < endFrame ? [{ ...cue, startFrame, endFrame }] : [];
  });
  return { ...c, draft: { ...c.draft, captions } };
};

export const changeVersion = Effect.fn("Studio.changeVersion")(function* (
  c: StudioCampaignView,
  cmd: VersionAction,
  id: string,
  now: string,
  snapshot: StudioDraft | null,
): Effect.fn.Return<Change, StudioError> {
  if (cmd.type === "version.create") {
    if (!c.draft.shots.length)
      return yield* new StudioError({
        code: "invalid",
        message: "Add a shot before saving a version.",
      });
    const number = c.versions.length + 1;
    const version = yield* cutFrom(c, c.draft, {
      id,
      number,
      name: cmd.name ?? "Video " + number,
      createdBy: yield* StudioActor,
      createdAt: now,
    });
    return {
      next: {
        ...c,
        versions: [...c.versions, version],
        draft: { ...c.draft, parentVersionId: id },
      },
      id,
      kind: "version",
      label: "Save " + version.name,
    };
  }
  const version = c.versions.find((v) => v.id === cmd.versionId);
  if (!version)
    return yield* new StudioError({ code: "not_found", message: "This version is unavailable." });
  if (cmd.type === "version.open") {
    if (snapshot === null)
      return yield* new StudioError({
        code: "not_found",
        message: "The original timeline is unavailable.",
      });
    if (cmd.followUp) {
      const followUp = cmd.followUp;
      const post = c.releases.find((item) => item.id === followUp.releaseId);
      const opening = postedOpening(c, post, version);
      const shot = snapshot.shots[0];
      const output = shot?.nodes.find((n) => n.id === shot.outputNodeId);
      if (
        !post ||
        !opening ||
        !shot ||
        shot.id !== opening.shotId ||
        output?.kind !== "video" ||
        output.selected?.assetId !== opening.assetId
      ) {
        return yield* new StudioError({
          code: "blocked",
          message:
            "This post has no verified video opening. Open its video to check the timeline or start a new direction.",
        });
      }
      const draft: StudioDraft = {
        ...snapshot,
        name: c.draft.name,
        primaryMetric: c.draft.primaryMetric,
        parentVersionId: version.id,
        shots: snapshot.shots.map((s) =>
          s.id === shot.id
            ? { ...s, locked: false, approval: "none" as const }
            : { ...s, locked: true },
        ),
        test: {
          controlVersionId: version.id,
          controlReleaseId: post.id,
          findingId: null,
          variable: shot.name,
          hypothesis: followUp.hypothesis,
        },
      };
      return {
        next: { ...c, draft, view: { ...c.view, shotId: shot.id, nodeId: output.id } },
        id: version.id,
        kind: "version",
        label: "Test a new opening against " + post.name,
      };
    }
    return {
      next: { ...c, draft: { ...snapshot, parentVersionId: version.id } },
      id: version.id,
      kind: "version",
      label: "Open " + version.name,
    };
  }
  if (cmd.type === "version.label") {
    const { market: _, ...rest } = version;
    const market = cmd.market.trim();
    const labelled = {
      ...rest,
      name: cmd.name.trim() || version.name,
      ...(market ? { market } : {}),
    };
    return {
      next: { ...c, versions: c.versions.map((v) => (v === version ? labelled : v)) },
      id: version.id,
      kind: "version",
      label: "Rename " + version.name,
    };
  }
  if (c.releases.some((r) => r.versionId === version.id && r.frozen !== null))
    return yield* new StudioError({
      code: "locked",
      message: "An approved release uses this video. Make a new one to change it.",
    });
  let updated: StudioVersion;
  if (cmd.type === "version.master") {
    const master = c.assets.find((a) => a.id === cmd.assetId && a.kind === "video");
    if (!master)
      return yield* new StudioError({
        code: "invalid",
        message: "Choose a movie from the client's library.",
      });
    updated = {
      ...version,
      masterAssetId: master.id,
      changes: versionChanges(
        c.versions.find((v) => v.id === version.parentId) ?? null,
        { ...version, masterAssetId: master.id },
        c.takes,
      ),
      shotMapping: cmd.mappingConfirmed ? "confirmed" : "unverified",
      approval: "none",
    };
  } else {
    updated = { ...version, approval: cmd.approved ? "approved" : "none" };
  }
  return {
    next: { ...c, versions: c.versions.map((v) => (v.id === version.id ? updated : v)) },
    id: version.id,
    kind: "version",
    label: cmd.type === "version.master" ? "Attach finished master" : "Update version approval",
  };
});

export const postProblemText = (problem: PostProblem) => {
  if (typeof problem === "object")
    return `This account can post videos of up to ${problem.tooLong} seconds.`;
  return {
    caption: "The caption is too long for this channel.",
    title: "Give the video a title without < or >.",
    privacy: "Choose who can see this post.",
    kids: "Say whether this video is made for children.",
    commercial_private: "A paid partnership can’t be posted where only you see it.",
  }[problem];
};

type ReleaseAction = Extract<StudioCommand, { type: `release.${string}` }>;
export const changeRelease = Effect.fn("Studio.changeRelease")(function* (
  c: StudioCampaignView,
  cmd: ReleaseAction,
  id: string,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  const previous = c.releases.find((r) => r.id === cmd.releaseId);
  const save = (r: StudioRelease, label: string): Change => ({
    next: {
      ...c,
      releases: previous
        ? c.releases.map((item) => (item.id === r.id ? r : item))
        : [...c.releases, r],
    },
    label,
    id: r.id,
    kind: "release",
  });
  if (cmd.releaseId !== undefined && !previous)
    return yield* new StudioError({ code: "not_found", message: "Release not found." });
  if (cmd.type === "release.save") {
    const network = isAdNetwork(cmd.channel);
    const accountId = network ? adAccount(cmd.channel, cmd.accountId) : accountKey(cmd.accountId);
    if (
      (network &&
        (!normalizeAdId(accountId) || !(cmd.publisher === "manual" || cmd.publisher === "demo"))) ||
      isNetworkAccount(accountId)
    )
      return yield* new StudioError({
        code: "invalid",
        message: "Use a numeric advertiser or customer ID and manual publishing for this ad.",
      });
    if (previous && previous.status !== "draft")
      return yield* new StudioError({
        code: "locked",
        message: "An approved release is frozen. Start a new draft.",
      });
    const version = c.versions.find((v) => v.id === cmd.versionId);
    if (!version)
      return yield* new StudioError({
        code: "not_found",
        message: "Choose a saved version first.",
      });
    if (
      cmd.controlReleaseId !== null &&
      !c.releases.some(
        (r) => r.id !== cmd.releaseId && r.id === cmd.controlReleaseId && r.liveAt !== null,
      )
    )
      return yield* new StudioError({
        code: "invalid",
        message: "Choose an existing published control.",
      });
    if (cmd.landingUrl && (!URL.canParse(cmd.landingUrl) || !/^https?:\/\//iu.test(cmd.landingUrl)))
      return yield* new StudioError({
        code: "invalid",
        message: "Enter a web address for the landing page.",
      });
    if (cmd.publisher === "demo" && !c.client.demo)
      return yield* new StudioError({
        code: "blocked",
        message: "Use simulated publishing only in the demo campaign.",
      });
    if (
      cmd.checkpointDays < 1 ||
      cmd.checkpointDays > 365 ||
      (cmd.scheduledAt !== null && !Number.isFinite(Date.parse(cmd.scheduledAt)))
    )
      return yield* new StudioError({
        code: "invalid",
        message: "Choose a valid schedule and a checkpoint between 1 and 365 days.",
      });
    const tag = previous?.tag ?? "fw-" + id;
    return save(
      {
        id: previous?.id ?? id,
        campaignId: c.id,
        clientId: c.client.id,
        versionId: version.id,
        tag,
        name: cmd.name.trim() || version.name,
        channel: cmd.channel,
        accountId,
        caption: cmd.caption,
        offer: cmd.offer,
        landingUrl: cmd.landingUrl,
        trackedUrl: trackedUrl(cmd.landingUrl, tag, cmd.channel, c.draft.name),
        scheduledAt:
          cmd.scheduledAt === null
            ? null
            : DateTime.formatIso(DateTime.makeUnsafe(Date.parse(cmd.scheduledAt))),
        checkpointDays: cmd.checkpointDays,
        publisher: cmd.publisher,
        ...(cmd.publisher === "channel" ? { post: cmd.post ?? {} } : {}),
        status: "draft",
        statusDetail: null,
        frozen: null,
        bindings: [],
        controlReleaseId: cmd.controlReleaseId,
        hypothesis: cmd.hypothesis,
        liveAt: null,
        simulated: c.client.demo,
        createdAt: previous?.createdAt ?? now,
      },
      "Save release draft",
    );
  }
  if (!previous)
    return yield* new StudioError({ code: "not_found", message: "Release not found." });
  if (
    cmd.type === "release.remove" &&
    // A post waiting for its hour can be called off. Nothing has gone out yet.
    (previous.status === "draft" ||
      (previous.status === "approved" && previous.publisher === "channel"))
  )
    return {
      next: { ...c, releases: c.releases.filter((r) => r.id !== previous.id) },
      kind: "release",
      id: previous.id,
      label: previous.status === "draft" ? "Remove release draft" : "Cancel scheduled post",
    };
  if (cmd.type === "release.end" && previous.status === "live") {
    if (
      !validDay(cmd.effectiveTo) ||
      previous.bindings.some((b) => b.effectiveFrom > cmd.effectiveTo)
    )
      return yield* new StudioError({
        code: "invalid",
        message: "Choose an end date on or after the first live day.",
      });
    return save(
      {
        ...previous,
        status: "ended",
        bindings: previous.bindings.map((b) => ({ ...b, effectiveTo: cmd.effectiveTo })),
      },
      "End release",
    );
  }
  if (
    cmd.type === "release.approve" ||
    cmd.type === "release.publish" ||
    cmd.type === "release.confirm"
  ) {
    const version = c.versions.find((v) => v.id === previous.versionId);
    const fileId = version && fileIdOf(version);
    const asset = c.assets.find((a) => a.id === fileId);
    if (!version || version.approval !== "approved" || !asset)
      return yield* new StudioError({
        code: "blocked",
        message: "Approve the finished video first.",
      });
    const issue = clearanceProblem(
      asset,
      c.assets,
      Math.max(Date.parse(now), Date.parse(previous.scheduledAt ?? now)),
    );
    if (issue || (asset.simulated && !previous.simulated))
      return yield* new StudioError({
        code: "blocked",
        message: issue ?? "Choose a real movie for release.",
      });
    const client = clientSignOff(c, { ...previous, sha256: asset.sha256 });
    const lapsed =
      previous.frozen !== null && previous.frozen.client != null && client.status !== "approved";
    if (
      cmd.type === "release.approve" &&
      // Nothing has gone out yet, so an approval the client took back can be settled again.
      (previous.status === "draft" ||
        (lapsed && (previous.status === "approved" || previous.status === "failed")))
    ) {
      if (!previous.accountId)
        return yield* new StudioError({
          code: "invalid",
          message: "Choose the destination account.",
        });
      const problem =
        previous.publisher === "channel" && postsItself(previous.channel)
          ? postProblem(previous.channel, {
              caption: previous.caption,
              settings: previous.post ?? {},
              seconds: asset.durationSeconds,
            })
          : null;
      if (problem)
        return yield* new StudioError({ code: "invalid", message: postProblemText(problem) });
      if (client.status !== "approved" && needsClient(c, version)) {
        if ((yield* StudioActor) === "assistant" || cmd.withoutClient !== true)
          return yield* new StudioError({
            code: "needs_confirmation",
            message:
              client.status === "changes"
                ? "The client asked for changes to this video."
                : "The client has not approved this exact file, caption and link.",
          });
      }
      return save(
        {
          ...previous,
          status: "approved",
          frozen: {
            assetId: asset.id,
            sha256: asset.sha256,
            caption: previous.caption,
            trackedUrl: previous.trackedUrl,
            accountId: previous.accountId,
            approvedAt: now,
            client:
              client.status === "approved"
                ? {
                    reviewId: client.reviewId,
                    itemId: client.answer.itemId,
                    name: client.answer.person.name,
                    at: client.answer.at,
                  }
                : null,
          },
        },
        "Approve release",
      );
    }
    if (
      !previous.frozen ||
      asset.id !== previous.frozen.assetId ||
      asset.sha256 !== previous.frozen.sha256
    )
      return yield* new StudioError({
        code: "stale",
        message: "Review the exact release file before continuing.",
      });
    if (cmd.type === "release.publish" && lapsed)
      return yield* new StudioError({
        code: "stale",
        message: "The client took back their approval. Check with them before posting.",
      });
    if (
      cmd.type === "release.publish" &&
      (previous.status === "approved" || previous.status === "failed")
    ) {
      if (
        cmd.manual !== true &&
        (previous.publisher === "meta_ads" || previous.publisher === "channel")
      )
        return save(
          { ...previous, status: "publishing", statusDetail: "Uploading the approved movie." },
          previous.publisher === "channel" ? "Post the video" : "Create a paused ad",
        );
      if (cmd.manual !== true && previous.publisher === "demo")
        return save(
          {
            ...previous,
            status: "live",
            statusDetail: "Simulated. Nothing was posted.",
            liveAt: now,
            bindings: [
              {
                id,
                accountId: previous.accountId,
                externalId: "example-" + previous.tag,
                creativeId: null,
                effectiveFrom: now.slice(0, 10),
                effectiveTo: null,
                method: "publisher",
                verifiedAt: now,
              },
            ],
          },
          "Publish example release",
        );
      return save(
        {
          ...previous,
          status: "awaiting_confirmation",
          statusDetail:
            previous.publisher === "channel"
              ? null
              : "Enter the platform ID after posting the approved file.",
        },
        "Prepare manual publishing handoff",
      );
    }
    if (cmd.type === "release.confirm" && previous.status === "awaiting_confirmation") {
      const network = isAdNetwork(previous.channel);
      const accountId = network
        ? adAccount(previous.channel, cmd.accountId)
        : accountKey(cmd.accountId);
      const externalId = network
        ? normalizeAdId(cmd.externalId)
        : postIdOf(previous.channel, cmd.externalId);
      if (!externalId)
        return yield* new StudioError({
          code: "invalid",
          message: "Use the original numeric ad ID.",
        });
      if (accountId !== previous.accountId || !validDay(cmd.effectiveFrom))
        return yield* new StudioError({
          code: "invalid",
          message: "Check the approved account and first live day.",
        });
      if (
        cmd.finalUrl !== undefined &&
        previous.trackedUrl !== "" &&
        (!URL.canParse(cmd.finalUrl) ||
          new URL(cmd.finalUrl).searchParams.get("utm_content") !== previous.tag)
      )
        return yield* new StudioError({
          code: "invalid",
          message: "The final URL does not carry this release tag.",
        });
      if (
        c.releases.some((r) =>
          r.bindings.some(
            (b) =>
              factAccount(r.channel, b.accountId) === factAccount(previous.channel, accountId) &&
              b.externalId === externalId &&
              (b.effectiveTo === null || b.effectiveTo >= cmd.effectiveFrom),
          ),
        )
      )
        return yield* new StudioError({
          code: "blocked",
          message: "An existing release already uses that platform ID on these dates.",
        });
      return save(
        {
          ...previous,
          status: "live",
          statusDetail: null,
          // A post is often linked days after it went up, and its checkpoint counts from the first day.
          liveAt:
            cmd.effectiveFrom < now.slice(0, 10)
              ? DateTime.formatIso(DateTime.makeUnsafe(Date.parse(cmd.effectiveFrom)))
              : now,
          bindings: [
            {
              id,
              accountId,
              externalId,
              creativeId: null,
              effectiveFrom: cmd.effectiveFrom,
              effectiveTo: null,
              method: "person",
              verifiedAt: now,
            },
          ],
        },
        "Link published release",
      );
    }
  }
  return yield* new StudioError({
    code: "locked",
    message: "This action is unavailable at the current release stage.",
  });
});
