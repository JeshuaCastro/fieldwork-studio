import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthFilesystemReadScope,
  AuthProvidersManageScope,
  clientRpcRequiredScopes,
  WS_METHODS,
  type StudioCommandResult,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import { CLOUD_ENDPOINTS, uploadDrive, uploadDropbox } from "./accounts/cloudFiles.ts";
import { StudioActor } from "./actor.ts";
import * as Studio from "./Studio.ts";
import { transferHashes } from "./fileTransfer.ts";

const profile = McpClientOAuth.layer.pipe(
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "fieldwork-files-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer)),
);
const idOf = (result: StudioCommandResult) => {
  assert.isNotNull(result.id);
  return result.id;
};
const project = Effect.fnUntraced(function* (name: string) {
  const studio = yield* Studio.Studio;
  const clientId = idOf(
    yield* studio.execute({ type: "client.save", name, timezone: "UTC", currency: "USD" }),
  );
  const campaignId = idOf(
    yield* studio.execute({ type: "campaign.create", clientId, name, brief: "" }),
  );
  const current = studio.campaign({ campaignId }).pipe(
    Stream.runHead,
    Effect.map(Option.getOrThrow),
    Effect.map((c) => {
      assert.isNotNull(c);
      return c;
    }),
  );
  return { studio, clientId, campaignId, current };
});
const stock = { term: "waves", kind: "video", shape: "any" } as const;

if (process.env.FIELDWORK_TEST_COMMONS === "1") {
  it.live(
    "imports public Commons footage through the live API with attribution and no saved credentials",
    () =>
      Effect.gen(function* () {
        const { studio, clientId, campaignId } = yield* project("Live search");
        const page = yield* studio.execute({
          type: "files.browse",
          accountId: "commons",
          clientId,
          stock,
        });
        const clip = page.filePage?.items.find(
          (a) => a.kind === "video" && a.bytes && a.bytes < 30_000_000 && a.credit?.by,
        );
        assert.isDefined(clip);
        const { imported } = yield* studio.execute({
          type: "files.import",
          campaignId,
          picks: [clip.pick],
        });
        assert.isDefined(imported);
        assert.equal(imported.kind, "video");
        assert.equal(imported.credit?.page, clip.credit?.page);
        assert.equal(imported.rights.status, "unknown");
        assert.isAbove(imported.durationSeconds ?? 0, 0);
      }).pipe(Effect.provide(Studio.layer.pipe(Layer.provide(profile)))),
  );
}

