import type {
  StudioConnection,
  StudioDraft,
  StudioEdit,
  StudioModel,
  StudioNode,
  StudioShot,
  StudioTake,
  StudioViewState,
} from "@t3tools/contracts";

import { modelOf } from "./graph.ts";
import { planModelSwitch } from "./models.ts";

export type InstructionPlan =
  | {
      readonly type: "edits";
      readonly edits: ReadonlyArray<StudioEdit>;
      readonly shotId: string;
      readonly nodeId: string | null;
      readonly task: StudioViewState["task"] | null;
    }
  | { readonly type: "undo" | "redo" }
  /** Understood, but not possible as asked. */
  | { readonly type: "problem"; readonly message: string };

const FILLER =
  /\b(?:please|can|you|could|use|using|set|make|it|its|the|to|for|a|an|at|of|with|and|then|also|change|switch|put|give|me|now|step|clip|model|shot|take|video|image|still|images|stills|on|in|this|that|run|length|duration|long|be|should|is|start|frame|as|move|go|resolution|aspect|ratio|via|through|animate|select|pick|only|just)\b/giu;

const normal = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.]+/gu, " ")
    .trim();

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

const connected = (connections: ReadonlyArray<StudioConnection>, id: string) =>
  connections.some((connection) => connection.id === id && connection.status === "connected");

/**
 * Reads a short, exact instruction such as "Use Kling 3.0 at 10 seconds". Returns null unless every
 * word is accounted for, so anything open to interpretation goes to the agent instead.
 */
