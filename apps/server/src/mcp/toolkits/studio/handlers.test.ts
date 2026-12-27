import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  ProviderInstanceId,
  ThreadId,
  type StudioCampaignView,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as ConfigProvider from "effect/ConfigProvider";
import { startStudioAccounts, SHOP_TOKEN } from "../../../../testkit/studioAccounts.ts";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { FetchHttpClient } from "effect/http";

import * as ServerSecretStore from "../../../auth/ServerSecretStore.ts";
import * as ServerConfig from "../../../config.ts";
import * as Studio from "../../../studio/Studio.ts";
import * as McpClientOAuth from "../../McpClientOAuth.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import * as McpToolAccessTestkit from "../../McpToolAccess.testkit.ts";
import * as StudioHandlers from "./handlers.ts";
import { StudioToolkit } from "./tools.ts";

const threadId = ThreadId.make("thread:studio");

const configLayer = ServerConfig.layerTest(process.cwd(), { prefix: "fieldwork-tools-" }).pipe(
  Layer.provide(NodeServices.layer),
);
const studioLayer = Studio.layer.pipe(
  Layer.provide(McpClientOAuth.layer),
  Layer.provide(ServerSecretStore.layer),
  Layer.provideMerge(configLayer),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
);

const layer = McpToolAccess.HandlersLayer.layer(StudioHandlers.layer).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      studioLayer,
      NodeCrypto.layer,
      McpToolAccessTestkit.liveThreadsLayer,
      Layer.succeed(McpInvocationContext.McpInvocationContext, {
        environmentId: EnvironmentId.make("environment:studio"),
        requestNamespace: "thread:studio",
        thread: {
          threadId,
          providerSessionId: "session:studio",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
    ),
  ),
);

type Input = { readonly [key: string]: Schema.Json };
const call = (name: keyof typeof StudioToolkit.tools, input: Input) =>
  Effect.gen(function* () {
    const toolkit = yield* StudioToolkit;
    return yield* toolkit.handle(name, input as never).pipe(
      Stream.unwrap,
      Stream.runCollect,
      Effect.map((parts) => parts.at(-1)?.result),
    );
  });

const current = Effect.gen(function* () {
  const studio = yield* Studio.Studio;
  const c = Option.getOrThrow(yield* Stream.runHead(studio.campaign({ threadId })));
  assert.isNotNull(c);
  return c satisfies StudioCampaignView;
});

