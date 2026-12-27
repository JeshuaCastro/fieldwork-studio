import { directionsOf, shotsOf } from "@t3tools/shared/studio/directions";
import { outputOf } from "@t3tools/shared/studio/graph";
import { classifyTool, inputProblem } from "@t3tools/shared/studio/toolCatalog";
import type {
  StudioRights,
  StudioAsset,
  StudioCampaignView,
  StudioClient,
  StudioViewState,
  StudioDraft,
  StudioOverview,
  StudioCommand,
  StudioEdit,
  StudioActivity,
} from "@t3tools/contracts";
import { StudioError } from "@t3tools/contracts";
import { applyEdits, makeDraft, makeShot } from "@t3tools/shared/studio/draft";
import { readInstruction } from "@t3tools/shared/studio/instructions";
import {
  campaignPoster,
  posterOf,
  recentWork,
  prioritiesOf,
} from "@t3tools/shared/studio/priorities";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import * as Schema from "effect/Schema";
import { changeSeries, seriesSchedule } from "./series.ts";

const encodeToolArgs = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export const newCampaign = (
  id: string,
  client: StudioClient,
  input: Extract<StudioCommand, { type: "campaign.create" | "demo.create" }>,
  now: string,
): StudioCampaignView => {
  const draft =
    input.type === "demo.create"
      ? {
          ...makeDraft(
            "Altitude 01",
            "Replace the opening three seconds. Keep the last twelve intact.",
          ),
          shots: [
            makeShot("opening", "Opening", 90),
            makeShot("ridge", "Ridgeline", 180),
            makeShot("summit", "Summit", 180),
          ],
        }
      : makeDraft(input.name, input.brief);
  const goal = input.type === "campaign.create" ? (input.goal ?? client.profile?.goal) : undefined;
  return {
    id,
    client,
    projectId: input.projectId ?? null,
    threadId: input.threadId ?? null,
    revision: 0,
    draft: goal ? { ...draft, primaryMetric: goal } : draft,
    view: { shotId: draft.shots[0]?.id ?? null, nodeId: null, task: "chat", positions: {} },
    undo: null,
    redo: null,
    assets: [],
    characters: [],
    connections: [],
    models: [],
    components: [],
    takes: [],
    reviews: [],
    runs: [],
    versions: [],
    releases: [],
    findings: [],
    plan: [],
    sources: [],
    imports: [],
    activity: [],
    updatedAt: now,
  };
};

type NextAction = StudioOverview["campaigns"][number]["next"];

/** A quiet-day continuation, independent of scheduled tasks and measured priorities. */
export function nextAction(c: StudioCampaignView): NextAction {
  const { shots } = c.draft;
  if (!shots.length) return undefined;
  const selected: string[] = [];
  for (const [index, shot] of shots.entries()) {
    const node = shot.nodes.find((n) => n.id === shot.outputNodeId);
    const output = node && outputOf(shot, node.id, c);
    if (output?.ok) {
      if (shots.length === 1 && node?.kind === "image" && !c.versions.length) {
        return { kind: "image", shotId: shot.id, nodeId: node.id, title: shot.name };
      }
      selected.push(output.assetId);
      continue;
    }
    const options = new Set([shot.outputNodeId]);
    for (const round of c.draft.rounds ?? []) {
      if (round.shotId !== shot.id || round.baseNodeId !== shot.outputNodeId) continue;
      for (const v of round.versions) if (v.verdict !== "cut") options.add(v.nodeId);
    }
    const take = c.takes.findLast(
      (candidate) =>
        candidate.shotId === shot.id &&
        options.has(candidate.nodeId) &&
        candidate.approval !== "rejected" &&
        candidate.assetIds.some((id) => c.assets.some((a) => a.id === id)),
    );
    const target = take?.nodeId ?? node?.id;
    return {
      kind: take ? "pick" : index ? "shot" : "make",
      shotId: shot.id,
      ...(target ? { nodeId: target } : {}),
      title: shot.name,
      ...(node?.prompt.trim() && !take ? { prompt: node.prompt.trim().slice(0, 240) } : {}),
    };
  }
  const version = c.versions.findLast(
    (v) =>
      v.clips.length === shots.length &&
      v.clips.every(
        (clip, i) =>
          clip.shotId === shots[i]?.id &&
          clip.assetId === selected[i] &&
          clip.durationFrames === shots[i]?.durationFrames &&
          clip.sourceInFrame === shots[i]?.sourceInFrame,
      ),
  );
  if (!version) return { kind: "finish" };
  if (c.releases.some((r) => r.versionId === version.id && r.liveAt)) return { kind: "results" };
  return { kind: version.masterAssetId || version.renderStatus === "ready" ? "post" : "finish" };
}

