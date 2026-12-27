import {
  StudioError,
  type StudioAsset,
  type StudioCampaignView,
  type StudioCommand,
  type StudioCommandResult,
} from "@t3tools/contracts";
import { planRevision, type RevisionLayout } from "@t3tools/shared/studio/revise";
import * as Effect from "effect/Effect";

import type { Change } from "./campaign.ts";
import type { makeGraphics } from "./graphics.ts";
import type { makeImporter } from "./importMedia.ts";
import { result, type StudioStore } from "./StudioStore.ts";

type Revise = Extract<StudioCommand, { type: "version.revise" }>;

/** Changed copies of finished videos, drawn and joined on this machine. No provider is called. */
export const makeRevisionFlow = (
  db: StudioStore,
  graphics: Effect.Success<typeof makeGraphics>,
  importMedia: Effect.Success<typeof makeImporter>,
  publish: Effect.Effect<unknown>,
  storeError: (error: unknown) => StudioError,
  render: (campaignId: string, versionId: string) => Effect.Effect<unknown, StudioError>,
) => {
  const planFor = Effect.fn("Studio.planRevision")(function* (c: StudioCampaignView, cmd: Revise) {
    const drafts = new Map(
      (yield* Effect.forEach([...new Set(cmd.versionIds)], (id) =>
        db.snapshot(c.id, id).pipe(Effect.map((draft) => ({ id, draft }))),
      )).flatMap(({ id, draft }) => (draft === null ? [] : [[id, draft] as const])),
    );
    return planRevision(c, drafts, cmd);
  });
  const current = Effect.fn("Studio.revisionCampaign")(function* (cmd: Revise) {
    const c = yield* db.campaign({ campaignId: cmd.campaignId });
    if (c === null)
      return yield* new StudioError({
        code: "not_found",
        message: "This campaign no longer exists.",
      });
    return c;
  });
  /** Drawn for the size of the video it goes in, which need not be the size of the board. */
  const draw = (c: StudioCampaignView, { shot, node, format }: RevisionLayout) =>
    graphics.render({ ...c, draft: { ...c.draft, format } }, shot, node, (graphic) =>
      importMedia({ type: "path", path: graphic.file }, (media) =>
        db.sql
          .withTransaction(
            db.change(c.id, (latest, now) => {
              const asset: StudioAsset = {
                ...media,
                sourceAssetIds: graphic.sourceAssetIds,
                clientId: latest.client.id,
                createdAt: now,
                origin: { type: "component", provider: null, detail: graphic.component.id },
                rights: {
                  status: "cleared",
                  note: "Drawn by a Fieldwork template",
                  expiresAt: null,
                },
              };
              return Effect.succeed<Change>({
                next: {
                  ...latest,
                  assets: [...latest.assets, asset],
                  takes: [
                    ...latest.takes,
                    {
                      id: media.id,
                      campaignId: latest.id,
                      shotId: shot.id,
                      nodeId: node.id,
                      runId: null,
                      assetIds: [media.id],
                      snapshot: null,
                      component: graphic.component,
                      approval: "none",
                      simulated: false,
                      createdAt: now,
                    },
                  ],
                },
                id: media.id,
                kind: "take",
                label: `Draw ${shot.name} at ${format.width}×${format.height}`,
              });
            }),
          )
          .pipe(
            Effect.mapError(storeError),
            Effect.tap(() => publish),
            Effect.uninterruptible,
          ),
      ),
    );

  return Effect.fn("Studio.revise")(function* (
    cmd: Revise,
  ): Effect.fn.Return<StudioCommandResult, StudioError> {
    const c = yield* current(cmd).pipe(Effect.mapError(storeError));
    if (cmd.expectedRevision !== undefined && cmd.expectedRevision !== c.revision)
      return yield* new StudioError({
        code: "stale",
        message: "The campaign changed. Look at the changes again.",
      });
    if (cmd.versionIds.length === 0 || cmd.versionIds.length > 60)
      return yield* new StudioError({ code: "invalid", message: "Choose up to 60 videos." });
    const revision = yield* planFor(c, cmd).pipe(Effect.mapError(storeError));
    if (cmd.stage === "plan")
      return { ...result("Nothing changed yet", c.id, null, c.revision), plan: revision.plan };
    if (cmd.stage === "make") {
      if (revision.plan.problems.length > 0)
        return yield* new StudioError({
          code: "blocked",
          message: revision.plan.problems.map((problem) => problem.message).join(" "),
        });
      if (revision.videos.length === 0)
        return yield* new StudioError({
          code: "invalid",
          message: "None of these videos would change.",
        });
      if (revision.plan.checks.length > 0 && cmd.acceptChecks !== true)
        return yield* new StudioError({
          code: "needs_confirmation",
          message: "The old words may still be in these videos. Check them first.",
        });
    }
    yield* Effect.forEach(
      revision.layouts.filter((layout) => layout.take === null),
      (layout) => draw(c, layout),
    );
    if (cmd.stage === "draw") {
      const drawn = yield* current(cmd).pipe(Effect.mapError(storeError));
      const { plan } = yield* planFor(drawn, cmd).pipe(Effect.mapError(storeError));
      return { ...result("Layouts ready", c.id, null, drawn.revision), plan };
    }
    const { saved, versions } = yield* db.sql
      .withTransaction(
        db.revise(cmd, (latest) =>
          planFor(latest, cmd).pipe(
            Effect.flatMap((made) =>
              // Planned again on what is there now: drawing takes long enough for it to change.
              made.layouts.some((layout) => layout.take === null) ||
              made.videos.length !== revision.videos.length
                ? Effect.fail(
                    new StudioError({
                      code: "stale",
                      message: "The videos changed while drawing. Try again.",
                    }),
                  )
                : Effect.succeed(made.videos),
            ),
          ),
        ),
      )
      .pipe(
        Effect.mapError(storeError),
        Effect.tap(() => publish),
        Effect.uninterruptible,
      );
    // Every change is saved either way. A movie that fails can be made again from its video.
    const failures = (yield* Effect.forEach(versions, (version) =>
      render(cmd.campaignId, version.id).pipe(
        Effect.as(null),
        Effect.catch((error) => Effect.succeed(`${version.name}: ${error.message}`)),
      ),
    )).filter((failure) => failure !== null);
    const after = yield* current(cmd).pipe(Effect.mapError(storeError));
    return {
      ...saved,
      message:
        failures.length === 0
          ? saved.message
          : `${saved.message}. Not rendered: ${failures.join(" ")}`,
      revision: after.revision,
      plan: revision.plan,
    };
  });
};
