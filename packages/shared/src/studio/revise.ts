import type {
  StudioAsset,
  StudioCampaignView,
  StudioCommand,
  StudioComponent,
  StudioDraft,
  StudioEdit,
  StudioFormat,
  StudioNode,
  StudioRevisionPlan,
  StudioShot,
  StudioTake,
  StudioVersion,
} from "@t3tools/contracts";

import { fileIdOf, isReplaced, versionSignOff } from "./clientReview.ts";
import { applyEdits, makeNode, makeShot } from "./draft.ts";
import { resolveInput, type StudioLibrary } from "./graph.ts";
import { clipsOf, versionChanges } from "./versions.ts";

export type RevisionRequest = Omit<
  Extract<StudioCommand, { type: "version.revise" }>,
  "type" | "campaignId" | "expectedRevision" | "stage" | "acceptChecks"
>;

/** A finished movie from somewhere else. Its words, cuts and sound are one picture here. */
export const isFlat = (version: StudioVersion) => version.masterAssetId !== null;

/** A timeline holding one finished movie, so it can be labelled, reviewed and covered. */
export const flatDraft = (draft: StudioDraft, asset: StudioAsset, id: string): StudioDraft => {
  const [top = 30, bottom = 1] = (asset.frameRate ?? "30/1").split("/").map(Number);
  const measured = Math.round(top / bottom);
  const fps = measured >= 1 && measured <= 60 ? measured : 30;
  const even = (size: number | null, fallback: number) =>
    size === null ? fallback : Math.max(16, size - (size % 2));
  const node: StudioNode = {
    ...makeNode(`${id}-file`, "reference", "Finished file"),
    source: { type: "asset", assetId: asset.id },
  };
  const frames = Math.max(1, Math.floor((asset.durationSeconds ?? 0) * fps + 0.01));
  return {
    ...draft,
    format: {
      width: even(asset.width, draft.format.width),
      height: even(asset.height, draft.format.height),
      fps,
    },
    shots: [{ ...makeShot(id, "Finished video", frames), nodes: [node], outputNodeId: node.id }],
    audioAssetId: null,
    captions: [],
    parentVersionId: null,
    test: null,
  };
};

const fieldsOf = (
  component: StudioComponent | undefined,
  fields: StudioNode["fields"],
): StudioNode["fields"] => ({
  ...Object.fromEntries((component?.fields ?? []).map((field) => [field.id, field.default])),
  ...fields,
});
const wordFieldsOf = (component: StudioComponent | undefined, fields: StudioNode["fields"]) =>
  Object.entries(fieldsOf(component, fields)).flatMap(([id, value]) =>
    typeof value === "string" &&
    value.trim() !== "" &&
    component?.fields.find((field) => field.id === id)?.kind === "text"
      ? [{ id, value }]
      : [],
  );

export interface EditableWords {
  readonly place: "screen" | "captions";
  readonly text: string;
  readonly versionIds: ReadonlyArray<string>;
  readonly shots: ReadonlyArray<string>;
}

/** The words people can change in these videos, each once, with the videos that carry it. */
export const editableWords = (
  versions: ReadonlyArray<StudioVersion>,
  campaign: Pick<StudioCampaignView, "takes" | "components">,
): ReadonlyArray<EditableWords> => {
  const found = new Map<
    string,
    { place: "screen" | "captions"; text: string; versionIds: Set<string>; shots: Set<string> }
  >();
  const add = (place: "screen" | "captions", text: string, versionId: string, shot?: string) => {
    const key = place + "\n" + text;
    const entry = found.get(key) ?? { place, text, versionIds: new Set(), shots: new Set() };
    entry.versionIds.add(versionId);
    if (shot !== undefined) entry.shots.add(shot);
    found.set(key, entry);
  };
  for (const version of versions) {
    if (isFlat(version)) continue;
    for (const clip of version.clips) {
      const drawn = campaign.takes.find((take) => take.id === clip.takeId)?.component;
      const component = campaign.components.find((item) => item.id === drawn?.id);
      if (drawn)
        for (const { value } of wordFieldsOf(component, drawn.fields))
          add("screen", value, version.id, clip.name);
    }
    for (const cue of version.captions ?? []) add("captions", cue.text, version.id);
  }
  return [...found.values()].map((entry) => ({
    ...entry,
    versionIds: [...entry.versionIds],
    shots: [...entry.shots],
  }));
};

export interface RevisionLayout {
  readonly key: string;
  readonly shot: StudioShot;
  readonly node: StudioNode;
  readonly format: StudioFormat;
  /** What it was drawn as before, or null while it still has to be drawn. */
  readonly take: { readonly id: string; readonly assetId: string } | null;
}

