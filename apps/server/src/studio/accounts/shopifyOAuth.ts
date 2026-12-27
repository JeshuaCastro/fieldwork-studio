// oxlint-disable-next-line effecttsgo/node-builtin-import -- Shopify requires a signed callback verified in constant time.
import * as NodeCrypto from "node:crypto";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- This short-lived OAuth callback listens only on loopback.
import * as NodeHttp from "node:http";
import { StudioError } from "@t3tools/contracts";
import { shopPermissions } from "@t3tools/shared/studio/storefront";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClientRequest, HttpBody } from "effect/http";
import { askApi } from "./remoteApi.ts";

const blocked = (message: string) => new StudioError({ code: "blocked", message });
const Token = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  expires_in: Schema.Number,
});
const isToken = Schema.is(Token);
export const OAuthCredential = Schema.Struct({
  type: Schema.Literal("oauth"),
  appId: Schema.String,
  token: Schema.String,
  refresh: Schema.String,
  expires: Schema.Number,
});
const read = (name: string) => Config.String(name).pipe(Config.withDefault(""), Effect.orDie);
const callbackPath = "/shopify/callback";

export function validCallback(
  query: URLSearchParams,
  domain: string,
  state: string,
  secret: string,
) {
  const signature = query.get("hmac") ?? "";
  if (
    query.size !== new Set(query.keys()).size ||
    !/^[a-f0-9]{64}$/u.test(signature) ||
    query.get("shop") !== domain ||
    query.get("state") !== state
  )
    return false;
  const params = new URLSearchParams(query);
  params.delete("hmac");
  params.sort();
  const expected = NodeCrypto.createHmac("sha256", secret)
    .update(Array.from(params, ([key, value]) => key + "=" + value).join("&"))
    .digest();
  return NodeCrypto.timingSafeEqual(expected, Buffer.from(signature, "hex"));
}