const continuationOf = (c: StudioCampaignView) => {
  const next = nextAction(c);
  return next ? { next } : {};
};

export const overviewOf = (
  clients: readonly StudioClient[],
  campaigns: readonly StudioCampaignView[],
  now: string,
  renderer: StudioOverview["renderer"],
): Omit<StudioOverview, "connections"> => {
  const schedule: Array<StudioOverview["schedule"][number]> = [];
  for (const c of campaigns) {
    const base = {
      campaignId: c.id,
      campaignName: c.draft.name,
      threadId: c.threadId,
      posterAssetId: campaignPoster(c),
    };
    for (const episode of seriesSchedule(c, now))
      schedule.push({ ...base, ...episode, kind: "episode", status: "planned", done: false });
    for (const item of c.plan)
      schedule.push({
        ...base,
        id: item.id,
        title: item.title,
        at: item.dueAt,
        kind: "task",
        status: item.kind,
        done: item.done,
      });
    for (const r of c.releases) {
      const version = c.versions.find((v) => v.id === r.versionId);
      const posterAssetId =
        posterOf(
          c,
          version?.masterAssetId ?? version?.renderAssetId ?? version?.clips[0]?.assetId ?? null,
        ) ?? base.posterAssetId;
      if (r.scheduledAt !== null)
        schedule.push({
          ...base,
          posterAssetId,
          id: r.id,
          title: r.name,
          at: r.scheduledAt,
          kind: "release",
          channel: r.channel,
          accountId: r.accountId,
          status: r.status,
          done: r.liveAt !== null,
        });
      if (r.liveAt !== null) {
        const due = Date.parse(r.liveAt) + r.checkpointDays * 86_400_000;
        schedule.push({
          ...base,
          posterAssetId,
          id: r.id + "-checkpoint",
          title: "Compare " + r.name,
          at: DateTime.formatIso(DateTime.makeUnsafe(due)),
          kind: "measure",
          status: r.status,
          done: r.status === "ended" && due < Date.parse(now),
        });
      }
    }
  }
  const order = { blocked: 0, due: 1, decide: 2, result: 3 };
  const resultsOf = (c: StudioCampaignView) => {
    const ends = c.releases.flatMap((r) => r.bindings.map((b) => b.effectiveTo));
    if (ends.length === 0) return {};
    const lastDay = ends.includes(null) ? null : (ends.toSorted().at(-1) ?? null);
    return { results: { goal: c.draft.primaryMetric, lastDay } };
  };
  return {
    clients,
    campaigns: campaigns.map((c) => ({
      id: c.id,
      clientId: c.client.id,
      name: c.draft.name,
      objective: c.draft.objective,
      projectId: c.projectId,
      threadId: c.threadId,
      posterAssetId: campaignPoster(c),
      recentAssetIds: recentWork(c),
      shots: c.draft.shots.length,
      versions: c.versions.length,
      liveReleases: c.releases.filter((r) => r.status === "live").length,
      ...resultsOf(c),
      ...continuationOf(c),
      updatedAt: c.updatedAt,
    })),
    priorities: campaigns
      .flatMap((c) => prioritiesOf(c, now))
      .sort(
        (a, b) => order[a.tone] - order[b.tone] || (a.dueAt ?? "~").localeCompare(b.dueAt ?? "~"),
      ),
    schedule: schedule.sort((a, b) => a.at.localeCompare(b.at)),
    renderer,
  };
};

