import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import type { StudioCampaignView, StudioCommand, StudioProvider } from "@t3tools/contracts";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient } from "effect/http";
import { PIXEL, startStudioProviders } from "../../testkit/studioProviders.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import { studioPaths } from "./mediaFiles.ts";
import { StudioActor } from "./actor.ts";
import * as Studio from "./Studio.ts";

const profile = McpClientOAuth.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "fieldwork-live-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
);
type Service = Studio.Studio["Service"];

const providers = Effect.acquireRelease(
  Effect.promise(() => startStudioProviders()),
  (server) => Effect.sync(server.close),
);
/** A studio server that reaches only the local stand-ins. Building it again is a restart. */
const running = <A, E, R>(base: string, use: (studio: Service) => Effect.Effect<A, E, R>) =>
  Studio.Studio.pipe(
    Effect.flatMap(use),
    Effect.provide(
      Studio.layer.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              FIELDWORK_ARTLIST_CLIENT_ID: "https://studio.example/oauth.json",
              FIELDWORK_ARTLIST_MCP_URL: `${base}/artlist/mcp`,
              FIELDWORK_ELEVENLABS_API_URL: `${base}/elevenlabs-api`,
              FIELDWORK_ELEVENLABS_MCP_URL: `${base}/elevenlabs/mcp`,
              FIELDWORK_FUSER_MCP_URL: `${base}/fuser/mcp`,
              FIELDWORK_HIGGSFIELD_MCP_URL: `${base}/higgsfield/mcp`,
            }),
          ),
        ),
      ),
    ),
  );

const until = (studio: Service, campaignId: string, ready: (c: StudioCampaignView) => boolean) =>
  studio.campaign({ campaignId }).pipe(
    Stream.filter((c): c is StudioCampaignView => c !== null && ready(c)),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.timeout("20 seconds"),
  );
const get = (studio: Service, campaignId: string) => until(studio, campaignId, () => true);
const idOf = (result: { readonly id: string | null }) => {
  assert.isNotNull(result.id);
  return result.id;
};

const connect = Effect.fn("test.connect")(function* (studio: Service, provider: StudioProvider) {
  const connectionId = idOf(
    yield* studio.execute({
      type: "connection.create",
      provider,
      mode: "live",
      ...(provider === "elevenlabs" ? { clientId: "registered-public-client" } : {}),
    }),
  );
  const { url } = yield* studio.execute({ type: "connection.authorize", connectionId });
  assert.isNotNull(url);
  if (provider === "elevenlabs") {
    assert.equal(new URL(url).searchParams.get("scope"), "voice_generation flows");
    assert.equal(new URL(url).searchParams.get("client_id"), "registered-public-client");
  }
  if (provider === "artlist")
    assert.equal(new URL(url).searchParams.get("client_id"), "https://studio.example/oauth.json");
  // The browser follows the approval back to this machine, where the studio is listening.
  yield* HttpClient.get(url);
  const overview = yield* studio.overview().pipe(
    Stream.filter((o) =>
      o.connections.some((c) => c.id === connectionId && c.status === "connected"),
    ),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.timeout("10 seconds"),
  );
  const connection = overview.connections.find((c) => c.id === connectionId);
  assert.isDefined(connection);
  if (provider === "fuser") {
    assert.isTrue(
      overview.videoModels?.find((m) => m.connectionId === connectionId && m.id === "Kling3Node")
        ?.requiresStartFrame,
    );
    assert.isTrue(
      overview.imageModels?.some((m) => m.connectionId === connectionId && m.task === "image"),
    );
  }
  return connection;
});

const campaign = Effect.fn("test.campaign")(function* (studio: Service) {
  const clientId = idOf(
    yield* studio.execute({ type: "client.save", name: "Atlas", timezone: "UTC", currency: "USD" }),
  );
  const campaignId = idOf(
    yield* studio.execute({ type: "campaign.create", clientId, name: "Altitude", brief: "" }),
  );
  yield* studio.execute({
    type: "edit",
    campaignId,
    edits: [{ type: "shot.add", shotId: "opening", name: "Opening" }],
  });
  return campaignId;
});

const still = Effect.fn("test.still")(function* (studio: Service, campaignId: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { root } = yield* studioPaths();
  const file = path.join(root, "ridge.png");
  yield* fs.writeFile(file, PIXEL);
  yield* studio.execute({
    type: "media.import",
    campaignId,
    from: { type: "path", path: file },
    use: { shotId: "opening", nodeId: "opening-image", as: "take" },
  });
});
const video = { shotId: "opening", nodeId: "opening-video" } as const;
const image = { shotId: "opening", nodeId: "opening-image" } as const;

