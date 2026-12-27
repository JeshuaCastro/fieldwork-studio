import type { StudioDirection, StudioDraft, StudioShot } from "@t3tools/contracts";

/** The direction a project starts with, until someone names it. */
export const FIRST_DIRECTION = "main";

/** Every shot on the board. A parked direction's shots still take edits, pictures and runs. */
export const shotsOf = (
  draft: Pick<StudioDraft, "shots" | "directions">,
): ReadonlyArray<StudioShot> =>
  draft.directions?.length
    ? [...draft.shots, ...draft.directions.flatMap((direction) => direction.shots)]
    : draft.shots;

export const currentDirection = (draft: StudioDraft): StudioDirection => ({
  ...(draft.direction ?? { id: FIRST_DIRECTION, name: "First direction", angle: "" }),
  shots: draft.shots,
});

/** The one videos are made from, then the others. */
export const directionsOf = (draft: StudioDraft): ReadonlyArray<StudioDirection> => [
  currentDirection(draft),
  ...(draft.directions ?? []),
];

/** Swaps one direction for another. An empty one leaves nothing worth keeping. */
export function withCurrent(draft: StudioDraft, next: StudioDirection): StudioDraft {
  const { shots, ...direction } = next;
  const before = currentDirection(draft);
  const others = (draft.directions ?? []).filter((item) => item.id !== next.id);
  return {
    ...draft,
    shots,
    direction,
    directions: before.id === next.id || before.shots.length === 0 ? others : [before, ...others],
  };
}

/** An older draft brought back. It replaces its own direction and leaves the others alone. */
export const reopened = (saved: StudioDraft, now: StudioDraft): StudioDraft => {
  const { direction, directions } = withCurrent(now, currentDirection(saved));
  return {
    ...saved,
    // A timeline is a snapshot of the creative. Campaign settings belong to the project.
    name: now.name,
    brief: now.brief,
    audience: now.audience,
    objective: now.objective,
    primaryMetric: now.primaryMetric,
    offer: now.offer,
    landingUrl: now.landingUrl,
    ...(direction && (saved.direction || directions?.length) ? { direction } : {}),
    directions: directions ?? [],
  };
};
