import type {
  StudioComponent,
  StudioDraft,
  StudioEdit,
  StudioError,
  StudioFormat,
  StudioInput,
  StudioModel,
  StudioNode,
  StudioNodeKind,
  StudioShot,
  StudioTake,
} from "@t3tools/contracts";

import { currentDirection, FIRST_DIRECTION, shotsOf, withCurrent } from "./directions.ts";
import { syncScript } from "./performance.ts";
import { assetFrames } from "./timeline.ts";
import { dependsOn, inputsOf, modelOf, type StudioLibrary } from "./graph.ts";
import { paramProblem, planModelSwitch, portsOf } from "./models.ts";
import { roundNode, withoutLostVersions } from "./rounds.ts";

export interface StudioEditContext extends StudioLibrary {
  readonly models: ReadonlyArray<StudioModel>;
  readonly components: ReadonlyArray<StudioComponent>;
  readonly takes: ReadonlyArray<StudioTake>;
}

type Refusal = {
  readonly ok: false;
  readonly code: StudioError["code"];
  readonly message: string;
};
export type StudioEditOutcome =
  | { readonly ok: true; readonly draft: StudioDraft; readonly label: string }
  | Refusal;

const refuse = (code: StudioError["code"], message: string): Refusal => ({
  ok: false,
  code,
  message,
});

const DEFAULT_FORMAT: StudioFormat = { width: 1080, height: 1920, fps: 30 };
const NODE_NAMES = {
  reference: "Reference",
  image: "Image",
  video: "Video",
  graphic: "Graphic",
} satisfies Record<StudioNodeKind, string>;

export const makeNode = (id: string, kind: StudioNodeKind, name?: string): StudioNode => ({
  id,
  kind,
  name: name ?? NODE_NAMES[kind],
  prompt: "",
  connectionId: null,
  modelId: null,
  params: {},
  source: null,
  references: [],
  startFrame: null,
  endFrame: null,
  componentId: null,
  fields: {},
  selected: null,
});

/** A new shot starts as a still that becomes the first frame of its video. */
export const makeShot = (id: string, name: string, durationFrames: number): StudioShot => {
  const image = makeNode(`${id}-image`, "image");
  const video = {
    ...makeNode(`${id}-video`, "video"),
    startFrame: { type: "follow" as const, nodeId: image.id },
  };
  return {
    id,
    name,
    description: "",
    nodes: [image, video],
    outputNodeId: video.id,
    sourceInFrame: 0,
    durationFrames,
    locked: false,
    approval: "none",
  };
};

export const UNCONFIGURED_REFERENCE_LIMIT = 14;

export const makeDraft = (name: string, brief: string): StudioDraft => ({
  name,
  objective: "",
  audience: "",
  primaryMetric: "purchases",
  brief,
  offer: "",
  landingUrl: "",
  format: DEFAULT_FORMAT,
  shots: [],
  audioAssetId: null,
  captions: [],
  parentVersionId: null,
  test: null,
});

const REMAKE = "video_edit";

const PORT_LABELS = {
  source: "clip to follow",
  references: "references",
  startFrame: "start frame",
  endFrame: "end frame",
} as const;

export const copyShot = (shot: StudioShot, id: string): StudioShot => {
  const ids = new Map(shot.nodes.map((node, index) => [node.id, `${id}-${index + 1}`]));
  const relink = (input: StudioInput): StudioInput =>
    input.type === "follow" ? { ...input, nodeId: ids.get(input.nodeId) ?? input.nodeId } : input;
  const relinkOne = (input: StudioInput | null) => (input === null ? null : relink(input));
  return {
    ...shot,
    id,
    name: `${shot.name} copy`,
    locked: false,
    approval: "none",
    outputNodeId: shot.outputNodeId === null ? null : (ids.get(shot.outputNodeId) ?? null),
    nodes: shot.nodes.map((node) => ({
      ...node,
      id: ids.get(node.id) ?? node.id,
      source: relinkOne(node.source),
      references: node.references.map(relink),
      startFrame: relinkOne(node.startFrame),
      endFrame: relinkOne(node.endFrame),
    })),
  };
};

