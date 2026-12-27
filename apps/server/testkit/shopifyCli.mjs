// Stands in for Shopify's own theme tool. It keeps what it was asked in its home folder.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const args = process.argv.slice(3);
const [command] = args;
const after = (flag) => args[args.indexOf(flag) + 1];
const folder = after("--path");
const files = folder ? NodeFS.globSync("*/*", { cwd: folder }).sort() : [];
NodeFS.appendFileSync(
  NodePath.join(process.env.HOME, "asked.jsonl"),
  `${JSON.stringify({ args: args.map((arg) => (arg === folder ? "FOLDER" : arg)), files, secret: process.env.SHOPIFY_CLI_THEME_TOKEN ?? null })}\n`,
);
const say = (answer, code = 0) => {
  process.stdout.write(JSON.stringify(answer));
  process.exitCode = code;
};
if (command === "check") {
  const broken = files.filter((file) =>
    NodeFS.readFileSync(NodePath.join(folder, file), "utf8").includes("BROKEN"),
  );
  say({
    issues: broken.map((file) => ({
      filePath: NodePath.join(NodeFS.realpathSync(folder), file),
      severity: "error",
      startRow: 1,
      message: "Not a Liquid tag",
    })),
  });
} else if (process.env.SHOPIFY_CLI_THEME_TOKEN !== "shptka_good")
  say({ error: { type: "abort", message: "Invalid password." } }, 1);
else
  say({
    status: "success",
    theme: { id: "2", name: "Ridge · Fieldwork", role: "unpublished" },
  });
