import {
  OrchestratorMcpFailure,
  type StudioCampaignView,
  type StudioCommand,
  type StudioError,
} from "@t3tools/contracts";
import { versionTimeline } from "@t3tools/shared/studio/timeline";
import { postCopy } from "@t3tools/shared/studio/clientReview";
import { currentDirection, shotsOf } from "@t3tools/shared/studio/directions";
import { castOnStep, resolveInput } from "@t3tools/shared/studio/graph";
import { scaleDirection } from "@t3tools/shared/studio/scale";
import { extraViews, withLegend } from "@t3tools/shared/studio/sheet";
import { matchesDecision } from "@t3tools/shared/studio/workflows";
import { pageGaps, productPagePlan } from "@t3tools/shared/studio/storefront";
import { roundStatus } from "@t3tools/shared/studio/rounds";
import { formatMoney } from "@t3tools/shared/studio/metrics";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ServerConfig from "../../../config.ts";
import { rawAsset } from "../../../rawAsset.ts";
import * as Studio from "../../../studio/Studio.ts";
import { StudioActor } from "../../../studio/actor.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertFullAccess, loadCaller } from "../../threadAccess.ts";
import { campaignSummary } from "./campaignSummary.ts";
import {
  StudioToolkit,
  type StudioAction,
  type StudioStoreAction,
  type StudioThemeAction,
} from "./tools.ts";

/** Pictures the chat's own image generation takes well in one request. */
const CHAT_REFERENCES = 8;

const refuse = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });
const toFailure = (error: StudioError) =>
  refuse(
    error.code === "stale" ? error.message + " Read it again and use its revision." : error.message,
  );

const threadCampaign = Effect.fn("StudioToolkit.threadCampaign")(function* () {
  const scope = yield* McpInvocationContext.requireThreadScope(
    yield* McpInvocationContext.McpInvocationContext,
    "This tool",
  );
  const studio = yield* Studio.Studio;
  const { threadId } = scope.thread;
  const found = yield* Stream.runHead(studio.campaign({ threadId })).pipe(
    Effect.mapError(toFailure),
  );
  return { studio, threadId, campaign: Option.getOrNull(found) };
});

const requireCampaign = threadCampaign().pipe(
  Effect.filterOrFail(
    (found): found is typeof found & { campaign: StudioCampaignView } => found.campaign !== null,
    () => refuse("This thread has no campaign yet. Start one with `studio_start`."),
  ),
);

const execute = Effect.fn("StudioToolkit.execute")(function* (command: StudioCommand) {
  const studio = yield* Studio.Studio;
  const {
    message,
    id,
    revision,
    footage,
    videoTools,
    editorFolder,
    editorWarnings,
    editorFiles,
    motionAssetId,
    createdVersionIds,
    renderFailures,
  } = yield* studio
    .execute(command)
    .pipe(Effect.provideService(StudioActor, "assistant"), Effect.mapError(toFailure));
  return {
    message,
    id,
    revision,
    ...(editorFolder ? { editorFolder, editorFiles, editorWarnings } : {}),
    ...(motionAssetId ? { motionAssetId } : {}),
    ...(renderFailures?.length ? { renderFailures } : {}),
    ...(createdVersionIds ? { createdVersionIds } : {}),
    ...(footage ? { footage: { ...footage, waveform: [] } } : {}),
    ...(videoTools ? { videoTools } : {}),
  };
});