const applyToNode = (
  shot: StudioShot,
  node: StudioNode,
  edit: Exclude<Extract<StudioEdit, { nodeId: string }>, { type: `round.${string}` }>,
  context: StudioEditContext,
): { readonly ok: true; readonly node: StudioNode; readonly label: string } | Refusal => {
  switch (edit.type) {
    case "node.update": {
      if (edit.patch.useChatImage) {
        if (node.kind !== "image")
          return refuse("invalid", "Only image steps support Chat image generation.");
        return {
          ok: true,
          node: { ...node, connectionId: null, modelId: null, params: {} },
          label: `Use Chat for ${shot.name}`,
        };
      }
      const params = { ...node.params, ...edit.patch.params };
      const model = modelOf(context.models, node);
      if (edit.patch.params !== undefined && model !== null) {
        const problem = paramProblem(model, params);
        if (problem !== null) return refuse("invalid", problem);
      }
      const component = context.components.find((candidate) => candidate.id === node.componentId);
      const unknown = Object.keys(edit.patch.fields ?? {}).find(
        (id) => component !== undefined && !component.fields.some((field) => field.id === id),
      );
      if (unknown !== undefined) {
        return refuse("invalid", `${component?.name ?? "The graphic"} has no “${unknown}” field.`);
      }
      const changed =
        edit.patch.prompt !== undefined
          ? "prompt"
          : edit.patch.params !== undefined || edit.patch.fields !== undefined
            ? "settings"
            : "name";
      return {
        ok: true,
        node: {
          ...node,
          name: edit.patch.name?.trim() || node.name,
          prompt: edit.patch.prompt ?? node.prompt,
          params,
          fields: { ...node.fields, ...edit.patch.fields },
        },
        label: `Change ${shot.name} ${node.name.toLowerCase()} ${changed}`,
      };
    }
    case "node.model": {
      if (node.kind !== "image" && node.kind !== "video") {
        return refuse("invalid", `${node.name} does not use a model.`);
      }
      const model = modelOf(context.models, edit);
      if (model === null) return refuse("not_found", "That model is not offered by this account.");
      if (model.task !== node.kind) {
        return refuse("invalid", `${model.name} makes ${model.task}s, not ${node.kind}s.`);
      }
      const plan = planModelSwitch(node, model);
      if (plan.conflicts.length > 0 && edit.acceptReset !== true) {
        return refuse("needs_confirmation", plan.conflicts.map(({ text }) => text).join(" "));
      }
      return {
        ok: true,
        node: {
          ...node,
          connectionId: model.connectionId,
          modelId: model.id,
          params: plan.params,
          references: node.references.slice(0, plan.keepReferences),
          source: plan.droppedPorts.includes("source") ? null : node.source,
          startFrame: plan.droppedPorts.includes("startFrame") ? null : node.startFrame,
          endFrame: plan.droppedPorts.includes("endFrame") ? null : node.endFrame,
        },
        label: `Use ${model.name} for ${shot.name}`,
      };
    }
    case "node.component": {
      if (node.kind !== "graphic") return refuse("invalid", "Only a graphic step uses a template.");
      const component = context.components.find((candidate) => candidate.id === edit.componentId);
      if (component === undefined) return refuse("not_found", "That template is not installed.");
      return {
        ok: true,
        node: {
          ...node,
          componentId: component.id,
          fields: Object.fromEntries(
            component.fields.map((field) => [field.id, node.fields[field.id] ?? field.default]),
          ),
        },
        label: `Use ${component.name} for ${shot.name}`,
      };
    }
    case "node.input": {
      const model = modelOf(context.models, node);
      if (edit.inputs.length > 0 && !portsOf(node.kind, model).includes(edit.port)) {
        return refuse(
          "invalid",
          `${model?.name ?? node.name} does not take a ${PORT_LABELS[edit.port]}.`,
        );
      }
      const limit =
        edit.port === "references" ? (model?.maxReferences ?? UNCONFIGURED_REFERENCE_LIMIT) : 1;
      if (edit.inputs.length > limit) {
        return refuse(
          "invalid",
          `${model?.name ?? node.name} takes at most ${limit} ${PORT_LABELS[edit.port]}.`,
        );
      }
      for (const input of edit.inputs) {
        if (input.type === "follow") {
          const source = shot.nodes.find((candidate) => candidate.id === input.nodeId);
          if (source === undefined) return refuse("not_found", "That step is not in this shot.");
          if (edit.port === "source") {
            return refuse("invalid", "Choose a file from the library here.");
          }
          if (dependsOn(shot, input.nodeId, node.id)) {
            return refuse("invalid", "That link would make the steps wait for each other.");
          }
          if (source.kind === "video" && node.kind !== "graphic") {
            return refuse("invalid", `${node.name} needs an image, and ${source.name} is a video.`);
          }
        } else if (input.type === "asset") {
          const asset = context.assets.find((candidate) => candidate.id === input.assetId);
          if (asset === undefined) return refuse("not_found", "That file is not in the library.");
          if (edit.port === "source" && node.kind === "video") {
            if (asset.kind !== "video") return refuse("invalid", `${asset.name} is not a video.`);
            continue;
          }
          // A file on the board can be a playable clip without being a generated take.
          // Model reference pictures and start/end frames remain image-only.
          const acceptsFootage =
            node.kind === "graphic" || (node.kind === "reference" && edit.port === "source");
          if (asset.kind !== "image" && !(acceptsFootage && asset.kind === "video")) {
            return refuse("invalid", `${asset.name} is not an image.`);
          }
        } else if (edit.port === "source" && node.kind === "video") {
          return refuse("invalid", "Choose a video to follow.");
        } else if (!context.characters.some((candidate) => candidate.id === input.characterId)) {
          return refuse("not_found", "That character is not in the library.");
        }
      }
      const first = edit.inputs[0] ?? null;
      const mode =
        node.kind === "video" ? model?.params.find(({ id }) => id === "mode") : undefined;
      // Some models only look at a clip in their editing mode, and refuse one in any other.
      const remakes = edit.port === "source" && mode?.choices.some((x) => x.value === REMAKE);
      const now = node.params.mode;
      const params =
        remakes && mode && (first !== null) !== (now === REMAKE)
          ? { ...node.params, mode: first === null ? mode.default : REMAKE }
          : node.params;
      return {
        ok: true,
        node:
          edit.port === "references"
            ? { ...node, references: edit.inputs }
            : { ...node, params, [edit.port]: first },
        label: `${first === null ? "Clear" : "Change"} ${shot.name} ${PORT_LABELS[edit.port]}`,
      };
    }
    case "node.select": {
      const take = context.takes.find((candidate) => candidate.id === edit.takeId);
      if (take === undefined || !take.assetIds.includes(edit.assetId)) {
        return refuse("not_found", "That take is no longer available.");
      }
      const asset = context.assets.find((candidate) => candidate.id === edit.assetId);
      if (asset !== undefined && node.kind === "image" && asset.kind !== "image") {
        return refuse("invalid", `${asset.name} is not an image.`);
      }
      return {
        ok: true,
        node: { ...node, selected: { takeId: edit.takeId, assetId: edit.assetId } },
        label: `Select a ${shot.name} ${node.name.toLowerCase()} take`,
      };
    }
    case "node.add":
    case "node.remove":
      return refuse("invalid", "Unsupported change.");
  }
};

