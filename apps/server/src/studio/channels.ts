import {
  StudioChannelAccount,
  StudioError,
  type StudioCampaignView,
  type StudioCommand,
  type StudioPostingChannel,
} from "@t3tools/contracts";
import { postProblem, postsItself } from "@t3tools/shared/studio/posting";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { HttpClient } from "effect/http";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import type { ChannelAccess, ChannelApi, SignIn } from "./accounts/channelApi.ts";
import { challengeOf, makeChannelSignIn } from "./accounts/channelSignIn.ts";
import { facebook, facebookPages } from "./accounts/facebook.ts";
import { instagram, instagramProfiles } from "./accounts/instagram.ts";
import { TIKTOK_SCOPES, TIKTOK_SIGN_IN, tiktok, tiktokToken } from "./accounts/tiktok.ts";
import { YOUTUBE_SCOPES, YOUTUBE_SIGN_IN, youtube, youtubeToken } from "./accounts/youtube.ts";
import { StudioActor } from "./actor.ts";
import { makeCampaignWriter, storage } from "./campaignWriter.ts";
import { localDay } from "./measurement.ts";
import { findStudioMedia } from "./mediaFiles.ts";
import type { ProviderError } from "./providers/mcp.ts";
import { changeRelease, postProblemText } from "./releases.ts";
import { result, type StudioStore } from "./StudioStore.ts";

export type ChannelCommand = Extract<StudioCommand, { type: `channel.${string}` }>;
export const isChannelCommand = (cmd: StudioCommand): cmd is ChannelCommand =>
  cmd.type.startsWith("channel.");
type PublishCommand = Extract<StudioCommand, { type: "release.publish" }>;
type OwnApp = "tiktok" | "youtube";

export interface ChannelEndpoints {
  readonly meta: string;
  readonly instagramUploads: string;
  readonly facebook: string;
  readonly facebookUploads: string;
  readonly tiktok: string;
  readonly youtube: string;
  readonly google: string;
}

const READ_EVERY_MS = Duration.toMillis("6 hours");
/** Later than this, an audience and a plan have moved on, so a person decides again. */
const LATE_MS = Duration.toMillis("1 hour");
const Credential = Schema.fromJsonString(
  Schema.Struct({
    token: Schema.String,
    refresh: Schema.NullOr(Schema.String),
    expires: Schema.NullOr(Schema.Number),
  }),
);
const App = Schema.fromJsonString(Schema.Struct({ id: Schema.String, secret: Schema.String }));
const Saved = Schema.fromJsonString(StudioChannelAccount);
const readAccount = Schema.decodeUnknownEffect(Saved);
const writeAccount = Schema.encodeEffect(Saved);
const blocked = (message: string) => new StudioError({ code: "blocked", message });
const asStudioError = (error: ProviderError) =>
  new StudioError({
    code: error.reason === "signed_out" ? "blocked" : "unavailable",
    message: error.message,
  });
const handle = (name: string) => name.trim().replace(/^@/u, "").toLowerCase();

