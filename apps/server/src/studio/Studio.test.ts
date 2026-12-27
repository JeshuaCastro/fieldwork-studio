import { nextAction } from "./campaign.ts";
import * as TestClock from "effect/testing/TestClock";
import { prioritiesOf } from "@t3tools/shared/studio/priorities";
import { clearanceProblem } from "@t3tools/shared/studio/rights";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { studioPaths, findStudioMedia, findStudioPlayback } from "./mediaFiles.ts";
import { clientRpcRequiredScopes, WS_METHODS, AuthFilesystemReadScope } from "@t3tools/contracts";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as Deferred from "effect/Deferred";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import { FetchHttpClient } from "effect/http";
import { StudioActor } from "./actor.ts";
import * as Studio from "./Studio.ts";

const testBlender = process.env.FIELDWORK_TEST_BLENDER === "1";
const testBloodshot = process.env.FIELDWORK_TEST_BLOODSHOT === "1";

const profile = McpClientOAuth.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "fieldwork-store-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
);

const get = Effect.fn("test.getCampaign")(function* (
  studio: Studio.Studio["Service"],
  campaignId: string,
) {
  const c = Option.getOrThrow(yield* Stream.runHead(studio.campaign({ campaignId })));
  assert.isNotNull(c);
  return c;
});

/** The example arrives with its own releases and results, so measured work starts from a real campaign. */
const threeShots = Effect.fn("test.threeShots")(function* (studio: Studio.Studio["Service"]) {
  const { id: clientId } = yield* studio.execute({
    type: "client.save",
    name: "Atlas",
    timezone: "America/Los_Angeles",
    currency: "USD",
  });
  assert.isNotNull(clientId);
  const { id } = yield* studio.execute({
    type: "campaign.create",
    clientId,
    name: "Altitude",
    brief: "",
  });
  assert.isNotNull(id);
  yield* studio.execute({
    type: "edit",
    campaignId: id,
    edits: ["opening", "ridge", "summit"].map((shotId) => ({
      type: "shot.add" as const,
      shotId,
      name: shotId,
    })),
  });
  return id;
});

