import type { StudioNode, StudioShot } from "@t3tools/contracts";
import type { Node, ReactFlowInstance } from "@xyflow/react";
import type { Session } from "./useStudio";

export type StepCard = Node<
  { session: Session; shot: StudioShot; step: StudioNode; focus: FocusShot },
  "step"
>;
export type ShotHead = Node<{ session: Session; shot: StudioShot; index: number }, "shot">;
export type StudioFlow = ReactFlowInstance<StepCard | ShotHead>;

/** Step ids repeat across shots, so a card is known by both. */
export const cardId = (shot: StudioShot, stepId: string) => shot.id + "/" + stepId;

export const cardsOf = (shot: StudioShot) => [
  { id: shot.id },
  ...shot.nodes.map((step) => ({ id: cardId(shot, step.id) })),
];

export type FocusShot = (shot: StudioShot, step?: StudioNode) => void;

/** Keep the chosen step, preferring a playable take when arriving from the board. */
export function activeStep(shot: StudioShot, session: Session) {
  const { view } = session.campaign;
  return (
    shot.nodes.find((n) => view.shotId === shot.id && n.id === view.nodeId) ??
    shot.nodes.find((n) => n.id === shot.outputNodeId && n.selected) ??
    shot.nodes.find((n) => n.selected) ??
    shot.nodes.find((n) => n.kind === "image") ??
    shot.nodes[0]
  );
}