/** The stores and sites of this thread's company, and nobody else's. */
const threadStores = Effect.fn("StudioToolkit.threadStores")(function* () {
  const { studio, threadId, campaign } = yield* threadCampaign();
  const overview = yield* Stream.runHead(studio.overview()).pipe(
    Effect.mapError(toFailure),
    Effect.map(Option.getOrNull),
  );
  const store = overview?.shops?.find((s) => s.threadId === threadId);
  const bound = overview?.sites?.find((s) => s.threadId === threadId);
  const clientId =
    campaign?.client.id ??
    overview?.clients.find((c) => c.setupThreadId === threadId)?.id ??
    bound?.clientId ??
    store?.clientId;
  if (!clientId)
    return yield* refuse("This thread has no company yet. Start a campaign with `studio_start`.");
  const shops = (overview?.shops ?? []).filter(
    (shop) => shop.clientId === clientId && (!store || store.id === shop.id),
  );
  const sites = (overview?.sites ?? []).filter(
    (site) => site.clientId === clientId && (!store || store.id === site.shopId),
  );
  return {
    studio,
    clientId,
    shops,
    active: bound?.clientId === clientId ? bound : null,
    sites,
    shop: Effect.fnUntraced(function* (id: string | undefined) {
      const found =
        id === undefined
          ? shops.length === 1
            ? shops[0]
            : undefined
          : shops.find((s) => s.id === id);
      return (
        found ??
        (yield* refuse(
          shops.length
            ? `Choose a store: ${shops.map((s) => `${s.name} (${s.id})`).join(", ")}.`
            : "No store is connected. The user connects one in Store.",
        ))
      );
    }),
    site: Effect.fnUntraced(function* (id: string) {
      const found = sites.find((item) => item.id === id);
      return found ?? (yield* refuse("This company has no site with that id."));
    }),
  };
});

const storeCommand = (
  action: Exclude<StudioStoreAction, { type: "create_site" | "prepare_cj" }>,
): StudioCommand => {
  const { siteId } = action;
  switch (action.type) {
    case "edit_site":
      return {
        type: "site.edit",
        siteId,
        edits: action.edits,
        expectedRevision: action.expectedRevision,
      };
    case "add_product":
      return { type: "site.product", siteId, productId: action.productId };
    case "copy_store_page":
      return { type: "site.pull", siteId, pageId: action.storePageId };
    case "undo":
      return { type: "site.undo", siteId };
    case "redo":
      return { type: "site.redo", siteId };
  }
};

const themeCommand = (siteId: string, action: StudioThemeAction): StudioCommand => {
  switch (action.type) {
    case "write":
      return {
        type: "site.write",
        siteId,
        files: action.files.map(({ path, text }) => (text === null ? { path } : { path, text })),
      };
    case "replace":
      return { ...action, type: "site.replace", siteId };
    case "add_picture":
      return {
        type: "site.picture",
        siteId,
        name: action.name,
        ...(action.url === undefined ? {} : { url: action.url }),
        ...(action.campaignId === undefined ? {} : { sourceCampaignId: action.campaignId }),
        ...(action.assetId === undefined ? {} : { assetId: action.assetId }),
      };
    case "add_file":
      return {
        type: "site.write",
        siteId,
        files: [{ path: action.path, base64: action.base64 }],
      };
    case "check":
      return { type: "site.check", siteId, thorough: true };
    case "start":
      return { type: "site.custom", siteId };
  }
};
/** The preview as an agent on this computer opens it. */
const previewUrl = (path: string | undefined) =>
  ServerConfig.ServerConfig.pipe(
    Effect.map(({ port }) => (path === undefined ? null : `http://127.0.0.1:${port}${path}`)),
  );

