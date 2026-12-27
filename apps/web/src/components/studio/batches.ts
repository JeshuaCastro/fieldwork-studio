import {
  StudioParams,
  type StudioAsset,
  type StudioCampaignView,
  type StudioCharacter,
  type StudioConnection,
  type StudioEdit,
  type StudioModel,
  type StudioNode,
  type StudioRound,
  type StudioRun,
  type StudioShot,
  type StudioTake,
} from "@t3tools/contracts";
import { modelOf, withoutLegend } from "@t3tools/shared/studio/graph";
import { planModelSwitch } from "@t3tools/shared/studio/models";
import { planReview } from "@t3tools/shared/studio/review";
import {
  ownSteps,
  openingsOf,
  readIdeas,
  recipeEdits,
  roundNode,
  roundStatus,
  splitLine,
  type RoundVersion,
} from "@t3tools/shared/studio/rounds";
import { sceneOf } from "@t3tools/shared/studio/ugc";
import * as Schema from "effect/Schema";
import { useLocalStorage, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { randomUUID } from "../../lib/utils";

export const MOST = 48;
/** A product name, the same in every language. */
export const AGENT_IMAGES = "GPT Image";

export const by = <A>(items: ReadonlyArray<A>, key: (item: A) => string) => {
  const groups = new Map<string, A[]>();
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item]);
  return groups;
};

export type Making = "image" | "video";