const hash = (bytes: Uint8Array) => {
  const state = transferHashes();
  state.update(bytes);
  return state.finish();
};
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const media = () => {
  const files = new Map<string, Uint8Array>([["frame", png]]);
  const calls: { url: string; data: Uint8Array; token?: string; args?: string }[] = [];
  const switches = {
    invalid: false,
    outdated: false,
    stale: false,
    redirect: false,
    lose: false,
    wrongHash: false,
    badLocation: false,
  };
  let kept = new Uint8Array();
  let name = "";
  const client = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const data = request.body._tag === "Uint8Array" ? request.body.body : new Uint8Array();
      const token = request.headers.authorization;
      const args = request.headers["dropbox-api-arg"];
      calls.push({ url: url.href, data, ...(token ? { token } : {}), ...(args ? { args } : {}) });
      const response = (value: unknown, status = 200, headers: Record<string, string> = {}) =>
        HttpClientResponse.fromWeb(
          request,
          new Response(
            value instanceof Uint8Array ? new Uint8Array(value) : JSON.stringify(value),
            { status, headers },
          ),
        );
      const path = url.pathname;
      const read = (key: string) => {
        if (switches.redirect) return response(null, 302, { location: "https://other.invalid" });
        const body = files.get(key);
        return body
          ? response(switches.stale ? Uint8Array.from(body, () => 0) : body)
          : response(null, 404);
      };
      if (path === "/token" || path === "/oauth2/token") {
        const form = new URLSearchParams(new TextDecoder().decode(data));
        if (!form.get("client_id") || !(form.get("code_verifier") || form.get("refresh_token")))
          return response({}, 401);
        return response({
          access_token: "token-secret",
          refresh_token: "refresh-secret",
          expires_in: switches.outdated ? 1 : 3600,
        });
      }
      if (url.hostname === "api.printful.com") {
        assert.equal(request.method, "GET");
        if (token !== "Bearer store-token") return response({}, 401);
        assert.equal(
          request.headers["x-pf-store-id"],
          path.startsWith("/sync/") ? "312" : undefined,
        );
        const product = {
          id: 21,
          name: "Heavyweight tee",
          variants: 3,
          synced: 2,
          thumbnail_url: "https://cdn.shopify.com/cover.png?v=4",
        };
        if (path.endsWith("/products")) {
          const offset = Number(url.searchParams.get("offset"));
          if (offset) assert.equal(url.searchParams.get("search"), "tee");
          return response({ code: 200, paging: { total: 30, offset }, result: [product] });
        }
        if (path.endsWith("/products/21")) {
          const good = {
            id: 211,
            sku: "RN-01",
            name: "Tee / M",
            synced: true,
            retail_price: "49.00",
            currency: "USD",
            availability_status: "active",
            files: [
              { type: "default", preview_url: "https://files.cdn.printful.com/design-private.png" },
              {
                type: "preview",
                status: "ok",
                preview_url: "https://files.cdn.printful.com/mockup.png",
              },
              {
                type: "preview",
                status: "ok",
                preview_url: "https://files.cdn.printful.com.other.invalid/mockup.png",
              },
              {
                type: "preview",
                status: "ok",
                preview_url: "https://files.cdn.printful.com/mockup.png?signature=secret",
              },
              {
                type: "preview",
                status: "failed",
                preview_url: "https://files.cdn.printful.com/not-ready.png",
              },
            ],
          };
          return response({
            code: 200,
            result: {
              sync_product: product,
              sync_variants: [
                good,
                { ...good, id: 212, availability_status: "out_of_stock", files: null },
                { ...good, id: 213, synced: false, sku: null, retail_price: null, files: [] },
              ],
            },
          });
        }
        return response({}, 404);
      }
      if (url.hostname === "files.cdn.printful.com") {
        assert.isUndefined(token);
        assert.equal(path, "/mockup.png");
        return response(png, 200, { "Content-Type": "image/png" });
      }
      if (url.hostname === "api.pexels.com") {
        if (token !== "pex-key") return response({}, 401);
        const photo = {
          id: 17,
          width: 1,
          height: 1,
          photographer: "Maya",
          url: "https://www.pexels.com/photo/lamp-17/",
          src: {
            medium: "https://images.pexels.com/thumb.jpg",
            original: "https://images.pexels.com/frame.png",
          },
        };
        return response({
          total_results: 18,
          photos: [
            photo,
            { ...photo, id: 19, src: { original: "https://other.invalid/secret.png" } },
          ],
        });
      }
      if (url.hostname === "images.pexels.com") return read("frame");
      if (url.hostname === "pixabay.com")
        return response({
          totalHits: 1,
          hits: [
            {
              id: 73,
              tags: "glass",
              user: "Jo",
              pageURL: "https://pixabay.com/photos/glass-73/",
              imageWidth: 1280,
              imageHeight: 720,
              largeImageURL: "https://cdn.pixabay.com/glass.jpg",
            },
          ],
        });
      if (url.hostname === "commons.wikimedia.org")
        return response({
          query: {
            pages: [
              {
                pageid: 35,
                title: "File:Ocean.webm",
                videoinfo: [
                  {
                    url: "https://upload.wikimedia.org/file.webm",
                    mime: "video/webm",
                    width: 1280,
                    height: 720,
                    duration: 4,
                    extmetadata: {
                      Artist: { value: "<b>Studio</b>" },
                      LicenseShortName: { value: "CC BY 4.0" },
                    },
                    descriptionurl: "https://commons.wikimedia.org/wiki/File:Ocean.webm",
                  },
                ],
              },
            ],
          },
        });
      if (!token || switches.invalid) return response({}, 401);
      if (path === "/drive/v3/about")
        return response({ user: { email: "test", emailAddress: "maker@example.invalid" } });
      if (path === "/2/users/get_current_account")
        return response({ email: "team@example.invalid" });
      if (path === "/drive/v3/files")
        return response({
          files: Array.from(files, ([id, body]) => ({
            id,
            name: id === "frame" ? "image.png" : id === "zip" ? "Editor.zip" : id + ".png",
            mimeType: "application/octet-stream",
            size: String(body.length),
            sha256Checksum: hash(body).sha256,
          })),
          ...(!url.searchParams.has("pageToken") ? { nextPageToken: "private-page-token" } : {}),
        });
      if (path.startsWith("/drive/v3/files/")) return read(path.split("/").at(-1) ?? "");
      if (path === "/2/files/list_folder")
        return response({
          has_more: false,
          cursor: "x",
          entries: [
            {
              ".tag": "file",
              id: "id:1234",
              name: "image.png",
              rev: "abc123",
              size: png.length,
              content_hash: hash(png).dropboxHash,
            },
          ],
        });
      if (path === "/2/files/download") return read("frame");
      if (path === "/upload/drive/v3/files") {
        if (request.method === "POST") {
          name = JSON.parse(new TextDecoder().decode(data)).name;
          kept = new Uint8Array();
          return response({}, 200, {
            location: switches.badLocation
              ? "https://unrelated.invalid/upload/drive/v3/files"
              : url.origin + path + "?upload_id=fixture",
          });
        }
        assert.isTrue(
          request.headers["content-range"]?.startsWith(
            "bytes " + kept.byteLength + "-" + (kept.byteLength + data.length - 1) + "/",
          ),
        );
        kept = Buffer.concat([kept, data]);
        if (kept.byteLength !== Number(request.headers["content-range"]?.split("/").at(-1)))
          return response({}, 308, { range: "bytes=0-" + (kept.byteLength - 1) });
        return response(
          {
            name,
            size: String(kept.byteLength),
            sha256Checksum: switches.wrongHash ? "wrong" : hash(kept).sha256,
          },
          switches.lose ? 503 : 200,
        );
      }
      if (path.startsWith("/2/files/upload")) {
        if (path.endsWith("/start") || path.endsWith("/upload")) kept = new Uint8Array();
        const metadata = JSON.parse(args ?? "{}");
        if (metadata.cursor)
          assert.deepEqual(metadata.cursor, { session_id: "session", offset: kept.length });
        kept = Buffer.concat([kept, data]);
        if (path.endsWith("/start")) return response({ session_id: "session" });
        if (path.endsWith("/append_v2")) return response(null);
        return response({
          name: (metadata.commit ?? metadata).path.slice(1),
          size: kept.byteLength,
          content_hash: hash(kept).dropboxHash,
        });
      }
      return response(null, 404);
    }),
  );
  return { client, calls, files, switches, kept: () => kept };
};

