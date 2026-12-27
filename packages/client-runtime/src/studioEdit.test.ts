import type { StudioTimeline } from "@t3tools/contracts";
import { toWebVtt } from "@t3tools/shared/studio/interchange";
import { selectRanges } from "@t3tools/shared/studio/timeline";
import { expect, it } from "vite-plus/test";
import {
  insertCaptions,
  parseSubtitles,
  reflowCaptions,
  transcriptRanges,
  playbackFor,
} from "./studioEdit.ts";
import { captionArt } from "@t3tools/shared/studio/titles";

it("seeks a playback copy from its own start and falls back for expanded ranges or rate changes", () => {
  const clip = {
    id: "one",
    name: "Opening",
    assetId: "movie",
    sourceInFrame: 65,
    durationFrames: 10,
  };
  const copies = [{ ...clip, sourceInFrame: 40, durationFrames: 35, key: "test", fps: 30 }];
  expect(playbackFor(copies, clip, 30)).toEqual({ start: 25, key: "test" });
  expect(playbackFor(copies, { ...clip, durationFrames: 11 }, 30)).toEqual({
    start: 65,
    key: undefined,
  });
  expect(playbackFor(copies, clip, 24).key).toBeUndefined();
});

it("breaks long captions at display lines without dropping text, changing outer times or flashing short cues", () => {
  const format = { width: 1080, height: 1920, fps: 30 };
  const appearance = { style: "dark", position: "top" } as const;
  for (const text of [
    "A & B <test>\n  We counted the pockets twice. Every one of them is fully lined.",
    "赤い夕焼けの中で新しいバッグを持って街を歩きます。屋根の上で小鳥が歌っている。",
    "Cre\u0300me, odeurs et fleurs, pour les veillées d’hiver — la campagne 2027.",
  ]) {
    const cue = { startFrame: 89, endFrame: 242, text, appearance };
    const short = { ...cue, startFrame: 252, endFrame: 267 };
    const out = reflowCaptions({ captions: [cue, short], format })!;
    expect(out.pop()).toEqual(short);
    expect(out.length).toBeGreaterThan(1);
    expect(
      out
        .map((c) => c.text)
        .join("")
        .replaceAll(/\s/gu, ""),
    ).toBe(text.replaceAll(/\s/gu, ""));
    expect(out.at(-1)?.endFrame).toBe(242);
    for (const [i, c] of out.entries()) {
      expect(c.appearance).toEqual(appearance);
      expect(c.startFrame).toBe(i ? out[i - 1]!.endFrame : 89);
      expect(c.endFrame - c.startFrame).toBeGreaterThanOrEqual(21);
      expect(c.text).not.toMatch(/^\p{Mark}/u);
      expect(captionArt(format, c).svg).not.toContain("<test>");
    }
  }
});

it("cuts across shot boundaries from consecutive transcript lines, keeping voice offsets and short gaps", () => {
  const transcript =
    "\uFEFF1\r\n00:00:00,500 --> 00:00:02,100\r\nWhat fits?\r\n\r\n2\r\n00:00:02,300 --> 00:00:03,000\r\nKeys.\r\n\r\n3\r\n00:00:03,500 --> 00:00:04,000\r\nA mirror.";
  const source: StudioTimeline = {
    format: { width: 1080, height: 1920, fps: 30 },
    clips: [
      { id: "one", name: "Open", assetId: "a", durationFrames: 60, sourceInFrame: 18 },
      {
        id: "two",
        name: "Inside",
        assetId: "b",
        durationFrames: 60,
        sourceInFrame: 11,
        voiceAssetId: "voice",
        voiceInFrame: 40,
      },
    ],
    captions: parseSubtitles(transcript, 30, 120) ?? [],
    parentVersionId: null,
    audioAssetId: null,
  };
  const selection = new Set([0, 1]);
  const keep = selectRanges(source, transcriptRanges(source, selection, "keep"), [], () => "extra");
  const remove = selectRanges(
    source,
    transcriptRanges(source, selection, "remove"),
    [],
    () => "extra",
  );
  expect(keep.clips.map((c) => [c.sourceInFrame, c.durationFrames])).toEqual([
    [33, 45],
    [11, 30],
  ]);
  expect(keep.captions).toEqual([
    { startFrame: 0, endFrame: 48, text: "What fits?" },
    { startFrame: 54, endFrame: 75, text: "Keys." },
  ]);
  expect(remove.clips[1]).toMatchObject({
    sourceInFrame: 41,
    durationFrames: 30,
    voiceInFrame: 70,
  });
  expect(remove.captions).toEqual([{ startFrame: 30, endFrame: 45, text: "A mirror." }]);
  expect(parseSubtitles(transcript, 30, 119)).toBeNull();
  expect(parseSubtitles(transcript.replace("02,300", "02,000"), 30, 120)).toBeNull();
  expect(parseSubtitles(transcript + "\n\n4\nmalformed", 30, 120)).toBeNull();
});

