import { readFileSync, writeFileSync } from "node:fs";
import { asset, select, platforms } from "./install.mjs";
const file = new URL("desktop.json", import.meta.url);
const check = process.argv[2] === "--check";
let manifest;
if (check) manifest = JSON.parse(readFileSync(file));
else {
  const version = process.argv[2],
    sha256 = {};
  const rows = readFileSync(process.argv[3], "utf8").trim().split(/\r?\n/);
  for (const row of rows) {
    const [, digest, name] = /^([0-9a-f]{64})  (Fieldwork-[\w.-]+)$/.exec(row) || [];
    if (!name || sha256[name]) throw Error("Invalid or duplicate checksum entry");
    sha256[name] = digest;
  }
  manifest = { version, sha256 };
}
for (const os of Object.keys(platforms))
  for (const cpu of ["x64", "arm64"]) {
    const target = select(os, cpu, {}, () => "0");
    asset(manifest, target);
    if (os === "linux") asset(manifest, { ...target, extension: "deb" });
  }
if (Object.keys(manifest.sha256).length !== 8)
  throw Error("Expected exactly eight verified assets");
if (!check) writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n");
