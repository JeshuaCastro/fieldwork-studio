import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as ServerConfig from "../../config.ts";
import * as ProcessRunner from "../../processRunner.ts";
import { ProviderError } from "../providers/mcp.ts";
import type { ThemeBundle } from "../theme/siteTheme.ts";

/** Fixed, so a build works the same tomorrow as it was tested. */
const VERSION = "5.2.9";
const refused = (message: string) =>
  new ProviderError({ reason: "refused", message: message.slice(0, 500) });

const Answer = Schema.Struct({
  error: Schema.optional(
    Schema.Struct({
      message: Schema.String,
      tryMessage: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  ),
  status: Schema.optional(Schema.String),
  theme: Schema.optional(
    Schema.Struct({ id: Schema.String, name: Schema.String, role: Schema.String }),
  ),
  issues: Schema.optional(Schema.Array(Schema.Unknown)),
});
const readIssues = Schema.decodeUnknownEffect(
  Schema.fromJsonString(
    Schema.Struct({
      issues: Schema.Array(
        Schema.Struct({
          filePath: Schema.String,
          severity: Schema.String,
          startRow: Schema.optional(Schema.Number),
          message: Schema.String,
        }),
      ),
    }),
  ),
);
const readAnswer = Schema.decodeUnknownEffect(Schema.fromJsonString(Answer));

/**
 * Shopify's own tool for themes. The Admin API writes themes only for apps Shopify has approved,
 * while a store's owner may always do it here, with a password from Shopify's Theme Access app.
 */
export const makeShopifyCli = Effect.fn("Studio.makeShopifyCli")(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.make();
  const own = yield* Config.String("FIELDWORK_SHOPIFY_CLI").pipe(
    Config.withDefault(""),
    Effect.orDie,
  );
  const root = path.join(config.baseDir, "tools", "shopify-cli", VERSION);
  const entry = own || path.join(root, "node_modules", "@shopify", "cli", "bin", "run.js");
  const lock = yield* Semaphore.make(1);

  /** Fetched the first time somebody builds a store this way, into Fieldwork's own folder. */
  const ready = Effect.gen(function* () {
    if (yield* fs.exists(entry)) return;
    yield* fs.makeDirectory(root, { recursive: true });
    const { code } = yield* runner.run({
      command: "npm",
      args: [
        "install",
        "--prefix",
        root,
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
        "--no-package-lock",
        `@shopify/cli@${VERSION}`,
      ],
      cwd: root,
      timeout: "5 minutes",
      outputMode: "truncate",
    });
    if (code !== 0 || !(yield* fs.exists(entry)))
      return yield* refused("Shopify’s theme tool could not be downloaded. Try again.");
  }).pipe(
    lock.withPermits(1),
    Effect.mapError((error) =>
      error._tag === "ProviderError"
        ? error
        : refused(
            "Shopify’s theme tool needs Node.js on this computer. Install it from nodejs.org, or download the theme instead.",
          ),
    ),
  );

  const call = Effect.fn("Studio.callShopifyCli")(function* (
    args: ReadonlyArray<string>,
    store?: { readonly domain: string; readonly password: string },
  ) {
    yield* ready;
    const home = path.join(root, "home");
    const { stdout, stderr, code } = yield* fs.makeDirectory(home, { recursive: true }).pipe(
      Effect.andThen(
        runner.run({
          command: process.execPath,
          args: [entry, "theme", ...args, ...(store ? ["--store", store.domain] : [])],
          cwd: root,
          timeout: "4 minutes",
          // The password stays out of the arguments, which other programs can list.
          env: {
            ELECTRON_RUN_AS_NODE: "1",
            HOME: home,
            ...(store ? { SHOPIFY_CLI_THEME_TOKEN: store.password } : {}),
            SHOPIFY_FLAG_NO_INPUT: "1",
            SHOPIFY_CLI_NO_ANALYTICS: "1",
            NO_COLOR: "1",
          },
        }),
      ),
      Effect.mapError(
        (cause) =>
          new ProviderError({
            reason: "lost",
            message: "Shopify’s theme tool did not finish. Try again.",
            cause,
          }),
      ),
    );
    return { code, text: (stdout.trim() || stderr.trim()).slice(-2_000_000) };
  });
  const ask = Effect.fn("Studio.shopifyCli")(function* (
    store: { readonly domain: string; readonly password: string },
    args: ReadonlyArray<string>,
  ) {
    const { code, text } = yield* call([...args, "--json"], store);
    const answer = yield* readAnswer(text).pipe(
      Effect.mapError(() => refused("Shopify’s theme tool gave an answer Fieldwork cannot read.")),
    );
    if (answer.error || code !== 0)
      return yield* refused(
        [answer.error?.message, answer.error?.tryMessage].filter(Boolean).join(" ") ||
          "Shopify’s theme tool stopped.",
      );
    if (answer.status === "partial")
      return yield* refused(
        "Shopify refused part of the theme. Open it in Shopify to see which file.",
      );
    return answer;
  });
  const save = Effect.fn("Studio.saveTheme")(
    function* (folder: string, files: ThemeBundle) {
      for (const [name, text] of Object.entries(files)) {
        const file = path.join(folder, name);
        yield* fs.makeDirectory(path.dirname(file), { recursive: true });
        yield* typeof text === "string" ? fs.writeFileString(file, text) : fs.writeFile(file, text);
      }
    },
    Effect.mapError(() => refused("The theme could not be prepared on this computer.")),
  );
  const folder = fs
    .makeTempDirectoryScoped({ prefix: "fieldwork-theme-" })
    .pipe(Effect.mapError(() => refused("The theme could not be prepared on this computer.")));
  type Store = Parameters<typeof ask>[0];
  const sent = Effect.fnUntraced(function* ({ theme }: typeof Answer.Type) {
    if (!theme || theme.role === "live" || theme.role === "main")
      return yield* refused("Shopify did not make a draft of the theme.");
    return { id: `gid://shopify/OnlineStoreTheme/${theme.id}`, name: theme.name };
  });
  return {
    /** Shopify's own rules for themes. No store or password is needed. */
    inspect: Effect.fn("Studio.inspectTheme")(function* (files: ThemeBundle) {
      const at = yield* folder;
      yield* save(at, files);
      const { text } = yield* call(["check", "--path", at, "--output", "json"]);
      const { issues } = yield* readIssues(text).pipe(
        Effect.mapError(() => refused("Shopify’s theme checker gave no answer. Try again.")),
      );
      return issues.map((issue) => ({
        file: path.relative(at, issue.filePath).replace(/^(?:\.\.\/)+.*?\/(?=[a-z]+\/[^/]+$)/u, ""),
        message: `${issue.startRow ? `Line ${issue.startRow}: ` : ""}${issue.message}`,
        error: issue.severity === "error",
      }));
    }, Effect.scoped),
    check: (store: Store) => ask(store, ["list"]).pipe(Effect.asVoid),
    /** A copy of the theme customers see, with these files in it. */
    create: Effect.fn("Studio.createTheme")(function* (
      store: Store,
      name: string,
      files: ThemeBundle,
      /** These files are the whole theme, so nothing of the live one comes along. */
      whole = false,
    ) {
      const at = yield* folder;
      if (!whole) yield* ask(store, ["pull", "--live", "--path", at]);
      yield* save(at, files);
      return yield* ask(store, ["push", "--unpublished", "--theme", name, "--path", at]).pipe(
        Effect.flatMap(sent),
      );
    }, Effect.scoped),
    /** Never passes the flag that writing to a live theme needs, so the tool refuses that itself. */
    update: Effect.fn("Studio.updateTheme")(function* (
      store: Store,
      themeId: string,
      files: ThemeBundle,
      whole = false,
    ) {
      const at = yield* folder;
      if (!whole) yield* ask(store, ["pull", "--theme", themeId, "--path", at]);
      yield* save(at, files);
      return yield* ask(store, [
        "push",
        "--theme",
        themeId,
        ...(whole ? [] : ["--nodelete"]),
        "--path",
        at,
      ]).pipe(Effect.flatMap(sent));
    }, Effect.scoped),
    publish: (store: Store, themeId: string) =>
      ask(store, ["publish", "--theme", themeId, "--force"]).pipe(Effect.asVoid),
  };
});
