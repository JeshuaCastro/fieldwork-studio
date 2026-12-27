import {
  StudioError,
  type StudioCampaignView,
  type StudioCommand,
  type StudioSeries,
} from "@t3tools/contracts";
import { applyEdits } from "@t3tools/shared/studio/draft";
import { roundStatus } from "@t3tools/shared/studio/rounds";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { StudioActor } from "./actor.ts";
import type { Change } from "./campaign.ts";
import { invalid, missingSeries, nextAt, type SeriesCommand } from "./series.ts";
import { result, type StudioStore } from "./StudioStore.ts";

const isStudioError = Schema.is(StudioError);

/** Makes each episode when it is due. A slot missed while Fieldwork was closed is made once, late. */
export const makeSeries = Effect.fn("Studio.makeSeries")(function* (
  db: StudioStore,
  execute: (cmd: StudioCommand) => Effect.Effect<unknown, StudioError>,
  changes: PubSub.PubSub<void>,
) {
  const random = yield* SecureRandom.SecureRandom;
  const storage = Effect.mapError((error: unknown) =>
    isStudioError(error)
      ? error
      : new StudioError({ code: "internal", message: "Studio storage is unavailable. Try again." }),
  );
  const commit = (
    campaignId: string,
    make: (c: StudioCampaignView, now: string) => Effect.Effect<Change, StudioError>,
  ) =>
    db.sql.withTransaction(db.change(campaignId, make)).pipe(
      storage,
      Effect.tap(() => PubSub.publish(changes, undefined)),
      Effect.uninterruptible,
    );
  const patch = (
    campaignId: string,
    seriesId: string,
    change: (series: StudioSeries) => StudioSeries,
  ) =>
    commit(campaignId, (c) =>
      Effect.succeed({
        next: { ...c, series: (c.series ?? []).map((s) => (s.id === seriesId ? change(s) : s)) },
        label: "Update series",
        quiet: true,
      }),
    );

  /** The slot is used up in the same write that adds the round, so a restart never makes it twice. */
  const begin = Effect.fn("Studio.beginEpisode")(function* (
    campaignId: string,
    seriesId: string,
    due: boolean,
  ) {
    const roundId = yield* random.uuidV4().pipe(Effect.orDie);
    const ids = yield* Effect.replicateEffect(random.uuidV4().pipe(Effect.orDie), 6);
    const outcome = yield* Effect.sync(() => ({ started: false, problem: null as string | null }));
    yield* commit(campaignId, (c, now) =>
      Effect.gen(function* () {
        const series = c.series?.find((s) => s.id === seriesId);
        if (!series) return yield* missingSeries;
        const time = Date.parse(now);
        if (due && (series.nextAt === null || Date.parse(series.nextAt) > time))
          return { next: c, label: "Already made", quiet: true };
        const moved = { ...series, nextAt: nextAt(series, c.client.timezone, time) };
        const stop = (problem: string): Change => {
          outcome.problem = problem;
          return {
            next: {
              ...c,
              series: (c.series ?? []).map((s) => (s === series ? { ...moved, problem } : s)),
            },
            label: "Update series",
            quiet: true,
          };
        };
        const ideas = series.ideas.slice(0, series.perEpisode);
        if (ideas.length === 0) return stop("It has run out of ideas. Add some to continue.");
        const name = `${series.name} ${series.episodes + 1}`;
        const applied = applyEdits(
          c.draft,
          [
            {
              type: "round.add",
              roundId,
              shotId: series.shotId,
              nodeId: series.nodeId,
              name,
              variable: series.variable,
              seriesId,
              versions: ideas.map((value, i) => ({
                nodeId: ids[i]!,
                value,
                ...(series.model ? { model: series.model } : {}),
              })),
            },
          ],
          c,
        );
        if (!applied.ok) return stop(applied.message);
        outcome.started = true;
        return {
          next: {
            ...c,
            draft: applied.draft,
            series: (c.series ?? []).map((s) =>
              s === series
                ? {
                    ...moved,
                    ideas: series.ideas.slice(ideas.length),
                    episodes: series.episodes + 1,
                    lastAt: now,
                    problem: null,
                  }
                : s,
            ),
          },
          id: roundId,
          label: "Prepare " + name,
        };
      }),
    );
    return { ...outcome, roundId };
  });

  const episode = Effect.fn("Studio.makeEpisode")(function* (
    campaignId: string,
    seriesId: string,
    due: boolean,
  ) {
    const { started, problem, roundId } = yield* begin(campaignId, seriesId, due);
    if (!started) return { roundId: null, problem };
    const trouble = (error: StudioError) =>
      patch(campaignId, seriesId, (s) => ({ ...s, problem: error.message })).pipe(
        Effect.as(error.message),
      );
    const read = db.campaign({ campaignId }).pipe(storage);
    const c = yield* read;
    const round = c?.draft.rounds?.find((r) => r.id === roundId);
    if (!c || !round) return yield* missingSeries;
    // A step without a model is made in the chat, so there is nothing to price.
    if (roundStatus(c, round).toMake.every(({ node }) => node.modelId === null))
      return { roundId, problem: null };
    const stopped = yield* execute({ type: "round.quote", campaignId, roundId }).pipe(
      Effect.as(null),
      Effect.catch(trouble),
    );
    if (stopped !== null) return { roundId, problem: stopped };
    const after = yield* read;
    const series = after?.series?.find((s) => s.id === seriesId);
    // Read again: the limit may have been taken away while the prices were coming in.
    if (!after || !series || series.autoCredits === null) return { roundId, problem: null };
    const { priced, toMake } = roundStatus(after, round);
    const pinned = series.model;
    if (
      !pinned ||
      priced.length !== toMake.length ||
      priced.some(
        ({ snapshot }) =>
          snapshot.connectionId !== pinned.connectionId || snapshot.modelId !== pinned.modelId,
      )
    )
      return {
        roundId,
        problem: yield* trouble(
          invalid("Some versions could not be priced, so nothing ran. Look at the round."),
        ),
      };
    const refused = yield* execute({
      type: "round.approve",
      campaignId,
      roundId,
      reviewIds: priced.map((r) => r.id),
      maxCredits: series.autoCredits,
    }).pipe(Effect.as(null), Effect.catch(trouble));
    return { roundId, problem: refused };
  });

  const makeDue = Effect.fn("Studio.makeDueEpisodes")(function* () {
    const planned = yield* db.plannedSeries().pipe(storage);
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    for (const { campaignId, seriesId, nextAt: at } of planned)
      if (Date.parse(at) <= now)
        yield* episode(campaignId, seriesId, true).pipe(
          Effect.catch((error) =>
            Effect.logWarning("A series episode stopped", { seriesId, code: error.code }),
          ),
        );
    return planned.length > 0;
  });

  return {
    run: Effect.fn("Studio.runSeries")(function* (
      cmd: Extract<SeriesCommand, { type: "series.run" }>,
    ) {
      if ((yield* StudioActor) !== "person")
        return yield* new StudioError({
          code: "blocked",
          message: "Only a person can run an episode early.",
        });
      const { roundId, problem } = yield* episode(cmd.campaignId, cmd.seriesId, false);
      if (roundId === null)
        return yield* new StudioError({
          code: "blocked",
          message: problem ?? "This episode was not made.",
        });
      const c = yield* db.campaign({ campaignId: cmd.campaignId }).pipe(storage);
      return result(problem ?? "Episode ready", cmd.campaignId, roundId, c?.revision ?? null);
    }),
    /** Sleeps until something changes. With an episode planned it also looks at the clock. */
    schedule: Effect.gen(function* () {
      const changed = yield* PubSub.subscribe(changes);
      return yield* makeDue().pipe(
        Effect.orElseSucceed(() => true),
        Effect.flatMap((planned) =>
          planned
            ? Effect.race(PubSub.take(changed), Effect.sleep("1 minute"))
            : PubSub.take(changed),
        ),
        Effect.forever,
      );
    }),
  };
});
