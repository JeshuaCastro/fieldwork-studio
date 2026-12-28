import { DesktopMidjourneyPageSchema, type DesktopMidjourneyPicture } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as PreviewManager from "../../preview/Manager.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

const HOME = "https://www.midjourney.com/imagine";
const LARGEST_PICTURE = 60 * 1024 * 1024;

// A sign-in of its own, apart from the browser tabs that agents can drive.
const PROFILE = ["midjourney", true, "profile"] as const;

const TYPES: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};

const watched = new WeakSet<Electron.Session>();

/**
 * Midjourney forbids automated use, so nothing here types, clicks or reads its page. It keeps
 * sign-in windows and links working, and passes on the pictures a person downloads.
 */
const watch = Effect.fn("desktop.ipc.midjourney.watch")(function* (session: Electron.Session) {
  if (watched.has(session)) return;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runFork = Effect.runForkWith(yield* Effect.context<never>());
  const folder = yield* fs.makeTempDirectory({ prefix: "fieldwork-midjourney-" });
  watched.add(session);
  let count = 0;
  let host: Electron.WebContents | null = null;

  Electron.app.on("web-contents-created", (_event, contents) => {
    if (contents.session !== session || contents.getType() !== "webview") return;
    host = contents.hostWebContents;
    contents.setWindowOpenHandler((details) => {
      switch (PreviewManager.previewWindowOpenAction(details)) {
        case "popup":
          return {
            action: "allow",
            overrideBrowserWindowOptions: PreviewManager.POPUP_WINDOW_OPTIONS,
          };
        case "deny":
          return { action: "deny" };
        default:
          void contents.loadURL(details.url).catch(() => {});
          return { action: "deny" };
      }
    });
    contents.on("did-create-window", (popup) =>
      popup.webContents.setWindowOpenHandler(() => ({ action: "deny" })),
    );
  });

  session.on("will-download", (_event, item) => {
    const name = item.getFilename();
    const type = TYPES[path.extname(name).toLowerCase()];
    // Anything else is saved the way any browser saves it.
    if (!type || item.getTotalBytes() > LARGEST_PICTURE) return;
    const file = path.join(folder, String((count += 1)));
    item.setSavePath(file);
    item.once("done", (_done, state) => {
      runFork(
        Effect.gen(function* () {
          if (state !== "completed") return;
          const data = yield* fs.readFile(file);
          if (host && !host.isDestroyed())
            host.send(IpcChannels.MIDJOURNEY_PICTURE_CHANNEL, {
              name,
              type,
              data,
            } satisfies DesktopMidjourneyPicture);
        }).pipe(
          Effect.ensuring(fs.remove(file, { force: true }).pipe(Effect.ignore)),
          Effect.catch((cause) => Effect.logWarning("Midjourney download was not read", { cause })),
        ),
      );
    });
  });
});

export const open = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.MIDJOURNEY_OPEN_CHANNEL,
  payload: Schema.Void,
  result: DesktopMidjourneyPageSchema,
  handler: Effect.fn("desktop.ipc.midjourney.open")(function* () {
    const manager = yield* PreviewManager.PreviewManager;
    yield* watch(yield* manager.getBrowserSession(...PROFILE));
    return {
      partition: yield* manager.getBrowserPartition(...PROFILE),
      // Walkthroughs point this at a page of their own, so none of them visits Midjourney.
      url: yield* Config.String("FIELDWORK_MIDJOURNEY_URL").pipe(Config.withDefault(HOME)),
    };
  }),
});

export const signOut = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.MIDJOURNEY_SIGN_OUT_CHANNEL,
  payload: Schema.Void,
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.midjourney.signOut")(function* () {
    const manager = yield* PreviewManager.PreviewManager;
    yield* manager.getBrowserSession(...PROFILE);
    yield* manager.clearCookies([yield* manager.getBrowserPartition(...PROFILE)]);
  }),
});
