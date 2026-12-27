import { defaultParams, paramProblem } from "@t3tools/shared/studio/models";
import { readBalance } from "@t3tools/shared/studio/capabilities";
import { billingKey } from "@t3tools/shared/studio/credits";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A sign-in returns to a port chosen per attempt, outside the server's own router.
import * as NodeHttp from "node:http";
import { StudioError, type StudioCommand, type StudioConnection } from "@t3tools/contracts";
import { classifyTool, inputProblem } from "@t3tools/shared/studio/toolCatalog";
import * as DateTime from "effect/DateTime";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Option from "effect/Option";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { HttpClient } from "effect/http";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as McpClientOAuth from "../mcp/McpClientOAuth.ts";
import type { ProviderAdapter } from "./providers/adapter.ts";
import type { KeyedService } from "./providers/elevenlabs.ts";
import { openProvider, ProviderError } from "./providers/mcp.ts";
import { result, type Account, type StudioStore } from "./StudioStore.ts";

type ConnectionCommand = Extract<StudioCommand, { type: `connection.${string}` }>;

export const asStudioError = (error: ProviderError) =>
  new StudioError({
    code: error.reason === "signed_out" ? "blocked" : "unavailable",
    message: error.message,
  });

const internal = () =>
  new StudioError({ code: "internal", message: "Studio storage is unavailable. Try again." });