it.effect("an agent builds a draft as itself, and what a person decides stays with them", () =>
  Effect.gen(function* () {
    expect(yield* call("studio_read", {})).toEqual({ campaign: null });
    expect(yield* call("studio_edit", { label: "Too early", edits: [] })).toMatchObject({
      code: "invalid_request",
    });
    yield* call("studio_start", { client: "Atlas", name: "Altitude", brief: "Quiet morning" });
    const inspiration = {
      query: "Alpine light",
      pins: [
        {
          title: "Mountains",
          url: "https://www.pinterest.com/pin/12345/",
          thumbnail: "https://i.pinimg.com/236x/ab/cd/test.jpg",
        },
      ],
    };
    yield* call("studio_edit", {
      label: "Add the opening",
      edits: [
        { type: "campaign.update", patch: { inspiration } },
        { type: "shot.add", shotId: "opening", name: "Opening" },
        { type: "shot.add", shotId: "ridge", name: "Ridge" },
      ],
    });
    const added = yield* current;
    expect(added.draft.inspiration).toEqual(inspiration);
    expect(added.assets).toHaveLength(0);
    expect(yield* call("studio_read", {})).toMatchObject({ campaign: { inspiration } });
    expect(added.draft.shots.map(({ id }) => id)).toEqual(["opening", "ridge"]);
    expect(added.activity.at(-1)).toMatchObject({ actor: "assistant", text: "Add the opening" });

    yield* call("studio_act", { action: { type: "save_cut", render: false } });
    yield* call("studio_act", { action: { type: "undo" } });
    const saved = yield* current;
    expect(saved.versions.map(({ createdBy }) => createdBy)).toEqual(["assistant"]);
    expect(saved.draft.shots).toEqual([]);
    expect(saved.draft.inspiration).toBeUndefined();
    yield* call("studio_act", { action: { type: "redo" } });

    yield* call("studio_act", {
      action: {
        type: "import_file",
        path: import.meta.dirname + "/../../../../../../assets/fieldwork/web-icon-192x192.png",
        shotId: "opening",
        nodeId: "opening-image",
        madeWith: "GPT Image",
      },
    });
    const [picture] = (yield* current).assets;
    assert.isDefined(picture);
    yield* call("studio_edit", {
      label: "Keep the picture as a reference",
      edits: [
        {
          type: "node.input",
          shotId: "ridge",
          nodeId: "ridge-image",
          port: "references",
          inputs: [{ type: "asset", assetId: picture.id }],
        },
      ],
    });
    expect(
      yield* call("studio_read", { referenceStep: { shotId: "ridge", nodeId: "ridge-image" } }),
    ).toMatchObject({ campaign: { referencePaths: [expect.stringContaining(picture.id)] } });
    expect(picture?.origin).toMatchObject({ type: "generated", detail: "GPT Image" });
    yield* call("studio_act", {
      action: {
        type: "save_character",
        name: "Maya",
        kind: "character",
        description: "Short curly dark hair",
        imageIds: [picture?.id ?? ""],
        shows: ["Full body"],
        size: { height: 172 },
      },
    });
    expect((yield* current).characters[0]).toMatchObject({
      references: [{ approval: "pending", role: "Full body" }],
      profile: { size: { height: 172 } },
      primaryAssetId: null,
      rights: { status: "unknown" },
    });

    const studio = yield* Studio.Studio;
    yield* studio.execute({
      type: "edit",
      campaignId: added.id,
      edits: [{ type: "shot.lock", shotId: "opening", locked: true }],
    });
    const before = yield* current;
    const refused = yield* Effect.forEach(
      [
        [{ type: "shot.lock", shotId: "opening", locked: false }],
        [{ type: "shot.update", shotId: "opening", patch: { name: "Mine" } }],
        [{ type: "shot.update", shotId: "ridge", patch: { approval: "approved" } }],
      ],
      (edits) => call("studio_edit", { label: "Overreach", edits }),
    );
    for (const result of refused) expect(result).toMatchObject({ code: "invalid_request" });
    expect((yield* current).revision).toBe(before.revision);
    expect(yield* call("studio_read", { decisions: "Altitude" })).toMatchObject({
      campaign: { decisions: [{ campaign: "Altitude", versionId: saved.versions[0]?.id }] },
    });
    yield* call("studio_act", {
      action: {
        type: "save_workflow",
        name: "Opening",
        shotId: "opening",
        inputs: [{ key: "0.prompt", label: "Subject" }],
      },
    });
    const workflow = (yield* current).workflows?.[0];
    assert.isDefined(workflow);
    yield* call("studio_act", {
      action: {
        type: "use_workflow",
        workflowId: workflow.id,
        values: [{ key: "0.prompt", value: "On a lake" }],
      },
    });
    const after = yield* current;
    expect(after.draft.shots.at(-1)?.nodes[0]?.prompt).toBe("On a lake");
    expect(after.draft.shots[0]?.locked).toBe(true);
    expect(after.runs).toHaveLength(0);
    const timeline = {
      format: { width: 720, height: 1280, fps: 24 },
      parentVersionId: null,
      audioAssetId: null,
      clips: [
        {
          id: "pack",
          name: "Reveal",
          assetId: picture.id,
          sourceInFrame: 0,
          durationFrames: 72,
          crop: { x: 0.2, y: 0.8 },
        },
      ],
      captions: [{ text: "Atlas", startFrame: 15, endFrame: 60 }],
    };
    yield* call("studio_act", {
      action: { type: "assemble_video", timeline, name: "Alternate opening", render: false },
    });
    const alternate = yield* current;
    expect(alternate.draft).toEqual(after.draft);
    const savedCut = alternate.versions.at(-1);
    assert.isDefined(savedCut);
    expect(savedCut).toMatchObject({
      name: "Alternate opening",
      approval: "none",
      createdBy: "assistant",
    });
    expect(yield* call("studio_read", { versionId: savedCut.id })).toMatchObject({
      campaign: { timeline: { ...timeline, parentVersionId: savedCut.id } },
    });
  }).pipe(Effect.provide(layer)),
);

