import type {
  StudioCampaignView,
  StudioDraft,
  StudioEdit,
  StudioInput,
  StudioModel,
  StudioNode,
  StudioReview,
  StudioRound,
  StudioShot,
} from "@t3tools/contracts";
import { shotsOf } from "./directions.ts";
import { emptyLook } from "./looks.ts";
import { paramProblem, planModelSwitch } from "./models.ts";
import { sceneOf } from "./performance.ts";

type NewRound = Extract<StudioEdit, { type: "round.add" }>;
type Campaign = Pick<StudioCampaignView, "draft" | "reviews" | "runs">;

export const versionLetter = (index: number) => String.fromCharCode(65 + index);

/** The base step with one thing changed, or why that change would alter something else too. */
export function roundNode(
  base: StudioNode,
  round: Pick<NewRound, "name" | "variable" | "versions">,
  index: number,
  model: StudioModel | null | undefined,
): StudioNode | string {
  const version = round.versions[index];
  const value = version?.value.trim() ?? "";
  if (!version || !value) return "Say what is different in each version.";
  const next = {
    ...base,
    id: version.nodeId,
    name: `${round.name} ${versionLetter(index)}`,
    selected: null,
  };
  const references = swapped(base, version.swaps ?? []);
  if (typeof references === "string") return references;
  const changed = { ...next, ...changeOf(base, round.variable, value), references };
  if (model === undefined) return changed;
  if (model === null)
    return base.kind === "image"
      ? { ...changed, connectionId: null, modelId: null, params: {} }
      : "Only images can be made without a connected account.";
  if (model.task !== base.kind) return `${model.name} makes ${model.task}s, not ${base.kind}s.`;
  const plan = planModelSwitch(base, model);
  // A version that starts from other pictures is a different idea, not the same one on another model.
  if (plan.droppedPorts.length > 0 || references.length > plan.keepReferences)
    return `${model.name} cannot use the same pictures as ${base.name}.`;
  const params = { ...plan.params, ...version.model?.params };
  const problem = paramProblem(model, params);
  if (problem !== null) return problem;
  return { ...changed, connectionId: model.connectionId, modelId: model.id, params };
}

/** The same pictures with someone else in them, or why the step cannot show anyone else. */
function swapped(
  base: StudioNode,
  swaps: NonNullable<NewRound["versions"][number]["swaps"]>,
): StudioNode["references"] | string {
  if (swaps.length === 0) return base.references;
  if (base.startFrame) return `${base.name} starts from a picture, so who is in it cannot change.`;
  const references = [...base.references];
  for (const { from, to } of swaps) {
    const place = references.findIndex(
      (ref) => ref.type === "character" && ref.characterId === from,
    );
    references[place === -1 ? references.length : place] = { type: "character", characterId: to };
  }
  return references;
}

function changeOf(base: StudioNode, variable: StudioRound["variable"], value: string) {
  if (variable === "model") return {};
  if (variable === "line" && sceneOf(base)) return { fields: { ...base.fields, line: value } };
  if (variable === "line") return { prompt: withLine(base.prompt, value) };
  return { prompt: [base.prompt.trim(), value].filter(Boolean).join("\n\n") };
}

const ONLY = "They say only this line, in place of any other words quoted above.";
const SPOKEN = new RegExp(
  `^Spoken line, verbatim: “(.*)”$|^No spoken line\\.$|^${ONLY.replace(".", "\\.")}$`,
  "gmu",
);

/** A prompt apart from the line it has someone say. */
export function splitLine(prompt: string) {
  const line = [...prompt.matchAll(SPOKEN)].findLast((match) => match[1])?.[1] ?? "";
  return {
    line,
    prompt: prompt
      .replace(SPOKEN, "")
      .replace(/\n{3,}/gu, "\n\n")
      .trim(),
  };
}