export const focusOf = (draft: StudioDraft, view: StudioViewState): StudioViewState => {
  const shot = draft.shots.find((s) => s.id === view.shotId) ?? draft.shots[0];
  return {
    ...view,
    shotId: shot?.id ?? null,
    nodeId: shot?.nodes.some((n) => n.id === view.nodeId) ? view.nodeId : null,
  };
};

export interface Change {
  readonly next: StudioCampaignView;
  readonly label: string;
  readonly kind?: StudioActivity["kind"];
  readonly id?: string;
  readonly handled?: boolean;
  readonly history?: "undo" | "redo";
  /** Progress nobody needs to read back in the campaign's activity. */
  readonly quiet?: boolean;
}

export const editCampaign = Effect.fn("Studio.editCampaign")(function* (
  c: StudioCampaignView,
  edits: readonly StudioEdit[],
  label?: string,
): Effect.fn.Return<Change, StudioError> {
  if (edits.length === 0)
    return yield* new StudioError({ code: "invalid", message: "Choose a change first." });
  const outcome = applyEdits(c.draft, edits, c);
  if (!outcome.ok) return yield* new StudioError({ code: outcome.code, message: outcome.message });
  if (shotsOf(outcome.draft).some((s) => s.durationFrames < 1 || s.sourceInFrame < 0)) {
    return yield* new StudioError({
      code: "invalid",
      message: "Each shot must contain at least one frame and start within the source.",
    });
  }
  if (
    [outcome.draft.audioAssetId, ...shotsOf(outcome.draft).map((s) => s.voiceAssetId)].some(
      (id) => id != null && !c.assets.some((a) => a.id === id && a.kind === "audio"),
    )
  ) {
    return yield* new StudioError({
      code: "invalid",
      message: "Select an audio track from this client's library.",
    });
  }
  const added = edits.findLast((e) => e.type === "shot.add");
  const view = added ? { ...c.view, shotId: added.shotId, nodeId: null } : c.view;
  return { next: { ...c, draft: outcome.draft, view }, label: label?.trim() || outcome.label };
});

/** The library once a product is gone, along with every approval that named it. */
export const withoutProduct = (characters: StudioCampaignView["characters"], productId: string) =>
  characters
    .filter((character) => character.id !== productId)
    .map((character) => {
      const approved = character.profile?.approvedProductIds;
      return approved?.includes(productId)
        ? {
            ...character,
            profile: {
              ...character.profile,
              approvedProductIds: approved.filter((id) => id !== productId),
            },
          }
        : character;
    });

export const checkRights = Effect.fnUntraced(function* ({ expiresAt, note, status }: StudioRights) {
  if (expiresAt !== null && !Number.isFinite(Date.parse(expiresAt)))
    return yield* new StudioError({ code: "invalid", message: "Enter a valid expiration date." });
  if (status === "cleared" && !note.trim())
    return yield* new StudioError({
      code: "invalid",
      message: "Record the permission or release before marking it cleared.",
    });
});