const layoutKey = (
  shot: StudioShot,
  node: StudioNode,
  format: StudioFormat,
  component: StudioComponent | undefined,
  backdrop: string | null,
) =>
  JSON.stringify([
    node.id,
    node.componentId,
    component?.version ?? null,
    Object.entries(fieldsOf(component, node.fields)).toSorted(([a], [b]) => (a < b ? -1 : 1)),
    [format.width, format.height, format.fps],
    shot.sourceInFrame,
    shot.durationFrames,
    backdrop,
  ]);

const backdropOf = (shot: StudioShot, node: StudioNode, library: StudioLibrary) => {
  if (node.startFrame === null) return null;
  const input = resolveInput(shot, node.startFrame, library);
  return input.ok ? input.assetId : null;
};

const normal = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const mentions = (text: string, phrase: string) => {
  const wanted = normal(phrase);
  return wanted.length > 2 && ` ${normal(text)} `.includes(` ${wanted} `);
};

const textsIn = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(textsIn)
      : [];

/** What was asked for when a sound or clip was made here, or null when it came from outside. */
const scriptOf = (assetId: string, c: StudioCampaignView): string | null => {
  const call = c.toolCalls?.find((item) => item.assetIds.includes(assetId));
  if (call) return textsIn(call.args).join("\n");
  return c.takes.find((take) => take.assetIds.includes(assetId))?.snapshot?.prompt ?? null;
};

type Check = StudioRevisionPlan["checks"][number];

export interface RevisedVideo {
  readonly base: StudioVersion;
  readonly draft: StudioDraft;
  readonly market: string | undefined;
  readonly name: string;
}

export interface Revision {
  readonly plan: StudioRevisionPlan;
  readonly videos: ReadonlyArray<RevisedVideo>;
  readonly layouts: ReadonlyArray<RevisionLayout>;
}

const nameOf = (base: StudioVersion, format: StudioFormat, request: RevisionRequest) => {
  if (request.replace) return base.name;
  const added = [
    request.market?.trim(),
    request.size ? `${format.width}×${format.height}` : undefined,
  ].filter((part) => part !== undefined && part !== "");
  const parts = base.name.split(" · ").filter((part) => part !== base.market);
  return [...parts, ...added].join(" · ");
};

/**
 * What a change does to each chosen video: the edits run on that video's own saved timeline, never
 * on the board. Graphics are drawn once per layout and everything else keeps the file it had, so
 * no model can run and nothing outside the chosen videos can move.
 */