const signIn = Effect.fnUntraced(function* (
  studio: Studio.Studio["Service"],
  clientId: string,
  service: "drive" | "dropbox",
) {
  const login = yield* studio.execute({
    type: "files.authorize",
    clientId,
    service,
    app: { id: "desktop", ...(service === "drive" ? { secret: "app-secret" } : {}) },
  });
  const attempt = idOf(login);
  const address = new URL(login.url ?? "");
  assert.isFalse(address.href.includes("app-secret"));
  assert.equal(address.searchParams.get("code_challenge_method"), "S256");
  if (service === "dropbox") {
    assert.isFalse(address.searchParams.has("redirect_uri"));
    return idOf(yield* studio.execute({ type: "files.finish", attempt, answer: "example-code" }));
  }
  assert.equal(address.searchParams.get("scope"), "https://www.googleapis.com/auth/drive.file");
  const redirect = address.searchParams.get("redirect_uri");
  const state = address.searchParams.get("state");
  assert.isNotNull(redirect);
  assert.isNotNull(state);
  assert.equal((yield* studio.execute({ type: "files.finish", attempt })).id, null);
  const wrong = yield* Effect.flip(
    studio.execute({
      type: "files.finish",
      attempt,
      answer: redirect + "?state=bogus&code=not-ours",
    }),
  );
  assert.equal(wrong.code, "blocked");
  const saved = idOf(
    yield* studio.execute({
      type: "files.finish",
      attempt,
      answer: redirect + "?state=" + state + "&code=example-code",
    }),
  );
  assert.equal(
    (yield* Effect.flip(studio.execute({ type: "files.finish", attempt }))).code,
    "blocked",
  );
  return saved;
});
const simulated = <A, E, R>(provider: ReturnType<typeof media>, program: Effect.Effect<A, E, R>) =>
  program.pipe(
    Effect.provide(Studio.layer),
    Effect.provideService(HttpClient.HttpClient, provider.client),
    Effect.provide(profile),
  );