it.effect("a company proposal stays in its own chat until reviewed and is consumed on save", () =>
  Effect.gen(function* () {
    const studio = yield* Studio.Studio;
    const profile = {
      description: "Training for busy athletes",
      start: "video",
      goal: "hold",
      voice: "Plain language",
      audience: "Runners",
      accent: "#EF5424",
      supportingColors: ["#345678", "#141619"],
      visualStyle: "Low angle, natural light",
      typography: "Inter",
      guardrails: "Avoid performance guarantees",
    } as const;
    const proposal = { name: "Performance", profile };
    expect(yield* call("studio_propose_company", proposal)).toMatchObject({ id: null });
    expect((yield* studio.execute({ type: "client.proposal", threadId })).proposal).toEqual(
      proposal,
    );
    expect(
      (yield* studio.execute({ type: "client.proposal", threadId: ThreadId.make("another") }))
        .proposal,
    ).toBeUndefined();
    expect(Option.getOrThrow(yield* Stream.runHead(studio.overview())).clients).toHaveLength(0);
    expect(
      yield* call("studio_start", { client: "Performance", name: "Early", brief: "Laces" }),
    ).toMatchObject({ code: "invalid_request" });
    const corrected = { ...profile, voice: "Write like an athlete." };
    yield* call("studio_propose_company", { ...proposal, profile: corrected });
    expect(
      (yield* studio.execute({ type: "client.proposal", threadId })).proposal?.profile,
    ).toEqual(corrected);
    const saved = yield* studio.execute({
      type: "client.save",
      setupThreadId: threadId,
      name: proposal.name,
      profile: corrected,
      timezone: "UTC",
      currency: "USD",
    });
    expect((yield* studio.execute({ type: "client.proposal", threadId })).proposal).toBeUndefined();
    assert.isNotNull(saved.id);
    expect(yield* call("studio_propose_company", proposal)).toMatchObject({
      code: "invalid_request",
    });
    expect((yield* studio.execute({ type: "client.proposal", threadId })).proposal).toBeUndefined();
    expect(yield* call("studio_read", {})).toMatchObject({
      campaign: null,
      company: { profile: corrected },
    });
    yield* studio.execute({
      type: "campaign.create",
      clientId: saved.id,
      threadId,
      name: "Long run",
      brief: "My own text",
      openingShot: { kind: "video" },
    });
    const first = yield* current;
    expect(first.draft.shots[0]?.nodes.find((n) => n.kind === "video")?.prompt).toBe("My own text");
    const preset = {
      name: "Weekly edit",
      mode: "agent",
      prompt: "Check my draft against our claims policy.",
    } as const;
    yield* call("studio_act", { action: { type: "save_preset", preset } });
    expect(yield* call("studio_read", {})).toMatchObject({
      campaign: { client: { presets: [preset] } },
    });
    yield* studio.execute({
      type: "client.save",
      clientId: saved.id,
      name: "Performance",
      timezone: "UTC",
      currency: "USD",
    });
    expect((yield* current).client.presets).toEqual([preset]);
    expect(
      (yield* Effect.flip(studio.execute({ type: "preset.save", clientId: saved.id, preset })))
        .code,
    ).toBe("invalid");
    yield* studio.execute({ type: "preset.remove", clientId: saved.id, name: preset.name });
    expect((yield* current).client.presets).toEqual([]);
    expect(first.draft.audience).toBe("Runners");
    expect(first.runs).toHaveLength(0);
    expect((yield* current).draft.primaryMetric).toBe("hold");
    expect(yield* call("studio_read", {})).toMatchObject({
      campaign: { client: { profile: corrected } },
    });
    expect(yield* call("studio_propose_company", proposal)).toMatchObject({
      code: "invalid_request",
    });
  }).pipe(Effect.provide(layer)),
);

