import { currentDirection } from "@t3tools/shared/studio/directions";
import { fileIdOf } from "@t3tools/shared/studio/clientReview";
import { clipOf } from "@t3tools/shared/studio/versions";
import { workflowFields, workflowShot, workflowSlots } from "@t3tools/shared/studio/workflows";
import type { StudioCampaignView } from "@t3tools/contracts";

const RECENT = 60;

/** What an agent needs to talk about a campaign and change it. Accounts appear by name only. */
export const campaignSummary = (c: StudioCampaignView) => {
  const { shots, direction: _, directions, ...draft } = c.draft;
  const { shots: __, ...current } = currentDirection(c.draft);
  const accounts = new Map(c.connections.map((connection) => [connection.id, connection]));
  return {
    id: c.id,
    revision: c.revision,
    client: c.client,
    ...draft,
    accounts: c.connections
      .filter(({ status }) => status === "connected")
      .map(({ label, provider, mode, credits }) => ({
        label,
        provider,
        credits,
        simulated: mode === "demo",
      })),
    proposedTools: (c.toolProposals ?? []).map(({ id, tool, account, shotId }) => ({
      id,
      tool,
      account,
      shotId,
    })),
    toolResults: (c.toolCalls ?? []).slice(-10).map((call) => ({
      id: call.id,
      tool: call.tool,
      shotId: call.shotId,
      state: call.state,
      detail: call.detail,
      text: call.text.slice(0, 1000),
      facts: call.facts,
      assetIds: call.assetIds,
    })),
    series: (c.series ?? []).map((series) => ({ ...series, ideas: series.ideas.slice(0, 20) })),
    selected: { shotId: c.view.shotId, nodeId: c.view.nodeId },
    /** The one `shots` belongs to, and videos are made from. */
    direction: current,
    otherDirections: (directions ?? []).map(({ shots: parked, ...about }) => ({
      ...about,
      shots: parked.map((shot) => ({
        id: shot.id,
        name: shot.name,
        description: shot.description,
        line: shot.line ?? "",
        durationFrames: shot.durationFrames,
        hasPicture: clipOf(shot, c).assetId !== null,
        steps: shot.nodes.map(({ id, kind, prompt }) => ({ id, kind, prompt })),
      })),
    })),
    shots,
    workflowInputs: shots
      .filter((s) => s.id === c.view.shotId)
      .flatMap((s) => workflowSlots(workflowShot(s, c.draft.rounds), c.components)),
    workflows: (c.workflows ?? [])
      .filter((w) => !w.archived)
      .slice(-20)
      .map((w) => ({
        id: w.id,
        name: w.name,
        version: w.number,
        inputs: workflowFields(w, c.components),
      })),
    models: c.models
      .filter(({ connectionId }) => accounts.get(connectionId)?.status === "connected")
      .map(({ capabilityRevision: _, ...model }) => ({
        ...model,
        account: accounts.get(model.connectionId)?.label ?? null,
        simulated: accounts.get(model.connectionId)?.mode === "demo",
      })),
    templates: c.components.map(({ id, name, description, fields, path, error }) => ({
      id,
      name,
      description,
      fields,
      path,
      error,
    })),
    characters: c.characters.map((character) => ({
      id: character.id,
      name: character.name,
      kind: character.kind,
      description: character.description,
      references: character.references,
      rights: character.rights.status,
      ...(character.profile === undefined ? {} : { profile: character.profile }),
      keeps: (character.known ?? []).map(({ accountId, tool, item }) => ({
        account: accounts.get(accountId)?.label ?? null,
        tool,
        id: item.id,
        title: item.title,
        fields: item.fields,
      })),
    })),
    media: c.assets.slice(-RECENT).map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      name: asset.name,
      width: asset.width,
      height: asset.height,
      durationSeconds: asset.durationSeconds,
      hasAudio: asset.hasAudio,
      frameRate: asset.frameRate,
      origin: asset.origin.type,
      rights: asset.rights.status,
    })),
    takes: c.takes.slice(-RECENT).map((take) => ({
      id: take.id,
      shotId: take.shotId,
      nodeId: take.nodeId,
      assetIds: take.assetIds,
      model: take.snapshot?.modelName ?? null,
      prompt: take.snapshot?.prompt ?? null,
      approval: take.approval,
    })),
    waitingForApproval: c.reviews
      .filter(({ status }) => status === "open")
      .map(({ id, shotId, nodeId, snapshot, quote, blockers, warnings, simulated }) => ({
        id,
        shotId,
        nodeId,
        model: snapshot.modelName,
        quote,
        blockers,
        warnings,
        simulated,
      })),
    runs: c.runs
      .slice(-20)
      .map(({ id, shotId, nodeId, status, detail }) => ({ id, shotId, nodeId, status, detail })),
    cuts: c.versions.map((version) => ({
      id: version.id,
      name: version.name,
      parentId: version.parentId,
      durationFrames: version.durationFrames,
      format: version.format,
      changes: version.changes,
      ...(version.shotMapping === "unverified"
        ? {}
        : {
            scenes: version.clips.flatMap((clip) =>
              clip.scene ? [{ shotId: clip.shotId, ...clip.scene }] : [],
            ),
          }),
      test: version.test,
      render: version.renderStatus,
      assetId: fileIdOf(version),
      approval: version.approval,
    })),
    releases: c.releases.map((release) => ({
      id: release.id,
      name: release.name,
      versionId: release.versionId,
      channel: release.channel,
      status: release.status,
      scheduledAt: release.scheduledAt,
      liveAt: release.liveAt,
      hypothesis: release.hypothesis,
      controlReleaseId: release.controlReleaseId,
      simulated: release.simulated,
    })),
    findings: c.findings.map(({ evidence, campaignId: _, ...finding }) => ({
      ...finding,
      window: evidence.window,
    })),
    plan: c.plan.map(({ campaignId: _, ...item }) => item),
  };
};
