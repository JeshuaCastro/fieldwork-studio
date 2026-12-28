// oxlint-disable effecttsgo/node-builtin-import -- a plain node:http server the studio reaches over a real socket, also run by hand for browser checks
import * as NodeHttp from "node:http";

/**
 * Stand-ins for Meta's Graph API, TikTok, YouTube and one Shopify store. They answer in the documented shapes from
 * made-up numbers, and are not evidence about either live service.
 */
export interface StudioAccounts {
  readonly base: string;
  readonly requests: Array<{ readonly method: string; readonly path: string; readonly body: any }>;
  readonly meta: {
    currency: string;
    timezone: string;
    insights: Array<Record<string, unknown>>;
    /** Carry the request out, then drop the connection instead of answering. */
    loseAnswerTo: string | null;
  };
  readonly shop: {
    orders: Array<Record<string, unknown>>;
    scopes: ReadonlyArray<string>;
    domain: string;
    price: string;
    /** What the store says about an uploaded video. `GONE`: it was deleted there. */
    videoStatus: string;
    pages: Array<StandInPage>;
    /** Tagged visits as ShopifyQL answers them. */
    visits: Array<{ day: string; utm_content: string; sessions: string }>;
    /** Save the next page, then drop the connection instead of answering. */
    loseNextWrite: boolean;
    readonly themes: Array<{
      id: string;
      name: string;
      role: string;
      files: Record<string, string>;
    }>;
    /** Shopify lets an app write themes only once it has approved it. */
    themesRefused: boolean;
    readonly menu: { id: string; title: string; handle: string; items: Array<object> };
    /** Tokens traded for an app's secret. Only the newest works. */
    day: number;
  };
  readonly channels: {
    /** Views per post so far. */
    views: Record<string, number>;
    /** Tokens handed out. TikTok retires every earlier one. */
    signIns: number;
    /** What YouTube says it kept, whatever was asked. */
    youtubePrivacy: string | null;
    /** Take the movie, then drop the connection instead of answering. */
    loseNextPost: boolean;
    /** Why Facebook turns the next reels down after taking them. */
    facebookProblem: string | null;
    /** How long a new sign-in lasts. */
    seconds: number;
  };
  readonly close: () => void;
}

interface StandInPage {
  id: string;
  title: string;
  handle: string;
  body: string;
  isPublished: boolean;
  updatedAt: string;
}

export const SHOP_APP = { appId: "shop-app", appSecret: "shop-app-secret" };
export const PRODUCT_ID = "gid://shopify/Product/1";
export const CHANNEL_APP = { id: "channel-app", secret: "channel-app-secret" };
export const TIKTOK_POST = "7412345678901234567";
export const INSTAGRAM_POST = "18000000000000001";
export const FACEBOOK_POST = "900100200300400";
export const META_TOKEN = "meta-token";
export const PAGE_TOKEN = "page-token";
export const SHOP_TOKEN = "shop-token";