export const planRevision = (
  c: StudioCampaignView,
  drafts: ReadonlyMap<string, StudioDraft>,
  request: RevisionRequest,
): Revision => {
  const problems: Array<{ versionId: string; message: string }> = [];
  const videos: Array<RevisedVideo> = [];
  const planned: Array<StudioRevisionPlan["videos"][number]> = [];
  const unchanged: Array<string> = [];
  const layouts = new Map<string, RevisionLayout>();
  const checks = new Map<string, { place: Check["place"]; names: Set<string>; text: string }>();
  const check = (place: Check["place"], name: string, text: string) => {
    const key = place + "\n" + text;
    const entry = checks.get(key) ?? { place, names: new Set<string>(), text };
    entry.names.add(name);
    checks.set(key, entry);
  };
  const words = request.words.filter(({ from, to }) => from !== to);

  for (const versionId of new Set(request.versionIds)) {
    const base = c.versions.find((version) => version.id === versionId);
    if (base === undefined) {
      problems.push({ versionId, message: "This video is no longer here." });
      continue;
    }
    const master = c.assets.find((asset) => asset.id === base.masterAssetId);
    const before =
      base.masterAssetId === null
        ? drafts.get(base.id)
        : master &&
          flatDraft(
            c.draft,
            master,
            base.clips.length === 1 && base.clips[0]?.assetId === master.id
              ? base.clips[0].shotId
              : `${base.id}-file`,
          );
    if (before === undefined) {
      problems.push({ versionId, message: `${base.name} has no saved timeline.` });
      continue;
    }
    if (isFlat(base) && words.length > 0 && request.ending === undefined) {
      problems.push({
        versionId,
        message: `The words in ${base.name} are part of its file. Ask for the project it was made in, or cover its ending.`,
      });
      continue;
    }
    if (!isFlat(base) && request.ending !== undefined) {
      problems.push({
        versionId,
        message: `${base.name} was made here. Change its words instead.`,
      });
      continue;
    }

    const edits: Array<StudioEdit> = [];
    for (const shot of before.shots)
      for (const node of shot.nodes) {
        if (node.kind !== "graphic") continue;
        const component = c.components.find((item) => item.id === node.componentId);
        const fields = Object.fromEntries(
          wordFieldsOf(component, node.fields).flatMap(({ id, value }) => {
            const word = words.find((item) => item.place === "screen" && item.from === value);
            return word ? [[id, word.to]] : [];
          }),
        );
        if (Object.keys(fields).length > 0)
          edits.push({ type: "node.update", shotId: shot.id, nodeId: node.id, patch: { fields } });
      }
    const captions = before.captions.flatMap((cue) => {
      const word = words.find((item) => item.place === "captions" && item.from === cue.text);
      // A caption with nothing to say comes off the screen.
      return word === undefined ? [cue] : word.to.trim() === "" ? [] : [{ ...cue, text: word.to }];
    });
    if (
      words.some(
        (word) =>
          word.place === "captions" && before.captions.some((cue) => cue.text === word.from),
      )
    )
      edits.push({ type: "campaign.update", patch: { captions } });
    if (request.size)
      edits.push({
        type: "campaign.update",
        patch: { format: { ...before.format, ...request.size } },
      });
    const edited = applyEdits(before, edits, c);
    if (!edited.ok) {
      problems.push({ versionId, message: `${base.name}: ${edited.message}` });
      continue;
    }
    let draft: StudioDraft = { ...edited.draft, parentVersionId: base.id };
    const { ending } = request;
    const [whole] = draft.shots;
    if (ending !== undefined && whole !== undefined && master !== undefined) {
      const frames = Math.round(ending.seconds * draft.format.fps);
      if (frames < 1 || frames >= whole.durationFrames) {
        problems.push({ versionId, message: `${base.name} is shorter than the ending.` });
        continue;
      }
      const id = `${whole.id}-ending`;
      const card: StudioNode = {
        ...makeNode(`${id}-card`, "graphic", "Ending"),
        componentId: ending.componentId,
        fields: ending.fields,
        // Drawn over the file itself, so its own sound carries on underneath.
        startFrame: { type: "asset", assetId: master.id },
      };
      const from = whole.durationFrames - frames;
      draft = {
        ...draft,
        shots: [
          { ...whole, durationFrames: from },
          {
            ...makeShot(id, "Ending", frames),
            nodes: [card],
            outputNodeId: card.id,
            sourceInFrame: from,
          },
        ],
      };
    }

    let broken: string | null = null;
    const drawn: Array<RevisionLayout> = [];
    const placeholders: Array<StudioTake> = [];
    const shots = draft.shots.map((shot) => {
      const node = shot.nodes.find((item) => item.id === shot.outputNodeId);
      if (node?.kind !== "graphic") return shot;
      const component = c.components.find((item) => item.id === node.componentId);
      const { format } = draft;
      const backdrop = backdropOf(shot, node, c);
      const key = layoutKey(shot, node, format, component, backdrop);
      const oldShot = before.shots.find((item) => item.id === shot.id);
      const oldNode = oldShot?.nodes.find((item) => item.id === node.id);
      const oldTake = c.takes.find((take) => take.id === oldNode?.selected?.takeId);
      if (
        oldShot &&
        oldNode &&
        oldTake &&
        key ===
          layoutKey(oldShot, oldNode, before.format, component, backdropOf(oldShot, oldNode, c))
      )
        return shot;
      if (component === undefined || component.error !== null) {
        broken = component?.error ?? `The template behind ${shot.name} is not installed.`;
        return shot;
      }
      if (oldTake?.component && oldTake.component.version !== component.version)
        check("template", shot.name, component.name);
      const existing = c.takes.findLast((take) => {
        const asset = c.assets.find((item) => item.id === take.assetIds[0]);
        return (
          take.component?.id === component.id &&
          take.component.version === component.version &&
          asset !== undefined &&
          (asset.sourceAssetIds?.[0] ?? null) === backdrop &&
          asset.durationSeconds !== null &&
          Math.abs(asset.durationSeconds * format.fps - shot.sourceInFrame - shot.durationFrames) <=
            1 &&
          layoutKey(
            shot,
            { ...node, fields: take.component.fields },
            { width: asset.width ?? 0, height: asset.height ?? 0, fps: format.fps },
            component,
            backdrop,
          ) === key
        );
      });
      const assetId = existing?.assetIds[0];
      const take = existing && assetId !== undefined ? { id: existing.id, assetId } : null;
      drawn.push({ key, shot, node, format, take });
      const selected = take
        ? { takeId: take.id, assetId: take.assetId }
        : { takeId: `new:${key}`, assetId: `new:${key}` };
      if (take === null)
        placeholders.push({
          id: selected.takeId,
          campaignId: c.id,
          shotId: shot.id,
          nodeId: node.id,
          runId: null,
          assetIds: [selected.assetId],
          snapshot: null,
          component: {
            id: component.id,
            version: component.version,
            fields: fieldsOf(component, node.fields),
          },
          approval: "none",
          simulated: false,
          createdAt: base.createdAt,
        });
      return {
        ...shot,
        nodes: shot.nodes.map((item) => (item === node ? { ...item, selected } : item)),
      };
    });
    if (broken !== null) {
      problems.push({ versionId, message: `${base.name}: ${broken as string}` });
      continue;
    }
    draft = { ...draft, shots };
    const clips = clipsOf(draft, c);
    const changes = versionChanges(
      base,
      {
        clips,
        format: draft.format,
        captions: draft.captions,
        audioAssetId: draft.audioAssetId,
        masterAssetId: null,
      },
      [...c.takes, ...placeholders],
    );
    // An untouched import would only be the same movie encoded again.
    const covered = isFlat(base) && request.ending === undefined && request.size === undefined;
    if (changes.length === 0 || covered) {
      unchanged.push(base.id);
      continue;
    }
    for (const layout of drawn) layouts.set(layout.key, layout);

    const fileId = fileIdOf(base);
    const sha256 = c.assets.find((asset) => asset.id === fileId)?.sha256;
    planned.push({
      versionId,
      changes,
      live: c.releases.some((r) => r.versionId === base.id && r.status === "live"),
      clientApproved: versionSignOff(c, sha256).status === "approved",
    });
    videos.push({
      base,
      draft,
      market: request.market?.trim() || base.market,
      name: nameOf(base, draft.format, request),
    });

    const gone = words.map((word) => word.from);
    for (const phrase of gone) {
      for (const [index, shot] of draft.shots.entries()) {
        const clip = clips[index];
        const node = shot.nodes.find((item) => item.id === shot.outputNodeId);
        const component = c.components.find((item) => item.id === node?.componentId);
        if (node?.kind === "graphic") {
          if (wordFieldsOf(component, node.fields).some(({ value }) => mentions(value, phrase)))
            check("screen", shot.name, phrase);
        } else if (clip?.assetId) {
          const asset = c.assets.find((item) => item.id === clip.assetId);
          const script = scriptOf(clip.assetId, c);
          if (script !== null && mentions(script, phrase)) check("footage", shot.name, phrase);
          else if (script === null && asset?.hasAudio) check("unheard", shot.name, phrase);
        }
        if (clip?.voiceAssetId) {
          const script = scriptOf(clip.voiceAssetId, c);
          if (script === null) check("unheard", shot.name, phrase);
          else if (mentions(script, phrase)) check("speech", shot.name, phrase);
        }
      }
      const track = c.assets.find((asset) => asset.id === draft.audioAssetId);
      if (track) {
        const script = scriptOf(track.id, c);
        if (script === null) check("unheard", track.name, phrase);
        else if (mentions(script, phrase)) check("speech", track.name, phrase);
      }
      for (const cue of draft.captions)
        if (mentions(cue.text, phrase)) check("captions", cue.text, phrase);
      const posts = [
        ...c.releases.filter((r) => r.versionId === base.id && r.status === "draft"),
        ...(c.clientReviews ?? []).flatMap((review) =>
          review.items.filter((item) => item.versionId === base.id).slice(-1),
        ),
      ];
      if (posts.some((post) => mentions(post.caption, phrase))) check("post", base.name, phrase);
    }
  }

  const moved = new Set(request.replace ? planned.map(({ versionId }) => versionId) : []);
  const kept = c.versions.filter(
    (version) => !moved.has(version.id) && !isReplaced(version, c.versions),
  );
  return {
    videos,
    layouts: [...layouts.values()],
    plan: {
      videos: planned,
      unchanged,
      kept: kept.length,
      keptApprovals: kept.filter((version) => {
        const fileId = fileIdOf(version);
        const sha256 = c.assets.find((asset) => asset.id === fileId)?.sha256;
        return versionSignOff(c, sha256).status === "approved";
      }).length,
      layouts: [...layouts.values()].map(({ key, shot, format, take }) => ({
        key,
        name: shot.name,
        width: format.width,
        height: format.height,
        assetId: take?.assetId ?? null,
      })),
      checks: [...checks.values()].map((entry) => ({ ...entry, names: [...entry.names] })),
      problems,
    },
  };
};