it.live("an agent drafts a storefront for its own company, and never sees another's", () =>
  Effect.gen(function* () {
    const studio = yield* Studio.Studio;
    const other = yield* studio.execute({
      type: "client.save",
      name: "Boreal",
      timezone: "UTC",
      currency: "USD",
    });
    const theirs = yield* studio.execute({
      type: "site.create",
      clientId: other.id ?? "",
      name: "Boreal shop",
    });
    yield* call("studio_start", { client: "Atlas", name: "Altitude", brief: "Quiet morning" });
    yield* call("studio_store_edit", { action: { type: "create_site", name: "Atlas shop" } });
    const listed = yield* call("studio_store_read", {});
    expect(listed).toMatchObject({ answer: { stores: [], sites: [{ name: "Atlas shop" }] } });
    const { sites = [] } = Option.getOrThrow(yield* Stream.runHead(studio.overview()));
    const siteId = sites.find((site) => site.name === "Atlas shop")?.id ?? "";
    const add = {
      type: "edit_site",
      siteId,
      edits: [{ type: "page.add", pageId: "care", title: "Care" }],
    };
    yield* call("studio_store_edit", { action: { ...add, expectedRevision: 1 } });
    expect(yield* call("studio_store_read", { siteId, pageId: "care" })).toMatchObject({
      answer: { revision: 2, updatedBy: "assistant", pages: [{ id: "care", handle: "care" }] },
    });
    const guide = yield* call("studio_theme_read", { siteId });
    expect(guide).toMatchObject({ answer: { problems: [], revision: 2 } });
    expect(JSON.stringify(guide)).toContain("Making a store theme");
    expect(JSON.stringify(guide)).toContain("Find the direction in this brief");
    expect(JSON.stringify(guide)).toContain("productPagePlan");
    for (const guard of [
      "override all design defaults",
      "never evidence",
      "no required sections",
      "featured offer resolves to the advertised item",
      "Preserve required disclosures",
      "Plan the buying decision before designing",
      "never mandatory sections",
      "Account for reviews, offers and UGC",
      "Do not silently drop",
      "Test populated and empty states",
      "separate commercial review",
      "hidden editor fields",
      "Only measured behavior",
      "when present",
      "second product",
      "only when the user requested browser work",
      "A simulated cart does not verify checkout",
    ])
      expect(JSON.stringify(guide)).toContain(guard);
    expect(JSON.stringify(guide)).not.toMatch(/Packdown|vacuum|at least twice/iu);
    const hero = (text: string) =>
      call("studio_theme_edit", {
        siteId,
        action: {
          type: "write",
          files: [
            { path: "sections/at-hero.liquid", text },
            {
              path: "templates/index.json",
              text: '{"sections":{"hero":{"type":"at-hero"}},"order":["hero"]}',
            },
          ],
        },
      });
    expect(yield* hero("<h1>{{ shop.name | oops: }}</h1>{% if %}")).toMatchObject({
      answer: { problems: [{ file: "sections/at-hero.liquid" }] },
    });
    expect(
      yield* hero('<h1>{{ shop.name }}</h1>{% schema %}{"name":"Opening"}{% endschema %}'),
    ).toMatchObject({ answer: { problems: [] } });
    expect(yield* call("studio_theme_edit", { siteId, action: { type: "check" } })).toMatchObject({
      answer: {
        problems: [],
        review: expect.stringMatching(/Technical results only.*reviews, offers and UGC/),
      },
    });
    for (const refused of [
      call("studio_theme_read", { siteId: theirs.id ?? "" }),
      call("studio_theme_edit", {
        siteId,
        action: { type: "write", files: [{ path: "assets/base.css", text: "" }] },
      }),
      call("studio_theme_edit", {
        siteId,
        action: { type: "write", files: [{ path: "../secrets.json", text: "" }] },
      }),
      call("studio_store_edit", { action: { ...add, expectedRevision: 1 } }),
      call("studio_store_read", { storeId: "other", cj: "CJBAG-Red" }),
      call("studio_store_edit", {
        action: { type: "prepare_cj", storeId: "other", sku: "CJBAG-Red", title: "Bag" },
      }),
      call("studio_store_read", { siteId: theirs.id ?? "" }),
      call("studio_store_edit", { action: { type: "undo", siteId: theirs.id ?? "" } }),
    ])
      expect(yield* refused).toMatchObject({ code: "invalid_request" });
  }).pipe(
    Effect.provide(
      layer.pipe(
        Layer.provideMerge(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              FIELDWORK_SHOPIFY_CLI: new URL("../../../../testkit/shopifyCli.mjs", import.meta.url)
                .pathname,
            }),
          ),
        ),
      ),
    ),
  ),
);