const commandOf = (
  c: StudioCampaignView,
  action: Exclude<StudioAction, { type: "put_on_board" }>,
): StudioCommand => {
  const campaignId = c.id;
  switch (action.type) {
    case "reuse_shot":
      return { ...action, type: "library.reuse", campaignId, expectedRevision: c.revision };
    case "save_preset":
      return { type: "preset.save", clientId: c.client.id, preset: action.preset };
    case "save_workflow":
      return { ...action, type: "workflow.save", campaignId, expectedRevision: c.revision };
    case "use_workflow":
      return { ...action, type: "workflow.use", campaignId, expectedRevision: c.revision };
    case "propose_tool":
      return { ...action, type: "tool.propose", campaignId };
    case "prepare_run":
      return { ...action, type: "run.review", campaignId };
    case "prepare_round":
      return { type: "round.quote", campaignId, roundId: action.roundId };
    case "plan_series":
      return { ...action, type: "series.save", campaignId, autoCredits: null, paused: false };
    case "add_series_ideas":
      return { ...action, type: "series.ideas", campaignId };
    case "draw_graphic":
      return { ...action, type: "component.render", campaignId };
    case "import_file": {
      const { shotId, nodeId, as, path, madeWith } = action;
      return {
        type: "media.import",
        campaignId,
        from: { type: "path", path },
        ...(madeWith?.trim() ? { madeWith: madeWith.trim() } : {}),
        ...(shotId === undefined || nodeId === undefined
          ? {}
          : { use: { shotId, nodeId, as: as ?? "take" } }),
      };
    }
    case "save_character": {
      const { imageIds, shows, size, characterId, ...character } = action;
      const known = c.characters.find((item) => item.id === characterId);
      // Pictures and rights are the user's to clear, so new ones wait and old answers stay.
      const references = imageIds.map((assetId, index) => {
        const role = shows?.[index]?.trim();
        const old = known?.references.find((item) => item.assetId === assetId);
        return {
          ...(old ?? { assetId, approval: "pending" as const }),
          role: role || old?.role || "Reference",
        };
      });
      const primary = known?.primaryAssetId ?? null;
      return {
        ...character,
        ...(characterId === undefined ? {} : { characterId }),
        type: "character.save",
        campaignId,
        references,
        ...(size ? { profile: { ...known?.profile, size } } : {}),
        primaryAssetId: primary !== null && imageIds.includes(primary) ? primary : null,
        rights: known?.rights ?? { status: "unknown", note: "", expiresAt: null },
      };
    }
    case "keep_for_character": {
      const { characterId, account, tool, id, title, fields = {} } = action;
      return {
        type: "character.keep",
        campaignId,
        characterId,
        accountId: c.connections.find((item) => item.label === account)?.id ?? account,
        tool,
        item: { id, title, detail: "", image: null, media: null, kind: null, fields },
      };
    }
    case "check_video_tools":
      return { type: "footage.check", campaignId };
    case "scan_footage":
      return { ...action, type: "footage.scan", campaignId };
    case "import_timeline":
      return {
        type: "version.import",
        campaignId,
        expectedRevision: c.revision,
        from: { type: "path", path: action.path },
      };
    case "assemble_video":
      return { ...action, type: "version.assemble", campaignId, expectedRevision: c.revision };
    case "save_cover":
      return { ...action, type: "version.cover", campaignId, expectedRevision: c.revision };
    case "add_finished_video":
      return { ...action, type: "version.add", campaignId, expectedRevision: c.revision };
    case "export_timeline":
      return { ...action, type: "version.export", campaignId, expectedRevision: c.revision };
    case "save_cut":
      return { ...action, type: "version.create", campaignId, render: action.render ?? true };
    case "save_variations":
      return { ...action, type: "version.variations", campaignId };
    case "draft_release": {
      const version = c.versions.find((item) => item.id === action.versionId);
      const test = version?.test;
      const copy = version ? postCopy(c, version) : null;
      return {
        ...action,
        type: "release.save",
        campaignId,
        offer: c.releases.find((r) => r.id === test?.controlReleaseId)?.offer ?? c.draft.offer,
        caption: action.caption ?? copy?.caption ?? "",
        landingUrl: action.landingUrl ?? copy?.landingUrl ?? c.draft.landingUrl,
        checkpointDays: 7,
        publisher: "manual",
        controlReleaseId: action.controlReleaseId ?? test?.controlReleaseId ?? null,
        hypothesis: action.hypothesis ?? test?.hypothesis ?? "",
      };
    }
    case "add_task":
      return { ...action, type: "plan.save", campaignId, done: action.done ?? false };
    case "compare_results":
      return { type: "finding.create", campaignId, window: action.window };
    case "test_opening":
      return {
        type: "version.open",
        campaignId,
        versionId: action.versionId,
        followUp: { releaseId: action.releaseId, hypothesis: action.hypothesis },
      };
    case "try_finding":
      return { ...action, type: "finding.try", campaignId };
    case "undo":
    case "redo":
      return { type: action.type, campaignId };
  }
};

