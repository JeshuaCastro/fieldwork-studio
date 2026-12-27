import { randomUUID } from "../../lib/utils";
import { useGT } from "gt-react";
import { useState } from "react";
import { Background, Handle, Position, ReactFlow, type Edge, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { StudioShot, StudioNode, StudioNodeKind } from "@t3tools/contracts";
import { makeNode } from "@t3tools/shared/studio/draft";
import { inputsOf, outputOf, modelOf } from "@t3tools/shared/studio/graph";
import { settledSteps } from "@t3tools/shared/studio/rounds";
import { portsOf } from "@t3tools/shared/studio/models";
import {
  FileImageIcon,
  Maximize2Icon,
  LockIcon,
  ImageIcon,
  StarIcon,
  Trash2Icon,
  TypeIcon,
  VideoIcon,
  type LucideIcon,
} from "lucide-react";
import { DraftInput } from "../ui/draft-input";
import { BrandLogo, makerOf } from "./BrandLogo";
import { GraphicEditor } from "./StepGraphic";
import { IconAction } from "./IconAction";
import { PortChip } from "./StepInputs";
import type { Session } from "./useStudio";
import {
  activeStep,
  type FocusShot,
  cardId,
  cardsOf,
  type ShotHead,
  type StepCard,
  type StudioFlow,
} from "./studioFlow";
import { Frame, shapeOf } from "./StudioMedia";

type Card = StepCard | ShotHead;
const nodeTypes = { step: Step, shot: ShotTitle };
const COLUMN = 370;
const ROW = 540;

/** The story runs across, and each shot runs down from what it is made from to what it makes. */
const arrange = (shots: ReadonlyArray<StudioShot>) => {
  const spots: Record<string, { x: number; y: number }> = {};
  let left = 0;
  for (const shot of shots) {
    const depths = new Map<string, number>();
    const depthOf = (step: StudioNode): number => {
      const known = depths.get(step.id);
      if (known !== undefined) return known;
      depths.set(step.id, 0);
      const above = inputsOf(step).flatMap(({ input }) => {
        const source =
          input.type === "follow" ? shot.nodes.find((n) => n.id === input.nodeId) : undefined;
        return source ? [depthOf(source) + 1] : [];
      });
      const depth = Math.max(0, ...above);
      depths.set(step.id, depth);
      return depth;
    };
    const filled: number[] = [];
    for (const step of shot.nodes) {
      const depth = depthOf(step);
      const column = filled[depth] ?? 0;
      filled[depth] = column + 1;
      spots[cardId(shot, step.id)] = { x: left + column * COLUMN, y: depth * ROW };
    }
    spots[shot.id] = { x: left, y: -110 };
    left += Math.max(1, ...filled) * COLUMN + 30;
  }
  return spots;
};

function ShotTitle({ data }: NodeProps<ShotHead>) {
  const gt = useGT();
  const { session, shot, index } = data;
  const update = (patch: { name: string } | { description: string }) =>
    void session.edit({ type: "shot.update", shotId: shot.id, patch });
  return (
    <div className="grid h-24 w-80 cursor-auto content-end px-1">
      <div className="text-lg font-medium">
        <DraftInput
          unstyled
          aria-label={gt`Name of shot ${{ number: index + 1 }}`}
          value={shot.name}
          disabled={shot.locked}
          onCommit={(next) => {
            const name = next.trim();
            if (name && name !== shot.name) update({ name });
          }}
        />
      </div>
      <DraftInput
        unstyled
        aria-label={gt`Line in ${{ name: shot.name }}`}
        placeholder={gt`What do they say?`}
        value={shot.description}
        disabled={shot.locked}
        onCommit={(next) => {
          if (next !== shot.description) update({ description: next });
        }}
      />
    </div>
  );
}

function Step({ data }: NodeProps<StepCard>) {
  const gt = useGT();
  const { step, shot, session } = data;
  const c = session.campaign;
  // oxlint-disable-next-line t3code/no-rpc-permission-bypass -- The campaign client is the brand record that owns the media.
  const { client: brand } = c;
  const output = outputOf(shot, step.id, c);
  const asset = output.ok ? c.assets.find((a) => a.id === output.assetId) : undefined;
  const ports = portsOf(step.kind, modelOf(c.models, step));
  const isOutput = step.id === shot.outputNodeId;
  const chosen =
    (c.view.shotId ?? c.draft.shots[0]?.id) === shot.id && activeStep(shot, session) === step;
  const latest = c.runs.findLast((r) => r.shotId === shot.id && r.nodeId === step.id);
  const fixed = session.busy || shot.locked;
  return (
    <div
      className={
        chosen
          ? "w-80 rounded-2xl border border-foreground/70 bg-card p-3 shadow-md ring-4 ring-foreground/5"
          : "w-80 rounded-2xl border bg-card p-3 shadow-sm"
      }
    >
      <div className="mb-3 flex items-center gap-0.5 border-b pb-2 text-sm">
        <BrandLogo
          brand={asset?.origin.type === "generated" ? makerOf(asset.origin.detail) : undefined}
          className="me-1.5"
        />
        <span className="min-w-0 flex-1 truncate font-medium">{step.name}</span>
        {shot.locked ? (
          <LockIcon className="size-3.5 text-muted-foreground" aria-label={gt`Locked`} />
        ) : null}
        <IconAction
          size="icon-xs"
          label={gt`Show clips from ${{ name: step.name }}`}
          onClick={() => data.focus(shot, step)}
        >
          <Maximize2Icon />
        </IconAction>
        <IconAction
          size="icon-xs"
          label={isOutput ? gt`In the video` : gt`Use in the video`}
          pressed={isOutput}
          disabled={fixed || isOutput}
          onClick={() =>
            void session.edit({
              type: "shot.update",
              shotId: shot.id,
              patch: { outputNodeId: step.id },
            })
          }
        >
          <StarIcon className={isOutput ? "fill-current" : undefined} />
        </IconAction>
        {chosen ? (
          <IconAction
            size="icon-xs"
            label={gt`Remove ${{ name: shot.name + " · " + step.name }}`}
            disabled={fixed}
            onClick={() =>
              void session.edit({ type: "node.remove", shotId: shot.id, nodeId: step.id })
            }
          >
            <Trash2Icon />
          </IconAction>
        ) : null}
      </div>
      <div
        className="mx-auto max-h-52 max-w-full cursor-auto overflow-hidden rounded-lg bg-muted"
        style={shapeOf(c, asset)}
      >
        <Frame
          environmentId={session.environmentId}
          asset={asset}
          thumbnail={!chosen}
          sample={brand.demo ? shot.nodes.indexOf(step) : undefined}
        />
      </div>
      {ports.map((port, i) => (
        <Handle
          key={port}
          type="target"
          position={Position.Top}
          id={port}
          isConnectable={!shot.locked && port !== "source"}
          style={{ left: (100 * (i + 1)) / (ports.length + 1) + "%" }}
        />
      ))}
      <Handle type="source" position={Position.Bottom} isConnectable={!shot.locked} />
      {chosen ? (
        <div className="mt-3 max-h-56 cursor-auto overflow-y-auto overscroll-contain text-sm">
          {step.kind === "reference" ? (
            <PortChip {...data} port="source" />
          ) : step.kind === "graphic" ? (
            <GraphicEditor key={step.id} {...data} />
          ) : (
            <p className="line-clamp-6 whitespace-pre-wrap" dir="auto">
              {step.prompt || gt`Nothing written yet`}
            </p>
          )}
        </div>
      ) : (
        <p className="mt-2 truncate text-xs text-muted-foreground">
          {latest && !["succeeded", "cancelled"].includes(latest.status)
            ? latest.status
            : (asset?.name ?? modelOf(c.models, step)?.name ?? gt`Select to edit`)}
        </p>
      )}
    </div>
  );
}

export default function StudioGraph({
  shot,
  focused,
  session,
  flow,
  onFlow,
  focus,
}: {
  focus: FocusShot;
  shot: StudioShot;
  /** Opens on the chosen shot instead of the whole story. */
  focused: boolean;
  session: Session;
  flow: StudioFlow | null;
  onFlow: (flow: StudioFlow) => void;
}) {
  const gt = useGT();
  const { campaign: c, run, edit } = session;
  const [drag, setDrag] = useState<Record<string, { x: number; y: number }>>({});
  const { shots } = c.draft;
  // Versions still being compared have their own grid. Here they would bury the steps they came from.
  const shown = shots.map((s) => ({ ...s, nodes: settledSteps(c.draft, s, s.nodes) }));
  const spots = arrange(shown);
  const nodes: Card[] = shots.flatMap((item, index): Card[] => [
    {
      id: item.id,
      type: "shot",
      data: { shot: item, session, index },
      position: spots[item.id] ?? { x: 0, y: 0 },
      draggable: false,
      connectable: false,
    },
    ...(shown[index]?.nodes ?? []).map((step): StepCard => {
      const id = cardId(item, step.id);
      return {
        id,
        type: "step",
        data: { step, shot: item, session, focus },
        position: drag[id] ?? c.view.positions[id] ?? spots[id] ?? { x: 0, y: 0 },
      };
    }),
  ]);
  const edges: Edge[] = shown.flatMap((item) =>
    item.nodes.flatMap((step) =>
      inputsOf(step).flatMap(({ port, input }, i) =>
        input.type === "follow"
          ? [
              {
                id: JSON.stringify([item.id, step.id, port, i]),
                source: cardId(item, input.nodeId),
                target: cardId(item, step.id),
                targetHandle: port,
                style: { stroke: "var(--muted-foreground)", strokeWidth: 1.5 },
              },
            ]
          : [],
      ),
    ),
  );
  const cardOf = (id: string | null) => {
    const card = nodes.find((node) => node.id === id);
    return card?.type === "step" ? card.data : undefined;
  };
  const kinds: ReadonlyArray<[StudioNodeKind, string, LucideIcon]> = [
    ["reference", gt`Add a reference`, FileImageIcon],
    ["image", gt`Add an image`, ImageIcon],
    ["video", gt`Add a video`, VideoIcon],
    ["graphic", gt`Add a graphic`, TypeIcon],
  ];
  return (
    <div className="relative min-h-0 flex-1">
      <div className="absolute top-1/2 left-3 z-10 grid -translate-y-1/2 gap-0.5 surface-glass rounded-xl border p-1 shadow-sm">
        {kinds.map(([kind, label, Icon]) => (
          <IconAction
            key={kind}
            label={label}
            size="icon"
            disabled={shot.locked || session.busy}
            onClick={() => {
              const nodeId = randomUUID();
              void edit({ type: "node.add", shotId: shot.id, kind, nodeId }).then((result) => {
                if (result) void run({ type: "view", campaignId: c.id, shotId: shot.id, nodeId });
              });
              const step = makeNode(nodeId, kind);
              const spot = arrange(
                shown.map((s) => (s.id === shot.id ? { ...s, nodes: [...s.nodes, step] } : s)),
              )[cardId(shot, nodeId)];
              if (spot)
                void flow?.setCenter(spot.x + 160, spot.y + 220, {
                  zoom: Math.max(0.6, flow.getZoom()),
                  duration: 200,
                });
            }}
          >
            <Icon />
          </IconAction>
        ))}
      </div>
      <ReactFlow<Card>
        proOptions={{ hideAttribution: true }}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        onInit={onFlow}
        fitView
        attributionPosition="bottom-left"
        fitViewOptions={{
          padding: { left: "84px", right: "32px", top: "16px", bottom: "32px" },
          maxZoom: 1,
          ...(focused ? { nodes: cardsOf(shot) } : {}),
        }}
        noDragClassName="cursor-auto"
        noWheelClassName="overscroll-contain"
        minZoom={0.1}
        maxZoom={2}
        deleteKeyCode={null}
        onNodesChange={(changes) => {
          const moved = changes.getByType("position");
          if (moved.length)
            setDrag((prev) => ({
              ...prev,
              ...Object.fromEntries(moved.flatMap((m) => (m.position ? [[m.id, m.position]] : []))),
            }));
        }}
        onNodeDragStop={(_, item) =>
          void run({
            type: "view",
            campaignId: c.id,
            positions: { ...c.view.positions, [item.id]: item.position },
          })
        }
        onNodeClick={(event, item) => {
          if (
            event.target instanceof Element &&
            event.target.closest("button,input,textarea,[role=button]")
          )
            return;
          void run({
            type: "view",
            campaignId: c.id,
            shotId: item.data.shot.id,
            ...(item.type === "step" ? { nodeId: item.data.step.id } : {}),
          });
        }}
        isValidConnection={({ source, target }) =>
          cardOf(source)?.shot.id === cardOf(target)?.shot.id
        }
        onConnect={(connection) => {
          const from = cardOf(connection.source);
          const to = cardOf(connection.target);
          if (!from || !to) return;
          const { step: target } = to;
          const port = portsOf(target.kind, modelOf(c.models, target)).find(
            (p) => p === connection.targetHandle,
          );
          if (port)
            void edit({
              type: "node.input",
              nodeId: target.id,
              shotId: to.shot.id,
              port,
              inputs: [
                ...(port === "references" ? target.references : []),
                { type: "follow", nodeId: from.step.id },
              ],
            });
        }}
      >
        <Background gap={20} size={1} color="var(--border)" />
      </ReactFlow>
    </div>
  );
}