it.live(
  "passes a chosen CJ SKU from the company thread to Store without leaking costs or writing to Shopify",
  () =>
    Effect.gen(function* () {
      const account = yield* Effect.acquireRelease(
        Effect.promise(() => startStudioAccounts()),
        (s) => Effect.sync(s.close),
      );
      account.shop.scopes = ["read_products"];
      yield* Effect.gen(function* () {
        const studio = yield* Studio.Studio;
        yield* call("studio_start", { client: "Atlas", name: "Spring", brief: "A trail bottle" });
        const clientId = (yield* current).client.id;
        const { id } = yield* studio.execute({
          type: "shop.connect",
          clientId,
          domain: account.shop.domain,
          credential: { type: "token", token: SHOP_TOKEN },
        });
        assert.isNotNull(id);
        yield* studio.execute({ type: "shop.cj", shopId: id, apiKey: "cj-test" });
        const read = yield* call("studio_store_read", { cj: "12345678901" });
        expect(read).toEqual({
          answer: { title: "Ridge", variants: [{ sku: "CJTEST-Blue", name: "Blue", image: null }] },
        });
        const item = { sku: "CJTEST-Blue", title: "Blue trail bottle" };
        expect(
          yield* call("studio_store_edit", { action: { type: "prepare_cj", ...item } }),
        ).toMatchObject({ id });
        expect(yield* call("studio_store_read", {})).toMatchObject({
          answer: { stores: [{ id, cjConnected: true, sourcing: item }] },
        });
        expect(account.requests.some((r) => String(r.body.query).startsWith("mutation"))).toBe(
          false,
        );
      }).pipe(
        Effect.provide(
          layer.pipe(
            Layer.provide(
              ConfigProvider.layer(
                ConfigProvider.fromUnknown({
                  FIELDWORK_CJ_URL: account.base,
                  FIELDWORK_SHOPIFY_URL: account.base,
                }),
              ),
            ),
          ),
        ),
      );
    }).pipe(Effect.scoped),
);

it.effect(
  "an ordinary storefront thread can revise its active draft without a dummy Studio campaign",
  () =>
    Effect.gen(function* () {
      const studio = yield* Studio.Studio;
      const client = yield* studio.execute({
        type: "client.save",
        name: "Rain",
        timezone: "UTC",
        currency: "USD",
      });
      const made = yield* studio.execute({
        type: "site.create",
        clientId: client.id ?? "",
        name: "Trail",
      });
      const siteId = made.id ?? "";
      const pageId =
        Option.getOrThrow(yield* Stream.runHead(studio.site({ siteId })))?.pages[0]?.id ?? "";
      yield* studio.execute({ type: "site.chat", siteId, pageId, threadId });
      expect(yield* call("studio_store_read", {})).toMatchObject({
        answer: { activeSite: { siteId, pageId } },
      });
      yield* call("studio_store_edit", {
        action: {
          type: "edit_site",
          siteId,
          expectedRevision: 1,
          edits: [{ type: "site.update", name: "Rain trail" }],
        },
      });
      expect(yield* call("studio_store_read", { siteId })).toMatchObject({
        answer: { name: "Rain trail", revision: 2 },
      });
      expect(Option.getOrThrow(yield* Stream.runHead(studio.overview())).campaigns).toHaveLength(0);
      yield* studio.execute({ type: "site.undo", siteId });
      expect(yield* call("studio_store_read", {})).toMatchObject({
        answer: { activeSite: { siteId, pageId } },
      });
      yield* studio.execute({ type: "site.remove", siteId });
      expect(yield* call("studio_store_read", {})).toMatchObject({ code: "invalid_request" });
    }).pipe(Effect.provide(layer)),
);
