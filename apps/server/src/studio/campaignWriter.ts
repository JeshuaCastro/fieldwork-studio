import {
  StudioError,
  type StudioCampaignView,
  type StudioCommand,
  type StudioRelease,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Change } from "./campaign.ts";
import type { StudioStore } from "./StudioStore.ts";

const isStudioError = Schema.is(StudioError);
export const storage = Effect.mapError((error: unknown) =>
  isStudioError(error)
    ? error
    : new StudioError({ code: "internal", message: "Studio storage is unavailable. Try again." }),
);

/** Saves what a background job found out, as one step nothing can interrupt. */
export const makeCampaignWriter = (db: StudioStore, publish: Effect.Effect<unknown>) => {
  const commit = (
    campaignId: string,
    make: (c: StudioCampaignView, now: string) => Effect.Effect<Change, StudioError>,
    cmd?: StudioCommand,
  ) =>
    db.sql.withTransaction(db.change(campaignId, make, cmd)).pipe(
      storage,
      Effect.tap(() => publish),
      Effect.uninterruptible,
    );
  const campaignOf = Effect.fn("Studio.campaignOf")(function* (campaignId: string) {
    const c = yield* db.campaign({ campaignId }).pipe(storage);
    if (!c)
      return yield* new StudioError({
        code: "not_found",
        message: "This campaign no longer exists.",
      });
    return c;
  });
  const patchRelease = (campaignId: string, releaseId: string, patch: Partial<StudioRelease>) =>
    commit(campaignId, (c) => {
      const release = c.releases.find((r) => r.id === releaseId);
      const name = release?.publisher === "channel" ? "Post" : "Paused ad";
      return Effect.succeed({
        next: {
          ...c,
          releases: c.releases.map((r) => (r.id === releaseId ? { ...r, ...patch } : r)),
        },
        label: name + (patch.status === "failed" ? " did not go out" : " updated"),
        kind: "release",
        id: releaseId,
      });
    });
  return { commit, campaignOf, patchRelease };
};