it.layer(profile)("Fieldwork storage", (it) => {
  it.effect(
    "creates only the submitted shot list, with the creator’s look and the first shot selected",
    () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const { id: clientId } = yield* studio.execute({
          type: "client.save",
          name: "Studio",
          currency: "USD",
          timezone: "UTC",
        });
        assert.isNotNull(clientId);
        const sequence = [
          { title: "A", prompt: "My first line" },
          { title: "B", prompt: "My second line" },
        ];
        const start = {
          type: "campaign.create",
          clientId,
          name: "Cut",
          brief: "Two shots",
        } as const;
        const { id } = yield* studio.execute({
          ...start,
          openingShot: { kind: "video", sequence, look: { lookLight: "window" }, shotId: "first" },
        });
        assert.isNotNull(id);
        const c = yield* get(studio, id);
        assert.equal(c.view.shotId, "first");
        assert.deepEqual(
          c.draft.shots.map((s) => s.nodes.find((n) => n.id === s.outputNodeId)?.prompt),
          sequence.map((s) => s.prompt),
        );
        assert.isTrue(
          c.draft.shots.every(
            (s) => s.nodes.find((n) => n.kind === "video")?.fields.lookLight === "window",
          ),
        );
        assert.isEmpty(c.runs);
        const { id: image } = yield* studio.execute({ ...start, openingShot: { kind: "image" } });
        assert.isNotNull(image);
        const picture = yield* get(studio, image);
        assert.equal(picture.view.nodeId, picture.draft.shots[0]?.outputNodeId);
      }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect(
    "fills shots from the chat's own files, once per save, and refuses any other path",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const folder = yield* fs.realPath(yield* fs.makeTempDirectoryScoped());
        const chat = path.join(folder, "chat");
        yield* fs.makeDirectory(path.join(chat, "Quiet"), { recursive: true });
        const picture = Buffer.concat([
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
          Buffer.alloc(7000),
        ]);
        const own = path.join(chat, "bad-sleep.png");
        const other = path.join(folder, "private.png");
        for (const file of [
          own,
          other,
          ...["1", "2"].map((n) => path.join(chat, "Quiet", n + ".png")),
        ])
          yield* fs.writeFile(file, picture);
        yield* fs.symlink(other, path.join(chat, "linked.png"));

        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE projection_projects(project_id TEXT, workspace_root TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_projection_turn_items(thread_id TEXT, type TEXT, status TEXT, ordinal INTEGER, payload_json TEXT)`;
        yield* sql`CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT, project_id TEXT, created_at TEXT, payload_json TEXT)`;
        yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES('chat','p','2020-01-01T00:00:00.000Z',${`{"worktreePath":"${chat}"}`})`;

        yield* Effect.gen(function* () {
          const studio = yield* Studio.Studio;
          const campaignId = yield* threeShots(studio);
          yield* studio.execute({
            type: "campaign.link",
            campaignId,
            threadId: ThreadId.make("chat"),
            projectId: null,
          });
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [{ type: "shot.update", shotId: "ridge", patch: { name: "Bad sleep" } }],
          });
          const { chat: groups } = yield* studio.execute({ type: "chat.sync", campaignId });
          assert.deepEqual(
            groups?.map((group) => [group.name, group.items.map((item) => item.name)]).toSorted(),
            [
              ["", ["bad-sleep"]],
              ["Quiet", ["1", "2"]],
            ],
          );
          const filled = yield* get(studio, campaignId);
          assert.isNotNull(filled.draft.shots[1]?.nodes[0]?.selected);
          // Undoing it is final: the next look must not put it back.
          yield* studio.execute({ type: "undo", campaignId });
          yield* studio.execute({ type: "chat.sync", campaignId });
          assert.isNull((yield* get(studio, campaignId)).draft.shots[1]?.nodes[0]?.selected);

          const to = { directionId: "quiet", name: "Quiet" };
          yield* studio.execute({
            type: "board.put",
            campaignId,
            media: ["1", "2"].map((n) => ({ chatPath: path.join(chat, "Quiet", n + ".png") })),
            to,
          });
          const c = yield* get(studio, campaignId);
          assert.lengthOf(c.draft.shots, 3);
          assert.deepEqual(
            c.draft.directions?.[0]?.shots.map((shot) => [shot.name, !!shot.nodes[0]?.selected]),
            [
              ["Frame 1", true],
              ["Frame 2", true],
            ],
          );
          for (const chatPath of [other, path.join(chat, "linked.png")]) {
            const refused = yield* Effect.flip(
              studio.execute({ type: "board.put", campaignId, media: [{ chatPath }], to }),
            );
            assert.equal(refused.code, "not_found");
          }
        }).pipe(Effect.provide(Studio.layer));
      }).pipe(Effect.scoped, Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
  it.effect("points to a batch take without treating it as a second opening", () =>
    Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const { id: campaignId } = yield* studio.execute({ type: "demo.create" });
      assert.isNotNull(campaignId);
      const run = Effect.fnUntraced(function* (nodeId: string) {
        const { id: reviewId } = yield* studio.execute({
          type: "run.review",
          campaignId,
          shotId: "opening",
          nodeId,
        });
        assert.isNotNull(reviewId);
        yield* studio.execute({ type: "run.approve", campaignId, reviewId });
      });
      yield* run("opening-image");
      yield* studio.execute({
        type: "edit",
        campaignId,
        edits: [
          {
            type: "round.add",
            shotId: "opening",
            nodeId: "opening-video",
            name: "Tempo",
            roundId: "tempo",
            variable: "action",
            versions: [{ nodeId: "slow", value: "Slow motion" }],
          },
        ],
      });
      yield* run("slow");
      const c = yield* get(studio, campaignId);
      assert.deepInclude(nextAction(c), { title: "Opening", kind: "pick", nodeId: "slow" });
      yield* studio.execute({
        type: "edit",
        campaignId,
        edits: [{ type: "round.judge", roundId: "tempo", nodeId: "slow", verdict: "cut" }],
      });
      assert.equal(nextAction(yield* get(studio, campaignId))?.kind, "make");
      yield* run("opening-video");
      assert.equal(nextAction(yield* get(studio, campaignId))?.shotId, "ridge");
    }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect(
    "keeps company preferences across currency edits and gives each project its own goal",
    () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const company = {
          type: "client.save",
          name: "Vista",
          timezone: "UTC",
          currency: "USD",
        } as const;
        const settings = {
          start: "image",
          goal: "leads",
          description: "Portraits for new clients",
        } as const;
        const { id: clientId } = yield* studio.execute({ ...company, profile: settings });
        assert.isNotNull(clientId);
        yield* studio.execute({ ...company, clientId, currency: "EUR" });
        const start = {
          type: "campaign.create",
          clientId,
          name: "Summer",
          brief: "First light",
        } as const;
        const { id: first } = yield* studio.execute(start);
        const { id: second } = yield* studio.execute({ ...start, goal: "hold" });
        assert.isNotNull(first);
        assert.isNotNull(second);
        const { client, draft } = yield* get(studio, first);
        assert.deepEqual(client.profile, settings);
        assert.equal(client.currency, "EUR");
        assert.equal(draft.primaryMetric, "leads");
        assert.equal((yield* get(studio, second)).draft.primaryMetric, "hold");
        yield* studio.execute({ ...company, clientId, profile: { ...settings, goal: "reach" } });
        assert.equal((yield* get(studio, first)).draft.primaryMetric, "leads");
      }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect(
    "keeps the pinned still for a new motion prompt and drops both takes for a new image",
    () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const { id: campaignId } = yield* studio.execute({ type: "demo.create" });
        assert.isNotNull(campaignId);
        for (const nodeId of ["opening-image", "opening-video"]) {
          const { id: reviewId }: { id: string | null } = yield* studio.execute({
            type: "run.review",
            campaignId,
            shotId: "opening",
            nodeId,
          });
          assert.isNotNull(reviewId);
          yield* studio.execute({ type: "run.approve", campaignId, reviewId });
        }
        const { id: workflowId } = yield* studio.execute({
          type: "workflow.save",
          campaignId,
          shotId: "opening",
          name: "Alpine",
          inputs: [
            { key: "0.prompt", label: "Still" },
            { key: "1.prompt", label: "Motion" },
          ],
        });
        assert.isNotNull(workflowId);
        for (const key of ["1.prompt", "0.prompt"])
          yield* studio.execute({
            type: "workflow.use",
            campaignId,
            workflowId,
            values: [{ key, value: "Different" }],
          });
        const { draft, runs } = yield* get(studio, campaignId);
        const original = draft.shots[0]?.nodes[0]?.selected;
        assert.isOk(original);
        const motion = draft.shots.at(-2)?.nodes;
        assert.equal(motion?.[0]?.selected?.assetId, original?.assetId);
        assert.notEqual(motion?.[0]?.selected?.takeId, original?.takeId);
        assert.isNull(motion?.[1]?.selected);
        assert.isTrue(draft.shots.at(-1)?.nodes.every((node) => node.selected === null));
        assert.lengthOf(runs, 2);
      }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect(
    "reuses a pinned graph or a prior cut for this client only, without reusing approvals",
    () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const campaignId = yield* threeShots(studio);
        const source = yield* get(studio, campaignId);
        const { id: target } = yield* studio.execute({
          type: "campaign.create",
          clientId: source.client.id,
          name: "Next month",
          brief: "",
        });
        assert.isNotNull(target);
        const other = yield* threeShots(studio);
        yield* studio.execute({
          type: "edit",
          campaignId,
          edits: [
            {
              type: "node.update",
              shotId: "opening",
              nodeId: "opening-image",
              patch: { prompt: "Product wide" },
            },
            { type: "shot.update", shotId: "opening", patch: { approval: "approved" } },
            { type: "shot.lock", shotId: "opening", locked: true },
          ],
        });
        const { id: versionId } = yield* studio.execute({
          type: "version.create",
          campaignId,
          name: "Spring",
          render: false,
        });
        assert.isNotNull(versionId);
        const save = {
          type: "workflow.save",
          campaignId,
          name: "Intro",
          shotId: "opening",
          inputs: [{ key: "0.prompt", label: "Product" }],
        } as const;
        const { id } = yield* studio.execute(save);
        assert.isNotNull(id);
        const { id: v2 } = yield* studio.execute({
          ...save,
          name: "Product reveal",
          previousId: id,
        });
        assert.isNotNull(v2);
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...save, previousId: id }))).code,
          "stale",
        );
        const apply = {
          type: "workflow.use",
          campaignId: target,
          workflowId: id,
          values: [{ key: "0.prompt", value: "Close-up" }],
        } as const;
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...apply, campaignId: other }))).code,
          "not_found",
        );
        assert.equal(
          (yield* Effect.flip(
            studio.execute({ ...apply, values: [{ key: "1.prompt", value: "Sneak" }] }),
          )).code,
          "invalid",
        );
        const applied = yield* studio.execute(apply);
        const next = yield* get(studio, target);
        const shot = next.draft.shots[0];
        assert.isDefined(shot);
        assert.equal(next.view.shotId, applied.id);
        assert.equal(shot.origin?.workflowId, id);
        assert.equal(shot.origin?.label, "Intro v1");
        assert.equal(shot.locked, false);
        assert.equal(shot.approval, "none");
        assert.isDefined(shot.nodes[0]);
        assert.equal(shot.nodes[0].prompt, "Close-up");
        assert.deepEqual(shot.nodes[1]?.startFrame, { type: "follow", nodeId: shot.nodes[0].id });
        assert.isEmpty(next.runs);
        assert.equal(next.workflows?.[0]?.shot.nodes[0]?.prompt, "Product wide");
        yield* studio.execute({ type: "undo", campaignId: target });
        assert.isEmpty((yield* get(studio, target)).draft.shots);
        const archive = {
          type: "workflow.archive",
          campaignId: target,
          workflowId: v2,
          archived: true,
        } as const;
        const offered = Effect.map(
          studio.overview().pipe(Stream.take(1), Stream.runCollect),
          (all) => [...all][0]?.workflows?.filter((w) => w.clientId === source.client.id) ?? [],
        );
        const [summary, ...older] = yield* offered;
        assert.isEmpty(older);
        assert.equal(summary?.id, v2);
        assert.deepEqual(
          summary?.inputs.map(({ kind, label, value }) => [kind, label, value]),
          [["text", "Product", "Product wide"]],
        );
        yield* studio.execute(archive);
        assert.isEmpty(yield* offered);
        assert.equal((yield* Effect.flip(studio.execute(apply))).code, "not_found");
        yield* studio.execute({ ...archive, archived: false });
        const list = yield* studio.execute({ type: "library.decisions", campaignId: target });
        assert.equal(list.decisions?.[0]?.name, "Spring");
        assert.isEmpty(
          (yield* studio.execute({ type: "library.decisions", campaignId: other })).decisions,
        );
        const reuse = {
          type: "library.reuse",
          campaignId: target,
          sourceCampaignId: campaignId,
          versionId,
          shotId: "opening",
        } as const;
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...reuse, campaignId: other }))).code,
          "not_found",
        );
        yield* studio.execute(reuse);
        const copied = (yield* get(studio, target)).draft.shots[0];
        assert.equal(copied?.origin?.versionId, versionId);
        assert.equal(copied?.nodes[0]?.prompt, "Product wide");
        assert.equal(copied?.approval, "none");
        assert.isTrue((yield* get(studio, campaignId)).draft.shots[0]?.locked);
      }).pipe(Effect.provide(Studio.layer)),
  );

  it.effect(
    "keeps draft undo/redo across a server restart, branches on edit and preserves plan items",
    () =>
      Effect.gen(function* () {
        const campaignId = yield* Effect.gen(function* () {
          const studio = yield* Studio.Studio;
          const { id } = yield* studio.execute({ type: "demo.create" });
          assert.isNotNull(id);
          yield* studio.execute({
            type: "edit",
            campaignId: id,
            edits: [{ type: "shot.update", shotId: "opening", patch: { durationFrames: 60 } }],
          });
          yield* studio.execute({
            type: "plan.save",
            campaignId: id,
            title: "Review",
            kind: "review",
            dueAt: "2026-12-22T00:00:00Z",
            done: false,
          });
          yield* studio.execute({ type: "undo", campaignId: id });
          return id;
        }).pipe(Effect.provide(Studio.layer));
        yield* Effect.gen(function* () {
          const studio = yield* Studio.Studio;
          const restored = yield* get(studio, campaignId);
          assert.equal(restored.draft.shots[0]?.durationFrames, 90);
          assert.equal(restored.plan[0]?.title, "Review");
          assert.isNotNull(restored.redo);
          yield* studio.execute({ type: "instruct", campaignId, text: "Redo" });
          assert.equal((yield* get(studio, campaignId)).draft.shots[0]?.durationFrames, 60);
          yield* studio.execute({ type: "undo", campaignId });
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [{ type: "shot.lock", shotId: "opening", locked: true }],
          });
          assert.isNull((yield* get(studio, campaignId)).redo);
          assert.equal(
            (yield* Effect.flip(studio.execute({ type: "redo", campaignId }))).code,
            "invalid",
          );
        }).pipe(Effect.provide(Studio.layer));
      }),
  );
  it.effect("shares profiles only within the client and refuses stale sibling updates", () =>
    Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const create = Effect.fn("client")(function* (name: string) {
        const { id } = yield* studio.execute({
          type: "client.save",
          name,
          timezone: "America/Los_Angeles",
          currency: "USD",
        });
        assert.isNotNull(id);
        return id;
      });
      const campaign = Effect.fn("campaign")(function* (clientId: string, name: string) {
        const { id } = yield* studio.execute({
          type: "campaign.create",
          clientId,
          name,
          brief: "",
        });
        assert.isNotNull(id);
        return id;
      });
      const brand = yield* create("Atlas");
      const first = yield* campaign(brand, "Summer");
      const second = yield* campaign(brand, "Fall");
      const unrelated = yield* campaign(yield* create("Oaks"), "Fall");
      const old = yield* get(studio, second);
      const save = {
        type: "character.save" as const,
        campaignId: first,
        name: "Morgan",
        description: "Neutral wardrobe",
        kind: "actor" as const,
        references: [],
        primaryAssetId: null,
        rights: { status: "pending" as const, note: "Awaiting signature", expiresAt: null },
      };
      const { id } = yield* studio.execute(save);
      assert.isNotNull(id);
      assert.equal((yield* get(studio, second)).characters[0]?.id, id);
      assert.isEmpty((yield* get(studio, unrelated)).characters);
      const stale = yield* Effect.flip(
        studio.execute({
          ...save,
          campaignId: second,
          characterId: id,
          expectedRevision: old.revision,
        }),
      );
      assert.equal(stale.code, "stale");
      const cross = yield* Effect.flip(
        studio.execute({ ...save, campaignId: unrelated, characterId: id }),
      );
      assert.equal(cross.code, "not_found");
      const product = yield* studio.execute({ ...save, kind: "product", name: "Serum" });
      assert.isNotNull(product.id);
      const profile = { accent: "Glasgow", approvedProductIds: [product.id] };
      yield* studio.execute({ ...save, characterId: id, profile });
      // Older clients and the assistant do not send a profile, and must not erase one.
      yield* studio.execute({ ...save, characterId: id, name: "Morgan Lee" });
      const person = Effect.map(get(studio, second), (c) => c.characters.find((p) => p.id === id));
      assert.deepInclude(yield* person, { name: "Morgan Lee", profile });
      const foreign = yield* Effect.flip(
        studio.execute({ ...save, campaignId: unrelated, name: "Ira", profile }),
      );
      assert.equal(foreign.code, "invalid");
      yield* studio.execute({
        type: "character.remove",
        campaignId: first,
        characterId: product.id,
      });
      // Approving only a product that is gone must not turn into approving any product.
      assert.deepEqual((yield* person)?.profile, { accent: "Glasgow", approvedProductIds: [] });
    }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect(
    "adds a person to a company from one picture, once someone says they may be shown",
    () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { root } = yield* studioPaths();
        const { id: clientId } = yield* studio.execute({
          type: "client.save",
          name: "Atlas",
          timezone: "UTC",
          currency: "USD",
        });
        assert.isNotNull(clientId);
        const { id: campaignId } = yield* studio.execute({
          type: "campaign.create",
          clientId,
          name: "Casting",
          brief: "",
        });
        assert.isNotNull(campaignId);
        const file = path.join(root, "morgan.png");
        yield* fs.writeFile(
          file,
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
            "base64",
          ),
        );
        const { id: assetId } = yield* studio.execute({
          type: "media.import",
          campaignId,
          from: { type: "path", path: file },
        });
        assert.isNotNull(assetId);
        const add = {
          type: "person.create" as const,
          clientId,
          name: "Morgan",
          kind: "actor" as const,
          description: "",
          from: { type: "asset" as const, assetId },
          rights: { status: "cleared" as const, note: "Agreed", expiresAt: null },
        };
        const byAgent = studio.execute(add).pipe(Effect.provideService(StudioActor, "assistant"));
        assert.equal((yield* Effect.flip(byAgent)).code, "blocked");
        const silent = studio.execute({ ...add, rights: { ...add.rights, note: " " } });
        assert.equal((yield* Effect.flip(silent)).code, "invalid");
        const size = { height: 175 };
        yield* studio.execute({ ...add, role: "Full body", size });
        const c = yield* get(studio, campaignId);
        assert.lengthOf(c.assets, 1);
        assert.equal(c.assets[0]?.rights.status, "cleared");
        assert.deepInclude(c.characters[0], { name: "Morgan", primaryAssetId: assetId });
        assert.deepInclude(c.characters[0]?.references[0], {
          approval: "approved",
          role: "Full body",
        });
        assert.deepEqual(c.characters[0]?.profile?.size, size);
      }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect(
    "brings a task into the open overview when its reminder falls due without an edit",
    () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        yield* TestClock.setTime(Date.parse("2026-12-21T11:59:00Z"));
        const campaignId = yield* threeShots(studio);
        yield* studio.execute({
          type: "plan.save",
          campaignId,
          title: "Check the opening",
          kind: "review",
          dueAt: "2026-12-23T12:00:00Z",
          done: false,
        });
        const ready = yield* Deferred.make<void>();
        const observed = yield* studio.overview().pipe(
          Stream.map((view) =>
            view.priorities.some(
              (p) => p.campaignId === campaignId && p.title === "Check the opening",
            ),
          ),
          Stream.tap(() => Deferred.succeed(ready, undefined)),
          Stream.take(2),
          Stream.runCollect,
          Effect.forkChild,
        );
        yield* Deferred.await(ready);
        yield* TestClock.adjust("1 minute");
        assert.deepEqual(yield* Fiber.join(observed), [false, true]);
      }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect("links a thread once, streams changes and rolls back duplicate creation", () =>
    Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const threadId = ThreadId.make("studio-thread");
      const ready = yield* Deferred.make<void>();
      const observed = yield* studio.campaign({ threadId }).pipe(
        Stream.tap(() => Deferred.succeed(ready, undefined)),
        Stream.map((c) => c?.id ?? null),
        Stream.take(2),
        Stream.runCollect,
        Effect.forkChild,
      );
      yield* Deferred.await(ready);
      const result = yield* studio.execute({ type: "demo.create", threadId });
      assert.deepEqual(yield* Fiber.join(observed), [null, result.id]);
      const before = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
      const error = yield* Effect.flip(studio.execute({ type: "demo.create", threadId }));
      assert.equal(error.code, "blocked");
      const after = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
      assert.equal(before.clients.length, after.clients.length);
      assert.equal(before.campaigns.length, after.campaigns.length);
    }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect("rejects stale edits and partial batches, keeps the selection outside history", () =>
    Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const { id } = yield* studio.execute({ type: "demo.create" });
      assert.isNotNull(id);
      yield* studio.execute({ type: "view", campaignId: id, shotId: "summit", task: "video" });
      const bad = yield* Effect.flip(
        studio.execute({
          type: "edit",
          campaignId: id,
          expectedRevision: 0,
          edits: [
            { type: "shot.lock", shotId: "summit", locked: true },
            { type: "shot.update", shotId: "summit", patch: { durationFrames: 22 } },
          ],
        }),
      );
      assert.equal(bad.code, "locked");
      const before = yield* get(studio, id);
      assert.isNull(before.undo);
      assert.equal(before.view.shotId, "summit");
      assert.isFalse(before.draft.shots[2]?.locked);
      yield* studio.execute({
        type: "edit",
        campaignId: id,
        expectedRevision: 0,
        edits: [{ type: "shot.lock", shotId: "summit", locked: true }],
      });
      assert.equal(
        (yield* Effect.flip(studio.execute({ type: "undo", campaignId: id, expectedRevision: 0 })))
          .code,
        "stale",
      );
      assert.isFalse(
        (yield* studio.execute({
          type: "instruct",
          campaignId: id,
          text: "Invent an alpine campaign",
        })).handled,
      );
      assert.equal((yield* get(studio, id)).revision, 1);
    }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect(
    "copies a still once, cleans up failed imports and keeps the file when its take is undone",
    () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const paths = yield* studioPaths();
        const file = path.join(paths.root, "example.png");
        const { id } = yield* studio.execute({ type: "demo.create" });
        assert.isNotNull(id);
        const bytes = Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          "base64",
        );
        yield* fs.writeFile(file, bytes);
        const cmd = {
          type: "media.import",
          campaignId: id,
          from: { type: "path", path: file },
          use: { shotId: "opening", nodeId: "opening-image", as: "take" },
        } as const;
        assert.include(
          clientRpcRequiredScopes(WS_METHODS.studioExecute, cmd),
          AuthFilesystemReadScope,
        );
        yield* studio.execute(cmd);
        const c = yield* get(studio, id);
        const asset = c.assets[0];
        assert.isDefined(asset);
        assert.equal(asset.width, 1);
        assert.lengthOf(asset.sha256, 64);
        assert.equal(c.draft.shots[0]?.nodes[0]?.selected?.assetId, asset.id);
        yield* studio.execute({ type: "undo", campaignId: id });
        const reverted = yield* get(studio, id);
        assert.isNull(reverted.draft.shots[0]?.nodes[0]?.selected);
        assert.lengthOf(reverted.takes, 1);
        const folders = yield* fs.readDirectory(paths.media);
        const invalid = yield* Effect.flip(
          studio.execute({ ...cmd, use: { ...cmd.use, nodeId: "opening-video" } }),
        );
        assert.equal(invalid.code, "invalid");
        yield* studio.execute({
          type: "edit",
          campaignId: id,
          edits: [{ type: "shot.lock", shotId: "opening", locked: true }],
        });
        assert.equal((yield* Effect.flip(studio.execute(cmd))).code, "locked");
        assert.deepEqual(yield* fs.readDirectory(paths.media), folders);
        assert.lengthOf((yield* get(studio, id)).assets, 1);
        yield* fs.remove(file);
        const stored = yield* findStudioMedia(asset.id);
        assert.isNotNull(stored);
        assert.deepEqual(Buffer.from(yield* fs.readFile(stored.path)), bytes);
        assert.isNull(yield* findStudioMedia("../studio"));
      }).pipe(Effect.provide(Studio.layer)),
  );
  it.effect("makes an episode missed while closed once, and stops when the ideas run out", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(Date.parse("2025-03-03T12:00:00Z"));
      const { campaignId, first } = yield* Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const { id } = yield* studio.execute({ type: "demo.create" });
        assert.isNotNull(id);
        yield* studio.execute({
          type: "series.save",
          campaignId: id,
          name: "Morning lines",
          shotId: "opening",
          nodeId: "opening-image",
          variable: "action",
          model: null,
          ideas: ["One", "Two", "Three"],
          perEpisode: 2,
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          timeOfDay: "09:00",
          autoCredits: null,
          paused: false,
        });
        const nextAt = (yield* get(studio, id)).series?.[0]?.nextAt;
        assert.isOk(nextAt);
        return { campaignId: id, first: Date.parse(nextAt) };
      }).pipe(Effect.provide(Studio.layer));

      const day = 86_400_000;
      yield* TestClock.setTime(first + 3.5 * day);
      yield* Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const seriesAt = (episodes: number, stopped: boolean) =>
          studio.campaign({ campaignId }).pipe(
            Stream.filter((c) => {
              const series = c?.series?.[0];
              return series?.episodes === episodes && (series.problem !== null) === stopped;
            }),
            Stream.runHead,
            Effect.map(Option.getOrThrow),
          );
        const late = yield* seriesAt(1, false);
        assert.lengthOf(late?.draft.rounds?.[0]?.versions ?? [], 2);
        const [series] = late?.series ?? [];
        assert.deepEqual(series?.ideas, ["Three"]);
        assert.equal(Date.parse(series?.nextAt ?? ""), first + 4 * day);
        yield* TestClock.setTime(first + 4 * day + 60_000);
        yield* seriesAt(2, false);
        yield* TestClock.setTime(first + 5 * day + 60_000);
        const [dry] = (yield* seriesAt(2, true))?.series ?? [];
        assert.isOk(dry);
        yield* studio.execute({ type: "series.remove", campaignId, seriesId: dry.id });
      }).pipe(Effect.provide(Studio.layer));
    }),
  );
  if (process.env.FIELDWORK_TEST_FFMPEG === "1")
    it.effect(
      "checks manual ad matches without publishing and stores TikTok and Google reports independently",
      () =>
        Effect.gen(function* () {
          const studio = yield* Studio.Studio;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const path = yield* Path.Path;
          yield* TestClock.setTime(Date.parse("2026-12-03T16:00:00Z"));
          const campaignId = yield* threeShots(studio);
          const file = path.join((yield* studioPaths()).root, "ad.mp4");
          yield* spawner.string(
            ChildProcess.make("ffmpeg", [
              "-loglevel",
              "error",
              "-f",
              "lavfi",
              "-i",
              "color=c=red:s=32x32:r=30:d=15",
              "-c:v",
              "mpeg4",
              file,
            ]),
          );
          const assetId = (yield* studio.execute({
            type: "media.import",
            campaignId,
            from: { type: "path", path: file },
          })).id;
          assert.isNotNull(assetId);
          yield* studio.execute({
            type: "media.rights",
            campaignId,
            assetId,
            rights: { status: "cleared", expiresAt: null, note: "Original test material" },
          });
          const versionId = (yield* studio.execute({
            type: "version.create",
            campaignId,
            name: "Test cut",
            render: false,
          })).id;
          assert.isNotNull(versionId);
          yield* studio.execute({
            type: "version.master",
            versionId,
            campaignId,
            assetId,
            mappingConfirmed: true,
          });
          yield* studio.execute({ type: "version.approve", versionId, campaignId, approved: true });
          const day = "2026-12-01",
            externalId = "7112333444555666777";
          const window = { from: day, to: day };
          for (const network of ["tiktok_ads", "google_ads"] as const) {
            const google = network === "google_ads";
            const accountId = google ? "123-456-7890" : "1234567890";
            const releaseId: string | null = (yield* studio.execute({
              type: "release.save",
              campaignId,
              versionId,
              name: network,
              channel: network,
              accountId,
              caption: "Watch",
              offer: "",
              landingUrl: "https://example.org/product",
              scheduledAt: null,
              checkpointDays: 3,
              publisher: "manual",
              controlReleaseId: null,
              hypothesis: "",
            })).id;
            assert.isNotNull(releaseId);
            yield* studio.execute({ type: "release.approve", campaignId, releaseId });
            yield* studio.execute({ type: "release.publish", campaignId, releaseId });
            const ready = (yield* get(studio, campaignId)).releases.find((r) => r.id === releaseId);
            assert.equal(ready?.status, "awaiting_confirmation");
            assert.include(
              ready?.trackedUrl ?? "",
              google ? "utm_source=google" : "utm_source=tiktok",
            );
            const text = google
              ? "Ad report\nCustomer ID,Ad ID,Day,Cost,Impr.,Clicks,Conversions,Conv. value\n123-456-7890," +
                externalId +
                "," +
                day +
                ",20.25,180,18,1.75,110"
              : "Advertiser ID,Ad ID,By Day,Cost,Impressions,Clicks (destination),2-second video views,Purchases (website),Purchase value\n1234567890," +
                externalId +
                "," +
                day +
                ",35,150,20,111,5,245";
            const report = {
              type: "results.import",
              name: network + ".csv",
              campaignId,
              kind: "ads_csv",
              preview: true,
              ad: { network, purchaseConversions: google },
              accountId,
              text,
            } as const;
            const preview = (yield* studio.execute(report)).preview;
            assert.equal(preview?.linked, 0);
            assert.equal(preview?.unlinkedAds?.[0]?.id, externalId);
            const linked = { ...report, linkAds: [{ releaseId, externalId, firstDay: day }] };
            assert.equal((yield* studio.execute(linked)).preview?.linked, 1);
            const write = { ...linked, preview: false };
            assert.equal(
              (yield* Effect.flip(
                studio.execute(write).pipe(Effect.provideService(StudioActor, "assistant")),
              )).code,
              "blocked",
            );
            assert.equal(
              (yield* Effect.flip(
                studio.execute({ ...write, text: text.replace(externalId, "6677") }),
              )).code,
              "invalid",
            );
            assert.equal(
              (yield* get(studio, campaignId)).releases.find((r) => r.id === releaseId)?.status,
              "awaiting_confirmation",
            );
            yield* studio.execute(write);
            assert.equal((yield* studio.execute(report)).preview?.replacements, 1);
            yield* studio.execute({ ...report, preview: false });
          }
          const report = yield* studio.report({ campaignId, window });
          assert.lengthOf(report.rows, 2);
          const [tiktok, google] = report.rows;
          assert.equal(tiktok?.ad?.twoSecondPlays, 111);
          assert.isNull(tiktok?.threeSecondPlays);
          assert.equal(tiktok?.outboundClicks, 20);
          assert.equal(tiktok?.ad?.purchaseValueCents, 24500);
          assert.equal(google?.ad?.clicks, 18);
          assert.isNull(google?.outboundClicks);
          assert.equal(google?.platformPurchases, 1.75);
          assert.equal(google?.ad?.purchaseValueCents, 11000);
          assert.equal(report.total.spendCents, 5525);
          assert.isNull(report.total.platformPurchases);
          assert.equal(report.unboundSpendCents, 0);
          assert.notInclude(report.definition, "1-day click");
        }).pipe(Effect.provide(Studio.layer)),
    );
  if (process.env.FIELDWORK_TEST_FFMPEG === "1")
    it.effect(
      "links two actual local movies, imports repeatable evidence and branches from a frozen cut",
      () =>
        Effect.gen(function* () {
          const studio = yield* Studio.Studio;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const path = yield* Path.Path;
          const { root } = yield* studioPaths();
          yield* TestClock.setTime(Date.parse("2025-03-02T12:00:00Z"));
          const campaignId = yield* threeShots(studio);
          const day = "2025-03-01";
          const window = { from: day, to: day };
          const tags: string[] = [];
          for (const color of ["red", "blue"]) {
            const file = path.join(root, color + ".mp4");
            yield* spawner.string(
              ChildProcess.make("ffmpeg", [
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=" + color + ":s=32x32:r=30:d=15",
                "-c:v",
                "mpeg4",
                file,
              ]),
            );
            const { id: assetId }: { id: string | null } = yield* studio.execute({
              type: "media.import",
              campaignId,
              from: { type: "path", path: file },
            });
            assert.isNotNull(assetId);
            const movie = (yield* get(studio, campaignId)).assets.find((a) => a.id === assetId);
            assert.equal(movie?.durationSeconds, 15);
            assert.equal(movie?.width, 32);
            yield* studio.execute({
              type: "media.rights",
              campaignId,
              assetId,
              rights: { status: "cleared", expiresAt: null, note: "Test footage" },
            });
            yield* studio.execute({
              type: "edit",
              campaignId,
              edits: [{ type: "shot.update", shotId: "opening", patch: { name: color } }],
            });
            const { id: versionId }: { id: string | null } = yield* studio.execute({
              type: "version.create",
              campaignId,
              name: color,
              render: false,
            });
            assert.isNotNull(versionId);
            yield* studio.execute({
              type: "version.master",
              versionId,
              assetId,
              campaignId,
              mappingConfirmed: true,
            });
            yield* studio.execute({
              type: "version.approve",
              campaignId,
              versionId,
              approved: true,
            });
            const { id: releaseId }: { id: string | null } = yield* studio.execute({
              type: "release.save",
              campaignId,
              versionId,
              name: color,
              channel: "meta_ads",
              accountId: "a",
              caption: color,
              offer: "",
              landingUrl: "https://example.org/test",
              scheduledAt: null,
              checkpointDays: 3,
              publisher: "manual",
              controlReleaseId: null,
              hypothesis: "",
            });
            assert.isNotNull(releaseId);
            yield* studio.execute({ type: "release.approve", campaignId, releaseId });
            assert.equal(
              (yield* Effect.flip(
                studio.execute({
                  type: "version.master",
                  versionId,
                  assetId,
                  campaignId,
                  mappingConfirmed: false,
                }),
              )).code,
              "locked",
            );
            yield* studio.execute({ type: "release.publish", campaignId, releaseId });
            yield* studio.execute({
              type: "release.confirm",
              campaignId,
              releaseId,
              externalId: color,
              accountId: "a",
              effectiveFrom: day,
            });
            const release = (yield* get(studio, campaignId)).releases.at(-1);
            assert.isDefined(release);
            assert.equal(release.frozen?.sha256, movie?.sha256);
            tags.push(release.tag);
          }
          const ads = {
            type: "results.import",
            campaignId,
            kind: "ads_csv",
            name: "ads",
            accountId: "a",
            text: "Ad ID,Day,Spend,Purchases\nred,2025-03-01,400,40\nblue,2025-03-01,600,30",
            preview: false,
          } as const;
          assert.equal((yield* studio.execute({ ...ads, preview: true })).preview?.rows, 2);
          assert.isNull((yield* studio.report({ campaignId, window })).total.spendCents);
          yield* studio.execute(ads);
          yield* studio.execute(ads);
          const orders = {
            ...ads,
            kind: "orders_csv",
            accountId: "store",
            text:
              "Order ID,Created at,utm_content,Financial status,Visit age seconds,Total\n1,2025-03-01," +
              tags[0] +
              ",paid,3600,20\n2,2025-03-01,,paid,0,25",
          } as const;
          yield* studio.execute(orders);
          assert.isNull((yield* studio.report({ campaignId, window })).total.storeOrders);
          yield* studio.execute({ ...orders, completeWindow: window });
          const report = yield* studio.report({ campaignId, window });
          assert.equal(report.total.spendCents, 100000);
          assert.equal(report.total.platformPurchases, 70);
          assert.equal(report.total.storeOrders, 1);
          assert.equal(report.unmatchedOrders, 1);
          assert.isTrue(report.settling);
          const { id: early } = yield* studio.execute({
            type: "finding.create",
            campaignId,
            window,
          });
          assert.isNotNull(early);
          assert.equal(
            (yield* Effect.flip(
              studio.execute({ type: "finding.try", campaignId, findingId: early }),
            )).code,
            "blocked",
          );
          yield* studio.execute({ type: "finding.dismiss", campaignId, findingId: early });
          const recheck = prioritiesOf(yield* get(studio, campaignId), "2025-03-04T13:00:00Z").find(
            (item) => item.id === "recheck-" + early,
          );
          assert.equal(recheck?.dueAt, "2025-03-04T12:00:00.000Z");
          yield* TestClock.setTime(Date.parse("2025-03-05T12:00:00Z"));
          assert.isFalse((yield* studio.report({ campaignId, window })).settling);
          const { id: superseded } = yield* studio.execute({
            type: "finding.create",
            campaignId,
            window,
          });
          assert.isNotNull(superseded);
          yield* studio.execute(ads);
          assert.equal(
            (yield* Effect.flip(
              studio.execute({ type: "finding.try", campaignId, findingId: superseded }),
            )).code,
            "stale",
          );
          const { id: findingId } = yield* studio.execute({
            type: "finding.create",
            campaignId,
            window,
          });
          assert.isNotNull(findingId);
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [
              {
                type: "campaign.update",
                patch: {
                  brief: "Revised",
                  objective: "Try it",
                  audience: "Returning visitors",
                  offer: "Summer",
                  landingUrl: "https://example.org/summer",
                },
              },
            ],
          });
          yield* studio.execute({
            type: "finding.try",
            campaignId,
            findingId,
            hypothesis: "Try a tighter opening",
          });
          const next = yield* get(studio, campaignId);
          assert.match(next.versions.at(-1)?.name ?? "", /^Before /u);
          assert.equal(next.draft.shots[0]?.name, "red");
          assert.equal(next.draft.brief, "Revised");
          assert.equal(next.draft.audience, "Returning visitors");
          assert.equal(next.draft.offer, "Summer");
          assert.equal(next.draft.landingUrl, "https://example.org/summer");
          assert.equal(next.draft.objective, "Try it");
          assert.isTrue(next.draft.shots[1]?.locked);
          assert.equal(next.draft.test?.controlVersionId, next.versions[0]?.id);
          yield* studio.execute({ ...ads, text: ads.text.replace("400,40", "500,40") });
          assert.equal((yield* studio.report({ campaignId, window })).total.spendCents, 110000);
          const decisions = (yield* studio.execute({ type: "library.decisions", campaignId }))
            .decisions;
          const evidence = decisions
            ?.find((item) => item.versionId === next.draft.test?.controlVersionId)
            ?.findings.find((f) => f.id === findingId);
          assert.equal(evidence?.status, "used");
          assert.equal(
            evidence?.rows.reduce((sum, row) => sum + (row.spendCents ?? 0), 0),
            100000,
          );
          assert.equal(
            (yield* get(studio, campaignId)).findings.at(-1)?.evidence.total.spendCents,
            100000,
          );
        }).pipe(Effect.provide(Studio.layer)),
    );
  it.effect(
    "keeps a still when changing video payer and invalidates stale or reused approvals",
    () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const { id: campaignId } = yield* studio.execute({ type: "demo.create" });
        assert.isNotNull(campaignId);
        const shotId = "opening";
        const image = { campaignId, shotId, nodeId: "opening-image" };
        const video = { campaignId, shotId, nodeId: "opening-video" };
        const { id: still } = yield* studio.execute({ type: "run.review", ...image });
        assert.isNotNull(still);
        yield* studio.execute({ type: "run.approve", campaignId, reviewId: still });
        assert.equal(
          (yield* Effect.flip(studio.execute({ type: "run.approve", campaignId, reviewId: still })))
            .code,
          "stale",
        );
        const connectionId = campaignId + "/fuser";
        yield* studio.execute({
          type: "edit",
          campaignId,
          edits: [
            { type: "node.model", shotId, nodeId: video.nodeId, connectionId, modelId: "kling" },
          ],
        });
        yield* studio.execute({
          type: "instruct",
          campaignId,
          text: "Use Kling 3.0 at 10 seconds",
        });
        const { id: reviewId } = yield* studio.execute({ type: "run.review", ...video });
        assert.isNotNull(reviewId);
        const before = yield* get(studio, campaignId);
        const review = before.reviews.at(-1);
        assert.equal(review?.snapshot.params.duration, 10);
        assert.equal(review?.snapshot.connectionId, connectionId);
        assert.equal(review?.snapshot.inputs[0]?.crossesFrom, "Higgsfield");
        assert.isFalse(review?.snapshot.inputs[0]?.transfers);
        yield* studio.execute({
          type: "edit",
          campaignId,
          edits: [
            {
              type: "node.update",
              shotId,
              nodeId: video.nodeId,
              patch: { params: { duration: 5 } },
            },
          ],
        });
        assert.equal(
          (yield* Effect.flip(studio.execute({ type: "run.approve", campaignId, reviewId }))).code,
          "stale",
        );
        const { id: fresh } = yield* studio.execute({ type: "run.review", ...video });
        assert.isNotNull(fresh);
        yield* studio.execute({ type: "connection.disconnect", connectionId });
        assert.equal(
          (yield* Effect.flip(studio.execute({ type: "run.approve", campaignId, reviewId: fresh })))
            .code,
          "stale",
        );
        const after = yield* get(studio, campaignId);
        assert.equal(after.takes.length, 1);
        assert.equal(after.runs[0]?.chargedCredits, 0);
        assert.equal(after.connections[0]?.status, "connected");
      }).pipe(Effect.provide(Studio.layer)),
  );
  if (process.env.FIELDWORK_TEST_FFMPEG === "1")
    it.effect("checks the host on a disposable pattern without changing the project", () =>
      Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        const fs = yield* FileSystem.FileSystem;
        const campaignId = yield* threeShots(studio);
        const before = yield* get(studio, campaignId);
        const cmd = { type: "footage.check", campaignId } as const;
        assert.include(
          clientRpcRequiredScopes(WS_METHODS.studioExecute, cmd),
          AuthFilesystemReadScope,
        );
        const { videoTools } = yield* studio.execute(cmd);
        assert.isDefined(videoTools);
        assert.isTrue(videoTools.video);
        assert.isTrue(videoTools.zip);
        assert.isBoolean(videoTools.motion);
        assert.isBoolean(videoTools.blender);
        if (testBlender) assert.isTrue(videoTools.blender);
        if (testBloodshot) assert.isTrue(videoTools.motion);
        assert.deepEqual((yield* get(studio, campaignId)).assets, before.assets);
        assert.equal((yield* get(studio, campaignId)).revision, before.revision);
        assert.isFalse(
          (yield* fs.readDirectory((yield* studioPaths()).work)).some((s) =>
            s.startsWith("probe-"),
          ),
        );
      }).pipe(Effect.provide(Studio.layer)),
    );
  if (process.env.FIELDWORK_TEST_FFMPEG === "1")
    it.effect(
      "renders the saved trim points and exports relinkable sources, captions and an EDL",
      () =>
        Effect.gen(function* () {
          const studio = yield* Studio.Studio;
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
          const campaignId = yield* threeShots(studio);
          const paths = yield* studioPaths();
          const input = path.join(paths.root, "source.mp4");
          yield* spawner.string(
            ChildProcess.make("ffmpeg", [
              "-loglevel",
              "error",
              "-f",
              "lavfi",
              "-i",
              "testsrc2=s=96x64:r=30:d=2",
              "-f",
              "lavfi",
              "-i",
              "sine=d=2",
              "-c:v",
              "mpeg4",
              input,
            ]),
          );
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [
              {
                type: "campaign.update",
                patch: {
                  format: { width: 96, height: 64, fps: 30 },
                  captions: [{ startFrame: 0, endFrame: 20, text: "Alpine" }],
                },
              },
              { type: "shot.remove", shotId: "summit" },
              {
                type: "shot.update",
                shotId: "opening",
                patch: { durationFrames: 14, sourceInFrame: 10 },
              },
              {
                type: "shot.update",
                shotId: "ridge",
                patch: {
                  durationFrames: 16,
                  sourceInFrame: 30,
                  overlay: {
                    text: "A & B <test>",
                    position: "top",
                    style: "label",
                    color: "#FFFFFF",
                  },
                },
              },
            ],
          });
          for (const shotId of ["opening", "ridge"]) {
            yield* studio.execute({
              type: "media.import",
              campaignId,
              from: { type: "path", path: input },
              use: { as: "take", shotId, nodeId: shotId + "-video" },
            });
          }
          const line = path.join(paths.root, "line.wav");
          yield* spawner.string(
            ChildProcess.make("ffmpeg", [
              "-loglevel",
              "error",
              "-f",
              "lavfi",
              "-i",
              "sine=frequency=440:duration=3",
              line,
            ]),
          );
          const { id: voiceAssetId } = yield* studio.execute({
            type: "media.import",
            campaignId,
            from: { type: "path", path: line },
          });
          assert.isNotNull(voiceAssetId);
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [{ type: "shot.update", shotId: "opening", patch: { voiceAssetId } }],
          });
          const { id: versionId } = yield* studio.execute({
            type: "version.create",
            campaignId,
            render: false,
          });
          assert.isNotNull(versionId);
          yield* studio.execute({
            type: "edit",
            campaignId,
            edits: [{ type: "shot.remove", shotId: "ridge" }],
          });
          const { id } = yield* studio.execute({ type: "version.render", campaignId, versionId });
          const cut = yield* get(studio, campaignId);
          const movie = cut.assets.find((a) => a.id === id);
          assert.equal(movie?.width, 96);
          assert.equal(movie?.durationSeconds, 1);
          assert.equal(movie?.origin.type, "render");
          assert.isDefined(movie);
          assert.lengthOf(movie.sourceAssetIds ?? [], 3);
          const original = cut.versions[0]?.clips[0]?.assetId;
          assert.isNotNull(original);
          assert.isDefined(original);
          const cover = {
            type: "version.cover",
            campaignId,
            versionId,
            assetId: movie.id,
            frame: 14,
          } as const;
          const wrongAsset = yield* Effect.flip(studio.execute({ ...cover, assetId: original }));
          assert.equal(wrongAsset.code, "stale");
          const pastEnd = yield* Effect.flip(studio.execute({ ...cover, frame: 30 }));
          assert.equal(pastEnd.code, "invalid");
          const poster = yield* studio.execute(cover);
          const withPoster = yield* get(studio, campaignId);
          const still = withPoster.assets.find((item) => item.id === poster.id);
          assert.equal(still?.kind, "image");
          assert.deepEqual(still?.sourceAssetIds, [movie.id]);
          assert.equal(still?.width, movie.width);
          assert.equal(
            withPoster.assets.find((item) => item.id === movie.id)?.posterAssetId,
            poster.id,
          );
          assert.deepEqual(withPoster.versions, cut.versions);
          assert.isString(
            still && clearanceProblem(still, withPoster.assets, Date.parse(withPoster.updatedAt)),
          );
          const scan = yield* studio.execute({
            type: "footage.scan",
            campaignId,
            assetId: original,
            sourceInFrame: 0,
            durationFrames: 30,
            fps: 30,
            transcribe: false,
          });
          assert.isTrue(scan.footage?.waveform.some((v) => v > 0) ?? false);
          const preview = {
            type: "footage.playback",
            campaignId,
            assetId: original,
            sourceInFrame: 15,
            durationFrames: 30,
            fps: 30,
          } as const;
          const { playback } = yield* studio.execute(preview);
          assert.isDefined(playback);
          assert.equal((yield* studio.execute(preview)).playback, playback);
          const proxy = yield* findStudioPlayback(original, playback);
          assert.isNotNull(proxy);
          assert.notEqual(proxy.path, (yield* findStudioMedia(original))?.path);
          assert.equal(
            Number(
              yield* spawner.string(
                ChildProcess.make("ffprobe", [
                  "-v",
                  "error",
                  "-show_entries",
                  "format=duration",
                  "-of",
                  "csv=p=0",
                  proxy.path,
                ]),
              ),
            ),
            1,
          );
          assert.isNull(yield* findStudioPlayback(voiceAssetId, playback));
          assert.equal((yield* get(studio, campaignId)).assets.length, cut.assets.length + 1);
          const assembly = {
            type: "version.assemble",
            campaignId,
            name: "Vertical demo",
            render: true,
            timeline: {
              parentVersionId: versionId,
              format: { width: 64, height: 96, fps: 30 },
              audioAssetId: null,
              clips: [
                {
                  id: "opening",
                  name: "Close-up",
                  assetId: original,
                  sourceInFrame: 19,
                  durationFrames: 9,
                  crop: { x: 0.8, y: 0.5 },
                  gain: 0,
                },
                {
                  id: "detail",
                  name: "Second beat",
                  assetId: original,
                  sourceInFrame: 40,
                  durationFrames: 10,
                  voiceAssetId,
                  voiceInFrame: 6,
                },
              ],
              captions: [
                {
                  startFrame: 3,
                  endFrame: 15,
                  text: "Detail · 夜",
                  appearance: { style: "light", position: "top" },
                },
              ],
            },
          } as const;
          const invalid = yield* Effect.flip(
            studio.execute({
              ...assembly,
              timeline: {
                ...assembly.timeline,
                clips: [{ ...assembly.timeline.clips[1], sourceInFrame: 58 }],
              },
            }),
          );
          assert.equal(invalid.code, "invalid");
          const rejected = yield* Effect.flip(
            studio.execute({
              ...assembly,
              variants: { sizes: ["1:1"], fill: true, openingAssetIds: [original] },
            }),
          );
          assert.equal(rejected.code, "invalid");
          const savedCut = yield* studio.execute({
            ...assembly,
            variants: { sizes: ["1:1"], fill: true, openingAssetIds: [movie.id] },
          });
          const edited = yield* get(studio, campaignId);
          assert.deepEqual(edited.draft, cut.draft);
          assert.deepEqual(edited.versions[0], cut.versions[0]);
          assert.lengthOf(edited.versions, 4);
          const [, base, square, alternate] = edited.versions;
          assert.deepEqual(
            savedCut.createdVersionIds,
            edited.versions.slice(1).map(({ id }) => id),
          );
          assert.equal(square?.parentId, savedCut.id);
          assert.equal(square?.name, "Vertical demo · 1:1");
          assert.equal(alternate?.name, "Vertical demo · B");
          assert.equal(square?.format.width, 1080);
          assert.equal(square?.format.height, 1080);
          assert.equal(alternate?.clips[0]?.assetId, movie.id);
          assert.equal(alternate?.clips[0]?.gain, 0);
          assert.deepEqual(alternate?.clips[1], base?.clips[1]);
          for (const copy of [square, alternate]) {
            assert.equal(copy?.parentId, savedCut.id);
            assert.equal(copy?.renderStatus, "ready", savedCut.message);
            assert.equal(copy?.approval, "none");
            assert.deepEqual(copy?.captions, base?.captions);
          }
          const newCut = edited.versions.find((item) => item.id === savedCut.id);
          assert.isDefined(newCut);
          assert.equal(newCut.parentId, versionId);
          assert.equal(newCut.approval, "none");
          assert.equal(newCut.durationFrames, 19);
          assert.equal(newCut.clips[1]?.voiceInFrame, 6);
          assert.deepEqual(newCut.clips[0]?.crop, { x: 0.8, y: 0.5 });
          assert.equal(newCut.renderStatus, "ready", savedCut.message);
          assert.deepEqual(
            edited.assets.find((a) => a.id === newCut.renderAssetId)?.sourceAssetIds,
            [original, voiceAssetId],
          );
          assert.isNotNull(
            clearanceProblem(
              { ...movie, rights: { status: "cleared", expiresAt: null, note: "Only the render" } },
              cut.assets,
              0,
            ),
          );
          assert.equal(
            (yield* Effect.flip(studio.execute({ type: "version.export", campaignId, versionId })))
              .code,
            "blocked",
          );
          assert.deepEqual(yield* fs.readDirectory(paths.exports), []);
          for (const asset of cut.assets)
            yield* studio.execute({
              type: "media.rights",
              campaignId,
              assetId: asset.id,
              rights: { status: "cleared", expiresAt: null, note: "Local test" },
            });
          const exported = yield* studio.execute({
            type: "version.export",
            campaignId,
            versionId,
            handles: true,
            transfer: true,
            blender: testBlender,
            motionStyle: "editorial",
          });
          const saved = (yield* get(studio, campaignId)).versions[0]?.exports[0];
          assert.isDefined(saved);
          assert.equal(exported.editorFolder, saved.path);
          if (testBlender) {
            const project = Buffer.from(
              yield* fs.readFile(path.join(saved.path, "Fieldwork.blend")),
            );
            assert.equal(project.subarray(0, 7).toString(), "BLENDER");
            assert.isFalse(project.includes(path.basename(saved.path)));
            assert.isFalse(project.includes("fieldwork-store-"));
            assert.isTrue(project.includes("//Plates/"));
            assert.isTrue(project.includes("//Audio/"));
            assert.isFalse(yield* fs.exists(path.join(saved.path, ".blender")));
          }
          assert.include(
            yield* fs.readFileString(path.join(saved.path, "sequence.otio")),
            '"target_url": "Plates/001.mp4"',
          );
          assert.include(
            yield* fs.readFileString(path.join(saved.path, "Premiere.xml")),
            "<in>10</in><out>24</out>",
          );
          assert.include(
            yield* fs.readFileString(path.join(saved.path, "Final Cut.fcpxml")),
            'offset="10/30s"',
          );
          assert.include(
            yield* fs.readFileString(path.join(saved.path, "bloodshot.json")),
            '"at": 14',
          );
          assert.include(
            yield* fs.readFileString(path.join(saved.path, "bloodshot-vfx.json")),
            '"Titles/002.png"',
          );
          assert.include(
            yield* fs.readFileString(path.join(saved.path, "bloodshot-vfx.json")),
            '"film_grain"',
          );
          assert.include(
            yield* fs.readFileString(path.join(saved.path, "Final Cut.fcpxml")),
            "A &amp; B &lt;test&gt;",
          );
          assert.include(
            yield* fs.readFileString(path.join(saved.path, "sequence.otio")),
            '"OTIO_SCHEMA": "Gap.1"',
          );
          assert.deepEqual(saved.warnings, []);
          const edl = yield* fs.readFileString(path.join(saved.path, "sequence.edl"));
          assert.include(edl, "00:00:00:10 00:00:00:24 00:00:00:00 00:00:00:14");
          assert.include(edl, "00:00:01:00 00:00:01:16 00:00:00:14 00:00:01:00");
          assert.include(edl, "source_2.mp4");
          const html = yield* fs.readFileString(path.join(saved.path, "index.html"));
          assert.include(html, 'data-composition-id="fieldwork"');
          assert.include(html, 'data-media-start="0.33333333"');
          assert.include(html, 'data-start="0.46666667"');
          assert.include(html, 'src="Reference.mp4"');
          assert.include(html, 'url("Fonts/DMSans-Bold.ttf")');
          assert.include(html, "Alpine");
          assert.include(yield* fs.readFileString(path.join(saved.path, "captions.srt")), "Alpine");
          assert.include(yield* fs.readFileString(path.join(saved.path, "captions.vtt")), "Alpine");
          assert.lengthOf(yield* fs.readDirectory(path.join(saved.path, "Media")), 3);
          const sums = yield* fs.readFileString(path.join(saved.path, "SHA256SUMS"));
          for (const name of [
            "Reference.mp4",
            "Fieldwork.py",
            "Plates/002.mp4",
            "Titles/002.png",
            "Final Cut.fcpxml",
            "sequence.otio",
            "timeline.json",
            "bloodshot-vfx.json",
            "Audio/clips.wav",
            "Audio/voice.wav",
            "Fonts/OFL.txt",
            "Fonts/DMSans-Bold.ttf",
            "changes.txt",
            "cuts.csv",
            "manifest.json",
          ])
            assert.include(sums, "  " + name);
          assert.include(sums, "  Media/source_2.mp4");
          // Speech is heard over its own shot and stops where the shot does.
          const wav = Buffer.from(yield* fs.readFile(path.join(saved.path, "Audio/voice.wav")));
          const samples = wav.subarray(wav.indexOf("data") + 8);
          const loudest = (from: number, to: number) => {
            let peak = 0;
            // 48 kHz, two channels of two bytes each.
            for (let at = from * 192_000; at < to * 192_000; at += 4)
              peak = Math.max(peak, Math.abs(samples.readInt16LE(at)));
            return peak;
          };
          assert.isAbove(loudest(0, 0.4), 1_000);
          assert.equal(loudest(0.5, 0.9), 0);
          const from = { type: "path", path: path.join(saved.path, "Editor.zip") } as const;
          const reopen = { type: "version.import", campaignId, from } as const;
          assert.include(
            clientRpcRequiredScopes(WS_METHODS.studioExecute, reopen),
            AuthFilesystemReadScope,
          );
          const before = yield* get(studio, campaignId);
          const filesBefore = (yield* fs.readDirectory(paths.media)).toSorted();
          // A concurrent change must abort the entire transaction, including copies already staged.
          const stale = yield* Effect.flip(
            studio.execute({ ...reopen, expectedRevision: before.revision - 1 }),
          );
          assert.equal(stale.code, "stale", stale.message);
          assert.deepEqual((yield* fs.readDirectory(paths.media)).toSorted(), filesBefore);
          const corrupt = path.join(paths.root, "Broken.zip");
          const bytes = Buffer.from(yield* fs.readFile(from.path));
          const at = bytes.indexOf("ftyp");
          assert.isAbove(at, 0);
          bytes[at] = 0;
          yield* fs.writeFile(corrupt, bytes);
          const damaged = yield* Effect.flip(
            studio.execute({ ...reopen, from: { type: "path", path: corrupt } }),
          );
          assert.equal(damaged.code, "invalid");
          assert.deepEqual((yield* fs.readDirectory(paths.media)).toSorted(), filesBefore);
          const restored = yield* studio.execute(reopen);
          assert.isNotNull(restored.id);
          const returned = yield* get(studio, campaignId);
          assert.deepEqual(returned.draft, before.draft);
          assert.equal(returned.revision, before.revision + 1);
          const imported = returned.versions.at(-1);
          const reference = before.versions[0];
          assert.isDefined(imported);
          assert.equal(imported.id, restored.id);
          assert.equal(imported.approval, "none");
          assert.equal(imported.parentId, null);
          assert.deepEqual(imported.captions, reference?.captions);
          assert.deepEqual(
            imported.clips.map((c) => [c.sourceInFrame, c.durationFrames]),
            [
              [10, 14],
              [30, 16],
            ],
          );
          assert.deepEqual(imported.clips[1]?.overlay, reference?.clips[1]?.overlay);
          assert.isString(imported.clips[0]?.voiceAssetId);
          assert.isNotOk(imported.clips[1]?.voiceAssetId);
          const fresh = returned.assets.filter((a) => !before.assets.some((b) => b.id === a.id));
          assert.lengthOf(fresh, 3);
          assert.isTrue(fresh.every((a) => a.hasAudio && a.rights.status === "unknown"));
          yield* studio.execute({ type: "version.render", campaignId, versionId: restored.id });
          assert.equal((yield* get(studio, campaignId)).versions.at(-1)?.renderStatus, "ready");
          assert.equal(
            (yield* Effect.flip(
              studio.execute({ type: "version.export", campaignId, versionId: restored.id }),
            )).code,
            "blocked",
          );
          // Caption gaps each need a blank frame. Keep a real render above
          // FFmpeg's expression-depth limit, even on this tiny fixture.
          const subtitled = yield* studio.execute({
            ...assembly,
            name: "Many subtitle changes",
            timeline: {
              ...assembly.timeline,
              clips: Array.from({ length: 4 }, (_, index) => ({
                ...assembly.timeline.clips[0],
                id: "part-" + index,
                sourceInFrame: 0,
                durationFrames: 60,
              })),
              captions: Array.from({ length: 80 }, (_, index) => ({
                ...assembly.timeline.captions[0],
                text: "Line " + index,
                startFrame: index * 3,
                endFrame: index * 3 + 2,
              })),
            },
          });
          assert.isUndefined(subtitled.renderFailures);
          const dense = yield* get(studio, campaignId);
          const rendered = dense.versions.find((v) => v.id === subtitled.id)?.renderAssetId;
          assert.equal(dense.assets.find((a) => a.id === rendered)?.durationSeconds, 8);
        }).pipe(Effect.provide(Studio.layer)),
    );
});