type DirectionEdit = Extract<StudioEdit, { type: `direction.${string}` }>;

const applyToDirections = (draft: StudioDraft, edit: DirectionEdit): StudioEditOutcome => {
  const parked = draft.directions ?? [];
  const found = parked.find((item) => item.id === edit.directionId);
  const current = currentDirection(draft);
  const isCurrent = current.id === edit.directionId;
  if (edit.type === "direction.add") {
    if (found || (isCurrent && draft.shots.length > 0))
      return refuse("invalid", "That direction already exists.");
    const known = shotsOf(draft);
    const taken = new Set(known.map((shot) => shot.id));
    const shots: Array<StudioShot> = [];
    for (const [index, item] of edit.shots.entries()) {
      if (taken.has(item.shotId)) return refuse("invalid", "That shot already exists.");
      taken.add(item.shotId);
      const source = item.copy ? known.find((shot) => shot.id === item.copy) : undefined;
      if (item.copy && !source) return refuse("not_found", "That shot is not on the board.");
      const length = item.durationFrames ?? source?.durationFrames ?? draft.format.fps * 3;
      if (length < 1) return refuse("invalid", "A shot lasts at least one frame.");
      const made = source
        ? copyShot(source, item.shotId)
        : makeShot(item.shotId, item.name ?? `Frame ${index + 1}`, length);
      shots.push({
        ...made,
        name: item.name ?? source?.name ?? made.name,
        durationFrames: length,
        ...(item.description === undefined ? {} : { description: item.description }),
        ...(item.line === undefined ? {} : { line: item.line }),
        nodes: made.nodes.map((node) =>
          item.prompt !== undefined && node.kind === "image"
            ? { ...node, prompt: item.prompt }
            : node,
        ),
      });
    }
    const added = { id: edit.directionId, name: edit.name, angle: edit.angle ?? "", shots };
    return {
      ok: true,
      // The first direction of an empty board is the one videos come from.
      draft:
        draft.shots.length === 0
          ? withCurrent(draft, added)
          : { ...draft, directions: [...parked, added] },
      label: `Add ${edit.name}`,
    };
  }
  if (!found && !isCurrent) return refuse("not_found", "That direction is no longer here.");
  if (edit.type === "direction.update") {
    const { shots: _, ...about } = current;
    return {
      ok: true,
      draft: isCurrent
        ? { ...draft, direction: { ...about, ...edit.patch } }
        : {
            ...draft,
            directions: parked.map((item) => (item === found ? { ...item, ...edit.patch } : item)),
          },
      label: `Change ${edit.patch.name ?? found?.name ?? current.name}`,
    };
  }
  if (edit.type === "direction.use" && found && draft.test)
    return refuse("locked", "End the active test before switching directions.");
  if (edit.type === "direction.use")
    return {
      ok: true,
      draft: found ? withCurrent(draft, found) : draft,
      label: `Use ${found?.name ?? current.name}`,
    };
  if ((found ?? current).shots.some((shot) => shot.locked))
    return refuse("locked", "A shot in this direction is locked for a test. Unlock it first.");
  const [next] = parked;
  return {
    ok: true,
    draft: found
      ? { ...draft, directions: parked.filter((item) => item !== found) }
      : next
        ? withCurrent({ ...draft, shots: [] }, next)
        : { ...draft, shots: [] },
    label: `Remove ${found?.name ?? current.name}`,
  };
};