/** The profiles a company posts from: signing in, sending approved videos and counting views. */
export const makeChannels = Effect.fn("Studio.makeChannels")(function* (
  db: StudioStore,
  endpoints: ChannelEndpoints,
  publish: Effect.Effect<unknown>,
) {
  const { sql } = db;
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const random = yield* SecureRandom.SecureRandom;
  const http = yield* HttpClient.HttpClient;
  const fs = yield* FileSystem.FileSystem;
  const media = yield* Effect.context<Effect.Services<ReturnType<typeof findStudioMedia>>>();
  const posting = yield* FiberMap.make<string>();
  const signIn = yield* makeChannelSignIn<{ clientId: string; channel: OwnApp }>();
  const renewing = yield* Semaphore.make(1);
  const { commit, campaignOf, patchRelease } = makeCampaignWriter(db, publish);
  yield* sql`CREATE TABLE IF NOT EXISTS channel_accounts(id TEXT PRIMARY KEY, client_id TEXT NOT NULL REFERENCES clients(id), body TEXT NOT NULL)`;

  const apis: Record<StudioPostingChannel, ChannelApi> = {
    instagram: instagram(endpoints.meta, endpoints.instagramUploads, fs),
    facebook: facebook(endpoints.facebook, endpoints.facebookUploads, fs),
    tiktok: tiktok(endpoints.tiktok, fs),
    youtube: youtube(endpoints.youtube, fs),
  };
  const nowMs = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis));
  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const appName = (channel: OwnApp) => "fieldwork-channel-app-" + channel;
  const secretName = (id: string) => "fieldwork-channel-" + id;

  const readSecret = Effect.fnUntraced(function* <A>(
    name: string,
    schema: Schema.Codec<A, string>,
  ) {
    const saved = yield* secrets.get(name).pipe(storage);
    if (Option.isNone(saved)) return null;
    return yield* Schema.decodeEffect(schema)(new TextDecoder().decode(saved.value)).pipe(
      Effect.orElseSucceed(() => null),
    );
  });
  const writeSecret = <A>(name: string, schema: Schema.Codec<A, string>, value: A) =>
    Schema.encodeEffect(schema)(value).pipe(
      Effect.flatMap((text) => secrets.set(name, new TextEncoder().encode(text))),
      Effect.mapError(() => blocked("The sign-in could not be stored. Nothing changed.")),
    );
  const read = (name: string) => Config.String(name).pipe(Config.withDefault(""), Effect.orDie);
  /** Apps this computer was set up with, so signing in takes nothing but the browser. */
  const provided = {
    tiktok: {
      id: yield* read("FIELDWORK_TIKTOK_CLIENT_KEY"),
      secret: yield* read("FIELDWORK_TIKTOK_CLIENT_SECRET"),
    },
    youtube: {
      id: yield* read("FIELDWORK_GOOGLE_CLIENT_ID"),
      secret: yield* read("FIELDWORK_GOOGLE_CLIENT_SECRET"),
    },
  };
  const appOf = (channel: OwnApp) =>
    readSecret(appName(channel), App).pipe(
      Effect.map((saved) => {
        const { id, secret } = provided[channel];
        return saved ?? (id && secret ? { id, secret } : null);
      }),
    );

  const accounts = Effect.fn("Studio.channels")(function* () {
    const rows = yield* sql<{ body: string }>`SELECT body FROM channel_accounts ORDER BY rowid`;
    return yield* Effect.forEach(rows, ({ body }) => readAccount(body));
  }, storage);
  const accountOf = Effect.fn("Studio.channel")(function* (id: string) {
    const account = (yield* accounts()).find((item) => item.id === id);
    if (account) return account;
    return yield* new StudioError({ code: "not_found", message: "This profile was disconnected." });
  });
  const save = Effect.fn("Studio.saveChannel")(function* (account: StudioChannelAccount) {
    yield* sql`INSERT INTO channel_accounts(id,client_id,body) VALUES(${account.id},${account.clientId},${yield* writeAccount(account)})
     ON CONFLICT(id) DO UPDATE SET body=excluded.body`;
    yield* publish;
  }, storage);

  const trade = (channel: OwnApp, app: typeof App.Type, grant: Readonly<Record<string, string>>) =>
    channel === "tiktok"
      ? tiktokToken(endpoints.tiktok, app, grant)
      : youtubeToken(endpoints.google, app, grant);
  const keep = Effect.fnUntraced(function* (id: string, signed: SignIn, before: string | null) {
    yield* writeSecret(secretName(id), Credential, {
      token: signed.token,
      refresh: signed.refresh ?? before,
      expires: (yield* nowMs) + signed.seconds * 1000,
    });
  });
  const accessTo = Effect.fn("Studio.channelAccess")(function* (account: StudioChannelAccount) {
    const { channel, id, accountId } = account;
    const again = blocked(`Connect ${apis[channel].label} again.`);
    const saved = yield* readSecret(secretName(id), Credential);
    if (!saved) return yield* again;
    if (saved.expires === null || saved.expires > (yield* nowMs) + 600_000)
      return { token: saved.token, accountId };
    // A Meta token is pasted in. There is nothing to renew it with.
    if (channel === "instagram" || channel === "facebook") return yield* again;
    const app = yield* appOf(channel);
    if (!app || !saved.refresh) return yield* again;
    const renewed = yield* trade(channel, app, {
      grant_type: "refresh_token",
      refresh_token: saved.refresh,
    });
    // TikTok retires the old refresh token at once, so the new one is written down before anything else.
    yield* keep(id, renewed, saved.refresh);
    return { token: renewed.token, accountId };
  }, renewing.withPermits(1));
  const withAccess = <A>(
    account: StudioChannelAccount,
    work: (access: ChannelAccess) => Effect.Effect<A, ProviderError, HttpClient.HttpClient>,
  ) =>
    accessTo(account).pipe(
      Effect.flatMap(work),
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.tapError((error) =>
        error._tag === "ProviderError" && error.reason === "signed_out"
          ? save({ ...account, status: "needs_attention", statusDetail: error.message }).pipe(
              Effect.ignore,
            )
          : Effect.void,
      ),
    );

  const connected = Effect.fn("Studio.connectChannel")(function* (
    clientId: string,
    channel: StudioPostingChannel,
    profile: { readonly id: string; readonly name: string },
    store: (id: string) => Effect.Effect<void, StudioError>,
  ) {
    const known = (yield* accounts()).find(
      (a) => a.clientId === clientId && a.channel === channel && a.accountId === profile.id,
    );
    const id = known?.id ?? (yield* random.uuidV4().pipe(storage));
    yield* store(id);
    yield* save({
      id,
      clientId,
      channel,
      accountId: profile.id,
      name: profile.name,
      status: "connected",
      statusDetail: null,
      readAt: known?.readAt ?? null,
    });
    return result(`Connected ${profile.name}`, null, id);
  });

  const execute = Effect.fn("Studio.channels.execute")(
    function* (cmd: ChannelCommand) {
      if ((yield* StudioActor) === "assistant")
        return yield* blocked("Only a person can do this in Studio.");
      if ("clientId" in cmd) {
        const { client } = yield* db.getLibrary(cmd.clientId).pipe(storage);
        if (client.demo) return yield* blocked("Connect profiles in your own company.");
      }
      switch (cmd.type) {
        case "channel.apps": {
          const saved = yield* Effect.filter(["tiktok", "youtube"] as const, (channel) =>
            appOf(channel).pipe(Effect.map((app) => app !== null)),
          );
          return { ...result("Saved apps", null, null), channelApps: saved };
        }
        case "channel.options": {
          const account = yield* accountOf(cmd.channelId);
          const channelOptions = yield* withAccess(account, apis[account.channel].options).pipe(
            Effect.mapError((e) => (e._tag === "ProviderError" ? asStudioError(e) : e)),
          );
          return { ...result("Posting options", null, account.id), channelOptions };
        }
        case "channel.authorize": {
          const { channel, clientId } = cmd;
          if (cmd.app) yield* writeSecret(appName(channel), App, cmd.app);
          const app = cmd.app ?? (yield* appOf(channel));
          if (!app) return yield* blocked(`Add your ${apis[channel].label} app first.`);
          const { id, url } = yield* signIn.start(
            { clientId, channel },
            channel === "tiktok" ? "/callback/" : "/",
            ({ redirect, state, verifier }) => {
              const ask = new URL(channel === "tiktok" ? TIKTOK_SIGN_IN : YOUTUBE_SIGN_IN);
              ask.search = new URLSearchParams({
                ...(channel === "tiktok"
                  ? { client_key: app.id, scope: TIKTOK_SCOPES }
                  : {
                      client_id: app.id,
                      scope: YOUTUBE_SCOPES,
                      // Google only hands out a lasting sign-in when consent is asked for again.
                      access_type: "offline",
                      prompt: "consent",
                    }),
                response_type: "code",
                redirect_uri: redirect,
                state,
                code_challenge: challengeOf(verifier, channel === "tiktok" ? "hex" : "base64url"),
                code_challenge_method: "S256",
              }).toString();
              return ask.toString();
            },
          );
          return { ...result("Continue in your browser", null, id), url };
        }
        case "channel.finish": {
          const back = yield* signIn.finish(cmd.attempt, cmd.callbackUrl);
          if (!back) return result("Waiting for the browser", null, null);
          const { channel, clientId } = back.who;
          const app = yield* appOf(channel);
          if (!app) return yield* blocked(`Add your ${apis[channel].label} app first.`);
          const signed = yield* trade(channel, app, {
            grant_type: "authorization_code",
            code: back.code,
            redirect_uri: back.redirect,
            code_verifier: back.verifier,
          }).pipe(Effect.mapError(asStudioError));
          const profile = yield* apis[channel]
            .profile(signed.token)
            .pipe(Effect.mapError(asStudioError));
          return yield* connected(clientId, channel, profile, (id) => keep(id, signed, null));
        }
        case "channel.token": {
          const { channel, clientId } = cmd;
          const token = cmd.token ?? (yield* instagramToken(clientId));
          const profiles = yield* (
            channel === "facebook"
              ? facebookPages(endpoints.facebook, token)
              : instagramProfiles(endpoints.meta, token).pipe(
                  Effect.map((found) => found.map((item) => ({ ...item, token }))),
                )
          ).pipe(Effect.mapError(asStudioError));
          const [first] = profiles;
          if (!first)
            return yield* blocked(
              channel === "facebook"
                ? "This token can post to no Facebook Page. Give it a Page and the permission pages_manage_posts."
                : "This token reaches no professional Instagram profile. Link the profile to a Facebook page and give the token access to both.",
            );
          const chosen =
            profiles.length === 1 ? first : profiles.find((p) => p.id === cmd.accountId);
          if (!chosen)
            return {
              ...result("Choose a profile", null, null),
              channelChoices: profiles.map(({ id, name }) => ({ id, name })),
            };
          return yield* connected(clientId, channel, chosen, (id) =>
            writeSecret(secretName(id), Credential, {
              token: chosen.token,
              refresh: null,
              expires: null,
            }),
          );
        }
        case "channel.read": {
          yield* readAll(cmd.clientId);
          return result("Views are up to date", null, null);
        }
        case "channel.remove": {
          const account = yield* accountOf(cmd.channelId);
          yield* secrets
            .remove(secretName(account.id))
            .pipe(Effect.mapError(() => blocked("The sign-in could not be deleted.")));
          yield* sql`DELETE FROM channel_accounts WHERE id=${account.id}`.pipe(storage);
          yield* publish;
          return result(`Disconnected ${account.name}`, null, null);
        }
      }
    },
    Effect.provideService(HttpClient.HttpClient, http),
  );

  /** One Meta token can post to Instagram and to the Page it is linked to. */
  const instagramToken = Effect.fn("Studio.instagramToken")(function* (clientId: string) {
    const linked = (yield* accounts()).find(
      (a) => a.clientId === clientId && a.channel === "instagram",
    );
    return yield* linked ? metaToken(clientId, linked.id) : blocked("Paste an access token.");
  });

  /** One Meta token can post to Instagram and read its business's ads. */
  const metaToken = Effect.fn("Studio.metaToken")(function* (clientId: string, id: string) {
    const account = yield* accountOf(id);
    if (account.clientId !== clientId || account.channel !== "instagram")
      return yield* blocked("Choose this company's Instagram profile.");
    const saved = yield* readSecret(secretName(id), Credential);
    return saved?.token ?? (yield* blocked("Connect Instagram again."));
  });

  /** Writes the attempt down first. The upload runs on, and nothing is ever posted twice by itself. */
  const post = Effect.fn("Studio.postVideo")(function* (cmd: PublishCommand) {
    const c = yield* campaignOf(cmd.campaignId);
    const release = c.releases.find((r) => r.id === cmd.releaseId);
    if (cmd.expectedRevision !== undefined && cmd.expectedRevision !== c.revision)
      return yield* new StudioError({ code: "stale", message: "Review the current post first." });
    if (!release?.frozen) return yield* blocked("Approve this post first.");
    const { frozen, channel, post: settings = {} } = release;
    if (!postsItself(channel)) return yield* blocked("Fieldwork cannot post to this channel.");
    const api = apis[channel];
    const account = (yield* accounts()).find(
      (a) =>
        a.clientId === c.client.id && a.channel === channel && a.accountId === frozen.accountId,
    );
    if (!account)
      return yield* blocked(`Connect this ${api.label} profile again, or post it yourself.`);
    const now = yield* nowIso;
    yield* changeRelease(c, cmd, "", now);
    const asset = c.assets.find((a) => a.id === frozen.assetId);
    const file = yield* findStudioMedia(frozen.assetId).pipe(Effect.provide(media));
    if (!file || !asset)
      return yield* blocked("The approved movie is missing from the studio library.");
    // What an account allows can change between approving and posting.
    const allowed = yield* withAccess(account, api.options).pipe(
      Effect.mapError((e) => (e._tag === "ProviderError" ? asStudioError(e) : e)),
    );
    // Only YouTube turns a link in the words into one people can open.
    const words =
      channel === "youtube" && frozen.trackedUrl && !frozen.caption.includes(frozen.trackedUrl)
        ? [frozen.caption.trim(), frozen.trackedUrl].filter(Boolean).join("\n\n")
        : frozen.caption;
    const problem = postProblem(channel, {
      caption: words,
      settings,
      seconds: asset.durationSeconds,
      maxSeconds: allowed.maxSeconds,
      ...(allowed.privacy.length ? { privacy: allowed.privacy } : {}),
    });
    if (problem) return yield* blocked(postProblemText(problem));
    const started = yield* commit(c.id, (latest) => changeRelease(latest, cmd, "", now), cmd);
    yield* FiberMap.run(
      posting,
      release.id,
      withAccess(account, (access) =>
        api.post(access, {
          file: file.path,
          mimeType: asset.mimeType,
          caption: words,
          settings: {
            ...settings,
            comments: settings.comments === true && allowed.comments,
            duet: settings.duet === true && allowed.duet,
            stitch: settings.stitch === true && allowed.stitch,
          },
        }),
      ).pipe(
        Effect.matchEffect({
          onSuccess: Effect.fnUntraced(function* ({ externalId, held }) {
            const at = yield* nowIso;
            yield* patchRelease(
              c.id,
              release.id,
              externalId === null || held !== null
                ? {
                    status: "awaiting_confirmation",
                    statusDetail: held,
                    ...(externalId === null ? {} : { preparedId: externalId }),
                  }
                : {
                    status: "live",
                    statusDetail: null,
                    liveAt: at,
                    bindings: [
                      {
                        id: yield* random.uuidV4(),
                        accountId: account.accountId,
                        externalId,
                        creativeId: null,
                        effectiveFrom: localDay(at, c.client.timezone),
                        effectiveTo: null,
                        method: "publisher",
                        verifiedAt: at,
                      },
                    ],
                  },
            );
          }),
          onFailure: (error) =>
            patchRelease(c.id, release.id, {
              status: "failed",
              statusDetail:
                error._tag === "ProviderError" && error.reason === "lost"
                  ? `${api.label} stopped answering, so this may have gone out. Look at the profile before trying again.`
                  : error.message,
            }),
        }),
        Effect.ignore,
      ),
    );
    return started;
  });

  /** Posts a person approved for a time that has come. */
  const postDue = Effect.fn("Studio.postDue")(function* () {
    const now = yield* DateTime.now;
    const due = yield* sql<{ campaignId: string; releaseId: string; at: string }>`
     SELECT campaigns.id AS campaignId, json_extract(r.value,'$.id') AS releaseId,
      json_extract(r.value,'$.scheduledAt') AS at
     FROM campaigns, json_each(campaigns.body,'$.releases') AS r
     WHERE json_extract(r.value,'$.status')='approved' AND json_extract(r.value,'$.publisher')='channel'
      AND json_extract(r.value,'$.scheduledAt')<=${DateTime.formatIso(now)}`;
    for (const { campaignId, releaseId, at } of due) {
      const late = DateTime.toEpochMillis(now) - Date.parse(at) > LATE_MS;
      yield* (
        late
          ? Effect.fail(
              blocked("Fieldwork was closed at the posting time. Post it now if it still fits."),
            )
          : post({ type: "release.publish", campaignId, releaseId })
      ).pipe(
        Effect.catch((error) =>
          patchRelease(campaignId, releaseId, { status: "failed", statusDetail: error.message }),
        ),
        Effect.ignore,
      );
    }
  });

  const postsOf = (account: StudioChannelAccount, c: StudioCampaignView) =>
    c.releases.flatMap((release) =>
      release.channel !== account.channel || release.simulated
        ? []
        : release.bindings.filter(
            (b) =>
              b.effectiveTo === null &&
              // A post linked by hand carries whatever name its person typed.
              (b.accountId === account.accountId || handle(b.accountId) === handle(account.name)),
          ),
    );
  /** Platforms only say how many views a post has so far, so days are the difference between readings. */
  const readViews = Effect.fn("Studio.readViews")(function* (account: StudioChannelAccount) {
    const campaigns = (yield* db.allCampaigns().pipe(storage)).filter(
      (c) => c.client.id === account.clientId,
    );
    const posts = campaigns.flatMap((c) => postsOf(account, c).map((binding) => ({ c, binding })));
    const ids = [...new Set(posts.map(({ binding }) => binding.externalId))];
    const views = ids.length
      ? yield* withAccess(account, (access) => apis[account.channel].views(access, ids))
      : new Map<string, number>();
    const now = yield* nowIso;
    yield* sql
      .withTransaction(
        Effect.forEach(
          posts,
          ({ c, binding }) => {
            const count = views.get(binding.externalId);
            return count === undefined
              ? Effect.void
              : db.measurement.recordViews(c.id, binding, count, localDay(now, c.client.timezone));
          },
          { discard: true },
        ),
      )
      .pipe(storage);
    yield* save({ ...account, status: "connected", statusDetail: null, readAt: now });
  });
  const readAll = Effect.fn("Studio.readAllViews")(function* (clientId?: string) {
    const now = yield* nowMs;
    for (const account of yield* accounts()) {
      if (clientId === undefined) {
        const last = account.readAt === null ? 0 : Date.parse(account.readAt);
        if (account.status !== "connected" || now - last < READ_EVERY_MS) continue;
      } else if (account.clientId !== clientId) continue;
      yield* readViews(account).pipe(Effect.ignore);
    }
  });

  return {
    googleApp: () => appOf("youtube"),
    metaToken,
    execute,
    post,
    /** A person asked, so this does not wait for the next turn. */
    readViews: (clientId: string) => readAll(clientId),
    overview: accounts,
    schedule: Effect.all(
      [
        postDue().pipe(Effect.ignore, Effect.repeat(Schedule.spaced("30 seconds"))),
        readAll().pipe(Effect.ignore, Effect.repeat(Schedule.spaced("30 minutes"))),
      ],
      { concurrency: "unbounded", discard: true },
    ),
  };
});