it.effect(
  "scopes selected files to a company, strips private URLs, remembers source credits and rejects unsafe stock URLs",
  () => {
    const provider = media();
    return simulated(
      provider,
      Effect.gen(function* () {
        const { studio, clientId, campaignId, current } = yield* project("Brand");
        const other = yield* project("Agency");
        const accountId = idOf(
          yield* studio.execute({ type: "files.key", clientId, service: "pexels", key: "pex-key" }),
        );
        const cmd = {
          type: "files.browse",
          clientId,
          accountId,
          stock: { term: "lamp", kind: "image", shape: "any" },
        } as const;
        const page = yield* studio.execute(cmd);
        assert.lengthOf(page.filePage?.items ?? [], 1);
        assert.isDefined(page.filePage?.next);
        const item = page.filePage?.items[0];
        assert.isDefined(item);
        assert.equal(item.credit?.by, "Maya");
        assert.equal((yield* studio.execute(cmd)).filePage?.items[0]?.pick, item.pick);
        assert.notInclude(JSON.stringify(page), "frame.png");
        assert.notInclude(JSON.stringify(page), "pex-key");
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...cmd, clientId: other.clientId }))).code,
          "blocked",
        );
        const add = { type: "files.import", campaignId, picks: [item.pick] } as const;
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...add, campaignId: other.campaignId }))).code,
          "blocked",
        );
        assert.equal(
          (yield* Effect.flip(
            studio.execute(add).pipe(Effect.provideService(StudioActor, "assistant")),
          )).code,
          "blocked",
        );
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...add, expectedRevision: 12345 }))).code,
          "stale",
        );
        assert.isEmpty((yield* current).assets);
        const imported = (yield* studio.execute(add)).imported;
        assert.isDefined(imported);
        assert.equal(imported.rights.status, "unknown");
        assert.equal((yield* current).assets[0]?.credit?.terms, "https://www.pexels.com/license/");
        assert.isUndefined(provider.calls.find((c) => c.url.endsWith("frame.png"))?.token);
        const commons = yield* studio
          .execute({ type: "files.browse", clientId, accountId: "commons", stock })
          .pipe(Effect.provideService(StudioActor, "assistant"));
        assert.equal(commons.filePage?.items[0]?.credit?.by, "Studio");
        const pix = idOf(
          yield* studio.execute({
            type: "files.key",
            service: "pixabay",
            clientId,
            key: "pix-secret",
          }),
        );
        for (let i = 0; i < 2; i++) yield* studio.execute({ ...cmd, accountId: pix });
        assert.lengthOf(
          provider.calls.filter(
            (c) => c.url.includes("pixabay.com/api") && c.url.includes("q=lamp"),
          ),
          1,
        );
        yield* studio.execute({ type: "files.remove", clientId, accountId });
        assert.equal((yield* Effect.flip(studio.execute(add))).code, "blocked");
        assert.equal((yield* current).assets.length, 1);
        const list = yield* studio.execute({ type: "files.list", clientId });
        assert.notInclude(JSON.stringify(list), "pix-secret");
      }),
    );
  },
);
it.effect(
  "refreshes credentials, rejects redirects, stale files and mixed failures, and never exposes account tokens",
  () => {
    const provider = media();
    return simulated(
      provider,
      Effect.gen(function* () {
        const { studio, clientId, campaignId, current } = yield* project("Private");
        provider.switches.outdated = true;
        const accountId = yield* signIn(studio, clientId, "drive");
        provider.switches.outdated = false;
        provider.files.set("bad", new Uint8Array(18));
        const lookup = { type: "files.browse", clientId, accountId } as const;
        const page = (yield* studio.execute(lookup)).filePage;
        assert.isDefined(page);
        assert.isDefined(page.next);
        assert.notInclude(JSON.stringify(page), "private-page-token");
        yield* studio.execute({ ...lookup, next: page.next });
        assert.isTrue(provider.calls.some((r) => r.url.includes("pageToken=private-page-token")));
        const [a, b] = page.items;
        assert.isDefined(a);
        assert.isDefined(b);
        const add = { type: "files.import", campaignId, picks: [a.pick] } as const;
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...add, picks: [a.pick, b.pick] }))).code,
          "invalid",
        );
        assert.isEmpty((yield* current).assets);
        provider.switches.redirect = true;
        yield* Effect.flip(studio.execute(add));
        provider.switches.redirect = false;
        provider.switches.stale = true;
        assert.equal((yield* Effect.flip(studio.execute(add))).code, "stale");
        provider.switches.stale = false;
        assert.isDefined((yield* studio.execute(add)).imported);
        assert.equal(provider.calls.filter((c) => c.url.endsWith("/token")).length, 2);
        const dropbox = yield* signIn(studio, clientId, "dropbox");
        const dbx = (yield* studio.execute({ ...lookup, accountId: dropbox })).filePage?.items[0];
        assert.isDefined(dbx);
        yield* studio.execute({ ...add, picks: [dbx.pick] });
        assert.include(provider.calls.at(-1)?.args ?? "", "rev:abc123");
        provider.switches.invalid = true;
        yield* Effect.flip(studio.execute(lookup));
        const listing = yield* studio.execute({ type: "files.list", clientId });
        assert.isTrue(listing.fileAccounts?.find((a) => a.id === accountId)?.needsSignIn);
        assert.notInclude(JSON.stringify(listing), "secret");
        yield* studio.execute({ type: "files.remove", clientId, accountId: dropbox });
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...add, picks: [dbx.pick] }))).code,
          "blocked",
        );
      }),
    );
  },
);
it("requires provider management and host read access for delivery", () => {
  const input = { type: "files.send", campaignId: "campaign", ticket: "id" };
  assert.includeMembers(
    [...clientRpcRequiredScopes(WS_METHODS.studioExecute, input)],
    [AuthProvidersManageScope, AuthFilesystemReadScope],
  );
  assert.include(
    clientRpcRequiredScopes(WS_METHODS.studioExecute, { type: "files.finish", attempt: "a" }),
    AuthProvidersManageScope,
  );
});

