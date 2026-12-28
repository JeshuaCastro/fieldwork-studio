import * as Electron from "electron";
import * as path from "node:path";
import * as os from "node:os";
import {
  projectPackages,
  exportsDir,
  maintain,
  packageZip,
  projects,
  recipes,
  size,
  type Recipe,
} from "./storage";

let timer: NodeJS.Timeout | undefined;
let busy = false;
const mib = (bytes: number) => (bytes / 1048576).toFixed(1) + " MiB";
export function storageMenu(): Electron.MenuItemConstructorOptions {
  const root = path.resolve(process.env.FIELDWORK_HOME || path.join(os.homedir(), ".fieldwork"));
  const sweep = () => {
    if (!busy) void maintain(root).catch((e) => console.warn("Storage cleanup", e));
  };
  if (!timer) {
    timer = setInterval(sweep, 15 * 60_000);
    timer.unref();
    sweep();
  }
  function action(label: string, fn: () => Promise<void>): Electron.MenuItemConstructorOptions {
    return {
      label,
      click: () => {
        if (busy) {
          Electron.shell.beep();
          return;
        }
        busy = true;
        void fn()
          .catch((e) => Electron.dialog.showErrorBox("Fieldwork storage", String(e)))
          .finally(() => {
            busy = false;
          });
      },
    };
  }
  async function reveal(input: string | Recipe) {
    const result = await packageZip(root, input);
    Electron.shell.showItemInFolder(result);
  }
  async function manage() {
    const out = await exportsDir(root);
    const list = await projects(root);
    const saved = await recipes(root);
    const menu = Electron.Menu.buildFromTemplate([
      { label: "Scratch projects · " + mib(list.reduce((n, p) => n + p.bytes, 0)), enabled: false },
      ...list.map((p) => ({
        label: p.name + "    " + mib(p.bytes),
        submenu: [
          action("Show files", async () => {
            Electron.shell.showItemInFolder(p.dir);
          }),
          action("Clear project ZIPs…", async () => {
            const bytes = await projectPackages(root, p.name);
            if (!bytes) {
              await Electron.dialog.showMessageBox({
                message: "No temporary ZIPs for this project.",
              });
              return;
            }
            const answer = await Electron.dialog.showMessageBox({
              message: "Clear " + mib(bytes) + " of temporary ZIPs?",
              detail: p.name + " • Original files will stay in place.",
              buttons: ["Cancel", "Clear"],
              cancelId: 0,
              defaultId: 0,
            });
            if (answer.response === 1) await projectPackages(root, p.name, true);
          }),
          action("Create temporary ZIP…", async () => {
            const { response } = await Electron.dialog.showMessageBox({
              message: "Package this project?",
              detail:
                "Includes visible files except ZIPs, Blender backups (.blend1), symbolic links and node_modules. Review before sharing. Copy the ZIP elsewhere to keep it beyond seven days.",
              buttons: ["Create ZIP", "Cancel"],
              cancelId: 1,
            });
            if (response === 0) await reveal(p.dir);
          }),
        ],
      })),
      { type: "separator" },
      {
        label: "Rebuild previous export",
        enabled: saved.length > 0,
        submenu: saved.map((r) =>
          action(path.dirname(r.zip).split("/").pop() + " / " + path.basename(r.zip), () =>
            reveal(r),
          ),
        ),
      },
      action("Show temporary ZIPs · " + mib(await size(out)), async () => {
        await Electron.shell.openPath(out);
      }),
      { label: "Logs · " + mib(await size(path.join(root, "userdata/logs"))), enabled: false },
      { label: "Temporary files expire in 7 days · Log target 50 MiB", enabled: false },
      action("Clear temporary ZIPs and old logs…", async () => {
        const { response } = await Electron.dialog.showMessageBox({
          message: "Clear temporary ZIPs and old logs?",
          detail:
            "Removes all Fieldwork-generated temporary ZIPs, rotated logs, inactive provider logs and abandoned render files older than seven days. Project files stay in place.",
          buttons: ["Cancel", "Clear"],
          cancelId: 0,
          defaultId: 0,
        });
        if (response === 1)
          await Electron.dialog.showMessageBox({
            message: "Cleared " + mib(await maintain(root, true)),
          });
      }),
    ]);
    menu.popup();
  }
  return { label: "Storage", submenu: [action("Manage Project Storage…", manage)] };
}