export const readInstruction = (
  text: string,
  context: {
    readonly draft: StudioDraft;
    readonly view: StudioViewState;
    readonly models: ReadonlyArray<StudioModel>;
    readonly connections: ReadonlyArray<StudioConnection>;
    readonly takes: ReadonlyArray<StudioTake>;
  },
): InstructionPlan | null => {
  const trimmed = text.trim().replace(/[.!]+$/u, "");
  if (/^undo(?: that| it| this)?$/iu.test(trimmed)) return { type: "undo" };
  if (/^redo(?: that| it| this)?$/iu.test(trimmed)) return { type: "redo" };

  const { draft, models } = context;
  let shot: StudioShot | undefined =
    draft.shots.find((candidate) => candidate.id === context.view.shotId) ?? draft.shots[0];
  let rest = ` ${normal(trimmed)} `;
  const strip = (pattern: RegExp) => {
    const match = rest.match(pattern);
    if (match !== null) rest = rest.replace(pattern, " ");
    return match;
  };
  const byNumber = strip(/ shot (\d{1,2})(?= )/u);
  const named =
    byNumber === null
      ? draft.shots.find(
          (candidate) => strip(new RegExp(` ${escape(normal(candidate.name))}(?= )`, "u")) !== null,
        )
      : draft.shots[Number(byNumber[1]) - 1];
  if (byNumber !== null && named === undefined) {
    return { type: "problem", message: `There is no shot ${byNumber[1]} in this draft.` };
  }
  shot = named ?? shot;
  if (shot === undefined) return null;
  const target = shot;

  const prompt = trimmed.match(
    /^(?:(?:change|set|update)\s+)?(?:the\s+)?(?:(image|still|video)\s+)?prompt(?:\s+to|:)\s*(.+)$/isu,
  );
  const wantsVideo = / (?:video|clip|motion|animate|animation)(?= )/u.test(rest);
  const wantsImage = / (?:image|still|images|stills|photo)(?= )/u.test(rest);
  const viewNode = target.nodes.find((node) => node.id === context.view.nodeId);
  const find = (kind: "image" | "video") =>
    viewNode?.kind === kind ? viewNode : target.nodes.findLast((node) => node.kind === kind);
  const fallback: StudioNode | undefined = wantsVideo
    ? find("video")
    : wantsImage
      ? find("image")
      : viewNode?.kind === "image" || viewNode?.kind === "video"
        ? viewNode
        : (find(context.view.task === "image" ? "image" : "video") ?? find("image"));
  if (prompt !== null) {
    const node =
      prompt[1] === undefined
        ? fallback
        : find(prompt[1].toLowerCase() === "video" ? "video" : "image");
    if (node === undefined) return null;
    return {
      type: "edits",
      edits: [
        {
          type: "node.update",
          shotId: target.id,
          nodeId: node.id,
          patch: { prompt: (prompt[2] ?? "").trim() },
        },
      ],
      shotId: target.id,
      nodeId: node.id,
      task: node.kind === "image" || node.kind === "video" ? node.kind : null,
    };
  }

  const edits: Array<StudioEdit> = [];
  let task: StudioViewState["task"] | null = null;
  let nodeId: string | null = null;

  const lock = strip(/ (lock|unlock)(?= )/u);
  if (lock !== null) {
    edits.push({ type: "shot.lock", shotId: target.id, locked: lock[1] === "lock" });
  }
  const trim = strip(
    / (?:trim|cut|shorten|extend)(?: \w+)?(?: \w+)? to (\d+(?:\.\d+)?) ?(?:s|sec|secs|seconds?)(?= )/u,
  );
  if (trim !== null) {
    edits.push({
      type: "shot.update",
      shotId: target.id,
      patch: { durationFrames: Math.max(1, Math.round(Number(trim[1]) * draft.format.fps)) },
    });
  }

  const letter = strip(
    / (?:(?:take|frame|still|option|image|animate|use|pick|select) )+([a-d])(?= )/u,
  );
  if (letter !== null) {
    const image = find("image");
    const take = context.takes
      .filter((candidate) => candidate.nodeId === image?.id)
      .toSorted((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .find((candidate) => candidate.assetIds.length > 0);
    const assetId = take?.assetIds["abcd".indexOf(letter[1] ?? "a")];
    if (image === undefined || take === undefined || assetId === undefined) {
      return {
        type: "problem",
        message: `${target.name} has no take ${letter[1]?.toUpperCase()}.`,
      };
    }
    edits.push({
      type: "node.select",
      shotId: target.id,
      nodeId: image.id,
      takeId: take.id,
      assetId,
    });
    const video = find("video");
    nodeId = image.id;
    if (wantsVideo && video !== undefined) {
      task = "video";
      nodeId = video.id;
      if (video.startFrame?.type !== "follow" || video.startFrame.nodeId !== image.id) {
        edits.push({
          type: "node.input",
          shotId: target.id,
          nodeId: video.id,
          port: "startFrame",
          inputs: [{ type: "follow", nodeId: image.id }],
        });
      }
    }
  }

  const provider = strip(/ (higgsfield|fuser)(?: mcp)?(?= )/u)?.[1];
  const offered = models
    .filter((model) => connected(context.connections, model.connectionId))
    .filter(
      (model) =>
        provider === undefined ||
        context.connections.some(
          (connection) => connection.id === model.connectionId && connection.provider === provider,
        ),
    )
    .toSorted((a, b) => b.name.length - a.name.length);
  let chosen = offered.find((model) => rest.includes(` ${normal(model.name)} `));
  if (chosen !== undefined) {
    const name = normal(chosen.name);
    rest = rest.replace(` ${name} `, " ");
    const current = find(chosen.task);
    // The same name can be offered by several accounts; staying with the current payer is the safe reading.
    chosen =
      offered.find(
        (model) => normal(model.name) === name && model.connectionId === current?.connectionId,
      ) ?? chosen;
  } else if (provider !== undefined && fallback !== undefined) {
    const current = modelOf(models, fallback);
    chosen = offered.find((model) => model.task === fallback.kind && model.name === current?.name);
    if (chosen === undefined) {
      return {
        type: "problem",
        message: `${provider === "fuser" ? "Fuser" : "Higgsfield"} does not offer ${current?.name ?? "that model"} here. Name the model you want.`,
      };
    }
  }

  const requested: Array<{ readonly ids: ReadonlyArray<string>; readonly value: string }> = [];
  const seconds = strip(/ (\d+(?:\.\d+)?) ?(?:s|sec|secs|seconds?)(?= )/u);
  if (seconds !== null) requested.push({ ids: ["duration"], value: seconds[1] ?? "" });
  const silent = strip(
    / (?:silent|muted?|no (?:audio|sound)|without (?:audio|sound)|(?:audio|sound) off)(?= )/u,
  );
  const audible = silent === null ? strip(/ (?:(?:audio|sound)(?: on)?)(?= )/u) : null;
  if (silent !== null) requested.push({ ids: ["audio"], value: "false" });
  if (audible !== null) requested.push({ ids: ["audio"], value: "true" });
  const ratio = trimmed.match(/\b(\d{1,2}:\d{1,2})\b/u);
  if (ratio !== null) {
    rest = rest.replace(` ${(ratio[1] ?? "").replace(":", " ")} `, " ");
    requested.push({ ids: ["aspect"], value: ratio[1] ?? "" });
  }
  const resolution = strip(/ ([124]k|\d{3,4}p)(?= )/u);
  if (resolution !== null) requested.push({ ids: ["resolution"], value: resolution[1] ?? "" });
  const count = strip(/ (\d) (?:versions|variations|images|options|stills|takes)(?= )/u);
  if (count !== null) requested.push({ ids: ["count"], value: count[1] ?? "" });

  if (rest.replace(FILLER, " ").trim() !== "") return null;
  if (edits.length === 0 && chosen === undefined && requested.length === 0) return null;

  const node =
    chosen !== undefined
      ? find(chosen.task)
      : requested.some(({ ids }) => ids.includes("duration") || ids.includes("audio"))
        ? find("video")
        : count !== null
          ? find("image")
          : fallback;
  if (chosen !== undefined || requested.length > 0) {
    if (node === undefined) {
      return { type: "problem", message: `${target.name} has no matching step.` };
    }
    const model = chosen ?? modelOf(models, node);
    if (model === null)
      return { type: "problem", message: `Choose a model for ${node.name} first.` };
    const params: Record<string, string | number | boolean> = {};
    for (const { ids, value } of requested) {
      const spec = model.params.find((candidate) => ids.includes(candidate.id));
      if (spec === undefined) {
        return { type: "problem", message: `${model.name} has no ${ids[0]} setting.` };
      }
      if (spec.kind === "toggle") params[spec.id] = value === "true";
      else if (spec.kind === "number") params[spec.id] = Number(value);
      else {
        const match = spec.choices.find(
          (choice) =>
            String(choice.value).toLowerCase() === value ||
            choice.label.toLowerCase() === value ||
            choice.label.toLowerCase() === `${value}s` ||
            choice.label.toLowerCase() === `${value} s`,
        );
        if (match === undefined) {
          return {
            type: "problem",
            message: `${model.name} offers ${spec.choices.map((choice) => choice.label).join(", ")} for ${spec.label.toLowerCase()}.`,
          };
        }
        params[spec.id] = match.value;
      }
    }
    if (
      chosen !== undefined &&
      (chosen.id !== node.modelId || chosen.connectionId !== node.connectionId)
    ) {
      const plan = planModelSwitch(node, chosen);
      // Settings named in the same sentence replace the ones that would be reset.
      const covered = plan.conflicts.every(({ param }) => param !== null && param in params);
      edits.push({
        type: "node.model",
        shotId: target.id,
        nodeId: node.id,
        connectionId: chosen.connectionId,
        modelId: chosen.id,
        ...(covered ? { acceptReset: true } : {}),
      });
    }
    if (Object.keys(params).length > 0) {
      edits.push({ type: "node.update", shotId: target.id, nodeId: node.id, patch: { params } });
    }
    nodeId = node.id;
    if (task === null && (node.kind === "image" || node.kind === "video")) task = node.kind;
  }
  if (edits.length === 0) {
    return { type: "problem", message: "It is already set that way." };
  }
  return { type: "edits", edits, shotId: target.id, nodeId, task };
};
