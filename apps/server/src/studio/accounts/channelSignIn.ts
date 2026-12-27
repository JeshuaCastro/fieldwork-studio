import * as Effect from "effect/Effect";
// oxlint-disable effecttsgo/node-builtin-import -- A browser returns here once, on a port of its own.
import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
// oxlint-enable effecttsgo/node-builtin-import
import { StudioError } from "@t3tools/contracts";

const blocked = (message: string) => new StudioError({ code: "blocked", message });

interface Attempt<Who> {
  readonly who: Who;
  readonly redirect: string;
  readonly state: string;
  readonly verifier: string;
  answer: URL | undefined;
  readonly close: () => void;
}

/** A browser sign-in that comes back to this computer, or whose last address is pasted in. */
export const makeChannelSignIn = Effect.fn("Studio.channelSignIn")(function* <Who>() {
  const attempts = new Map<string, Attempt<Who>>();
  const scope = yield* Effect.scope;
  const drop = (id: string) =>
    Effect.sync(() => {
      attempts.get(id)?.close();
      attempts.delete(id);
    });
  yield* Effect.addFinalizer(() => Effect.forEach([...attempts.keys()], drop, { discard: true }));

  const start = (
    who: Who,
    path: string | null,
    addressOf: (ask: {
      readonly redirect: string;
      readonly state: string;
      readonly verifier: string;
    }) => string,
  ) =>
    Effect.callback<{ id: string; url: string }, StudioError>((resume) => {
      const id = NodeCrypto.randomBytes(24).toString("hex");
      const state = NodeCrypto.randomBytes(24).toString("hex");
      const verifier = NodeCrypto.randomBytes(32).toString("hex");
      // Dropbox can show a one-time code instead of redirecting to a desktop app.
      if (path === null) {
        attempts.set(id, {
          who,
          redirect: "",
          state,
          verifier,
          answer: undefined,
          close: () => undefined,
        });
        resume(Effect.succeed({ id, url: addressOf({ redirect: "", state, verifier }) }));
        return;
      }
      const server = NodeHttp.createServer((request, response) => {
        const attempt = attempts.get(id);
        const url = attempt && URL.parse(request.url ?? "/", attempt.redirect);
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("Referrer-Policy", "no-referrer");
        // A stray request must not use up the sign-in the person is in the middle of.
        if (
          request.method !== "GET" ||
          !attempt ||
          url?.pathname !== path ||
          url.searchParams.get("state") !== state
        )
          return response.writeHead(404).end();
        attempt.answer = url;
        response
          .writeHead(200, { "content-type": "text/plain; charset=utf-8" })
          .end("You can close this tab and return to Fieldwork.");
      });
      server.once("error", () =>
        resume(Effect.fail(blocked("Could not wait for the sign-in on this computer. Try again."))),
      );
      server.listen(0, "127.0.0.1", () => {
        const redirect = `http://127.0.0.1:${(server.address() as NodeNet.AddressInfo).port}${path}`;
        attempts.set(id, {
          who,
          redirect,
          state,
          verifier,
          answer: undefined,
          close: () => {
            server.closeIdleConnections();
            server.close();
          },
        });
        resume(Effect.succeed({ id, url: addressOf({ redirect, state, verifier }) }));
      });
    }).pipe(
      Effect.tap(({ id }) =>
        Effect.sleep("10 minutes").pipe(Effect.andThen(drop(id)), Effect.forkIn(scope)),
      ),
    );

  /** Null while the browser is still open. A code is handed out once. */
  const finish = Effect.fnUntraced(function* (id: string, pasted?: string) {
    const attempt = attempts.get(id);
    if (!attempt) return yield* blocked("This sign-in expired. Start it again.");
    if (!attempt.redirect) {
      const code = pasted?.trim();
      if (!code) return null;
      yield* drop(id);
      return { who: attempt.who, code, redirect: "", verifier: attempt.verifier };
    }
    const url = pasted === undefined ? attempt.answer : URL.parse(pasted.trim());
    if (url === undefined) return null;
    if (url === null || url.searchParams.get("state") !== attempt.state)
      return yield* blocked("Paste the whole address the browser ended on.");
    yield* drop(id);
    const code = url.searchParams.get("code");
    if (!code) return yield* blocked("The sign-in was canceled.");
    const { who, redirect, verifier } = attempt;
    return { who, code, redirect, verifier };
  });
  return { start, finish, cancel: drop };
});

/** TikTok wants the challenge in hex, everyone else in base64url. */
export const challengeOf = (verifier: string, encoding: "hex" | "base64url") =>
  NodeCrypto.createHash("sha256").update(verifier).digest(encoding);