export const layer = McpToolAccess.toLayer(StudioToolkit, {
  studio_read: McpToolAccess.readsAsCaller(({ results, decisions, referenceStep, versionId }) =>
    Effect.gen(function* () {
      const { studio, campaign, threadId } = yield* threadCampaign();
      if (campaign === null) {
        const overview = yield* Stream.runHead(studio.overview()).pipe(
          Effect.mapError(toFailure),
          Effect.map(Option.getOrNull),
        );
        const company = overview?.clients.find((c) => c.setupThreadId === threadId);
        return {
          campaign: null,
          ...(company
            ? {
                company: {
                  name: company.name,
                  profile: company.profile,
                  presets: company.presets ?? [],
                },
              }
            : {}),
        };
      }
      if (versionId !== undefined) {
        const version = campaign.versions.find((v) => v.id === versionId);
        if (!version) return yield* refuse("Choose a saved video in this project.");
        return {
          campaign: {
            id: campaign.id,
            revision: campaign.revision,
            name: version.name,
            masterAssetId: version.masterAssetId,
            shotMapping: version.shotMapping,
            timeline: versionTimeline(version),
          },
        };
      }
      if (referenceStep) {
        const shot = shotsOf(campaign.draft).find((s) => s.id === referenceStep.shotId);
        const node = shot?.nodes.find((n) => n.id === referenceStep.nodeId && n.kind === "image");
        if (!shot || !node || shot.locked) return yield* refuse("Choose an editable image step.");
        const paths = yield* Effect.forEach(node.references, (ref) =>
          Effect.gen(function* () {
            const input = resolveInput(shot, ref, campaign);
            if (!input.ok) return yield* refuse(input.reason);
            const asset = campaign.assets.find(
              (a) => a.id === input.assetId && a.kind === "image" && !a.simulated,
            );
            if (!asset) return yield* refuse("This reference needs an original image.");
            const path = yield* studio.referencePath(asset.id);
            if (!path) return yield* refuse("The reference file is missing.");
            return path;
          }),
        );
        const sent = node.references.flatMap((ref) => {
          const input = resolveInput(shot, ref, campaign);
          return input.ok ? [{ assetId: input.assetId, label: input.label }] : [];
        });
        const extras = extraViews(
          shot,
          node,
          campaign,
          sent.map(({ assetId }) => assetId),
          CHAT_REFERENCES - sent.length,
          DateTime.formatIso(yield* DateTime.now).slice(0, 10),
        );
        const extraPaths = yield* Effect.forEach(extras, ({ asset }) =>
          studio.referencePath(asset.id),
        );
        const views = extras.flatMap((view, index) => {
          const path = extraPaths[index];
          return path ? [{ ...view, path }] : [];
        });
        return {
          campaign: {
            ...referenceStep,
            prompt: withLegend(
              [
                node.prompt.trim(),
                scaleDirection(
                  campaign.characters.filter(({ id }) =>
                    castOnStep(shot, node).some(({ characterId }) => characterId === id),
                  ),
                ),
              ]
                .filter(Boolean)
                .join("\n\n"),
              [
                ...sent,
                ...views.map(({ asset, name, role }) => ({ assetId: asset.id, label: name, role })),
              ],
              shot.layout?.assetId,
              campaign.characters.some(
                ({ id, kind }) =>
                  kind !== "location" &&
                  castOnStep(shot, node).some(({ characterId }) => characterId === id),
              ),
            ),
            direction: node.fields.referenceDirection ?? "",
            format: campaign.draft.format,
            referencePaths: [...paths, ...views.map(({ path }) => path)],
            currentPath: node.selected ? yield* studio.referencePath(node.selected.assetId) : null,
          },
        };
      }
      if (decisions !== undefined) {
        const history = yield* studio
          .execute({ type: "library.decisions", campaignId: campaign.id })
          .pipe(Effect.mapError(toFailure));
        const matches = history.decisions
          ?.filter((item) => matchesDecision(item, decisions))
          .slice(0, 10);
        return {
          campaign: {
            id: campaign.id,
            revision: campaign.revision,
            decisions: (matches ?? []).map((item) => ({
              ...item,
              findings: item.findings.slice(0, 2),
            })),
          },
        };
      }
      if (results === undefined) return { campaign: campaignSummary(campaign) };
      const report = yield* studio
        .report({ campaignId: campaign.id, window: results })
        .pipe(Effect.mapError(toFailure));
      return {
        campaign: {
          id: campaign.id,
          revision: campaign.revision,
          results: report,
          spend: formatMoney(report.total.spendCents, report.currency),
        },
      };
    }),
  ),
  studio_lookup: McpToolAccess.readsAsCaller(({ account, tool, args, describe }) =>
    Effect.gen(function* () {
      const { studio, campaign } = yield* requireCampaign;
      const live = campaign.connections.filter(
        ({ mode, status }) => mode === "live" && status === "connected",
      );
      const found = live.find(({ label }) => label.toLowerCase() === account.trim().toLowerCase());
      if (!found)
        return yield* refuse(
          live.length === 0
            ? "No account is connected. The user connects one in the studio's Accounts."
            : `Connected accounts: ${live.map(({ label }) => label).join(", ")}.`,
        );
      if (describe) {
        const response = yield* studio
          .execute({
            type: "tool.describe",
            accountId: found.id,
            tool: describe,
            campaignId: campaign.id,
          })
          .pipe(Effect.provideService(StudioActor, "assistant"), Effect.mapError(toFailure));
        return { answer: response.spec };
      }
      if (tool === undefined) {
        const { catalog } = yield* studio
          .execute({ type: "tool.catalog", accountId: found.id, campaignId: campaign.id })
          .pipe(Effect.provideService(StudioActor, "assistant"), Effect.mapError(toFailure));
        const named = (looks: boolean) =>
          Object.fromEntries(
            (catalog?.tools ?? [])
              .filter((entry) => entry.looks === looks && entry.effect === "none")
              .map((entry) => [entry.name, entry.about.slice(0, 120)]),
          );
        return { answer: { look: named(true), propose: named(false) } };
      }
      const answer = yield* studio
        .lookUp(found.id, { tool, args: args ?? {} })
        .pipe(Effect.mapError(toFailure));
      return { answer };
    }),
  ),
  studio_store_read: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const stores = yield* threadStores();
      const { studio, shops, sites } = stores;
      const ask = (command: StudioCommand) =>
        studio
          .execute(command)
          .pipe(Effect.provideService(StudioActor, "assistant"), Effect.mapError(toFailure));
      if (input.marketing) {
        const shop = yield* stores.shop(input.storeId ?? stores.active?.shopId ?? undefined);
        const { marketing = [], launches = [] } = yield* ask({
          type: "shop.marketing",
          shopId: shop.id,
        });
        return { answer: { store: shop.name, launches, marketing } };
      }
      if (input.cj !== undefined) {
        const shop = yield* stores.shop(input.storeId ?? stores.active?.shopId ?? undefined);
        const { supplierItem } = yield* ask({
          type: "shop.source",
          shopId: shop.id,
          reference: input.cj,
        });
        if (!supplierItem) return yield* refuse("No matching CJ product.");
        return {
          answer: {
            title: supplierItem.title,
            variants: supplierItem.variants.map(({ sku, name, image }) => ({ sku, name, image })),
          },
        };
      }
      if (input.siteId !== undefined) {
        yield* stores.site(input.siteId);
        const site = yield* Stream.runHead(studio.site({ siteId: input.siteId })).pipe(
          Effect.mapError(toFailure),
          Effect.map(Option.getOrNull),
        );
        if (!site) return yield* refuse("This site was removed.");
        const pages = site.pages.map((page) => ({
          ...page,
          gaps: pageGaps(page),
          ...(page.product ? { productPagePlan: productPagePlan(page.product) } : {}),
        }));
        return {
          answer: {
            ...site,
            pages:
              input.pageId === undefined ? pages : pages.filter(({ id }) => id === input.pageId),
          },
        };
      }
      if (input.productId !== undefined) {
        const shop = yield* stores.shop(input.storeId ?? stores.active?.shopId ?? undefined);
        const { shopProduct } = yield* ask({
          type: "shop.product",
          shopId: shop.id,
          productId: input.productId,
        });
        if (!shopProduct) return yield* refuse("This product could not be read.");
        const { unitCosts: _, ...product } = shopProduct;
        return { answer: { ...product, productPagePlan: productPagePlan(product) } };
      }
      if (input.pages) {
        const shop = yield* stores.shop(input.storeId ?? stores.active?.shopId ?? undefined);
        return { answer: (yield* ask({ type: "shop.pages", shopId: shop.id })).shopPages ?? [] };
      }
      if (input.products !== undefined) {
        const shop = yield* stores.shop(input.storeId ?? stores.active?.shopId ?? undefined);
        const { shopProducts } = yield* ask({
          type: "shop.products",
          shopId: shop.id,
          query: input.products,
          ...(input.after === undefined ? {} : { after: input.after }),
        });
        return { answer: shopProducts };
      }
      return {
        answer: {
          activeSite: stores.active
            ? {
                siteId: stores.active.id,
                storeId: stores.active.shopId,
                pageId: stores.active.focusPage,
                name: stores.active.name,
              }
            : null,
          stores: shops.map(
            ({ id, name, url, currency, status, statusDetail, cjConnected, sourcing }) => ({
              cjConnected: !!cjConnected,
              sourcing: sourcing ?? null,
              id,
              name,
              url,
              currency,
              status,
              statusDetail,
            }),
          ),
          sites: sites.map(({ id, name, shopId, pages }) => ({ id, name, storeId: shopId, pages })),
        },
      };
    }),
  ),
  studio_store_edit: McpToolAccess.actsAsCaller(({ action }) =>
    Effect.gen(function* () {
      const stores = yield* threadStores();
      if (action.type === "prepare_cj") {
        const shop = yield* stores.shop(action.storeId);
        return yield* execute({
          type: "shop.prepare",
          shopId: shop.id,
          item: { sku: action.sku, title: action.title.trim().slice(0, 255) },
        });
      }
      if (action.type !== "create_site") {
        yield* stores.site(action.siteId);
        return yield* execute(storeCommand(action));
      }
      const wanted = action.productIds ?? [];
      const shop =
        action.storeId !== undefined || wanted.length > 0 || stores.shops.length === 1
          ? yield* stores.shop(action.storeId)
          : null;
      return yield* execute({
        type: "site.create",
        clientId: stores.clientId,
        name: action.name,
        productIds: wanted,
        custom: true,
        ...(shop ? { shopId: shop.id } : {}),
      });
    }),
  ),
  studio_theme_read: McpToolAccess.readsAsCaller(({ siteId, paths }) =>
    Effect.gen(function* () {
      const { studio, site } = yield* threadStores();
      yield* site(siteId);
      const ask = (command: StudioCommand) =>
        studio
          .execute(command)
          .pipe(Effect.provideService(StudioActor, "assistant"), Effect.mapError(toFailure));
      const { themeFiles = [] } = yield* ask({
        type: "site.files",
        siteId,
        ...(paths ? { paths } : {}),
      });
      if (paths)
        return {
          answer: themeFiles.map(({ path, text, shared }) => ({
            path,
            text: text ?? "This is a picture or a font.",
            ...(shared ? { shared } : {}),
          })),
        };
      const { previewPath, themeProblems, revision } = yield* ask({ type: "site.check", siteId });
      return {
        answer: {
          guide: rawAsset("studio/theme/guide.md"),
          revision,
          previewUrl: yield* previewUrl(previewPath),
          files: themeFiles,
          problems: themeProblems,
        },
      };
    }),
  ),
  studio_theme_edit: McpToolAccess.actsAsCaller(({ siteId, action }) =>
    Effect.gen(function* () {
      const { studio, site } = yield* threadStores();
      yield* site(siteId);
      const { message, revision, themeProblems, previewPath } = yield* studio
        .execute(themeCommand(siteId, action))
        .pipe(Effect.provideService(StudioActor, "assistant"), Effect.mapError(toFailure));
      return {
        answer: {
          message,
          revision,
          problems: themeProblems ?? [],
          ...(action.type === "check"
            ? {
                review:
                  "Technical results only. For sales work, re-read the affected pages as a first-time buyer. Where can they see why to choose this offer, credible support, the answer to their main objection and what they get for the price? For full sales builds, account for reviews, offers and UGC individually. Check the source, placement and empty state of each. Test any deal through cart. Fix gaps within scope. Report missing evidence separately.",
              }
            : {}),
          previewUrl: yield* previewUrl(previewPath),
        },
      };
    }),
  ),
  studio_propose_company: McpToolAccess.actsAsCaller((proposal) =>
    Effect.gen(function* () {
      const { threadId, campaign } = yield* threadCampaign();
      if (campaign) return yield* refuse("Use the company setup thread for this proposal.");
      const { caller } = yield* loadCaller();
      return yield* execute({
        type: "client.propose",
        threadId,
        runId: caller?.latestRunId ?? null,
        proposal,
      });
    }),
  ),
  studio_start: McpToolAccess.actsAsCaller(({ client, name, brief, timezone, currency }) =>
    Effect.gen(function* () {
      const { studio, threadId, campaign } = yield* threadCampaign();
      if (campaign !== null)
        return yield* refuse(`This thread already holds ${campaign.draft.name}.`);
      const { caller } = yield* loadCaller();
      const overview = yield* Stream.runHead(studio.overview()).pipe(
        Effect.mapError(toFailure),
        Effect.map(Option.getOrNull),
      );
      const approved = overview?.clients.find((c) => c.setupThreadId === threadId);
      if (
        !approved &&
        (yield* studio
          .execute({ type: "client.proposal", threadId })
          .pipe(Effect.mapError(toFailure))).proposal
      )
        return yield* refuse("Review and approve this company before starting a campaign.");
      const known =
        approved ??
        overview?.clients.find(
          (c) => !c.demo && c.name.toLowerCase() === client.trim().toLowerCase(),
        );
      const clientId =
        known?.id ??
        (yield* execute({
          type: "client.save",
          name: client,
          timezone: timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
          currency: currency ?? "USD",
        })).id;
      if (clientId === null) return yield* refuse("The client could not be saved.");
      return yield* execute({
        type: "campaign.create",
        clientId,
        name,
        brief,
        threadId,
        ...(caller ? { projectId: caller.projectId } : {}),
      });
    }),
  ),
  studio_edit: McpToolAccess.actsAsCaller(({ label, edits, expectedRevision }) =>
    Effect.gen(function* () {
      const { campaign } = yield* requireCampaign;
      for (const edit of edits) {
        if (edit.type === "shot.lock" && !edit.locked)
          return yield* refuse("Only the user unlocks a shot. Ask them to.");
        if (
          edit.type === "shot.update" &&
          edit.patch.approval !== undefined &&
          edit.patch.approval !== "requested"
        )
          return yield* refuse("Approving a shot is the user's. You can set it to `requested`.");
      }
      return yield* execute({
        type: "edit",
        campaignId: campaign.id,
        edits,
        label,
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
      });
    }),
  ),
  studio_act: McpToolAccess.actsAsCaller(({ action }) =>
    Effect.gen(function* () {
      const { campaign } = yield* requireCampaign;
      if (action.type === "put_on_board") {
        const { paths, shotId, directionId, name } = action;
        if (paths.length === 0) return yield* refuse("Name at least one file.");
        if (shotId !== undefined && paths.length > 1)
          return yield* refuse("A shot shows one file. Use `directionId` to add several.");
        return yield* execute({
          type: "board.put",
          campaignId: campaign.id,
          media: paths.map((chatPath) => ({ chatPath })),
          to:
            shotId === undefined
              ? {
                  directionId: directionId ?? currentDirection(campaign.draft).id,
                  ...(name?.trim() ? { name: name.trim() } : {}),
                }
              : { shotId },
        });
      }
      if (
        action.type === "scan_footage" ||
        action.type === "check_video_tools" ||
        action.type === "export_timeline" ||
        action.type === "save_cover"
      )
        yield* assertFullAccess(
          yield* loadCaller(),
          "Reading footage or writing an editor package needs full access. Open Edit or Videos in Studio.",
        );
      if (action.type === "import_file" || action.type === "import_timeline")
        yield* assertFullAccess(
          yield* loadCaller(),
          "Importing a file by its path needs full access. Ask the user to attach it instead.",
        );
      const done = yield* execute(commandOf(campaign, action));
      if (action.type !== "prepare_run" && action.type !== "prepare_round") return done;
      const { campaign: after } = yield* requireCampaign;
      if (action.type === "prepare_round") {
        const round = after.draft.rounds?.find((r) => r.id === action.roundId);
        if (!round) return done;
        const { priced, credits, unpriced } = roundStatus(after, round);
        const cost = unpriced ? "Some costs are unknown" : `About ${credits} credits together`;
        return {
          ...done,
          message: `${done.message}. ${priced.length} waiting. ${cost}. Nothing has run. The user approves them in Studio.`,
        };
      }
      const review = after.reviews.find((r) => r.id === done.id);
      if (!review) return done;
      const cost =
        review.quote.type === "unknown"
          ? "Cost unknown: " + review.quote.reason
          : `About ${review.quote.credits} credits`;
      const waiting = review.blockers.length
        ? "It cannot run yet: " + review.blockers.join(" ")
        : "Nothing has run. The user approves it in this conversation.";
      return { ...done, message: `${review.snapshot.modelName}. ${cost}. ${waiting}` };
    }),
  ),
});