if (process.env.FIELDWORK_TEST_FFMPEG === "1") {
  it.live(
    "rechecks every source, uploads exactly the reviewed bytes once, and reopens a credited cut from cloud storage",
    () => {
      const provider = media();
      return simulated(
        provider,
        Effect.gen(function* () {
          const { studio, campaignId, clientId, current } = yield* project("Handoff");
          const fs = yield* FileSystem.FileSystem;
          const accountId = yield* signIn(studio, clientId, "drive");
          const dropbox = yield* signIn(studio, clientId, "dropbox");
          const stockId = idOf(
            yield* studio.execute({
              type: "files.key",
              service: "pexels",
              key: "pex-key",
              clientId,
            }),
          );
          const search = yield* studio.execute({
            type: "files.browse",
            clientId,
            accountId: stockId,
            stock: { term: "lamp", kind: "image", shape: "any" },
          });
          const choice = search.filePage?.items[0];
          assert.isDefined(choice);
          const assetId = idOf(
            yield* studio.execute({ type: "files.import", campaignId, picks: [choice.pick] }),
          );
          const clear = (ok: boolean) =>
            studio.execute({
              type: "media.rights",
              campaignId,
              assetId,
              rights: {
                status: ok ? "cleared" : "restricted",
                note: "Own test image",
                expiresAt: null,
              },
            });
          yield* clear(true);
          const versionId = idOf(
            yield* studio.execute({
              type: "version.assemble",
              name: "Édition 1",
              campaignId,
              render: true,
              timeline: {
                format: { fps: 30, width: 64, height: 96 },
                parentVersionId: null,
                audioAssetId: null,
                clips: [
                  { id: "view", name: "Opening", assetId, durationFrames: 18, sourceInFrame: 0 },
                ],
                captions: [{ startFrame: 1, endFrame: 10, text: "Light" }],
              },
            }),
          );
          const prepare = {
            type: "files.prepare",
            versionId,
            campaignId,
            accountId,
            file: "video",
          } as const;
          const review = (yield* studio.execute(prepare)).transfer;
          assert.isDefined(review);
          const upload = { type: "files.send", campaignId, ticket: review.ticket } as const;
          assert.equal(
            (yield* Effect.flip(
              studio.execute(upload).pipe(Effect.provideService(StudioActor, "assistant")),
            )).code,
            "blocked",
          );
          yield* clear(false);
          assert.equal((yield* Effect.flip(studio.execute(upload))).code, "blocked");
          yield* clear(true);
          assert.equal((yield* Effect.flip(studio.execute(upload))).code, "blocked");
          assert.isFalse(provider.calls.some((c) => c.url.includes("/upload/")));
          const confirm = Effect.fnUntraced(function* (
            file: "package" | "video" | "subtitles" | "webvtt",
            account: string,
            packageSha256?: string,
          ) {
            const transfer = (yield* studio.execute({
              ...prepare,
              file,
              accountId: account,
              ...(packageSha256 ? { packageSha256 } : {}),
            })).transfer;
            assert.isDefined(transfer);
            return { type: "files.send" as const, campaignId, ticket: transfer.ticket };
          });
          const sends = yield* confirm("video", accountId);
          const done = yield* studio.execute(sends);
          assert.equal(done.uploadedName, "FW1 Édition 1.mp4");
          assert.equal(provider.kept().byteLength, review.bytes);
          yield* Effect.flip(studio.execute(sends));
          provider.switches.badLocation = true;
          yield* Effect.flip(studio.execute(yield* confirm("video", accountId)));
          assert.isFalse(provider.calls.some((r) => r.url.startsWith("https://unrelated.invalid")));
          provider.switches.badLocation = false;
          provider.switches.wrongHash = true;
          yield* Effect.flip(studio.execute(yield* confirm("video", accountId)));
          provider.switches.wrongHash = false;
          const captions = yield* studio.execute(yield* confirm("subtitles", dropbox));
          assert.equal(captions.uploadedName, "FW1 Édition 1.srt");
          assert.include(new TextDecoder().decode(provider.kept()), "Light");
          assert.notInclude(provider.calls.at(-1)?.args ?? "", "É");
          const web = yield* studio.execute(yield* confirm("webvtt", accountId));
          assert.equal(web.uploadedName, "FW1 Édition 1.vtt");
          assert.match(new TextDecoder().decode(provider.kept()), /^WEBVTT\n\n[\s\S]+Light/u);
          const bundle = yield* studio.execute({
            type: "version.export",
            campaignId,
            versionId,
            transfer: true,
          });
          const saved = (yield* current).versions[0]?.exports[0];
          assert.isDefined(saved?.packageSha256, bundle.message);
          assert.include(yield* fs.readFileString(saved.path + "/Credits.txt"), "Maya");
          const sendPackage = yield* confirm("package", dropbox, saved.packageSha256);
          const complete = yield* studio.execute(sendPackage);
          assert.equal(complete.uploadedName, "FW1 Édition 1 Editor.zip");
          assert.equal(hash(provider.kept()).sha256, saved.packageSha256);
          provider.files.set("zip", provider.kept());
          const incoming = (yield* studio.execute({
            type: "files.browse",
            clientId,
            accountId,
          })).filePage?.items.find((item) => item.kind === "edit");
          assert.isDefined(incoming);
          const other = idOf(
            yield* studio.execute({
              type: "campaign.create",
              clientId,
              name: "Incoming",
              brief: "",
            }),
          );
          const opened = yield* studio.execute({
            type: "files.import",
            campaignId: other,
            picks: [incoming.pick],
          });
          assert.isNotNull(opened.id);
          const copy = yield* studio
            .campaign({ campaignId: other })
            .pipe(Stream.runHead, Effect.map(Option.getOrThrow));
          const placed = copy?.assets.find((a) => a.id === copy.versions[0]?.clips[0]?.assetId);
          assert.equal(placed?.credit?.by, "Maya");
          assert.equal(placed?.rights.status, "unknown");
          const ticket = yield* confirm("package", accountId, saved.packageSha256);
          const damaged = Uint8Array.from(provider.kept());
          damaged[0] = 0;
          yield* fs.writeFile(saved.path + "/Editor.zip", damaged);
          assert.equal((yield* Effect.flip(studio.execute(ticket))).code, "stale");
        }),
      );
    },
  );
}