/** The prompt with this line and no other: a model told two would say the wrong one. */
export function withLine(prompt: string, line: string) {
  const spoken = line.replace(/\s+/gu, " ").trim();
  const rest = splitLine(prompt).prompt;
  return [
    rest,
    spoken && `Spoken line, verbatim: “${spoken}”` + (/["“”]/u.test(rest) ? `\n${ONLY}` : ""),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Makes one step ask for exactly what another asked for, apart from its spoken line. */
export function recipeEdits(shotId: string, base: StudioNode, from: StudioNode): StudioEdit[] {
  const at = { shotId, nodeId: base.id };
  const given = (input: StudioInput | null) =>
    input && !(input.type === "follow" && input.nodeId === base.id) ? [input] : [];
  const port = (
    name: "source" | "startFrame" | "endFrame" | "references",
    inputs: StudioInput[],
  ) => ({
    type: "node.input" as const,
    ...at,
    port: name,
    inputs,
  });
  return [
    ...(from.connectionId && from.modelId
      ? [
          {
            type: "node.model" as const,
            ...at,
            connectionId: from.connectionId,
            modelId: from.modelId,
            acceptReset: true,
          },
        ]
      : base.kind === "image"
        ? [{ type: "node.update" as const, ...at, patch: { useChatImage: true as const } }]
        : []),
    ...(base.kind === "video" ? [port("source", given(from.source))] : []),
    port("startFrame", given(from.startFrame)),
    port("endFrame", given(from.endFrame)),
    port("references", from.references.flatMap(given)),
    {
      type: "node.update",
      ...at,
      patch: {
        prompt: splitLine(from.prompt).prompt,
        fields: { ...emptyLook(base), ...from.fields },
        ...(from.modelId ? { params: from.params } : {}),
      },
    },
  ];
}

/** Removing a step or a shot anywhere takes its versions with it. */
export function withoutLostVersions(draft: StudioDraft): StudioDraft {
  if (!draft.rounds?.length) return draft;
  const known = new Map(shotsOf(draft).map((s) => [s.id, new Set(s.nodes.map((n) => n.id))]));
  const lost = draft.rounds.some((r) =>
    r.versions.some((v) => known.get(r.shotId)?.has(v.nodeId) !== true),
  );
  if (!lost) return draft;
  return {
    ...draft,
    rounds: draft.rounds.flatMap((round) => {
      const versions = round.versions.filter((v) => known.get(round.shotId)?.has(v.nodeId));
      return versions.length ? [{ ...round, versions }] : [];
    }),
  };
}

const WORKING = new Set(["queued", "submitting", "running", "uncertain"]);

export interface RoundVersion {
  readonly node: StudioNode;
  readonly letter: string;
  readonly value: string;
  readonly verdict: StudioRound["versions"][number]["verdict"];
  readonly state: "ready" | "working" | "priced" | "waiting";
  readonly review: StudioReview | null;
}

/** Where each version stands, and what making the missing ones would cost. */
export function roundStatus(c: Campaign, round: StudioRound) {
  const shot = shotsOf(c.draft).find((s) => s.id === round.shotId);
  const versions = round.versions.flatMap(({ nodeId, value, verdict }, i): RoundVersion[] => {
    const node = shot?.nodes.find((n) => n.id === nodeId);
    if (!shot || !node) return [];
    const mine = (item: { shotId: string; nodeId: string }) =>
      item.shotId === shot.id && item.nodeId === nodeId;
    const working = c.runs.some((run) => mine(run) && WORKING.has(run.status));
    const review = c.reviews.findLast((r) => mine(r) && r.status === "open") ?? null;
    const state = node.selected
      ? "ready"
      : working
        ? "working"
        : review && review.blockers.length === 0
          ? "priced"
          : "waiting";
    return [{ node, letter: versionLetter(i), value, verdict, state, review }];
  });
  const missing = versions.filter((v) => v.verdict !== "cut" && v.state !== "ready");
  const priced = missing.filter((v) => v.state === "priced");
  const quotes = priced.flatMap((v) => (v.review ? [v.review] : []));
  const credits = quotes.reduce(
    (sum, { quote }) => (quote.type === "estimate" ? sum + quote.credits : sum),
    0,
  );
  return {
    shot: shot ?? null,
    versions,
    /** Still to be asked for. */
    toMake: missing.filter((v) => v.state !== "working"),
    priced: quotes,
    credits,
    unpriced: quotes.some(({ quote }) => quote.type === "unknown"),
    working: versions.filter((v) => v.state === "working").length,
    ready: versions.filter((v) => v.state === "ready").length,
    kept: versions.filter((v) => v.verdict === "keep"),
  };
}

export const ownSteps = (c: StudioCampaignView, shot: StudioShot) => {
  const made = new Set(
    (c.draft.rounds ?? []).flatMap((round) => round.versions.map((v) => v.nodeId)),
  );
  return shot.nodes.filter((n) => (n.kind === "image" || n.kind === "video") && !made.has(n.id));
};

/**
 * The ways a video can open: written steps of one kind in its first shot. The one the shot plays is
 * active, also when what plays is a version made from it.
 */
export function openingsOf(c: StudioCampaignView, shot: StudioShot) {
  const own = ownSteps(c, shot);
  const output = shot.nodes.find((n) => n.id === shot.outputNodeId);
  if (!output) return null;
  const from = c.draft.rounds?.find((r) => r.versions.some((v) => v.nodeId === output.id));
  const active = own.find((n) => n.id === (from?.baseNodeId ?? output.id));
  if (!active) return null;
  return { active, steps: own.filter((n) => n.kind === active.kind) };
}

/** Steps nobody named carry their kind, which says nothing about how a video opens. */
export const openingTitle = (step: StudioNode) => {
  const name = step.name.trim();
  return name === "Video" || name === "Image" ? "" : name;
};

/** Every opening a person might switch to by hand, without the ones still being compared. */
export const settledSteps = (
  draft: StudioDraft,
  shot: StudioShot,
  steps: ReadonlyArray<StudioNode>,
) => {
  const open = new Set(
    (draft.rounds ?? []).flatMap((round) =>
      round.shotId === shot.id
        ? round.versions.flatMap((v) => (v.verdict === "keep" ? [] : [v.nodeId]))
        : [],
    ),
  );
  return steps.filter((step) => !open.has(step.id) || step.id === shot.outputNodeId);
};

/** One idea to a line, however the list was pasted. */
export const readIdeas = (text: string) =>
  text
    .split(/\r?\n/u)
    .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/u, "").trim())
    .filter(Boolean);