export const startStudioAccounts = async (port = 0): Promise<StudioAccounts> => {
  const accounts: Omit<StudioAccounts, "base" | "close"> = {
    requests: [],
    meta: { currency: "USD", timezone: "UTC", insights: [], loseAnswerTo: null },
    shop: {
      orders: [],
      scopes: ["read_orders"],
      domain: "atlas.myshopify.com",
      price: "48.00",
      videoStatus: "READY",
      pages: [],
      visits: [],
      loseNextWrite: false,
      themes: [
        { id: "gid://shopify/OnlineStoreTheme/1", name: "Horizon", role: "MAIN", files: {} },
      ],
      themesRefused: false,
      menu: {
        id: "gid://shopify/Menu/1",
        title: "Main menu",
        handle: "main-menu",
        items: [
          {
            id: "gid://shopify/MenuItem/1",
            title: "Home",
            type: "FRONTPAGE",
            url: "/",
            resourceId: null,
            tags: [],
            items: [],
          },
        ],
      },
      day: 0,
    },
    channels: {
      views: {},
      signIns: 0,
      youtubePrivacy: null,
      loseNextPost: false,
      facebookProblem: null,
      seconds: 86400,
    },
  };
  const { channels, meta, requests, shop } = accounts;
  let draftSku = "";
  const server = NodeHttp.createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const url = new URL(request.url ?? "/", "http://localhost");
      const raw = Buffer.concat(chunks);
      const json = (request.headers["content-type"] ?? "").includes("application/json");
      const form = (request.headers["content-type"] ?? "").includes("urlencoded");
      const body = json
        ? JSON.parse(raw.toString("utf8"))
        : form
          ? Object.fromEntries(new URLSearchParams(raw.toString("utf8")))
          : { bytes: raw.byteLength };
      const method = request.method ?? "GET";
      requests.push({ method, path: url.pathname, body });
      const answer = (value: unknown, status = 200) =>
        response
          .writeHead(status, { "content-type": "application/json" })
          .end(JSON.stringify(value));

      if (url.pathname === "/authentication/getAccessToken")
        return answer({
          code: 200,
          result: body.apiKey === "cj-test",
          data: { accessToken: "cj-standin-token" },
        });
      if (request.headers["cj-access-token"] === "cj-standin-token") {
        if (
          url.pathname === "/product/query" &&
          (url.searchParams.get("variantSku") === "CJTEST-Blue" ||
            url.searchParams.get("pid") === "12345678901")
        )
          return answer({
            code: 200,
            result: true,
            data: {
              productNameEn: "Ridge",
              variants: [
                {
                  vid: "blue",
                  variantKey: "Blue",
                  variantSku: "CJTEST-Blue",
                  variantSellPrice: 7.5,
                },
              ],
            },
          });
        if (
          url.pathname === "/logistic/freightCalculate" &&
          body.products[0].vid === "blue" &&
          body.endCountryCode === "US"
        )
          return answer({
            code: 200,
            result: true,
            data: [{ logisticName: "Packet", logisticPrice: 4.5, logisticAging: "6-9" }],
          });
        return answer({ code: 400, result: false });
      }
      const base = `http://${request.headers.host}`;
      if (url.pathname === "/v2/oauth/token/" || url.pathname === "/token") {
        const tiktok = url.pathname !== "/token";
        const known = tiktok
          ? body.client_key === CHANNEL_APP.id
          : body.client_id === CHANNEL_APP.id;
        const right =
          body.grant_type === "refresh_token"
            ? body.refresh_token === "channel-refresh-" + channels.signIns
            : body.code === "approved" && body.code_verifier && body.redirect_uri;
        if (!known || body.client_secret !== CHANNEL_APP.secret || !right)
          return answer({ error: "invalid_grant" }, tiktok ? 200 : 400);
        channels.signIns += 1;
        return answer({
          access_token: "channel-token-" + channels.signIns,
          refresh_token: "channel-refresh-" + channels.signIns,
          expires_in: channels.seconds,
          open_id: "tiktok-1",
        });
      }
      const signedIn = request.headers.authorization === "Bearer channel-token-" + channels.signIns;
      if (url.pathname === "/tiktok-upload") return response.writeHead(201).end();
      if (url.pathname.startsWith("/v2/")) {
        const ok = (data: unknown) => answer({ data, error: { code: "ok", message: "" } });
        if (!signedIn)
          return answer({ error: { code: "access_token_invalid", message: "Expired" } }, 401);
        if (url.pathname === "/v2/user/info/")
          return ok({ user: { open_id: "tiktok-1", display_name: "Atlas Lamps" } });
        if (url.pathname.endsWith("/creator_info/query/"))
          return ok({
            creator_nickname: "Atlas Lamps",
            creator_username: "atlaslamps",
            privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
            comment_disabled: false,
            duet_disabled: true,
            stitch_disabled: false,
            max_video_post_duration_sec: 600,
          });
        if (url.pathname.endsWith("/video/init/"))
          return ok({ publish_id: "publish-1", upload_url: base + "/tiktok-upload" });
        if (url.pathname.endsWith("/status/fetch/")) {
          if (channels.loseNextPost) {
            channels.loseNextPost = false;
            return request.socket.destroy();
          }
          // The real service writes an id no number can hold.
          return response
            .writeHead(200, { "content-type": "application/json" })
            .end(
              `{"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[${TIKTOK_POST}]},"error":{"code":"ok"}}`,
            );
        }
        if (url.pathname === "/v2/video/query/")
          return ok({
            videos: body.filters.video_ids.flatMap((id: string) =>
              id in channels.views ? [{ id, view_count: channels.views[id] }] : [],
            ),
          });
      }
      if (url.pathname.startsWith("/youtube/v3/") || url.pathname.startsWith("/upload/youtube/")) {
        if (!signedIn) return answer({ error: { message: "Invalid Credentials" } }, 401);
        if (url.pathname === "/youtube/v3/channels")
          return answer({ items: [{ id: "UC-atlas", snippet: { title: "Atlas Lamps" } }] });
        if (url.pathname === "/youtube/v3/videos")
          return answer({
            items: (url.searchParams.get("id") ?? "")
              .split(",")
              .filter((id) => id in channels.views)
              .map((id) => ({ id, statistics: { viewCount: String(channels.views[id]) } })),
          });
        if (method === "POST")
          return response
            .writeHead(200, {
              location: `${base}/upload/youtube/session?privacy=${body.status.privacyStatus}`,
            })
            .end();
        return answer({
          id: "yt-video-1",
          status: {
            privacyStatus: channels.youtubePrivacy ?? url.searchParams.get("privacy"),
          },
        });
      }
      if (url.pathname === "/ig-upload/container-1") return answer({ success: true });
      if (url.pathname === `/fb-upload/${FACEBOOK_POST}`)
        return request.headers.authorization === `OAuth ${PAGE_TOKEN}`
          ? answer({ success: true })
          : answer({ debug_info: { type: "NotAuthorizedError" } }, 401);
      if (request.headers.authorization === `Bearer ${PAGE_TOKEN}`) {
        if (url.pathname === "/page-1/video_reels") {
          if (body.upload_phase === "start") return answer({ video_id: FACEBOOK_POST });
          if (channels.loseNextPost) {
            channels.loseNextPost = false;
            return request.socket.destroy();
          }
          return answer({ success: true });
        }
        if (url.pathname === `/${FACEBOOK_POST}`)
          return answer({
            status: channels.facebookProblem
              ? {
                  video_status: "processing",
                  processing_phase: {
                    status: "not_started",
                    error: { message: channels.facebookProblem },
                  },
                }
              : {
                  video_status: "ready",
                  publishing_phase: { status: "completed", publish_status: "published" },
                },
          });
        if (url.pathname === `/${FACEBOOK_POST}/video_insights`)
          return answer({
            data: [
              {
                name: "fb_reels_total_plays",
                values: [{ value: channels.views[FACEBOOK_POST] ?? 0 }],
              },
            ],
          });
        return answer({ id: "page-1", name: "Atlas Lamps" });
      }
      if (url.pathname === "/shop-upload") return response.writeHead(204).end();
      if (url.pathname === "/lamp.png")
        return response.writeHead(200, { "content-type": "image/png" }).end(Buffer.from("lamp"));
      if (url.pathname === "/admin/oauth/access_token") {
        if (body.client_id !== SHOP_APP.appId || body.client_secret !== SHOP_APP.appSecret)
          return answer({ error: "invalid_client" }, 400);
        if (body.expiring === "1" || body.grant_type === "refresh_token") {
          if (body.code !== "approved" && body.refresh_token !== "rotate-" + shop.day)
            return answer({ error: "invalid_grant" }, 400);
          shop.day += 1;
          return answer({
            access_token: "day-token-" + shop.day,
            refresh_token: "rotate-" + shop.day,
            expires_in: body.code ? 30 : 3600,
          });
        }
        shop.day += 1;
        return answer({ access_token: `day-token-${shop.day}`, expires_in: 86399 });
      }
      if (url.pathname.startsWith("/admin/api/")) {
        const token = request.headers["x-shopify-access-token"];
        if (token !== SHOP_TOKEN && token !== `day-token-${shop.day}`)
          return answer({ errors: "Invalid token" }, 401);
        const query = String(body.query);
        const { variables } = body;
        const image = { url: `http://${request.headers.host}/lamp.png`, altText: null };
        const amount = { minVariantPrice: { amount: shop.price } };
        const lamp = {
          id: PRODUCT_ID,
          title: "Ridge <Lamp>",
          handle: "ridge-lamp",
          status: "ACTIVE",
        };
        if (query.startsWith("query MatchVariant"))
          return answer({
            data: {
              productVariants: {
                nodes: draftSku ? [{ sku: draftSku, product: { id: PRODUCT_ID } }] : [],
                pageInfo: { hasNextPage: false },
              },
            },
          });
        if (query.startsWith("mutation DraftProduct")) {
          draftSku = variables.input.variants[0].sku;
          return answer({
            data: {
              productSet: {
                product: { id: PRODUCT_ID, status: variables.input.status },
                userErrors: [],
              },
            },
          });
        }
        if (query.startsWith("query StoreProducts"))
          return answer({
            data: {
              shop: { currencyCode: "USD" },
              products: {
                nodes: [{ ...lamp, featuredMedia: { preview: { image } }, priceRangeV2: amount }],
                pageInfo: { hasNextPage: false, endCursor: null },
              },
            },
          });
        if (query.startsWith("query StoreProduct("))
          return answer({
            data: {
              shop: { currencyCode: "USD" },
              product: {
                ...lamp,
                vendor: "Atlas",
                descriptionHtml: "<p>A warm lamp for late reading.</p><ul><li>Dims to 1%</li></ul>",
                onlineStoreUrl: "https://atlas.example/products/ridge-lamp",
                media: { nodes: [{ preview: { image } }] },
                variants: {
                  nodes: [
                    {
                      id: "gid://shopify/ProductVariant/11",
                      title: "Default Title",
                      price: shop.price,
                      compareAtPrice: null,
                      availableForSale: true,
                      inventoryItem: { unitCost: { amount: "12.34" } },
                    },
                  ],
                },
              },
            },
          });
        if (query.startsWith("query StorePages"))
          return answer({ data: { pages: { nodes: shop.pages } } });
        if (query.startsWith("query StorePage("))
          return answer({
            data: { page: shop.pages.find((page) => page.id === variables.id) ?? null },
          });
        if (query.startsWith("mutation StageFile"))
          return answer({
            data: {
              stagedUploadsCreate: {
                stagedTargets: [
                  {
                    url: base + "/shop-upload",
                    resourceUrl: base + "/shop-upload/one",
                    parameters: [{ name: "key", value: "one" }],
                  },
                ],
                userErrors: [],
              },
            },
          });
        if (query.startsWith("mutation SaveFile")) {
          const type = variables.files[0].contentType === "VIDEO" ? "Video" : "MediaImage";
          return answer({
            data: { fileCreate: { files: [{ id: `gid://shopify/${type}/1` }], userErrors: [] } },
          });
        }
        if (query.startsWith("query SavedVideo")) {
          const source = (size: number, mimeType = "video/mp4") => ({
            url: `${base}/clip-${size}.mp4`,
            mimeType,
            width: size,
            height: (size * 16) / 9,
          });
          return answer({
            data: {
              node:
                shop.videoStatus === "GONE"
                  ? null
                  : {
                      fileStatus: shop.videoStatus,
                      preview: { image: { url: base + "/lamp.png" } },
                      sources: [
                        source(1080),
                        source(720),
                        source(480),
                        source(720, "application/x-mpegURL"),
                      ],
                    },
            },
          });
        }
        if (query.startsWith("query SavedImage"))
          return answer({
            data: { node: { fileStatus: "READY", image: { url: base + "/lamp.png" } } },
          });
        if (query.startsWith("query StoreVisits"))
          return answer(
            shop.scopes.includes("read_reports")
              ? {
                  data: {
                    shopifyqlQuery: {
                      tableData: { columns: [{ name: "day" }], rows: shop.visits },
                      parseErrors: [],
                    },
                  },
                }
              : { errors: [{ extensions: { code: "ACCESS_DENIED" } }] },
          );
        if (query.startsWith("query LiveTheme"))
          return answer({
            data: { themes: { nodes: shop.themes.filter((t) => t.role === "MAIN") } },
          });
        if (query.startsWith("query OneTheme")) {
          const theme = shop.themes.find((t) => t.id === variables.id);
          return answer({
            data: {
              theme: theme ? { ...theme, processing: false, processingFailed: false } : null,
            },
          });
        }
        if (query.startsWith("mutation CopyTheme")) {
          if (shop.themesRefused)
            return answer({ errors: [{ extensions: { code: "ACCESS_DENIED" } }] });
          const newTheme = {
            id: `gid://shopify/OnlineStoreTheme/${shop.themes.length + 1}`,
            name: variables.name,
            role: "UNPUBLISHED",
            files: {},
          };
          shop.themes.push(newTheme);
          return answer({ data: { themeDuplicate: { newTheme, userErrors: [] } } });
        }
        if (query.startsWith("mutation WriteTheme")) {
          const theme = shop.themes.find((t) => t.id === variables.themeId);
          for (const { filename, body: file } of variables.files)
            if (theme) theme.files[filename] = file.value;
          return answer({ data: { themeFilesUpsert: { userErrors: [] } } });
        }
        if (query.startsWith("mutation OpenTheme")) {
          for (const theme of shop.themes)
            theme.role = theme.id === variables.id ? "MAIN" : "UNPUBLISHED";
          const theme = shop.themes.find((t) => t.id === variables.id);
          return answer({ data: { themePublish: { theme, userErrors: [] } } });
        }
        if (query.startsWith("mutation DesignProduct"))
          return answer({
            data: { productUpdate: { product: { id: PRODUCT_ID }, userErrors: [] } },
          });
        if (query.startsWith("query SalesChannels"))
          return answer({
            data: {
              publications: {
                nodes: [
                  { id: "gid://shopify/Publication/1", name: "Shop" },
                  { id: "gid://shopify/Publication/2", name: "Online Store" },
                ],
              },
            },
          });
        if (query.startsWith("mutation SellProduct"))
          return answer({ data: { publishablePublish: { userErrors: [] } } });
        if (query.startsWith("query MainMenu"))
          return answer({ data: { menus: { nodes: [shop.menu] } } });
        if (query.startsWith("mutation LinkInMenu")) {
          shop.menu.items = variables.items;
          return answer({ data: { menuUpdate: { userErrors: [] } } });
        }
        if (query.startsWith("mutation")) {
          const known = shop.pages.find((page) => page.id === variables.id);
          const updatedAt = `2026-12-22T00:00:${String(requests.length).padStart(2, "0")}Z`;
          const page: StandInPage = {
            id: `gid://shopify/Page/${shop.pages.length + 1}`,
            isPublished: true,
            ...known,
            ...variables.page,
            updatedAt,
          };
          if (known) Object.assign(known, page);
          else shop.pages.push(page);
          if (shop.loseNextWrite) {
            shop.loseNextWrite = false;
            return request.socket.destroy();
          }
          return answer({
            data: { [known ? "pageUpdate" : "pageCreate"]: { page, userErrors: [] } },
          });
        }
        if (query.startsWith("query StoreDetails"))
          return answer({
            data: {
              shop: {
                name: "Atlas",
                myshopifyDomain: shop.domain,
                currencyCode: "USD",
                primaryDomain: { url: "https://atlas.example" },
              },
              currentAppInstallation: { accessScopes: shop.scopes.map((handle) => ({ handle })) },
            },
          });
        if (!String(body.query).includes("orders(first"))
          return answer({
            data: {
              shop: { currencyCode: "USD" },
              currentAppInstallation: { accessScopes: shop.scopes.map((handle) => ({ handle })) },
            },
          });
        // Two pages, so a reader that stops at the first one loses orders.
        const half = Math.ceil(shop.orders.length / 2);
        const second = body.variables.after === "2";
        return answer({
          data: {
            orders: {
              nodes: second ? shop.orders.slice(half) : shop.orders.slice(0, half),
              pageInfo: { hasNextPage: !second, endCursor: second ? null : "2" },
            },
          },
        });
      }
      if (request.headers.authorization !== `Bearer ${META_TOKEN}`)
        return answer({ error: { message: "Session has expired", code: 190 } }, 400);
      const edge = url.pathname.split("/").at(-1) ?? "";
      if (meta.loseAnswerTo === edge) return request.socket.destroy();
      if (url.pathname === "/me/accounts")
        return answer({
          data: [
            {
              id: "page-1",
              name: "Atlas Lamps",
              access_token: PAGE_TOKEN,
              tasks: ["CREATE_CONTENT", "ANALYZE"],
              instagram_business_account: { id: "17841400000000001", username: "atlaslamps" },
            },
            {
              id: "page-2",
              name: "Atlas Outlet",
              access_token: "page-2-token",
              tasks: ["ANALYZE"],
            },
          ],
        });
      if (url.pathname === "/me/adaccounts")
        return answer({ data: [{ id: "act_42", name: "Atlas Ads" }] });
      if (edge === "adsets") return answer({ data: [{ id: "adset-1", name: "Cold traffic" }] });
      if (edge === "media" && method === "POST") return answer({ id: "container-1" });
      if (edge === "container-1") return answer({ status_code: "FINISHED" });
      if (edge === "media_publish") return answer({ id: INSTAGRAM_POST });
      if (edge === "media") return answer({ data: [{ id: INSTAGRAM_POST, shortcode: "DAtlas1" }] });
      if (url.pathname === `/${INSTAGRAM_POST}/insights`)
        return answer({
          data: [{ name: "views", values: [{ value: channels.views[INSTAGRAM_POST] ?? 0 }] }],
        });
      if (edge === "insights") {
        const second = url.searchParams.get("after") === "2";
        const half = Math.ceil(meta.insights.length / 2);
        return answer({
          data: second ? meta.insights.slice(half) : meta.insights.slice(0, half),
          paging: { cursors: { after: "2" }, ...(second ? {} : { next: "https://example.org" }) },
        });
      }
      if (edge === "advideos") return answer({ id: "video-1" });
      if (edge === "adcreatives") return answer({ id: "creative-1" });
      if (edge === "ads") return answer({ id: "23850001" });
      if (edge === "thumbnails")
        return answer({ data: [{ uri: "https://example.org/thumb.jpg", is_preferred: true }] });
      if (edge === "video-1") return answer({ status: { video_status: "ready" } });
      return answer({
        name: "Atlas",
        username: "atlaslamps",
        currency: meta.currency,
        timezone_name: meta.timezone,
      });
    });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("No local port.");
  return {
    ...accounts,
    base: `http://127.0.0.1:${address.port}`,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
};