/** What the composer holds besides the step it edits. It is this person's, not the project's. */
const BatchDraft = Schema.Struct({
  /** Models that make the same batch beside the step's own. */
  others: Schema.Array(
    Schema.Struct({ connectionId: Schema.String, modelId: Schema.String, params: StudioParams }),
  ),
  /** The agent's own images, beside a paid model. */
  agent: Schema.Boolean,
  lines: Schema.String,
  says: Schema.Literals(["line", "action"]),
  repeat: Schema.Int,
  /** People, products and places that each get their own copy of the batch. */
  also: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type BatchDraft = typeof BatchDraft.Type;
const EMPTY: BatchDraft = { others: [], agent: false, lines: "", says: "line", repeat: 1 };

const draftKey = (shotId: string, stepId: string) => `fieldwork:batch:${shotId}/${stepId}`;

export const writeBatchDraft = (shotId: string, stepId: string, patch: Partial<BatchDraft>) =>
  writeLocalStorageValue(
    draftKey(shotId, stepId),
    (now) => ({ ...now, ...patch }),
    EMPTY,
    BatchDraft,
  );

export function useBatchDraft(shotId: string, stepId: string) {
  const [draft, set] = useLocalStorage(draftKey(shotId, stepId), EMPTY, BatchDraft);
  return [draft, (patch: Partial<BatchDraft>) => set((now) => ({ ...now, ...patch }))] as const;
}

/** Steps someone writes in, without the versions made from them. */
export { ownSteps } from "@t3tools/shared/studio/rounds";

/** A mode change should come back to the chosen opening, including after a batch. */
export function stepForKind(c: StudioCampaignView, shot: StudioShot, kind: Making) {
  const active = openingsOf(c, shot)?.active;
  return active?.kind === kind ? active : ownSteps(c, shot).find((n) => n.kind === kind);
}

/** The step the composer edits: the one being looked at, or what a version of it came from. */
export const composerStep = (c: StudioCampaignView, shot: StudioShot) => {
  const own = ownSteps(c, shot);
  const { nodeId } = c.view;
  const from = c.draft.rounds?.find((r) => r.versions.some((v) => v.nodeId === nodeId));
  // Reopened shots can lack an explicit selection. Start at a planned still before its dependent clip.
  const start = own.find((n) => n.id === shot.outputNodeId)?.startFrame;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- Campaign client is the brand record with the sample flag.
  const { client: brand } = c;
  const missing =
    start?.type === "follow"
      ? own.find(
          (n) =>
            n.id === start.nodeId &&
            !n.selected &&
            (brand.demo || n.prompt.trim() || n.references.length),
        )
      : undefined;
  return (
    own.find((n) => n.id === nodeId) ??
    own.find((n) => n.id === from?.baseNodeId) ??
    missing ??
    own.find((n) => n.id === shot.outputNodeId) ??
    own.find((n) => n.kind === "video") ??
    own[0]
  );
};

export interface PickedModel {
  readonly key: string;
  /** Null is the agent's own image generation. */
  readonly model: StudioModel | null;
  readonly account: StudioConnection | null;
  readonly params: StudioParams;
  /** The step's own model, whose settings are saved with the project. */
  readonly own: boolean;
}

export const AGENT = "agent";
export const keyOf = (model: { connectionId: string | null; modelId: string | null }) =>
  `${model.connectionId}/${model.modelId}`;

/** Every model the next batch goes to, the step's own first. */
export function pickedModels(
  c: StudioCampaignView,
  step: StudioNode,
  draft: BatchDraft,
  agent: boolean,
): ReadonlyArray<PickedModel> {
  const accountOf = (id: string | null) => c.connections.find((a) => a.id === id) ?? null;
  const own = modelOf(c.models, step);
  const viaAgent: PickedModel = { key: AGENT, model: null, account: null, params: {}, own: !own };
  return [
    ...(own
      ? [
          {
            key: keyOf(step),
            model: own,
            account: accountOf(step.connectionId),
            params: step.params,
            own: true,
          },
        ]
      : step.kind === "image" && agent
        ? [viaAgent]
        : []),
    ...draft.others.flatMap((other) => {
      const model = modelOf(c.models, other);
      return model && model.task === step.kind && keyOf(other) !== keyOf(step)
        ? [
            {
              key: keyOf(other),
              model,
              account: accountOf(other.connectionId),
              params: other.params,
              own: false,
            },
          ]
        : [];
    }),
    ...(own && draft.agent && agent && step.kind === "image" ? [viaAgent] : []),
  ];
}

export const settingsFor = (step: StudioNode, model: StudioModel) =>
  planModelSwitch(step, model).params;

const SLOT = {
  character: "person",
  actor: "person",
  product: "product",
  location: "place",
} as const;
type Swaps = NonNullable<NewRound["versions"][number]["swaps"]>;

/** Every mix of whoever is on the step and whoever should be tried as well. */
export function mixesOf(
  characters: ReadonlyArray<StudioCharacter>,
  step: StudioNode,
  also: ReadonlyArray<string>,
): ReadonlyArray<Swaps> {
  const slotOf = (id: string) => {
    const kind = characters.find((item) => item.id === id)?.kind;
    return kind && SLOT[kind];
  };
  const cast = step.references.flatMap((ref) =>
    ref.type === "character" ? [ref.characterId] : [],
  );
  let mixes: Swaps[] = [[]];
  for (const slot of ["person", "product", "place"] as const) {
    const more = also.filter((id) => slotOf(id) === slot && !cast.includes(id));
    const from = cast.find((id) => slotOf(id) === slot);
    // With nobody in that place there is no "also", and nothing on the page would show one.
    if (more.length === 0 || from === undefined) continue;
    mixes = mixes.flatMap((mix) => [mix, ...more.map((to) => [...mix, { from, to }])]);
  }
  return mixes;
}

type NewRound = Extract<StudioEdit, { type: "round.add" }>;

/** One version for each model, repeat and line: a row for each model's repeat, a column for each line. */
export function batchOf(
  shot: StudioShot,
  step: StudioNode,
  picks: ReadonlyArray<PickedModel>,
  draft: BatchDraft,
  name: string,
  characters: ReadonlyArray<StudioCharacter>,
): NewRound {
  const mixes = mixesOf(characters, step, draft.also ?? []);
  const lines = readIdeas(draft.lines);
  const variable = lines.length === 0 ? "model" : step.kind === "image" ? "action" : draft.says;
  return {
    type: "round.add",
    roundId: randomUUID(),
    shotId: shot.id,
    nodeId: step.id,
    name,
    variable,
    versions: picks.flatMap(({ model, params }) =>
      Array.from({ length: draft.repeat }, () =>
        mixes.flatMap((swaps) =>
          (lines.length ? lines : [model?.name ?? AGENT_IMAGES]).map((value) => ({
            nodeId: randomUUID(),
            value,
            ...(swaps.length ? { swaps } : {}),
            model: model && { connectionId: model.connectionId, modelId: model.id, params },
          })),
        ),
      ).flat(),
    ),
  };
}

/** The first reason a model cannot make its part of the batch. */
export function problemOf(
  c: StudioCampaignView,
  shot: StudioShot,
  step: StudioNode,
  pick: PickedModel,
  round: NewRound,
  today: string,
): string | null {
  const seen = new Set<string>();
  for (const [index, { model, swaps = [] }] of round.versions.entries()) {
    if (pick.model === null ? model !== null : !model || keyOf(model) !== pick.key) continue;
    // Lines and repeats ask for the same pictures. Another person does not.
    const mix = swaps.map(({ to }) => to).join();
    if (seen.has(mix)) continue;
    seen.add(mix);
    const node = roundNode(step, round, index, pick.model);
    if (typeof node === "string") return node;
    if (pick.model === null) continue;
    const [blocker] = planReview({
      shot,
      node,
      library: c,
      takes: c.takes,
      models: c.models,
      connections: c.connections,
      today,
    }).blockers;
    if (blocker) return blocker;
  }
  return null;
}

/** What the same request cost last time, or the least this model charges. */
export function guessOf(c: StudioCampaignView, { model, params }: PickedModel) {
  if (!model) return { credits: 0, exact: true };
  const last = c.reviews.findLast(
    ({ snapshot, quote }) =>
      quote.type === "estimate" &&
      snapshot.modelId === model.id &&
      snapshot.connectionId === model.connectionId &&
      Object.entries(params).every(([id, value]) => snapshot.params[id] === value),
  )?.quote;
  return last?.type === "estimate"
    ? { credits: last.credits, exact: !last.guessed }
    : model.fromCredits === null
      ? null
      : { credits: model.fromCredits, exact: false };
}

export interface Tile {
  readonly key: string;
  readonly node: StudioNode;
  readonly asset: StudioAsset | null;
  readonly take: StudioTake | null;
  readonly run: StudioRun | null;
  readonly round: StudioRound | null;
  readonly version: RoundVersion | null;
  readonly modelName: string;
  readonly accountId: string | null;
  /** The line or action, or the prompt where only that tells it apart. */
  readonly text: string;
  /** Who or what this one was made with, where its batch mixes them. */
  readonly cast: string;
  readonly kept: boolean;
  readonly cut: boolean;
}

export interface Batch {
  readonly id: string;
  readonly round: StudioRound | null;
  readonly name: string;
  readonly at: string | null;
  readonly text: string;
  /** Lines across when several models or repeats said the same ones. */
  readonly columns: number | null;
  readonly tiles: ReadonlyArray<Tile>;
}

const madeBy = (c: StudioCampaignView, node: StudioNode, take: StudioTake | null) => {
  const asset = c.assets.find((a) => a.id === take?.assetIds[0]);
  return (
    take?.snapshot?.modelName ??
    (asset?.origin.type === "generated" ? asset.origin.detail : null) ??
    (take ? null : (modelOf(c.models, node)?.name ?? (node.kind === "image" ? AGENT_IMAGES : null)))
  );
};

/** Everything made for a shot, newest batch first. */
export function batchesOf(
  c: StudioCampaignView,
  shot: StudioShot,
  words: { loose: string; imported: string },
): ReadonlyArray<Batch> {
  const rounds = (c.draft.rounds ?? []).filter((r) => r.shotId === shot.id);
  const inRound = new Set(rounds.flatMap((r) => r.versions.map((v) => v.nodeId)));
  const mine = (item: { shotId: string; nodeId: string }, node: StudioNode) =>
    item.shotId === shot.id && item.nodeId === node.id;
  const made = rounds.map((round): Batch => {
    const { versions } = roundStatus(c, round);
    const castOf = (node: StudioNode) =>
      node.references
        .flatMap((ref) =>
          ref.type === "character"
            ? (c.characters.find((who) => who.id === ref.characterId)?.name ?? [])
            : [],
        )
        .join(" · ");
    const casts = new Set(versions.map(({ node }) => castOf(node)));
    const tiles = versions.map((version): Tile => {
      const { node } = version;
      const take = c.takes.find((t) => t.id === node.selected?.takeId) ?? null;
      return {
        key: node.id,
        node,
        asset: c.assets.find((a) => a.id === node.selected?.assetId) ?? null,
        take,
        run: c.runs.findLast((r) => mine(r, node)) ?? null,
        round,
        version,
        modelName: madeBy(c, node, take) ?? words.imported,
        accountId: take?.snapshot?.connectionId ?? node.connectionId,
        text: round.variable === "model" ? "" : version.value,
        cast: casts.size > 1 ? castOf(node) : "",
        kept: version.verdict === "keep",
        cut: version.verdict === "cut",
      };
    });
    // Lines across, or repeats across when there are no lines to tell apart.
    const maker = (t: Tile) => t.accountId + t.modelName;
    const lines = new Set(tiles.map((t) => t.text)).size;
    const across = lines > 1 ? lines : tiles.length / new Set(tiles.map(maker)).size;
    const grid =
      across > 1 &&
      across <= 6 &&
      tiles.length > across &&
      tiles.length % across === 0 &&
      tiles.every((t, i) =>
        lines > 1
          ? t.text === tiles[i % across]?.text
          : maker(t) === maker(tiles[i - (i % across)] ?? t),
      );
    const [first] = tiles;
    return {
      id: round.id,
      round,
      name: round.name,
      at:
        tiles
          .flatMap(({ take, run }) => take?.createdAt ?? run?.createdAt ?? [])
          .toSorted()
          .at(-1) ?? null,
      text: first ? splitLine(first.node.prompt).prompt : "",
      columns: grid ? across : null,
      tiles,
    };
  });
  const loose = c.takes
    .filter((take) => take.shotId === shot.id && !inRound.has(take.nodeId))
    .toReversed()
    .flatMap((take) => {
      const node = shot.nodes.find((n) => n.id === take.nodeId);
      return node
        ? take.assetIds.flatMap((assetId): Tile[] => {
            const asset = c.assets.find((a) => a.id === assetId);
            return asset
              ? [
                  {
                    key: take.id + "/" + assetId,
                    node,
                    asset,
                    take,
                    run: null,
                    round: null,
                    version: null,
                    modelName: madeBy(c, node, take) ?? words.imported,
                    accountId: take.snapshot?.connectionId ?? null,
                    text: "",
                    cast: "",
                    kept: node.selected?.assetId === assetId,
                    cut: take.approval === "rejected",
                  },
                ]
              : [];
          })
        : [];
    });
  // A run that has made nothing yet has no take to stand for it.
  const running = ownSteps(c, shot).flatMap((node): Tile[] => {
    const run = c.runs.findLast((r) => mine(r, node));
    return run && run.status !== "succeeded" && run.status !== "cancelled"
      ? [
          {
            key: run.id,
            node,
            asset: null,
            take: null,
            run,
            round: null,
            version: null,
            modelName: madeBy(c, node, null) ?? "",
            accountId: run.connectionId,
            text: "",
            cast: "",
            kept: false,
            cut: false,
          },
        ]
      : [];
  });
  const others = [...running, ...loose];
  return [
    ...made.toReversed(),
    ...(others.length
      ? [
          {
            id: "loose",
            round: null,
            name: words.loose,
            at: null,
            text: "",
            columns: null,
            tiles: others,
          },
        ]
      : []),
  ];
}

export const failed = ({ run, asset }: Tile) =>
  !asset && (run?.status === "failed" || run?.status === "uncertain");

/** Loads what made a tile into the composer, with its line back in the list of lines. */
export function changeFrom(
  c: StudioCampaignView,
  shot: StudioShot,
  tile: Tile,
): { step: StudioNode; edits: StudioEdit[]; draft: Partial<BatchDraft> } | null {
  const own = ownSteps(c, shot);
  const step =
    own.find((n) => n.id === (tile.round?.baseNodeId ?? tile.node.id)) ??
    own.find((n) => n.kind === tile.node.kind);
  if (!step) return null;
  const { snapshot } = tile.take ?? {};
  const scene = sceneOf(tile.node);
  // A version keeps what it was asked. A step someone writes in has moved on from its older takes.
  const from =
    snapshot && !scene && !tile.round && !snapshot.prompt.startsWith(tile.node.prompt)
      ? {
          ...tile.node,
          prompt: withoutLegend(snapshot.prompt),
          params: snapshot.params,
          connectionId: snapshot.connectionId,
          modelId: snapshot.modelId,
        }
      : tile.node;
  const action = tile.round?.variable === "action" ? tile.text : "";
  const prompt =
    action && from.prompt.endsWith(action)
      ? from.prompt.slice(0, -action.length).trim()
      : from.prompt;
  const line = scene?.line ?? splitLine(prompt).line;
  return {
    step,
    edits: recipeEdits(shot.id, step, { ...from, prompt }),
    draft: {
      others: [],
      agent: false,
      repeat: 1,
      says: action ? "action" : "line",
      lines: action || line,
    },
  };
}
