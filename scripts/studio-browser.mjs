// Exercise a packaged browser and server together. Use generated media and no store or AI account.
import * as NodeAssert from "node:assert/strict";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";
import { sampleCatalog } from "../packages/shared/src/studio/catalog.ts";
import { root } from "./fieldwork-package.mjs";

const JSZip = NodeModule.createRequire(NodePath.join(root, "apps/web/package.json"))("jszip");

function timelineCount(home) {
  const profile = NodePath.join(home, ".fieldwork");
  const files = NodeFS.globSync("**/studio.sqlite", { cwd: profile });
  NodeAssert.equal(files.length, 1, "Expected one isolated Studio profile");
  const db = new NodeSqlite.DatabaseSync(NodePath.join(profile, files[0]), { readOnly: true });
  try {
    return db.prepare("SELECT COUNT(*) AS n FROM timelines").get().n;
  } finally {
    db.close();
  }
}

async function checkHandoff(page, location, home, env) {
  const archive = await JSZip.loadAsync(NodeFS.readFileSync(location), { checkCRC32: true });
  const names = Object.keys(archive.files);
  for (const name of [
    "Reference.mp4",
    "timeline.json",
    "sequence.otio",
    "Premiere.xml",
    "Final Cut.fcpxml",
    "index.html",
    "Fieldwork.py",
    "bloodshot.json",
    "bloodshot-vfx.json",
    "captions.srt",
    "captions.vtt",
  ]) {
    NodeAssert.ok(names.includes(name), `Missing editor handoff file ${name}`);
  }
  NodeAssert.ok(names.some((s) => s.startsWith("Plates/") && s.endsWith(".mp4")));
  NodeAssert.ok(names.some((s) => s.startsWith("Audio/") && s.endsWith(".wav")));
  NodeAssert.ok(
    !names.some((s) => s.startsWith("Media/") || s.includes("0002.mp4") || s === "manifest.json"),
  );
  const reference = NodePath.join(home, "rendered.mp4");
  NodeFS.writeFileSync(reference, await archive.file("Reference.mp4").async("nodebuffer"));
  const { streams } = JSON.parse(
    NodeChildProcess.execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "stream=codec_type,width,height,duration",
        "-of",
        "json",
        reference,
      ],
      { env, encoding: "utf8", timeout: 20_000 },
    ),
  );
  const picture = streams.find((stream) => stream.codec_type === "video");
  NodeAssert.ok(picture.width > 0 && picture.height > 0 && Number(picture.duration) >= 1.9);
  NodeAssert.ok(streams.some((stream) => stream.codec_type === "audio"));
  const text = (name) => archive.file(name).async("string");
  for (const name of [
    "Premiere.xml",
    "Final Cut.fcpxml",
    "sequence.otio",
    "index.html",
    "timeline.json",
    "bloodshot.json",
    "bloodshot-vfx.json",
  ]) {
    const body = await text(name);
    NodeAssert.ok(!body.includes(home), "Private export path included in a project");
    if (name.endsWith(".json") || name.endsWith(".otio")) JSON.parse(body);
  }
  const { titles, clips } = JSON.parse(await text("timeline.json"));
  NodeAssert.equal(titles.length, 1);
  NodeAssert.equal(titles[0].overlay.detail, "CAD 48.00");
  NodeAssert.match(titles[0].overlay.text, /Weekender.*Sand/u);
  NodeAssert.equal(titles[0].at, clips.at(-1).at);
  NodeAssert.ok(names.includes(titles[0].file), "The editor needs a rendered title layer");
  NodeAssert.match(await text("captions.srt"), /Fresh & bright/u);
  const cues = await page.evaluate(
    async (value) => {
      const video = document.createElement("video");
      const track = document.createElement("track");
      const url = URL.createObjectURL(new Blob([value], { type: "text/vtt" }));
      try {
        const loaded = new Promise((resolve, reject) => {
          track.onload = resolve;
          track.onerror = () => reject(Error("Chromium could not read the exported WebVTT track"));
          AbortSignal.timeout(10000).onabort = () => reject(Error("Timed out reading WebVTT"));
        });
        track.src = url;
        track.kind = "captions";
        video.append(track);
        track.track.mode = "hidden";
        await loaded;
        return Array.from(track.track.cues, (cue) => [
          cue.startTime,
          cue.endTime,
          cue.getCueAsHTML().textContent,
        ]);
      } finally {
        URL.revokeObjectURL(url);
      }
    },
    await text("captions.vtt"),
  );
  NodeAssert.deepEqual(cues, [[0, 1, "Fresh & bright"]]);
}