it("replaces only the transcribed region even when it falls inside an existing subtitle", () => {
  const source: StudioTimeline = {
    format: { width: 1080, height: 1920, fps: 30 },
    clips: [{ id: "one", name: "Shot", assetId: "a", durationFrames: 60, sourceInFrame: 0 }],
    parentVersionId: null,
    audioAssetId: null,
    captions: [{ startFrame: 2, endFrame: 58, text: "Before and after" }],
  };
  expect(insertCaptions(source, 12, 45, [{ startFrame: 3, endFrame: 30, text: "Inside" }])).toEqual(
    [
      { startFrame: 2, endFrame: 12, text: "Before and after" },
      { startFrame: 15, endFrame: 42, text: "Inside" },
      { startFrame: 45, endFrame: 58, text: "Before and after" },
    ],
  );
});

it("imports WebVTT cue IDs, voice and class tags, timestamps and positioning as plain text", () => {
  const data =
    "\uFEFFWEBVTT Demo\nKind: captions\nLanguage: en\n\n" +
    "STYLE\n::cue {color:lime}\n\nNOTE made locally\nnot a caption\n\n" +
    "opening\n00:00.000 --> 00:01.500 line:90% align:center\n<v Nova><c.red>New</c> &amp; <b>bright</b></v>\n\n" +
    "00:00:01.500 --> 00:00:02.000\n&lt;sea&gt;<00:00:01.900>\nlight";
  expect(parseSubtitles(data.replaceAll("\n", "\r\n"), 30, 60)).toEqual([
    { startFrame: 0, endFrame: 45, text: "New & bright" },
    { startFrame: 45, endFrame: 60, text: "<sea>\nlight" },
  ]);
});

it("preserves frame boundaries and literal tags when handing a web track to a browser", () => {
  for (const fps of [24, 25, 30, 60]) {
    const captions = [
      { startFrame: 3, endFrame: 37, text: "Save <b> &amp; -->" },
      { startFrame: 37, endFrame: 65, text: "New\nproduct" },
    ];
    const output = toWebVtt([...captions].reverse(), fps);
    expect(output).toContain("Save &lt;b&gt; &amp;amp; --&gt;");
    expect(parseSubtitles(output, fps, 65)).toEqual(captions);
    expect(parseSubtitles(output, fps, 64)).toBeNull();
  }
});

it("rejects incomplete, overlapping or unmapped WebVTT without a partial edit", () => {
  const cue = "00:01.000 --> 00:02.000\nWord";
  for (const item of [
    "WEBVTT\n\nNOTE only",
    "WEBVTT\n" + cue,
    "WEBVTT\nX-TIMESTAMP-MAP=other\n\n" + cue,
    "WEBVTT\n\n" + cue + "\n\n" + cue,
    "WEBVTT\n\n" + cue + "\n\nmissing time",
    "WEBVTT\n\n" + cue + "\n" + cue,
    "WEBVTT\n\n" + cue.replace("02.000", "60.000"),
  ])
    expect(parseSubtitles(item, 30, 3000)).toBeNull();
});