it.effect(
  "sends ordered chunks through Drive and Dropbox with the same byte offsets and independent block checksums",
  () => {
    const provider = media();
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const file = yield* fs.makeTempFileScoped();
      const bytes = new Uint8Array(16 * 1024 * 1024 + 101);
      for (let i = 0; i < bytes.length; i += 4096) bytes[i] = (i / 4096) % 251;
      yield* fs.writeFile(file, bytes);
      const state = transferHashes();
      for (let i = 0; i < bytes.length; i += 190001) state.update(bytes.subarray(i, i + 190001));
      const upload = {
        name: "L’été 🌞 Editor.zip",
        file,
        mime: "application/zip",
        ...state.finish(),
      };
      assert.equal(
        upload.dropboxHash,
        "3eeaa1805c1ccb721269ca0f48d1b7b57cfd1dba2b6a40b8b87daa1464cbbb25",
      );
      for (const send of [uploadDrive, uploadDropbox]) {
        assert.equal(
          yield* send(
            { ...CLOUD_ENDPOINTS, google: "https://oauth2.googleapis.com/token" },
            "token",
            fs,
            upload,
          ),
          upload.name,
        );
        assert.equal(hash(provider.kept()).sha256, upload.sha256);
        assert.deepEqual(
          provider.calls.slice(-3).map((c) => c.data.length),
          [8388608, 8388608, 101],
        );
      }
    }).pipe(
      Effect.scoped,
      Effect.provideService(HttpClient.HttpClient, provider.client),
      Effect.provide(NodeServices.layer),
    );
  },
);