export async function testCreativeFlow({ installed, home, cwd, env, pairing }) {
  const { chromium } = NodeModule.createRequire(NodePath.join(installed, "package.json"))(
    "playwright-core",
  );
  const clip = NodePath.join(cwd, "0002.mp4");
  NodeChildProcess.execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "testsrc2=s=640x360:r=24:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=210:duration=2",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-shortest",
      clip,
    ],
    { cwd, env, timeout: 30_000 },
  );
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  try {
    const page = await browser.newPage({
      viewport: { width: 375, height: 815 },
      locale: "en-US",
      acceptDownloads: true,
    });
    const button = (name) =>
      page.getByRole("button", { name, exact: typeof name === "string" }).first();
    const click = (name, timeout = 20_000) => button(name).click({ timeout });
    page.setDefaultTimeout(20_000);
    page.on("pageerror", (error) => errors.push(error.name));
    await page.goto(pairing, { waitUntil: "domcontentloaded" });
    await button("Import products").waitFor();
    await page.evaluate(() => document.fonts.ready);
    const company = await button("Set up company").boundingBox();
    NodeAssert.ok(
      company && company.x >= 0 && company.x + company.width <= 375,
      "First-run controls must fit a narrow screen",
    );
    await click("Import products");
    await page
      .locator('input[accept*=".csv"]')
      .last()
      .setInputFiles({
        name: "products.csv",
        mimeType: "text/csv",
        buffer: Buffer.from(sampleCatalog),
      });
    await button("Match local media").waitFor();
    await page.getByRole("dialog").last().locator('input[accept*="image/png"]').setInputFiles(clip);
    await button("Replace media").waitFor();
    await page.getByRole("searchbox").last().fill("0002");
    await click(/Weekender.*Sand/u);
    await button("Remove 0002.mp4").waitFor();
    // Focus the newly mounted field before replacing its three-character default.
    const currency = page.getByLabel("Price currency");
    await currency.click();
    await currency.selectText();
    await currency.pressSequentially("CAD");
    NodeAssert.equal(await currency.inputValue(), "CAD");
    const price = page.getByRole("checkbox", { name: /Show CAD/u });
    await price.click();
    NodeAssert.ok(await price.isChecked(), "Confirm the price before exporting");
    const link = page.getByLabel("Product page (optional)");
    await link.fill("http://example.org/shop");
    NodeAssert.ok(
      await button("Edit product video").isDisabled(),
      "Require HTTPS on customer links",
    );
    await link.fill("https://example.org/shop");
    await click("Edit product video");
    await button("Captions").waitFor();
    await page.setViewportSize({ width: 1375, height: 940 });
    await click("Captions");
    await page
      .locator('input[accept*=".vtt"]')
      .last()
      .setInputFiles({
        name: "subtitles.vtt",
        mimeType: "text/vtt",
        buffer: Buffer.from("WEBVTT\n\n00:00.000 --> 00:01.000\nFresh &amp; bright\n"),
      });
    await click("Keep edit");
    await click("Make video");
    await click("Export", 120_000);
    await click("Yes, we do");
    await page.getByRole("checkbox", { name: /Create a downloadable editor ZIP/u }).click();
    await click("Create folder");
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 150_000 }),
      click("Download editor ZIP", 145_000),
    ]);
    const location = NodePath.join(cwd, "Editor.zip");
    await download.saveAs(location);
    await checkHandoff(page, location, home, env);
    const initial = timelineCount(home);
    await click("Edit timeline");
    await click("Media");
    await page.locator('input[accept=".zip"]').last().setInputFiles(location);
    const deadline = AbortSignal.timeout(90_000);
    while (timelineCount(home) === initial) {
      deadline.throwIfAborted();
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    NodeAssert.equal(
      timelineCount(home),
      initial + 1,
      "Reopening an Editor.zip should create a separate timeline",
    );
    NodeAssert.deepEqual(errors, []);
    console.log(
      "Verified mobile catalog import, variant media, WebVTT, MP4, editor files and re-import in Chromium.",
    );
  } finally {
    await browser.close();
  }
}