/** The parked direction an edit belongs to, or null for the one videos are made from. */
const homeOf = (draft: StudioDraft, edit: Exclude<StudioEdit, DirectionEdit>) => {
  if (!draft.directions?.length) return null;
  if (edit.type === "shot.add")
    return draft.directions.find((item) => item.id === edit.directionId) ?? null;
  const shotId =
    edit.type === "round.judge" || edit.type === "round.remove"
      ? draft.rounds?.find((round) => round.id === edit.roundId)?.shotId
      : "shotId" in edit
        ? edit.shotId
        : undefined;
  return draft.directions.find((item) => item.shots.some((shot) => shot.id === shotId)) ?? null;
};

const applyOne = (
  draft: StudioDraft,
  edit: StudioEdit,
  context: StudioEditContext,
): StudioEditOutcome => {
  if (
    edit.type === "direction.add" ||
    edit.type === "direction.update" ||
    edit.type === "direction.use" ||
    edit.type === "direction.remove"
  )
    return applyToDirections(draft, edit);
  if (edit.type === "shot.add" || edit.type === "shot.duplicate") {
    const id = edit.type === "shot.add" ? edit.shotId : edit.newShotId;
    if (shotsOf(draft).some((shot) => shot.id === id))
      return refuse("invalid", "That shot already exists.");
    const { directionId } = edit;
    if (
      directionId !== undefined &&
      directionId !== (draft.direction?.id ?? FIRST_DIRECTION) &&
      !draft.directions?.some((item) => item.id === directionId)
    )
      return refuse("not_found", "That direction is no longer here.");
    if (edit.type === "shot.duplicate" && directionId !== undefined) {
      const source = shotsOf(draft).find((shot) => shot.id === edit.shotId);
      if (!source) return refuse("not_found", "That shot is not on the board.");
      const copy = { ...copyShot(source, edit.newShotId), name: source.name };
      const place = (shots: ReadonlyArray<StudioShot>) =>
        shots.toSpliced(Math.max(0, Math.min(edit.index ?? shots.length, shots.length)), 0, copy);
      const parked = draft.directions?.some((item) => item.id === directionId);
      return {
        ok: true,
        draft: parked
          ? {
              ...draft,
              directions: (draft.directions ?? []).map((item) =>
                item.id === directionId ? { ...item, shots: place(item.shots) } : item,
              ),
            }
          : { ...draft, shots: place(draft.shots) },
        label: `Copy ${source.name}`,
      };
    }
  }
  const home = homeOf(draft, edit);
  if (home === null) return applyToShots(draft, edit, context);
  const outcome = applyToShots({ ...draft, shots: home.shots }, edit, context);
  if (!outcome.ok) return outcome;
  const { shots } = outcome.draft;
  return {
    ...outcome,
    draft: {
      ...outcome.draft,
      shots: draft.shots,
      directions: (draft.directions ?? []).map((item) =>
        item === home ? { ...item, shots } : item,
      ),
    },
  };
};