it.effect(
  "limits Printful to one company's finished mockups and distinguishes retail, availability and unsynced variants",
  () => {
    const provider = media();
    return simulated(
      provider,
      Effect.gen(function* () {
        const { studio, clientId, campaignId } = yield* project("Screen print");
        const other = yield* project("Other");
        const connect = {
          type: "files.printful",
          clientId,
          store: { platform: "sync", storeId: "312" },
          token: "store-token",
        } as const;
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...connect, token: "wrong" }))).code,
          "blocked",
        );
        const accountId = idOf(yield* studio.execute(connect));
        const products = {
          type: "files.products",
          clientId,
          accountId,
          query: "tee",
          offset: 1,
        } as const;
        const list = yield* studio.execute(products);
        assert.equal(list.printfulProducts?.next, 2);
        assert.equal(list.printfulProducts?.items[0]?.title, "Heavyweight tee");
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...products, clientId: other.clientId }))).code,
          "blocked",
        );
        assert.equal(
          (yield* Effect.flip(
            studio.execute(products).pipe(Effect.provideService(StudioActor, "assistant")),
          )).code,
          "blocked",
        );
        const product = (yield* studio.execute({
          type: "files.product",
          clientId,
          accountId,
          productId: "21",
        })).printfulProduct;
        assert.isDefined(product);
        assert.deepEqual(
          product.variants.map((v) => v.status),
          ["active", "unavailable", "unsynced"],
        );
        assert.equal(product.variants[0]?.price, "49.00");
        assert.equal(product.variants[2]?.price, "");
        assert.notInclude(JSON.stringify(product), "private");
        assert.notInclude(JSON.stringify(product), "secret");
        assert.notInclude(JSON.stringify(list), "store-token");
        assert.lengthOf(product.variants[0]?.photos ?? [], 1);
        const pick = product.variants[0]?.photos[0]?.pick;
        assert.isDefined(pick);
        const file = { type: "files.mockup", clientId, accountId, pick } as const;
        assert.equal((yield* studio.execute(file)).shopImage?.base64, png.toString("base64"));
        assert.equal(
          (yield* Effect.flip(studio.execute({ ...file, clientId: other.clientId }))).code,
          "blocked",
        );
        const imported = (yield* studio.execute({
          type: "files.import",
          campaignId,
          picks: [pick],
        })).imported;
        assert.isDefined(imported);
        assert.equal(imported.rights.status, "unknown");
        assert.include(imported.origin.detail ?? "", "RN-01");
        const manual = idOf(yield* studio.execute({ ...connect, store: { platform: "store" } }));
        assert.notEqual(manual, accountId);
        assert.equal((yield* Effect.flip(studio.execute(file))).code, "blocked");
        assert.equal(
          (yield* studio.execute({ ...products, accountId: manual })).printfulProducts?.total,
          30,
        );
        yield* studio.execute({ type: "files.remove", clientId, accountId: manual });
        assert.lengthOf(
          (yield* studio.execute({ type: "files.list", clientId })).fileAccounts ?? [],
          0,
        );
      }),
    );
  },
);