export const changeCampaign = Effect.fn("Studio.changeCampaign")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { campaignId: string }>,
  id: string,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  if (cmd.type === "media.rights" || cmd.type === "character.save") yield* checkRights(cmd.rights);
  switch (cmd.type) {
    case "tool.propose": {
      const account = c.connections.find(
        (a) => a.label === cmd.account && a.status === "connected" && a.mode === "live",
      );
      const about =
        account?.tools.includes(cmd.tool) === true
          ? classifyTool({ name: cmd.tool, readOnly: false, destructive: false }, account.provider)
          : null;
      if (!account || about === null || about.effect !== "none")
        return yield* new StudioError({
          code: "blocked",
          message: "Choose a creative tool that makes or edits something in a connected account.",
        });
      if (about.editor !== null)
        return yield* new StudioError({
          code: "blocked",
          message: "Set up the shot's step and use `prepare_run` for this.",
        });
      if (cmd.shotId && !shotsOf(c.draft).some((shot) => shot.id === cmd.shotId))
        return yield* new StudioError({
          code: "not_found",
          message: "Choose a shot from this campaign.",
        });
      const problem = inputProblem(cmd.args);
      const encoded = yield* encodeToolArgs(cmd.args).pipe(Effect.result);
      if (problem || encoded._tag === "Failure" || encoded.success.length > 64000)
        return yield* new StudioError({
          code: "invalid",
          message: problem ?? "Reduce the size of the tool inputs.",
        });
      if ((c.toolProposals?.length ?? 0) >= 20)
        return yield* new StudioError({
          code: "blocked",
          message: "Review or dismiss pending tools first.",
        });
      const proposal = {
        id,
        accountId: account.id,
        account: account.label,
        tool: cmd.tool,
        args: cmd.args,
        ...(cmd.shotId ? { shotId: cmd.shotId } : {}),
        ...(cmd.nodeId ? { nodeId: cmd.nodeId } : {}),
      };
      return {
        next: { ...c, toolProposals: [...(c.toolProposals ?? []), proposal] },
        label: "Propose " + cmd.tool + " for review",
        id,
      };
    }
    case "tool.dismiss":
      return {
        next: {
          ...c,
          toolProposals: (c.toolProposals ?? []).filter((t) => t.id !== cmd.proposalId),
        },
        label: "Dismiss creative tool",
        id: cmd.proposalId,
      };
    case "campaign.link":
      return {
        next: { ...c, threadId: cmd.threadId, projectId: cmd.projectId },
        label: "Update campaign link",
      };
    case "edit":
      return yield* editCampaign(c, cmd.edits, cmd.label);
    case "undo":
    case "redo":
      return { next: c, label: cmd.type, history: cmd.type };
    case "view": {
      const shotId = cmd.shotId === undefined ? c.view.shotId : cmd.shotId;
      const nodeId =
        cmd.nodeId === undefined ? (shotId === c.view.shotId ? c.view.nodeId : null) : cmd.nodeId;
      const shot = c.draft.shots.find((s) => s.id === shotId);
      if (
        (shotId !== null && !shot) ||
        (nodeId !== null && !shot?.nodes.some((n) => n.id === nodeId))
      )
        return yield* new StudioError({
          code: "not_found",
          message: "That selection is no longer in the draft.",
        });
      return {
        next: {
          ...c,
          view: {
            shotId,
            nodeId,
            task: cmd.task ?? c.view.task,
            positions: cmd.positions ?? c.view.positions,
          },
        },
        label: "Change selection",
      };
    }
    case "instruct": {
      const plan = readInstruction(cmd.text, c);
      if (plan === null)
        return { next: c, label: "Send this instruction to the assistant.", handled: false };
      if (plan.type === "problem")
        return yield* new StudioError({ code: "invalid", message: plan.message });
      if (plan.type !== "edits") return { next: c, label: plan.type, history: plan.type };
      const change = yield* editCampaign(c, plan.edits);
      return {
        ...change,
        kind: "instruction",
        next: {
          ...change.next,
          view: {
            ...c.view,
            shotId: plan.shotId,
            nodeId: plan.nodeId,
            task: plan.task ?? c.view.task,
          },
        },
      };
    }
    case "plan.save":
    case "plan.remove": {
      const previous = c.plan.find((p) => p.id === cmd.itemId);
      if (cmd.itemId !== undefined && !previous)
        return yield* new StudioError({
          code: "not_found",
          message: "This task no longer exists.",
        });
      const plan = c.plan.filter((p) => p.id !== cmd.itemId);
      if (cmd.type === "plan.remove")
        return { next: { ...c, plan }, label: "Remove task", id: cmd.itemId };
      if (!Number.isFinite(Date.parse(cmd.dueAt)))
        return yield* new StudioError({ code: "invalid", message: "Choose a valid due date." });
      const item = {
        id: cmd.itemId ?? id,
        campaignId: c.id,
        title: cmd.title,
        kind: cmd.kind,
        dueAt: DateTime.formatIso(DateTime.makeUnsafe(Date.parse(cmd.dueAt))),
        done: cmd.done,
        releaseId: previous?.releaseId ?? null,
      };
      return {
        next: { ...c, plan: [...plan, item] },
        label: cmd.done ? "Complete task" : "Save task",
        id: item.id,
      };
    }
    case "character.save": {
      if (cmd.characterId !== undefined && !c.characters.some((ch) => ch.id === cmd.characterId))
        return yield* new StudioError({ code: "not_found", message: "Character not found." });
      if (
        cmd.references.some(
          (ref) => !c.assets.some((a) => a.id === ref.assetId && a.kind === "image"),
        )
      )
        return yield* new StudioError({
          code: "invalid",
          message: "Use a reference image from this client's library.",
        });
      if (
        cmd.primaryAssetId !== null &&
        !cmd.references.some(
          (ref) => ref.assetId === cmd.primaryAssetId && ref.approval === "approved",
        )
      )
        return yield* new StudioError({
          code: "blocked",
          message: "Approve the primary reference first.",
        });
      if (
        cmd.profile?.approvedProductIds?.some(
          (productId) => !c.characters.some((ch) => ch.id === productId && ch.kind === "product"),
        )
      )
        return yield* new StudioError({
          code: "invalid",
          message: "Choose approved products from this client's library.",
        });
      const previous = c.characters.find((ch) => ch.id === cmd.characterId);
      const profile = cmd.profile ?? previous?.profile;
      const record = {
        id: cmd.characterId ?? id,
        clientId: c.client.id,
        name: cmd.name,
        kind: cmd.kind,
        description: cmd.description,
        references: cmd.references,
        primaryAssetId: cmd.primaryAssetId,
        known: previous?.known ?? [],
        rights: cmd.rights,
        ...(profile === undefined ? {} : { profile }),
        updatedAt: now,
      };
      const others =
        previous?.kind === "product" && record.kind !== "product"
          ? withoutProduct(c.characters, record.id)
          : c.characters.filter((ch) => ch.id !== record.id);
      return {
        next: { ...c, characters: [...others, record] },
        id: record.id,
        label: "Save " + record.name,
      };
    }
    case "character.keep": {
      const { accountId, tool, item } = cmd;
      const character = c.characters.find((ch) => ch.id === cmd.characterId);
      const account = c.connections.find((a) => a.id === accountId);
      if (!character || (item !== null && !account?.tools.includes(tool)))
        return yield* new StudioError({
          code: "not_found",
          message: "Choose a saved character and something from a connected account.",
        });
      const known = [
        ...(character.known ?? []).filter((k) => k.accountId !== accountId || k.tool !== tool),
        // Its preview links stop working, and what it is does not.
        ...(item ? [{ accountId, tool, item: { ...item, image: null, media: null } }] : []),
      ];
      return {
        next: {
          ...c,
          characters: c.characters.map((ch) =>
            ch === character ? { ...ch, known, updatedAt: now } : ch,
          ),
        },
        id: character.id,
        label: "Save " + character.name,
      };
    }
    case "media.rights": {
      if (!c.assets.some((a) => a.id === cmd.assetId))
        return yield* new StudioError({
          code: "not_found",
          message: "File not found in this library.",
        });
      return {
        next: {
          ...c,
          assets: c.assets.map((a) => (a.id === cmd.assetId ? { ...a, rights: cmd.rights } : a)),
        },
        id: cmd.assetId,
        label: "Update usage rights",
      };
    }
    case "take.add": {
      const { shotId, nodeId } = cmd;
      const asset = c.assets.find((a) => a.id === cmd.assetId);
      if (!asset) return yield* new StudioError({ code: "not_found", message: "File not found." });
      let base = c;
      if (cmd.startBoard) {
        if (c.draft.shots.length !== 0 || asset.kind !== "video" || !asset.durationSeconds)
          return yield* new StudioError({
            code: "invalid",
            message: "Choose a playable video on an empty board.",
          });
        const format = c.draft.format;
        const durationFrames = Math.max(1, Math.round(format.fps * asset.durationSeconds));
        const adapted =
          asset.width && asset.height
            ? { ...format, width: asset.width, height: asset.height }
            : format;
        base = (yield* editCampaign(c, [
          { type: "campaign.update", patch: { format: adapted } },
          { type: "shot.add", shotId, name: asset.name, durationFrames },
        ])).next;
      }
      const next = yield* withTake(base, { shotId, nodeId, asset }, id, now);
      const change = yield* editCampaign(
        next,
        [{ type: "node.select", shotId, nodeId, takeId: id, assetId: asset.id }],
        "Use " + asset.name,
      );
      return { ...change, id, kind: "take" };
    }
    case "take.approve": {
      if (!c.takes.some((t) => t.id === cmd.takeId))
        return yield* new StudioError({ code: "not_found", message: "Take not found." });
      return {
        next: {
          ...c,
          takes: c.takes.map((t) => (t.id === cmd.takeId ? { ...t, approval: cmd.approval } : t)),
        },
        label: "Update take approval",
        kind: "take",
        id: cmd.takeId,
      };
    }
    case "series.save":
    case "series.ideas":
    case "series.pause":
    case "series.remove":
      return yield* changeSeries(c, cmd, id, now);
    default:
      return yield* new StudioError({
        code: "unavailable",
        message: "This studio operation is not available yet.",
      });
  }
});