const useModel = (
  studio: Service,
  campaignId: string,
  step: typeof video | typeof image,
  model: { readonly connectionId: string; readonly modelId: string },
) =>
  studio.execute({
    type: "edit",
    campaignId,
    edits: [
      { type: "node.model", ...step, ...model, acceptReset: true },
      { type: "node.update", ...step, patch: { prompt: "Slow push along the ridge" } },
    ],
  });
const review = Effect.fn("test.review")(function* (
  studio: Service,
  campaignId: string,
  step: typeof video | typeof image,
) {
  const id = idOf(yield* studio.execute({ type: "run.review", campaignId, ...step }));
  const record = (yield* get(studio, campaignId)).reviews.find((r) => r.id === id);
  assert.isDefined(record);
  return record;
});

it.live("signs in, sends files only after approval and never spends above the approved price", () =>
  Effect.gen(function* () {
    const server = yield* providers;
    yield* running(
      server.base,
      Effect.fnUntraced(function* (studio) {
        const connection = yield* connect(studio, "fuser");
        assert.equal(connection.payer, "Fuser · Personal");
        assert.equal(connection.credits, 240);
        const campaignId = yield* campaign(studio);
        yield* still(studio, campaignId);
        const model = { connectionId: connection.id, modelId: "Kling3Node" };
        yield* useModel(studio, campaignId, video, model);
        yield* studio.execute({ type: "instruct", campaignId, text: "Kling 3 at 10 seconds" });
        server.media.image = PIXEL;

        const first = yield* review(studio, campaignId, video);
        assert.deepEqual(first.quote, {
          type: "estimate",
          credits: 16,
          source: "Fuser",
          guessed: false,
        });
        assert.isTrue(first.snapshot.inputs[0]?.transfers);
        assert.equal(server.uploads.size, 0);
        assert.equal(server.fuserRuns.size, 0);

        // The payer changes, so the earlier approval no longer describes what would happen.
        yield* studio.execute({
          type: "connection.workspace",
          connectionId: connection.id,
          workspaceId: "team",
        });
        const moved = yield* Effect.flip(
          studio.execute({ type: "run.approve", campaignId, reviewId: first.id }),
        );
        assert.equal(moved.code, "stale");

        // The files raise the price: nothing runs until the new number is approved.
        server.behavior.creditsAfterFiles = 9;
        const second = yield* review(studio, campaignId, video);
        assert.equal(second.snapshot.payer, "Fuser · Altitude");
        yield* studio.execute({ type: "run.approve", campaignId, reviewId: second.id });
        const repriced = yield* until(studio, campaignId, (c) => c.runs[0]?.status === "cancelled");
        assert.equal(server.uploads.size, 1);
        assert.deepEqual([...server.uploads.values()][0], PIXEL);
        assert.equal(server.fuserRuns.size, 0);
        const third = repriced.reviews.find((r) => r.status === "open");
        assert.equal(third?.quote.type === "estimate" ? third.quote.credits : null, 25);
        assert.isFalse(third?.snapshot.inputs[0]?.transfers);
        // Two people approving at once start one run.
        const approve = { type: "run.approve", campaignId, reviewId: third?.id ?? "" } as const;
        const both = yield* Effect.forEach(
          [approve, approve],
          (cmd) => Effect.exit(studio.execute(cmd)),
          { concurrency: 2 },
        );
        assert.lengthOf(
          both.filter((exit) => exit._tag === "Success"),
          1,
        );
        yield* until(studio, campaignId, (c) => c.runs[1]?.status !== "submitting");
        assert.equal(server.fuserRuns.size, 1);
        const start = server.calls.find((call) => call.tool === "run_start" && !call.args.dryRun);
        assert.equal(start?.args.maxCredits, 25);
        assert.equal(server.uploads.size, 1);
        server.behavior.removeTeam = true;
        yield* studio.execute({ type: "connection.refresh", connectionId: connection.id });
        const lost = (yield* get(studio, campaignId)).connections.find(
          (a) => a.id === connection.id,
        );
        assert.deepInclude(lost, { status: "needs_attention", workspaceId: "team", credits: null });
        yield* studio.execute({
          type: "connection.workspace",
          connectionId: connection.id,
          workspaceId: null,
        });
        const personal = (yield* get(studio, campaignId)).connections.find(
          (a) => a.id === connection.id,
        );
        assert.deepInclude(personal, { status: "connected", workspaceId: null, credits: 240 });
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(profile)),
);

it.live(
  "replays a lost Fuser answer once, resumes after a restart and keeps every result as one take",
  () =>
    Effect.gen(function* () {
      const server = yield* providers;
      server.behavior.results = 2;
      server.behavior.pollsBeforeDone = 1_000;
      const campaignId = yield* running(
        server.base,
        Effect.fnUntraced(function* (studio) {
          const connection = yield* connect(studio, "fuser");
          const id = yield* campaign(studio);
          yield* useModel(studio, id, image, {
            connectionId: connection.id,
            modelId: "NanoBanana2Node",
          });
          server.behavior.loseAnswerTo.add("run_start");
          const { id: reviewId } = yield* review(studio, id, image);
          yield* studio.execute({ type: "run.approve", campaignId: id, reviewId });
          yield* until(studio, id, (c) => c.runs[0]?.status === "running");
          assert.equal(server.fuserRuns.size, 1);
          return id;
        }),
      );
      server.behavior.pollsBeforeDone = 0;
      yield* running(
        server.base,
        Effect.fnUntraced(function* (studio) {
          const c = yield* until(
            studio,
            campaignId,
            (view) => view.runs[0]?.status === "succeeded",
          );
          assert.equal(server.fuserRuns.size, 1);
          assert.lengthOf(c.takes, 1);
          assert.lengthOf(c.takes[0]?.assetIds ?? [], 2);
          assert.equal(c.runs[0]?.chargedCredits, 16);
          assert.equal(c.assets[0]?.origin.type, "generated");
          const picked = c.draft.shots[0]?.nodes[0]?.selected;
          assert.equal(picked?.takeId, c.takes[0]?.id);
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(profile)),
);

it.live("runs a whole round under one limit, and a series only within what a person allowed", () =>
  Effect.gen(function* () {
    const server = yield* providers;
    yield* running(
      server.base,
      Effect.fnUntraced(function* (studio) {
        const connection = yield* connect(studio, "fuser");
        const campaignId = yield* campaign(studio);
        const model = { connectionId: connection.id, modelId: "NanoBanana2Node" };
        yield* useModel(studio, campaignId, image, model);
        yield* studio.execute({
          type: "edit",
          campaignId,
          edits: [
            {
              type: "round.add",
              roundId: "openers",
              ...image,
              name: "Openers",
              variable: "action",
              versions: ["She laughs", "She frowns", "She waves"].map((value, i) => ({
                nodeId: `version-${i}`,
                value,
              })),
            },
          ],
        });
        const round = { campaignId, roundId: "openers" } as const;
        yield* studio.execute({ type: "round.quote", ...round });
        const priced = (yield* get(studio, campaignId)).reviews.filter((r) => r.status === "open");
        assert.lengthOf(priced, 3);
        const approve = {
          type: "round.approve",
          ...round,
          reviewIds: priced.map((r) => r.id),
        } as const;
        const over = yield* Effect.flip(studio.execute({ ...approve, maxCredits: 47 }));
        assert.equal(over.code, "blocked");
        assert.lengthOf((yield* get(studio, campaignId)).runs, 0);

        const both = yield* Effect.forEach(
          [approve, approve],
          (cmd) => Effect.exit(studio.execute({ ...cmd, maxCredits: 48 })),
          { concurrency: 2 },
        );
        assert.lengthOf(
          both.filter((exit) => exit._tag === "Success"),
          1,
        );
        const made = yield* until(
          studio,
          campaignId,
          (c) => c.runs.length === 3 && c.runs.every((run) => run.status === "succeeded"),
        );
        assert.equal(server.fuserRuns.size, 3);
        const steps = made.draft.shots[0]?.nodes.filter((n) => n.id.startsWith("version-"));
        assert.isTrue(steps?.every((n) => n.selected !== null));

        const save = {
          type: "series.save",
          campaignId,
          name: "Daily opener",
          ...image,
          variable: "action",
          model,
          ideas: ["One", "Two", "Three"],
          perEpisode: 1,
          weekdays: [],
          timeOfDay: "09:00",
          autoCredits: 16,
          paused: false,
        } as const;
        const asAgent = Effect.provideService(StudioActor, "assistant");
        assert.equal((yield* Effect.flip(studio.execute(save).pipe(asAgent))).code, "blocked");
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...save, model: null }))).code,
          "invalid",
        );
        const seriesId = idOf(yield* studio.execute(save));
        const run = { type: "series.run", campaignId, seriesId } as const;
        assert.equal((yield* Effect.flip(studio.execute(run).pipe(asAgent))).code, "blocked");
        yield* studio.execute(run);
        yield* until(
          studio,
          campaignId,
          (c) => c.runs.length === 4 && c.runs.every((r) => r.status === "succeeded"),
        );
        assert.equal(server.fuserRuns.size, 4);

        // The price rose past what was allowed, so the next one waits for a person.
        server.behavior.fuserCredits = 17;
        yield* studio.execute(run);
        const waiting = yield* get(studio, campaignId);
        assert.lengthOf(waiting.runs, 4);
        assert.equal(server.fuserRuns.size, 4);
        assert.isNotNull(waiting.series?.[0]?.problem);
        assert.deepEqual(waiting.series?.[0]?.ideas, ["Three"]);
        assert.lengthOf(
          waiting.reviews.filter((r) => r.status === "open"),
          1,
        );
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(profile)),
);

it.live("runs Higgsfield through its published tools and never resends a lost request", () =>
  Effect.gen(function* () {
    const server = yield* providers;
    const sent = (tool: string) => server.calls.filter((call) => call.tool === tool);
    yield* running(
      server.base,
      Effect.fnUntraced(function* (studio) {
        const connection = yield* connect(studio, "higgsfield");
        assert.equal(connection.credits, 512);
        const price = yield* studio.execute({
          type: "connection.estimate",
          connectionId: connection.id,
          modelId: "video:seedance_2_5",
          params: {},
        });
        assert.deepInclude(price.estimate, { type: "estimate", credits: 9 });
        assert.lengthOf(sent("media_upload"), 0);
        assert.lengthOf(sent("generate_video"), 0);
        yield* studio.execute({ type: "connection.balance", connectionId: connection.id });
        assert.isAtLeast(sent("balance").length, 2);
        const campaignId = yield* campaign(studio);
        const c = yield* get(studio, campaignId);
        assert.deepEqual(
          c.models.map((model) => model.name),
          ["Soul 2.0", "GPT Image 2.6", "Seedance 2.5", "Video Background Remover"],
        );
        assert.isTrue(c.models.at(-1)?.requiresSourceVideo);
        const soul = c.models[0]?.params.find(({ id }) => id === "soul_id");
        assert.deepEqual(soul?.choices.at(-1), { value: "soul-maya", label: "Maya" });

        yield* still(studio, campaignId);
        const model = { connectionId: connection.id, modelId: "video:seedance_2_5" };
        yield* useModel(studio, campaignId, video, model);
        const priced = yield* review(studio, campaignId, video);
        assert.deepInclude(priced.quote, { type: "estimate", credits: 9 });
        assert.lengthOf(sent("media_upload"), 0);

        // The files made it dearer than what was approved, so nothing starts.
        server.behavior.creditsAfterFiles = 3;
        const approve = { type: "run.approve", campaignId } as const;
        yield* studio.execute({ ...approve, reviewId: priced.id });
        const again = yield* until(
          studio,
          campaignId,
          (view) => view.reviews.at(-1)?.status === "open" && view.reviews.at(-1)?.id !== priced.id,
        );
        assert.lengthOf(sent("generate_video"), 0);
        assert.deepInclude(again.reviews.at(-1)?.quote, { credits: 12 });

        server.behavior.loseAnswerTo.add("generate_video");
        const { id } = yield* studio.execute({
          ...approve,
          reviewId: again.reviews.at(-1)?.id ?? "",
        });
        yield* until(studio, campaignId, (view) => view.runs.at(-1)?.status === "uncertain");
        assert.lengthOf(sent("generate_video"), 1);
        const { medias, ...params } = sent("generate_video")[0]?.args.params ?? {};
        assert.deepInclude(params, { model: "seedance_2_5", mode: "omni_reference", duration: 5 });
        assert.deepEqual(medias, [
          { role: "start_image", value: sent("media_confirm")[0]?.args.media_id },
        ]);
        const runId = id ?? "";
        const check = yield* Effect.flip(
          studio.execute({ type: "run.reconcile", campaignId, runId }),
        );
        assert.equal(check.code, "needs_confirmation");
        const [providerJobId = ""] = server.higgsfieldJobs.keys();
        yield* studio.execute({
          type: "run.settle",
          campaignId,
          runId,
          outcome: { type: "job", providerJobId },
        });
        yield* until(studio, campaignId, (view) => view.runs.at(-1)?.status === "running");
        assert.lengthOf(sent("generate_video"), 1);

        // Credits were approved, so an offer to use another allowance is answered with credits.
        server.behavior.asksWhoPays = true;
        yield* useModel(studio, campaignId, image, { ...model, modelId: "image:soul_2" });
        const still2 = yield* review(studio, campaignId, image);
        yield* studio.execute({ ...approve, reviewId: still2.id });
        const done = yield* until(
          studio,
          campaignId,
          (view) => view.runs.at(-1)?.status === "succeeded",
        );
        // The small preview in the answer is not a second result.
        assert.lengthOf(done.takes.at(-1)?.assetIds ?? [], 1);
        assert.deepEqual(
          sent("generate_image").map(({ args }) => args.params.use_unlim),
          [undefined, false],
        );

        const read = { tool: "get_preset_instructions", args: { preset: "/ugc-flow" } };
        assert.deepInclude(yield* studio.lookUp(connection.id, read), { preset: "/ugc-flow" });
        const paid = { tool: "generate_image", args: { params: {} } };
        const refused = yield* Effect.exit(studio.lookUp(connection.id, paid));
        assert.equal(refused._tag, "Failure");
        yield* studio.execute({ type: "connection.disconnect", connectionId: connection.id });
        const signedOut = yield* Effect.flip(
          studio.execute({ type: "run.review", campaignId, ...image }),
        );
        assert.equal(signedOut.code, "blocked");
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(profile)),
);

it.live(
  "runs an account's own tools once, after a person approves, and brings the results home",
  () =>
    Effect.gen(function* () {
      const server = yield* providers;
      const sent = (tool: string) => server.calls.filter((call) => call.tool === tool);
      const { campaignId, lost } = yield* running(
        server.base,
        Effect.fnUntraced(function* (studio) {
          const campaignId = yield* campaign(studio);
          const voice = yield* connect(studio, "elevenlabs");
          const sound = yield* connect(studio, "artlist");
          const higgsfield = yield* connect(studio, "higgsfield");
          const refused = (cmd: StudioCommand) =>
            Effect.flip(studio.execute(cmd)).pipe(Effect.map((error) => error.code));
          const settled = Effect.fnUntraced(function* (callId: string) {
            const view = yield* until(studio, campaignId, (c) =>
              ["done", "failed", "uncertain"].includes(
                c.toolCalls?.find((call) => call.id === callId)?.state ?? "",
              ),
            );
            const call = view.toolCalls?.find((item) => item.id === callId);
            assert.isDefined(call);
            return { view, call };
          });
          const send = Effect.fnUntraced(function* (
            accountId: string,
            tool: string,
            args: Readonly<Record<string, unknown>>,
            at: {
              readonly shotId?: string;
              readonly nodeId?: string;
              readonly sendFiles?: true;
            } = {},
          ) {
            const review = yield* studio.execute({
              type: "tool.review",
              campaignId,
              accountId,
              tool,
              args,
              ...at,
            });
            return { reviewId: idOf(review), about: review.toolReview };
          });
          const approve = (reviewId: string) =>
            studio.execute({ type: "tool.confirm", campaignId, reviewId }).pipe(Effect.map(idOf));

          // The account decides what is on offer. Money and phone agents stay in its own app.
          const { catalog } = yield* studio.execute({
            type: "tool.catalog",
            campaignId,
            accountId: higgsfield.id,
          });
          const named = (name: string) => catalog?.tools.find((tool) => tool.name === name);
          assert.isUndefined(named("confirm_billing_purchase"));
          assert.deepInclude(named("upscale_image"), {
            group: "edit",
            spends: true,
            accepts: ["image"],
          });
          assert.equal(named("delete_project")?.effect, "deletes");

          // Looking costs nothing and needs no approval. Making something through a list does not pass.
          const browse = { type: "tool.browse", campaignId, accountId: higgsfield.id } as const;
          const voices = yield* studio.execute({ ...browse, tool: "list_voices", args: {} });
          assert.deepInclude(voices.listing?.items[0], {
            id: "voice-1",
            title: "Juniper",
            kind: "audio",
          });
          assert.equal(voices.listing?.items[0]?.fields.voice_type, "preset");
          assert.equal(
            yield* refused({ ...browse, tool: "show_characters", args: { action: "train" } }),
            "blocked",
          );
          assert.equal(
            yield* refused({
              ...browse,
              tool: "generate_audio",
              args: { params: { prompt: "Hi" } },
            }),
            "blocked",
          );

          // The agent can suggest, and only a person can send.
          const args = { text: "Across the ridge", voice_id: "main", speed: 0.9 };
          const review = {
            type: "tool.review",
            campaignId,
            accountId: voice.id,
            tool: "text_to_speech",
          } as const;
          assert.equal(yield* refused({ ...review, args: { ...args, speed: 10 } }), "blocked");
          assert.equal(yield* refused({ ...review, args: { ...args, api_key: "no" } }), "blocked");
          assert.equal(yield* refused({ ...review, tool: "create_agent", args: {} }), "blocked");
          const suggest = {
            type: "tool.propose",
            campaignId,
            account: voice.label,
            tool: "text_to_speech",
            args,
            shotId: "opening",
          } as const;
          const asAgent = Effect.provideService(StudioActor, "assistant");
          const proposalId = idOf(yield* studio.execute(suggest).pipe(asAgent));
          assert.equal(
            (yield* Effect.flip(studio.execute({ ...suggest, tool: "delete_voice" }))).code,
            "blocked",
          );
          const approved = idOf(yield* studio.execute({ ...review, args, proposalId }));
          const confirm = { type: "tool.confirm", campaignId, reviewId: approved } as const;
          assert.equal((yield* Effect.flip(studio.execute(confirm).pipe(asAgent))).code, "blocked");
          assert.lengthOf(sent("text_to_speech"), 0);
          const spoken = yield* settled(yield* approve(approved));
          assert.equal(yield* refused(confirm), "stale");
          assert.lengthOf(sent("text_to_speech"), 1);
          assert.lengthOf(spoken.view.toolProposals ?? [], 0);
          assert.deepEqual(spoken.call.links, ["https://elevenlabs.io/app/flow/123"]);
          const line = spoken.view.assets.find((a) => a.id === spoken.call.assetIds[0]);
          assert.deepInclude(line, { kind: "audio" });
          assert.equal(line?.origin.provider, "elevenlabs");

          // A file sent inside the answer is saved like any other.
          const { reviewId: narrate } = yield* send(sound.id, "generate_voiceover", {
            prompt: "Go",
          });
          assert.lengthOf((yield* settled(yield* approve(narrate))).call.assetIds, 1);
          const found = yield* studio.execute({
            type: "tool.browse",
            campaignId,
            accountId: sound.id,
            tool: "search_music",
            args: { query: "Ambient" },
          });
          const song = idOf(
            yield* studio.execute({
              type: "tool.import",
              campaignId,
              listId: idOf(found),
              index: 1,
            }),
          );
          assert.include(
            (yield* get(studio, campaignId)).assets.find((a) => a.id === song)?.origin,
            { provider: "artlist", detail: "Long way up" },
          );

          // Nothing leaves this machine for a price until someone says so.
          yield* still(studio, campaignId);
          const picture = (yield* get(studio, campaignId)).assets.at(-1)?.id ?? "";
          const upscale = {
            params: { image_id: "fieldwork:asset:" + picture, width: 1, height: 1 },
          };
          const before = yield* send(higgsfield.id, "upscale_image", upscale);
          assert.deepInclude(before.about, {
            estimate: null,
            priceNeedsFiles: true,
            sends: [picture],
          });
          assert.equal(server.uploads.size, 0);
          const priced = yield* send(higgsfield.id, "upscale_image", upscale, {
            ...image,
            sendFiles: true,
          });
          assert.deepInclude(priced.about, {
            estimate: server.behavior.higgsfieldCredits,
            sends: [],
          });
          assert.equal(server.uploads.size, 1);
          const { call, view } = yield* settled(yield* approve(priced.reviewId));
          assert.equal(call.state, "done");
          assert.lengthOf(call.jobIds, 1);
          const take = view.takes.find((item) => item.assetIds[0] === call.assetIds[0]);
          assert.deepInclude(take, image);
          assert.deepEqual(view.assets.find((a) => a.id === call.assetIds[0])?.sourceAssetIds, [
            picture,
          ]);
          const cleanRuns = () => sent("upscale_image").filter(({ args }) => !args.params.get_cost);
          assert.lengthOf(cleanRuns(), 1);

          // A price that rises after approval stops the request before it runs.
          const dearer = yield* send(higgsfield.id, "upscale_image", upscale);
          server.behavior.higgsfieldCredits += 1;
          const stopped = yield* settled(yield* approve(dearer.reviewId));
          assert.deepInclude(stopped.call, { state: "failed", charged: 0 });
          assert.lengthOf(cleanRuns(), 1);

          const report = yield* send(higgsfield.id, "virality_predictor", {
            action: "create",
            params: { medias: [{ role: "video", value: "past-1" }] },
          });
          assert.deepInclude((yield* settled(yield* approve(report.reviewId))).call.facts, {
            label: "Virality score",
            value: "82",
          });

          // An answer that never came is never asked for again.
          server.behavior.loseAnswerTo.add("text_to_speech");
          const lost = yield* approve((yield* send(voice.id, "text_to_speech", args)).reviewId);
          assert.equal((yield* settled(lost)).call.state, "uncertain");
          return { campaignId, lost };
        }),
      );
      yield* running(
        server.base,
        Effect.fnUntraced(function* (studio) {
          assert.equal(
            (yield* get(studio, campaignId)).toolCalls?.find(({ id }) => id === lost)?.state,
            "uncertain",
          );
          assert.lengthOf(sent("text_to_speech"), 2);
          yield* studio.execute({ type: "tool.settle", campaignId, callId: lost });
          const after = yield* get(studio, campaignId);
          assert.equal(after.toolCalls?.find(({ id }) => id === lost)?.state, "failed");
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(profile)),
);

it.live(
  "uses ElevenLabs with a key that stays on the server, and sends files only when asked",
  () =>
    Effect.gen(function* () {
      const server = yield* providers;
      const posts = (path: string) => server.api.filter((request) => request.path === path);
      yield* running(
        server.base,
        Effect.fnUntraced(function* (studio) {
          const campaignId = yield* campaign(studio);
          const add = { type: "connection.create", provider: "elevenlabs", mode: "live" } as const;
          const mistyped = yield* Effect.flip(studio.execute({ ...add, apiKey: "typo" }));
          assert.equal(mistyped.code, "blocked");
          assert.lengthOf((yield* get(studio, campaignId)).connections, 0);

          const accountId = idOf(yield* studio.execute({ ...add, apiKey: "test-key" }));
          const c = yield* get(studio, campaignId);
          assert.notInclude(JSON.stringify(c), "test-key");
          assert.deepInclude(c.connections[0], {
            status: "connected",
            credits: 9_000,
            keyed: true,
          });

          const ask = (tool: string, args: Readonly<Record<string, unknown>>) =>
            studio.execute({ type: "tool.review", campaignId, accountId, tool, args });
          const make = Effect.fnUntraced(function* (
            tool: string,
            args: Readonly<Record<string, unknown>>,
          ) {
            const review = yield* ask(tool, args);
            const callId = idOf(
              yield* studio.execute({ type: "tool.confirm", campaignId, reviewId: idOf(review) }),
            );
            const view = yield* until(studio, campaignId, (latest) =>
              ["done", "failed", "uncertain"].includes(
                latest.toolCalls?.find((call) => call.id === callId)?.state ?? "",
              ),
            );
            const call = view.toolCalls?.find((item) => item.id === callId);
            assert.isDefined(call);
            assert.equal(call.state, "done", call.detail ?? "");
            return { call, about: review.toolReview, view };
          });

          // Characters, times the model's rate, times what this voice charges.
          const line = { text: "Over the ridge", voice_id: "main", output_format: "wav_44100" };
          const spoken = yield* make("text_to_speech", line);
          assert.equal(spoken.about?.estimate, 28);
          assert.equal(spoken.call.charged, 34);
          assert.lengthOf(spoken.call.assetIds, 1);
          assert.deepEqual(JSON.parse(posts("/v1/text-to-speech/main")[0]?.body ?? ""), {
            text: "Over the ridge",
          });

          yield* still(studio, campaignId);
          const picture = (yield* get(studio, campaignId)).assets.at(-1)?.id ?? "";
          const picturing = {
            model_id: "gpt-image-2",
            prompt: "At dusk",
            images: ["fieldwork:asset:" + picture],
          };
          const made = yield* make("generate_image", picturing);
          assert.deepEqual(made.about?.sends, [picture]);
          assert.deepInclude(JSON.parse(posts("/v1/flows/image")[0]?.body ?? "").images[0], {
            type: "inline_base64",
            content_base64: PIXEL.toString("base64"),
          });
          // Nothing is kept there, so the next request says again what it sends.
          assert.deepEqual((yield* ask("generate_image", picturing)).toolReview?.sends, [picture]);

          const voice = "fieldwork:asset:" + spoken.call.assetIds[0];
          const film = "https://example.org/film.mp4";
          const changed = yield* make("voice_changer", { voice_id: "bright", audio: voice });
          assert.deepEqual(changed.about?.sends, spoken.call.assetIds);
          assert.include(posts("/v1/voice-changer/bright")[0]?.body, 'name="audio"; filename=');
          const dubbed = yield* make("dub_video", { video_or_audio: film, language: "es" });
          assert.include(posts("/v1/dubbing")[0]?.body, 'name="source_url"');
          assert.deepEqual(dubbed.call.jobIds, ["dub:made:es"]);
          assert.lengthOf(dubbed.call.assetIds, 1);

          const designed = yield* make("design_voice", {
            voice_description: "A calm guide who has seen every season",
          });
          assert.lengthOf(designed.call.assetIds, 2);
          const kept = yield* studio.execute({
            type: "tool.browse",
            campaignId,
            accountId,
            tool: "list_generated_voices",
            args: {},
          });
          assert.isTrue(kept.listing?.items.some(({ id }) => id === "one"));

          const person = {
            type: "character.save",
            campaignId,
            name: "Maya",
            kind: "character",
            description: "",
            references: [],
            primaryAssetId: null,
            rights: { status: "unknown", note: "", expiresAt: null },
          } as const;
          const characterId = idOf(yield* studio.execute(person));
          const item = kept.listing?.items.find(({ id }) => id === "one") ?? null;
          const tool = "list_generated_voices";
          const keep = { type: "character.keep", campaignId, characterId, accountId } as const;
          yield* studio.execute({ ...keep, tool, item });
          yield* studio.execute({ ...person, characterId, name: "Maya Lin" });
          const [maya] = (yield* get(studio, campaignId)).characters;
          assert.deepInclude(maya, { name: "Maya Lin" });
          assert.deepEqual(
            maya?.known?.map((entry) => [entry.tool, entry.item.id, entry.item.media]),
            [[tool, "one", null]],
          );

          yield* studio.execute({ type: "connection.disconnect", connectionId: accountId });
          assert.equal((yield* Effect.flip(ask("text_to_speech", line))).code, "blocked");
        }),
      );
    }).pipe(Effect.scoped, Effect.provide(profile)),
);

it.live("starts a company draft with a connected model and rolls back an unavailable model", () =>
  Effect.gen(function* () {
    const server = yield* providers;
    yield* running(
      server.base,
      Effect.fnUntraced(function* (studio) {
        const connection = yield* connect(studio, "higgsfield");
        const clientId = idOf(
          yield* studio.execute({
            type: "client.save",
            name: "Performance",
            currency: "USD",
            timezone: "UTC",
          }),
        );
        const create = (modelId: string, kind: "video" | "image") =>
          studio.execute({
            type: "campaign.create",
            clientId,
            name: "Saturday",
            brief: "First light",
            openingShot: { kind, video: { connectionId: connection.id, modelId, params: {} } },
          });
        const failure = yield* create("missing", "video").pipe(Effect.flip);
        assert.equal(failure.code, "not_found");
        const overview = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
        assert.lengthOf(overview.campaigns, 0);
        const modelId = "video:seedance_2_5";
        const movie = yield* get(studio, idOf(yield* create(modelId, "video")));
        const node = movie.draft.shots[0]?.nodes.find((n) => n.id === movie.view.nodeId);
        assert.equal(node?.modelId, modelId);
        assert.equal(node?.prompt, "First light");
        assert.lengthOf(movie.runs, 0);
        const picture = yield* get(studio, idOf(yield* create("missing", "image")));
        assert.equal(
          picture.draft.shots[0]?.nodes.find((n) => n.id === picture.view.nodeId)?.kind,
          "image",
        );
        assert.lengthOf(picture.runs, 0);
      }),
    );
  }).pipe(Effect.scoped, Effect.provide(profile)),
);