const applyToShots = (
  draft: StudioDraft,
  edit: Exclude<StudioEdit, DirectionEdit>,
  context: StudioEditContext,
): StudioEditOutcome => {
  if (edit.type === "campaign.update") {
    const { format } = edit.patch;
    if (format !== undefined && (format.width < 16 || format.height < 16 || format.fps < 1)) {
      return refuse("invalid", "The frame size or rate is too small.");
    }
    return { ok: true, draft: { ...draft, ...edit.patch }, label: "Change campaign details" };
  }
  if (edit.type === "shot.add") {
    const shot = makeShot(edit.shotId, edit.name, edit.durationFrames ?? draft.format.fps * 3);
    const index = Math.max(0, Math.min(edit.index ?? draft.shots.length, draft.shots.length));
    return {
      ok: true,
      draft: { ...draft, shots: draft.shots.toSpliced(index, 0, shot) },
      label: `Add ${edit.name}`,
    };
  }
  if (edit.type === "round.judge" || edit.type === "round.remove") {
    const round = draft.rounds?.find((item) => item.id === edit.roundId);
    if (!round) return refuse("not_found", "That round is no longer here.");
    if (edit.type === "round.judge") {
      if (!round.versions.some((version) => version.nodeId === edit.nodeId))
        return refuse("not_found", "That version is not in this round.");
      const judged = {
        ...round,
        versions: round.versions.map((version) =>
          version.nodeId === edit.nodeId ? { ...version, verdict: edit.verdict } : version,
        ),
      };
      return {
        ok: true,
        draft: { ...draft, rounds: draft.rounds?.map((r) => (r === round ? judged : r)) ?? [] },
        label:
          (edit.verdict === "keep" ? "Keep" : edit.verdict === "cut" ? "Cut" : "Reopen") +
          ` a version of ${round.name}`,
      };
    }
    const shot = draft.shots.find((item) => item.id === round.shotId);
    if (shot?.locked)
      return refuse("locked", `${shot.name} is locked for this test. Unlock it to change it.`);
    const made = new Set(round.versions.map((version) => version.nodeId));
    // What the video plays, or another round was copied from, outlives the round that made it.
    const used = (id: string) =>
      shot?.outputNodeId === id || draft.rounds?.some((r) => r !== round && r.baseNodeId === id);
    return {
      ok: true,
      draft: {
        ...draft,
        rounds: draft.rounds?.filter((r) => r !== round) ?? [],
        shots: draft.shots.map((item) =>
          item === shot
            ? { ...item, nodes: item.nodes.filter((n) => !made.has(n.id) || used(n.id)) }
            : item,
        ),
      },
      label: `Remove ${round.name}`,
    };
  }
  const index = draft.shots.findIndex((shot) => shot.id === edit.shotId);
  const shot = draft.shots[index];
  if (shot === undefined) return refuse("not_found", "That shot is not in this draft.");
  const withShot = (next: StudioShot, label: string): StudioEditOutcome => ({
    ok: true,
    draft: { ...draft, shots: draft.shots.with(index, next) },
    label,
  });
  if (edit.type === "shot.lock") {
    return withShot(
      { ...shot, locked: edit.locked },
      `${edit.locked ? "Lock" : "Unlock"} ${shot.name}`,
    );
  }
  if (edit.type === "shot.duplicate") {
    const copy = copyShot(shot, edit.newShotId);
    return {
      ok: true,
      draft: { ...draft, shots: draft.shots.toSpliced(index + 1, 0, copy) },
      label: `Duplicate ${shot.name}`,
    };
  }
  if (shot.locked) {
    return refuse("locked", `${shot.name} is locked for this test. Unlock it to change it.`);
  }
  switch (edit.type) {
    case "shot.update": {
      const { durationFrames, sourceInFrame, outputNodeId } = edit.patch;
      if (durationFrames !== undefined && durationFrames < 1) {
        return refuse("invalid", "A shot lasts at least one frame.");
      }
      if (sourceInFrame !== undefined && sourceInFrame < 0) {
        return refuse("invalid", "The in point cannot be before the start of the take.");
      }
      if (outputNodeId != null && !shot.nodes.some((node) => node.id === outputNodeId)) {
        return refuse("not_found", "That step is not in this shot.");
      }
      const next = { ...shot, ...edit.patch };
      // Opening an imported clip as the shot's output uses its available footage.
      // Leave subsequent manual trims and explicit duration changes alone.
      if (outputNodeId && outputNodeId !== shot.outputNodeId && durationFrames === undefined) {
        const source = shot.nodes.find(
          (node) => node.id === outputNodeId && node.kind === "reference",
        )?.source;
        const file =
          source?.type === "asset"
            ? context.assets.find((asset) => asset.id === source.assetId)
            : undefined;
        if (file?.kind === "video") {
          const fps = draft.format.fps;
          const remaining = assetFrames(file, fps) - next.sourceInFrame;
          if (remaining < 1)
            return refuse("invalid", "Choose a clip with video after the in point.");
          next.durationFrames = Math.min(remaining, fps * 600);
        }
      }
      if (
        next.durationFrames !== shot.durationFrames ||
        next.sourceInFrame !== shot.sourceInFrame ||
        next.crop?.x !== shot.crop?.x ||
        next.crop?.y !== shot.crop?.y ||
        next.overlay !== shot.overlay ||
        next.voiceAssetId !== shot.voiceAssetId ||
        next.outputNodeId !== shot.outputNodeId
      )
        next.approval = "none";
      return withShot(next, `Change ${shot.name}`);
    }
    case "shot.move": {
      const target = Math.max(0, Math.min(edit.index, draft.shots.length - 1));
      return {
        ok: true,
        draft: { ...draft, shots: draft.shots.toSpliced(index, 1).toSpliced(target, 0, shot) },
        label: `Move ${shot.name}`,
      };
    }
    case "shot.remove":
      return {
        ok: true,
        draft: { ...draft, shots: draft.shots.toSpliced(index, 1) },
        label: `Remove ${shot.name}`,
      };
    case "node.add": {
      if (shot.nodes.some((node) => node.id === edit.nodeId)) {
        return refuse("invalid", "That step already exists.");
      }
      const node = makeNode(edit.nodeId, edit.kind, edit.name);
      return withShot(
        { ...shot, nodes: [...shot.nodes, node] },
        `Add ${node.name} to ${shot.name}`,
      );
    }
    case "round.add": {
      const base = shot.nodes.find((node) => node.id === edit.nodeId);
      if (base?.kind !== "image" && base?.kind !== "video")
        return refuse("invalid", "Choose an image or video step to make versions of.");
      const ids = edit.versions.map((version) => version.nodeId);
      if (new Set(ids).size !== ids.length || shot.nodes.some((node) => ids.includes(node.id)))
        return refuse("invalid", "Each version needs its own new step.");
      if (draft.rounds?.some((round) => round.id === edit.roundId))
        return refuse("invalid", "That round already exists.");
      const made: Array<StudioNode> = [];
      for (const [k, version] of edit.versions.entries()) {
        const model = version.model ? modelOf(context.models, version.model) : version.model;
        if (version.model && !model)
          return refuse("not_found", "That model is not offered by this account.");
        if (edit.variable === "model" && model === undefined)
          return refuse("invalid", "Say which model makes each version.");
        const stranger = version.swaps?.some(
          ({ to }) => !context.characters.some((candidate) => candidate.id === to),
        );
        if (stranger) return refuse("not_found", "That character is not in the library.");
        const next = roundNode(base, edit, k, model);
        if (typeof next === "string") return refuse("invalid", next);
        made.push(next);
      }
      return {
        ok: true,
        draft: {
          ...draft,
          shots: draft.shots.with(index, { ...shot, nodes: [...shot.nodes, ...made] }),
          rounds: [
            ...(draft.rounds ?? []),
            {
              id: edit.roundId,
              name: edit.name,
              shotId: shot.id,
              baseNodeId: base.id,
              variable: edit.variable,
              versions: edit.versions.map(({ nodeId, value }) => ({
                nodeId,
                value: value.trim(),
                verdict: "open" as const,
              })),
              ...(edit.seriesId ? { seriesId: edit.seriesId } : {}),
            },
          ],
        },
        label: `Add ${edit.name}`,
      };
    }
  }
  const nodeIndex = shot.nodes.findIndex((node) => node.id === edit.nodeId);
  const node = shot.nodes[nodeIndex];
  if (node === undefined) return refuse("not_found", "That step is not in this shot.");
  if (edit.type === "node.remove") {
    const drop = (input: StudioInput | null) =>
      input?.type === "follow" && input.nodeId === node.id ? null : input;
    return withShot(
      {
        ...shot,
        outputNodeId: shot.outputNodeId === node.id ? null : shot.outputNodeId,
        nodes: shot.nodes.toSpliced(nodeIndex, 1).map((other) =>
          inputsOf(other).some(({ input }) => input.type === "follow" && input.nodeId === node.id)
            ? {
                ...other,
                source: drop(other.source),
                references: other.references.filter((input) => drop(input) !== null),
                startFrame: drop(other.startFrame),
                endFrame: drop(other.endFrame),
              }
            : other,
        ),
      },
      `Remove ${node.name} from ${shot.name}`,
    );
  }
  const outcome = applyToNode(shot, node, edit, context);
  if (!outcome.ok) return outcome;
  // A new picture or setting has not been approved by anyone.
  const approval = edit.type === "node.select" ? "none" : shot.approval;
  return withShot(
    { ...shot, approval, nodes: shot.nodes.with(nodeIndex, outcome.node) },
    outcome.label,
  );
};

/** All or nothing: one refused edit leaves the draft as it was. */
export const applyEdits = (
  draft: StudioDraft,
  edits: ReadonlyArray<StudioEdit>,
  context: StudioEditContext,
): StudioEditOutcome => {
  let current = draft;
  let label = "No change";
  for (const edit of edits) {
    const outcome = applyOne(current, edit, context);
    if (!outcome.ok) return outcome;
    if (
      current.test &&
      outcome.draft.test &&
      (current.shots.length !== outcome.draft.shots.length ||
        current.shots.some(
          (shot, i) =>
            shot.id !== outcome.draft.shots[i]?.id ||
            (shot.locked && !outcome.draft.shots[i]?.locked),
        ))
    ) {
      return refuse(
        "locked",
        "End the active test before unlocking shots or changing the shot order.",
      );
    }
    current = outcome.draft;
    label = outcome.label;
  }
  return {
    ok: true,
    draft: withoutLostVersions(syncScript(draft, current)),
    label: edits.length > 1 ? `${label} and ${edits.length - 1} more` : label,
  };
};