/** Saves a library file as one more take of a step. */
const withTake = Effect.fn("Studio.withTake")(function* (
  c: StudioCampaignView,
  { shotId, nodeId, asset }: { shotId: string; nodeId: string; asset: StudioAsset },
  id: string,
  now: string,
) {
  const node = shotsOf(c.draft)
    .find((s) => s.id === shotId)
    ?.nodes.find((n) => n.id === nodeId);
  if (
    !node ||
    node.kind === "reference" ||
    (node.kind === "image" && asset.kind !== "image") ||
    (node.kind === "video" && asset.kind !== "video") ||
    asset.kind === "audio"
  )
    return yield* new StudioError({
      code: "invalid",
      message: "Choose a compatible step for this take.",
    });
  return {
    ...c,
    takes: [
      ...c.takes,
      {
        id,
        campaignId: c.id,
        shotId,
        nodeId,
        runId: null,
        assetIds: [asset.id],
        snapshot: null,
        component: null,
        approval: "none" as const,
        simulated: false,
        createdAt: now,
      },
    ],
  };
});

type Placed = { readonly asset: StudioAsset; readonly takeId: string; readonly shotId: string };

/** Puts pictures and videos on shots, or adds each one to a direction as a shot of its own. */
export const putOnBoard = Effect.fn("Studio.putOnBoard")(function* (
  c: StudioCampaignView,
  placed: ReadonlyArray<Placed>,
  into: { directionId: string; name?: string | undefined; index?: number | undefined } | null,
  now: string,
  label: string,
): Effect.fn.Return<Change, StudioError> {
  const { fps } = c.draft.format;
  const lengthOf = (asset: StudioAsset) =>
    asset.kind === "video" && asset.durationSeconds
      ? Math.max(1, Math.round(asset.durationSeconds * fps))
      : null;
  const titleOf = (asset: StudioAsset, index: number) =>
    // A folder of numbered files says nothing by its names.
    asset.name.replace(/\.[^.]+$/u, "").replace(/^(?:\d+|exec-.*|ig_.*)$/u, "") ||
    `Frame ${index + 1}`;
  const edits: StudioEdit[] = [];
  if (into) {
    const { directionId, index } = into;
    const shots = placed.map(({ asset, shotId }, at) => ({
      shotId,
      name: titleOf(asset, at),
      durationFrames: lengthOf(asset) ?? fps * 3,
    }));
    if (directionsOf(c.draft).some((item) => item.id === directionId && item.shots.length > 0))
      for (const [at, shot] of shots.entries())
        edits.push({
          type: "shot.add",
          directionId,
          ...shot,
          ...(index === undefined ? {} : { index: index + at }),
        });
    else
      edits.push({ type: "direction.add", directionId, name: into.name ?? "New direction", shots });
  }
  let next = edits.length ? (yield* editCampaign(c, edits)).next : c;
  const chosen: StudioEdit[] = [];
  for (const { asset, shotId, takeId } of placed) {
    const shot = shotsOf(next.draft).find((item) => item.id === shotId);
    if (!shot) return yield* new StudioError({ code: "not_found", message: "That shot is gone." });
    const output = shot.nodes.find((n) => n.id === shot.outputNodeId);
    const node =
      output?.kind === asset.kind ? output : shot.nodes.find((n) => n.kind === asset.kind);
    if (!node)
      return yield* new StudioError({
        code: "invalid",
        message: `${shot.name} has no step for ${asset.name}.`,
      });
    next = yield* withTake(next, { shotId, nodeId: node.id, asset }, takeId, now);
    const seconds = lengthOf(asset);
    chosen.push({ type: "node.select", shotId, nodeId: node.id, takeId, assetId: asset.id });
    // A picture put on a shot has to be seen, also when the shot already had its video.
    if (output !== node && (asset.kind === "video" || output?.selected))
      chosen.push({ type: "shot.update", shotId, patch: { outputNodeId: node.id } });
    if (seconds !== null && !into && (!node.selected || seconds < shot.durationFrames))
      chosen.push({
        type: "shot.update",
        shotId,
        patch: { durationFrames: seconds, sourceInFrame: 0 },
      });
  }
  const { next: done } = yield* editCampaign(next, chosen);
  return { next: { ...done, view: c.view }, label, id: placed[0]?.shotId ?? c.id, kind: "take" };
});