export const makeShopifyOAuth = Effect.fn("Studio.shopifyOAuth")(function* () {
  const appId = yield* read("FIELDWORK_SHOPIFY_CLIENT_ID");
  const secret = yield* read("FIELDWORK_SHOPIFY_CLIENT_SECRET");
  const address = yield* read("FIELDWORK_SHOPIFY_REDIRECT_URI");
  const port = Number((yield* read("FIELDWORK_SHOPIFY_CALLBACK_PORT")) || 48179);
  const redirect = URL.parse(address || "http://127.0.0.1:" + port + callbackPath);
  const enabled = !!(
    appId &&
    secret &&
    redirect &&
    redirect.pathname === callbackPath &&
    !redirect.search &&
    !redirect.hash &&
    !redirect.username &&
    !redirect.password &&
    (redirect.protocol === "https:" || redirect.origin === "http://127.0.0.1:" + port) &&
    Number.isInteger(port) &&
    port > 0 &&
    port < 65536
  );
  type Attempt = {
    id: string;
    domain: string;
    clientId: string | null;
    code?: string;
    cancel: () => void;
  };
  let current: Attempt | undefined;
  yield* Effect.addFinalizer(() => Effect.sync(() => current?.cancel()));
  const scope = yield* Effect.scope;
  const start = (
    domain: string,
    clientId: string | null,
    options: Parameters<typeof shopPermissions>[0],
  ) =>
    Effect.callback<{ id: string; url: string }, StudioError>((resume) => {
      if (!enabled || !redirect)
        return resume(
          Effect.fail(blocked("Shopify sign-in needs a registered app on this Fieldwork server.")),
        );
      current?.cancel();
      const id = NodeCrypto.randomBytes(32).toString("hex");
      const nonce = NodeCrypto.randomBytes(32).toString("hex");
      const state = NodeCrypto.randomBytes(32).toString("hex");
      const cookie = "fw_shopify=" + NodeCrypto.randomBytes(32).toString("hex");
      const auth = new URL("https://" + domain + "/admin/oauth/authorize");
      auth.search = new URLSearchParams({
        client_id: appId,
        scope: shopPermissions(options),
        redirect_uri: redirect.href,
        state,
      }).toString();
      let started = false;
      const server = NodeHttp.createServer((req, res) => {
        const url = URL.parse(req.url ?? "", redirect.href);
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
        if (
          req.method !== "GET" ||
          !url ||
          url.origin !== redirect.origin ||
          current !== attempt ||
          attempt.code
        )
          return res.writeHead(404).end();
        const flags =
          "; Path=/shopify; HttpOnly; SameSite=Lax" +
          (redirect.protocol === "https:" ? "; Secure" : "");
        if (
          !started &&
          url.pathname === "/shopify/start" &&
          url.searchParams.get("nonce") === nonce
        ) {
          started = true;
          return res
            .writeHead(302, { "Set-Cookie": cookie + "; Max-Age=300" + flags, Location: auth.href })
            .end();
        }
        if (
          !started ||
          url.pathname !== callbackPath ||
          !req.headers.cookie?.split(/;\s*/u).includes(cookie) ||
          !validCallback(url.searchParams, domain, state, secret)
        )
          return res.writeHead(403).end("Invalid sign-in. Return to Fieldwork.");
        attempt.code = url.searchParams.get("code") ?? "";
        res
          .writeHead(200, {
            "content-type": "text/plain; charset=utf-8",
            "Set-Cookie": "fw_shopify=; Max-Age=0" + flags,
          })
          .end(
            attempt.code
              ? "Return to Fieldwork to finish connecting Shopify."
              : "Sign-in canceled.",
          );
      });

      const attempt: Attempt = {
        id,
        domain,
        clientId,
        cancel: () => {
          server.close();
          if (current === attempt) current = undefined;
        },
      };
      current = attempt;
      server.once("error", () => {
        attempt.cancel();
        resume(
          Effect.fail(
            blocked("The Shopify callback port is unavailable. Close any other sign-in and retry."),
          ),
        );
      });
      server.listen(port, "127.0.0.1", () =>
        resume(Effect.succeed({ id, url: redirect.origin + "/shopify/start?nonce=" + nonce })),
      );
    }).pipe(
      Effect.tap(({ id }) =>
        Effect.sleep("5 minutes").pipe(
          Effect.andThen(() =>
            Effect.sync(() => {
              if (current?.id === id) current.cancel();
            }),
          ),
          Effect.forkIn(scope),
        ),
      ),
    );
  const exchange = Effect.fn("Studio.exchangeShopifyToken")(function* (
    origin: string,
    grant: { code: string } | { refresh_token: string },
  ) {
    if (!enabled) return yield* blocked("Shopify sign-in is unavailable on this server.");
    const form = new URLSearchParams({
      client_id: appId,
      client_secret: secret,
      ...("code" in grant
        ? { code: grant.code, expiring: "1" }
        : { grant_type: "refresh_token", refresh_token: grant.refresh_token }),
    });
    const { status, body } = yield* askApi(
      "Shopify",
      HttpClientRequest.post(origin + "/admin/oauth/access_token", {
        headers: { accept: "application/json" },
        body: HttpBody.text(form.toString(), "application/x-www-form-urlencoded"),
      }),
    ).pipe(Effect.mapError(() => blocked("Shopify did not answer. Try connecting again.")));
    if (
      status !== 200 ||
      !isToken(body) ||
      !body.access_token ||
      !body.refresh_token ||
      body.expires_in <= 0
    )
      return yield* blocked("Shopify did not renew access. Sign in to Shopify again.");
    return {
      type: "oauth" as const,
      appId,
      token: body.access_token,
      refresh: body.refresh_token,
      expires: DateTime.toEpochMillis(yield* DateTime.now) + body.expires_in * 1000,
    };
  });
  const finish = Effect.fn("Studio.finishShopify")(function* (
    id: string,
    domain: string,
    clientId: string | null,
    origin: string,
  ) {
    const attempt = current;
    if (!attempt || attempt.id !== id || attempt.domain !== domain || attempt.clientId !== clientId)
      return yield* blocked("This Shopify sign-in expired. Try again.");
    if (attempt.code === undefined) return null;
    attempt.cancel();
    if (!attempt.code) return yield* blocked("Shopify sign-in canceled.");
    return yield* exchange(origin, { code: attempt.code });
  });
  return { appId, enabled, start, finish, exchange };
});
