import type {
  StudioModel,
  StudioNode,
  StudioParams,
  StudioParamSpec,
  StudioParamValue,
  StudioPort,
} from "@t3tools/contracts";

export const paramLabel = (spec: StudioParamSpec, value: StudioParamValue): string => {
  if (spec.kind === "toggle") return value === true ? `${spec.label} on` : `${spec.label} off`;
  if (spec.kind === "number" && spec.id === "duration") return `${String(value)}s`;
  return (
    spec.choices.find((choice) => choice.value === value)?.label ??
    (spec.kind === "choice" ? String(value) : `${spec.label} ${String(value)}`)
  );
};

const accepts = (spec: StudioParamSpec, value: StudioParamValue): boolean => {
  if (spec.kind === "toggle") return typeof value === "boolean";
  if (spec.kind === "choice") return spec.choices.some((choice) => choice.value === value);
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    (spec.min === undefined || value >= spec.min) &&
    (spec.max === undefined || value <= spec.max)
  );
};

export const defaultParams = (model: StudioModel): StudioParams =>
  Object.fromEntries(model.params.map((spec) => [spec.id, spec.default]));

/** Null when every value fits; otherwise the first one that does not, in words. */
export const paramProblem = (model: StudioModel, params: StudioParams): string | null => {
  for (const [id, value] of Object.entries(params)) {
    const spec = model.params.find((candidate) => candidate.id === id);
    if (spec === undefined) return `${model.name} has no “${id}” setting.`;
    if (!accepts(spec, value)) {
      const allowed =
        spec.kind === "choice"
          ? spec.choices.map((choice) => choice.label).join(", ")
          : spec.kind === "toggle"
            ? "on or off"
            : `${spec.min ?? "any"} to ${spec.max ?? "any"}`;
      return `${model.name} cannot use ${spec.label.toLowerCase()} ${String(value)}. Choose ${allowed}.`;
    }
  }
  return null;
};

export interface ModelSwitchPlan {
  readonly params: StudioParams;
  /** What the person loses. Empty when everything they set carries over. */
  readonly conflicts: ReadonlyArray<{ readonly param: string | null; readonly text: string }>;
  readonly droppedPorts: ReadonlyArray<StudioPort>;
  readonly keepReferences: number;
}

export const portsOf = (
  kind: StudioNode["kind"],
  model: StudioModel | null,
): ReadonlyArray<StudioPort> => {
  if (kind === "reference") return ["source"];
  if (kind === "graphic") return ["startFrame"];
  if (kind === "image") return model === null || model.maxReferences > 0 ? ["references"] : [];
  if (model === null) return ["source", "startFrame", "endFrame", "references"];
  return [
    ...(model.sourceVideo ? (["source"] as const) : []),
    ...(model.startFrame ? (["startFrame"] as const) : []),
    ...(model.endFrame ? (["endFrame"] as const) : []),
    ...(model.maxReferences > 0 ? (["references"] as const) : []),
  ];
};

export const planModelSwitch = (node: StudioNode, model: StudioModel): ModelSwitchPlan => {
  const params: Record<string, StudioParamValue> = {};
  const conflicts: Array<{ param: string | null; text: string }> = [];
  for (const spec of model.params) {
    const current = node.params[spec.id];
    if (current === undefined) {
      params[spec.id] = spec.default;
    } else if (accepts(spec, current)) {
      params[spec.id] = current;
    } else {
      params[spec.id] = spec.default;
      conflicts.push({
        param: spec.id,
        text: `${spec.label} changes from ${String(current)} to ${paramLabel(spec, spec.default)}.`,
      });
    }
  }
  for (const [id, value] of Object.entries(node.params)) {
    // An option left off is nothing to lose.
    if (value !== false && !model.params.some((spec) => spec.id === id)) {
      conflicts.push({
        param: id,
        text: `${model.name} has no ${id} setting, so ${String(value)} is dropped.`,
      });
    }
  }
  const ports = portsOf(node.kind, model);
  const droppedPorts: Array<StudioPort> = [];
  if (node.kind === "video" && node.source !== null && !ports.includes("source")) {
    droppedPorts.push("source");
    conflicts.push({ param: null, text: `${model.name} does not follow a clip.` });
  }
  if (node.startFrame !== null && !ports.includes("startFrame")) {
    droppedPorts.push("startFrame");
    conflicts.push({ param: null, text: `${model.name} does not take a start frame.` });
  }
  if (node.endFrame !== null && !ports.includes("endFrame")) {
    droppedPorts.push("endFrame");
    conflicts.push({ param: null, text: `${model.name} does not take an end frame.` });
  }
  if (node.references.length > model.maxReferences) {
    conflicts.push({
      param: null,
      text:
        model.maxReferences === 0
          ? `${model.name} does not take reference images.`
          : `${model.name} takes ${model.maxReferences} reference image${model.maxReferences === 1 ? "" : "s"}, so ${node.references.length - model.maxReferences} will be removed.`,
    });
  }
  return { params, conflicts, droppedPorts, keepReferences: model.maxReferences };
};