/** Provider accounts: sign-in, what each one can do, and which balance pays. */
export const makeConnections = Effect.fn("Studio.makeConnections")(function* (
  db: StudioStore,
  adapters: Readonly<Record<StudioConnection["provider"], ProviderAdapter>>,
  keyed: Partial<Readonly<Record<StudioConnection["provider"], KeyedService>>>,
  publish: Effect.Effect<unknown>,
) {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const oauth = yield* McpClientOAuth.McpClientOAuth;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const signIns = yield* FiberMap.make<string>();

  const clientDefaults = {
    artlist: yield* Config.String("FIELDWORK_ARTLIST_CLIENT_ID").pipe(
      Config.withDefault(""),
      Effect.orDie,
    ),
    elevenlabs: yield* Config.String("FIELDWORK_ELEVENLABS_CLIENT_ID").pipe(
      Config.withDefault(""),
      Effect.orDie,
    ),
    fuser: "",
    higgsfield: "",
  };
  const serverOf = (connection: StudioConnection) => ({
    // Tokens are filed under this name, so one account never uses another's.
    name: `fieldwork-studio-${connection.id}`,
    transport: {
      type: "http" as const,
      // Artlist names its origin as its OAuth resource. MCP calls still go to /mcp.
      url:
        connection.provider === "artlist" && connection.endpoint === "https://mcp.artlist.io/mcp"
          ? "https://mcp.artlist.io/"
          : connection.endpoint,
      headers: [],
      ...(connection.clientId ? { oauth: { clientId: connection.clientId } } : {}),
    },
  });
  const keyName = (id: string) => `fieldwork-studio-key-${id}`;
  const openKeyed = Effect.fn("Studio.openKeyed")(function* (connection: StudioConnection) {
    const saved = yield* secrets
      .get(keyName(connection.id))
      .pipe(Effect.orElseSucceed(() => Option.none<Uint8Array>()));
    const service = keyed[connection.provider];
    if (Option.isNone(saved) || service === undefined)
      return yield* new ProviderError({
        reason: "signed_out",
        message: `Add the key for ${connection.label} again.`,
      });
    return yield* service.open(new TextDecoder().decode(saved.value));
  });
  const open = (connection: StudioConnection) =>
    (connection.keyed ? openKeyed(connection) : signedIn(connection)).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
    );
  const signedIn = (connection: StudioConnection) =>
    openProvider({
      label: adapters[connection.provider].label,
      endpoint: connection.endpoint,
      token: (refused) => oauth.accessToken(serverOf(connection), refused),
    });
  const save = (account: Account) =>
    db.saveAccount(account).pipe(Effect.mapError(internal), Effect.andThen(publish), Effect.asVoid);
  const get = Effect.fn("Studio.connection")(function* (id: string) {
    const account = db.accounts.get(id);
    if (account === undefined)
      return yield* new StudioError({ code: "not_found", message: "This account was removed." });
    return account;
  });
  const update = Effect.fn("Studio.updateConnection")(function* (
    id: string,
    patch: Partial<StudioConnection>,
  ) {
    const account = yield* get(id);
    yield* save({ ...account, connection: { ...account.connection, ...patch } });
  });

  // Only refresh after the result is saved. Never charge an estimate to the local meter.
  const refreshBalance = Effect.fn("Studio.refreshBalance")(
    function* (id: string, expected: string | undefined) {
      const { connection } = yield* get(id);
      if (connection.status !== "connected" || billingKey(connection) !== expected) return;
      const read = adapters[connection.provider].balance;
      if (!read && !connection.tools.includes("balance")) return;
      const session = yield* open(connection);
      const credits = yield* read
        ? read(session, connection)
        : session.call("balance", {}).pipe(Effect.map(readBalance));
      if (credits === null) return;
      const checkedAt = DateTime.formatIso(yield* DateTime.now);
      const { connection: latest } = yield* get(id);
      if (
        latest.status !== "connected" ||
        billingKey(latest) !== expected ||
        latest.capabilityRevision !== connection.capabilityRevision ||
        latest.checkedAt !== connection.checkedAt
      )
        return;
      yield* update(id, { credits, checkedAt });
    },
    Effect.timeoutOption("8 seconds"),
    (effect) => Effect.ignore(effect),
  );

  const discover = Effect.fn("Studio.discover")(function* (id: string) {
    const { connection } = yield* get(id);
    const adapter = adapters[connection.provider];
    const found = yield* open(connection).pipe(
      Effect.flatMap((session) => adapter.discover(session, connection)),
      Effect.tapError((error) =>
        update(id, {
          status: error.reason === "signed_out" ? "disconnected" : "needs_attention",
          statusDetail: error.message,
        }).pipe(Effect.ignore),
      ),
      Effect.mapError(asStudioError),
    );
    const models = yield* Effect.forEach(found.models, ({ model, ...route }) =>
      digest
        .digestHex(
          Digest.sha256,
          // Words and prices may change without changing what a run sends.
          new TextEncoder().encode(
            JSON.stringify([
              route,
              model.params,
              model.startFrame,
              model.endFrame,
              model.maxReferences,
            ]),
          ),
        )
        .pipe(
          Effect.map((hex) => ({
            ...route,
            model: { ...model, connectionId: id, capabilityRevision: hex.slice(0, 16) },
          })),
        ),
    );
    const now = DateTime.formatIso(yield* DateTime.now);
    // Someone can sign out or switch the payer while the provider is still answering.
    const latest = yield* get(id);
    if (
      latest.connection.workspaceId !== connection.workspaceId ||
      (latest.connection.status === "disconnected" && connection.status !== "disconnected")
    )
      return;
    const missingWorkspace =
      connection.workspaceId !== null && found.workspaceId !== connection.workspaceId;
    yield* save({
      models: missingWorkspace ? [] : models,
      connection: {
        ...latest.connection,
        account: found.account,
        payer: missingWorkspace ? connection.payer : found.payer,
        workspaceId: missingWorkspace ? connection.workspaceId : found.workspaceId,
        workspaces: found.workspaces,
        credits: missingWorkspace ? null : found.credits,
        tools: missingWorkspace ? [] : found.tools,
        status: missingWorkspace ? "needs_attention" : "connected",
        statusDetail: missingWorkspace
          ? "This workspace is unavailable. Choose a payer before running jobs."
          : found.detail,
        capabilityRevision: now,
        checkedAt: now,
      },
    });
  });

  const complete = Effect.fn("Studio.completeSignIn")(function* (id: string, callbackUrl: string) {
    const { connection } = yield* get(id);
    yield* oauth
      .complete(serverOf(connection), callbackUrl)
      .pipe(
        Effect.mapError((error) => new StudioError({ code: "invalid", message: error.detail })),
      );
    if (connection.account === null) {
      yield* update(id, {
        billingSession: yield* random.uuidV4(),
        credits: null,
        checkedAt: null,
      });
    }
    yield* discover(id);
  });

  /** Catches the browser's return when it runs on this machine; otherwise the address is pasted. */
  const awaitReturn = Effect.fn("Studio.awaitSignIn")(function* (
    id: string,
    authorizationUrl: string,
  ) {
    const { searchParams } = new URL(authorizationUrl);
    const redirect = searchParams.get("redirect_uri");
    if (redirect === null) return;
    const { port, pathname } = new URL(redirect);
    const arrived = Promise.withResolvers<string>();
    yield* Effect.acquireRelease(
      Effect.callback<NodeHttp.Server>((resume) => {
        const server = NodeHttp.createServer((request, response) => {
          const url = URL.parse(request.url ?? "/", redirect);
          // A stray request must not use up the sign-in the person is in the middle of.
          if (
            request.method !== "GET" ||
            url?.pathname !== pathname ||
            url.searchParams.get("state") !== searchParams.get("state")
          ) {
            response.writeHead(404).end();
            return;
          }
          response
            .writeHead(200, { "content-type": "text/plain; charset=utf-8" })
            .end("You can close this tab and return to Fieldwork.");
          arrived.resolve(url.toString());
        });
        server.once("error", () => resume(Effect.interrupt));
        server.listen(Number(port), "127.0.0.1", () => resume(Effect.succeed(server)));
      }),
      (server) =>
        Effect.sync(() => {
          server.closeIdleConnections();
          server.close();
        }),
    );
    const address = yield* Effect.promise(() => arrived.promise);
    yield* complete(id, address).pipe(
      Effect.catch((error) =>
        update(id, { status: "disconnected", statusDetail: error.message }).pipe(Effect.ignore),
      ),
    );
  }, Effect.scoped);

  const stopWaiting = Effect.fn("Studio.stopWaiting")(function* (id: string) {
    if (db.accounts.get(id)?.connection.status !== "authorizing") return;
    yield* update(id, { status: "disconnected" }).pipe(Effect.ignore);
  });
  // Nothing listens for a sign-in that was open when the server last stopped.
  yield* Effect.forEach([...db.accounts.keys()], stopWaiting, { discard: true });

  const execute = Effect.fn("Studio.connections.execute")(function* (cmd: ConnectionCommand) {
    if (cmd.type === "connection.create") {
      if (cmd.mode === "demo")
        return yield* new StudioError({
          code: "invalid",
          message: "Open the Strata example to try simulated accounts.",
        });
      const clientId = cmd.clientId ?? clientDefaults[cmd.provider].trim();
      if (
        clientId &&
        (clientId.length > 1024 ||
          /\s/u.test(clientId) ||
          (clientId.includes("://") &&
            (!URL.canParse(clientId) ||
              !clientId.startsWith("https://") ||
              new URL(clientId).username ||
              new URL(clientId).password)))
      )
        return yield* new StudioError({
          code: "invalid",
          message: "Enter a registered public client ID or an HTTPS client metadata URL.",
        });
      const adapter = adapters[cmd.provider];
      const service = cmd.apiKey === undefined ? undefined : keyed[cmd.provider];
      if (cmd.apiKey !== undefined && service === undefined)
        return yield* new StudioError({
          code: "invalid",
          message: `${adapter.label} signs in through your browser.`,
        });
      // Trying again continues the sign-in that was never finished instead of adding another account.
      const unfinished =
        service === undefined
          ? [...db.accounts.values()].find(
              ({ connection }) =>
                connection.provider === cmd.provider &&
                connection.mode === "live" &&
                !connection.keyed &&
                connection.capabilityRevision === "" &&
                (connection.clientId ?? "") === clientId,
            )
          : undefined;
      if (unfinished) return result(`Added ${adapter.label}`, null, unfinished.connection.id);
      const id = yield* random.uuidV4();
      if (cmd.apiKey !== undefined)
        yield* secrets
          .set(keyName(id), new TextEncoder().encode(cmd.apiKey))
          .pipe(Effect.mapError(internal));
      const taken = new Set([...db.accounts.values()].map((entry) => entry.connection.label));
      let label = cmd.label ?? adapter.label;
      for (let n = 2; taken.has(label); n += 1) label = `${cmd.label ?? adapter.label} ${n}`;
      yield* save({
        models: [],
        connection: {
          id,
          provider: cmd.provider,
          mode: "live",
          label,
          endpoint: service?.endpoint ?? adapter.endpoint,
          ...(service ? { keyed: true } : clientId ? { clientId } : {}),
          account: null,
          payer: label,
          workspaceId: null,
          workspaces: [],
          status: "disconnected",
          statusDetail: null,
          credits: null,
          tools: [],
          capabilityRevision: "",
          checkedAt: null,
        },
      });
      // A key that does not work is a typing mistake, not an account to keep.
      if (service)
        yield* discover(id).pipe(
          Effect.onError(() =>
            Effect.all([db.removeAccount(id), secrets.remove(keyName(id)), publish]).pipe(
              Effect.ignore,
            ),
          ),
        );
      return result(`Added ${adapter.label}`, null, id);
    }
    const id = cmd.connectionId;
    const { connection, models } = yield* get(id);
    switch (cmd.type) {
      case "connection.authorize": {
        const { authorizationUrl: original } = yield* oauth.start(serverOf(connection)).pipe(
          Effect.mapError(
            (error) =>
              new StudioError({
                code: "unavailable",
                message:
                  !connection.clientId && error.detail.includes("needs a client")
                    ? connection.label +
                      " needs a public OAuth client ID. Add the account with the client ID or metadata URL supplied by your administrator."
                    : error.detail,
              }),
          ),
        );
        const url = new URL(original);
        if (connection.provider === "elevenlabs" && url.searchParams.has("scope")) {
          // The service also advertises workspace, membership and webhook administration.
          const allowed = new Set([
            "text_to_speech",
            "speech_history_read",
            "flows",
            "image_video_generation",
            "voice_generation",
            "ads_read",
            "ads_write",
            "user_read",
            "pronunciation_dictionaries_read",
            "pronunciation_dictionaries_write",
            "offline_access",
            "openid",
          ]);
          const selected = (url.searchParams.get("scope") ?? "")
            .split(" ")
            .filter((s) => allowed.has(s));
          if (!selected.length)
            return yield* new StudioError({
              code: "unavailable",
              message: "No creative permissions are available on this account.",
            });
          url.searchParams.set("scope", selected.join(" "));
        }
        const authorizationUrl = url.toString();
        yield* update(id, { status: "authorizing", statusDetail: null });
        yield* FiberMap.run(
          signIns,
          id,
          awaitReturn(id, authorizationUrl).pipe(
            Effect.timeoutOption("10 minutes"),
            Effect.andThen(stopWaiting(id)),
          ),
        );
        return { ...result(`Sign in to ${connection.label}`, null, id), url: authorizationUrl };
      }
      case "connection.complete":
        yield* complete(id, cmd.callbackUrl);
        yield* FiberMap.remove(signIns, id);
        return result(`Connected ${connection.label}`, null, id);
      case "connection.balance":
        yield* refreshBalance(id, billingKey(connection));
        return result("Balance checked", null, id);
      case "connection.estimate": {
        const live = (yield* get(id)).models.find((entry) => entry.model.id === cmd.modelId);
        if (!live || connection.status !== "connected" || connection.provider !== "higgsfield")
          return yield* new StudioError({
            code: "unavailable",
            message: "This model has no read-only price check.",
          });
        const { model } = live;
        const problem = paramProblem(model, cmd.params);
        if (problem) return yield* new StudioError({ code: "invalid", message: problem });
        // Never create a provider canvas, transfer a prompt or upload files for a composer preview.
        const session = yield* open(connection).pipe(Effect.mapError(asStudioError));
        const { quote } = yield* adapters.higgsfield
          .quote(
            {
              session,
              connection,
              live,
              title: "",
              known: new Map(),
              snapshot: {
                task: model.task,
                connectionId: id,
                provider: connection.provider,
                payer: connection.payer,
                modelId: model.id,
                modelName: model.name,
                capabilityRevision: connection.capabilityRevision,
                prompt: "Preview",
                params: { ...defaultParams(model), ...cmd.params },
                inputs: [],
                outputs: 1,
              },
            },
            { canvas: null, key: "preview" },
          )
          .pipe(Effect.mapError(asStudioError));
        return { ...result("Price checked", null, id), estimate: quote };
      }
      case "connection.refresh":
        yield* discover(id);
        return result(`Checked ${connection.label}`, null, id);
      case "connection.workspace":
        if (
          cmd.workspaceId !== null &&
          !connection.workspaces.some((space) => space.id === cmd.workspaceId)
        )
          return yield* new StudioError({
            code: "not_found",
            message: "This workspace is not available.",
          });
        if (connection.workspaceId !== cmd.workspaceId)
          yield* update(id, {
            workspaceId: cmd.workspaceId,
            credits: null,
            checkedAt: null,
            status: "needs_attention",
          });
        yield* discover(id);
        return result("Changed who pays", null, id);
      case "connection.disconnect":
      case "connection.remove": {
        yield* FiberMap.remove(signIns, id);
        yield* connection.keyed
          ? secrets.remove(keyName(id)).pipe(Effect.mapError(internal))
          : oauth
              .signOut(serverOf(connection))
              .pipe(
                Effect.mapError(
                  (error) => new StudioError({ code: "unavailable", message: error.detail }),
                ),
              );
        if (cmd.type === "connection.remove") {
          yield* db.removeAccount(id).pipe(Effect.mapError(internal));
          yield* publish;
          return result(`Removed ${connection.label}`, null, null);
        }
        yield* save({
          models,
          connection: { ...connection, status: "disconnected", statusDetail: null, credits: null },
        });
        return result(`Signed out of ${connection.label}`, null, id);
      }
    }
  });
  /** What an account can be asked without spending or changing anything there. */
  const lookUp = Effect.fn("Studio.lookUp")(function* (
    id: string,
    request: { readonly tool: string; readonly args: Readonly<Record<string, unknown>> },
  ) {
    const { connection } = yield* get(id);
    const session = yield* open(connection).pipe(Effect.mapError(asStudioError));
    const tools = (yield* session.tools.pipe(Effect.mapError(asStudioError))).filter(
      (tool) => tool.readOnly && classifyTool(tool, connection.provider) !== null,
    );
    const problem = inputProblem(request.args);
    if (problem) return yield* new StudioError({ code: "blocked", message: problem });
    if (!tools.some(({ name }) => name === request.tool))
      return yield* new StudioError({
        code: "invalid",
        message: `${request.tool} is not a read-only tool of ${connection.label}.`,
      });
    return yield* session.call(request.tool, request.args).pipe(Effect.mapError(asStudioError));
  });
  return {
    execute,
    lookUp,
    refreshBalance,
    open,
    get,
    update,
    adapterOf: (connection: StudioConnection) => adapters[connection.provider],
  };
});
export type Connections = Effect.Success<ReturnType<typeof makeConnections>>;