export const attachMedia = Effect.fn("Studio.attach")(function* (
  c: StudioCampaignView,
  cmd: Extract<StudioCommand, { type: "media.import" }>,
  media: import("./importMedia.ts").ImportedMedia,
  id: string,
  now: string,
): Effect.fn.Return<Change, StudioError> {
  const asset = {
    ...media,
    ...(cmd.madeWith === undefined
      ? {}
      : { origin: { type: "generated" as const, detail: cmd.madeWith, provider: null } }),
    clientId: c.client.id,
    createdAt: now,
  };
  let next: StudioCampaignView = { ...c, assets: [...c.assets, asset] };
  if (!cmd.use) return { next, label: "Import " + asset.name, id: asset.id, kind: "import" };
  const { shotId, nodeId, as } = cmd.use;
  let edit: StudioEdit;
  if (as === "take") {
    next = yield* withTake(next, { shotId, nodeId, asset }, id, now);
    edit = { type: "node.select", shotId, nodeId, takeId: id, assetId: asset.id };
  } else {
    const node = shotsOf(c.draft)
      .find((s) => s.id === shotId)
      ?.nodes.find((n) => n.id === nodeId);
    const previous = as === "references" ? (node?.references ?? []) : [];
    edit = {
      type: "node.input",
      shotId,
      nodeId,
      port: as,
      inputs: [...previous, { type: "asset", assetId: asset.id }],
    };
  }
  const change = yield* editCampaign(next, [edit], "Import " + asset.name);
  return { ...change, id: as === "take" ? id : asset.id, kind: as === "take" ? "take" : "import" };
});
