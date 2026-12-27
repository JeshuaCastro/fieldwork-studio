import { StudioCaption, StudioCredit, StudioFormat, StudioOverlay } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

/** The cutter, NLE writers and VFX tools all use one integer-frame edit decision list. */
const Item = Schema.Struct({
  name: Schema.String.check(Schema.isMaxLength(256)),
  file: Schema.String.check(Schema.isMaxLength(64)),
  at: Schema.Int,
  in: Schema.Int,
  duration: Schema.Int,
  /** The entire conform including any handles. */
  frames: Schema.Int,
  /** Stems are already mixed. Only reconnect the parts belonging to this shot. */
  credit: Schema.optionalKey(StudioCredit),
  sound: Schema.optionalKey(Schema.Boolean),
  voice: Schema.optionalKey(Schema.Boolean),
});
export type EditorItem = typeof Item.Type;
export const EditorProject = Schema.Struct({
  name: Schema.String.check(Schema.isMaxLength(256)),
  format: StudioFormat,
  duration: Schema.Int,
  clips: Schema.Array(Item).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  audio: Schema.Array(Item).check(Schema.isMaxLength(3)),
  titles: Schema.Array(Schema.Struct({ ...Item.fields, overlay: StudioOverlay })).check(
    Schema.isMaxLength(100),
  ),
  captions: Schema.Array(StudioCaption).check(Schema.isMaxLength(1000)),
});
export type EditorProject = typeof EditorProject.Type;

const xml = (text: string) =>
  text
    .replace(/[^\u{9}\u{A}\u{D}\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

const filename = (item: EditorItem) => item.file.split("/").at(-1) ?? item.name;

export function otioProject(project: EditorProject) {
  const {
    format: { fps },
    clips,
    audio,
    captions,
  } = project;
  const time = (value: number) => ({ OTIO_SCHEMA: "RationalTime.1", value, rate: fps });
  const range = (at: number, duration: number) => ({
    OTIO_SCHEMA: "TimeRange.1",
    start_time: time(at),
    duration: time(duration),
  });
  const clipItem = (item: EditorItem) => ({
    OTIO_SCHEMA: "Clip.1",
    name: item.name,
    metadata: item.credit ? { Fieldwork: { credit: item.credit } } : {},
    effects: [],
    markers: [],
    source_range: range(item.in, item.duration),
    media_reference: {
      OTIO_SCHEMA: "ExternalReference.1",
      name: filename(item),
      metadata: {},
      target_url: item.file,
      available_range: range(0, item.frames),
    },
  });
  const track = (kind: "Audio" | "Video", name: string, items: readonly EditorItem[]) => ({
    OTIO_SCHEMA: "Track.1",
    kind,
    name,
    metadata: {},
    source_range: null,
    effects: [],
    markers: [],
    children: items.flatMap((item, index) => {
      const previous = items[index - 1];
      const gap = item.at - (previous ? previous.at + previous.duration : 0);
      return [
        ...(gap > 0
          ? [
              {
                OTIO_SCHEMA: "Gap.1",
                name: "",
                metadata: {},
                effects: [],
                markers: [],
                source_range: range(0, gap),
              },
            ]
          : []),
        clipItem(item),
      ];
    }),
  });
  return JSON.stringify(
    {
      OTIO_SCHEMA: "Timeline.1",
      name: project.name,
      global_start_time: time(0),
      metadata: {
        Fieldwork: { ...project.format, subtitles: captions.length ? "captions.srt" : null },
      },
      tracks: {
        OTIO_SCHEMA: "Stack.1",
        name: "tracks",
        metadata: {},
        source_range: null,
        effects: [],
        markers: captions.map((cue) => ({
          OTIO_SCHEMA: "Marker.2",
          name: cue.text,
          color: "YELLOW",
          metadata: {},
          marked_range: range(cue.startFrame, cue.endFrame - cue.startFrame),
        })),
        children: [
          track("Video", "Picture", clips),
          ...(project.titles.length ? [track("Video", "Titles", project.titles)] : []),
          ...audio.map((item) => track("Audio", item.name, [item])),
        ],
      },
    },
    null,
    2,
  );
}

type Urls = ReadonlyMap<string, string>;

/** Legacy Final Cut XML is the interchange format Premiere's XML importer reads. */
export function premiereProject(project: EditorProject, urls: Urls) {
  const {
    format: { width, height, fps },
    clips,
    audio,
    duration,
  } = project;
  const rate = `<rate><timebase>${fps}</timebase><ntsc>FALSE</ntsc></rate>`;
  const timecode = `<timecode>${rate}<string>00:00:00:00</string><frame>0</frame><displayformat>NDF</displayformat></timecode>`;
  const picture = `<samplecharacteristics>${rate}<width>${width}</width><height>${height}</height><anamorphic>FALSE</anamorphic><pixelaspectratio>square</pixelaspectratio><fielddominance>none</fielddominance></samplecharacteristics>`;
  const sound =
    "<samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics>";
  const clip = (item: EditorItem, id: string, voice: boolean) => {
    const still = item.file.endsWith(".png")
      ? "<stillframe>TRUE</stillframe><alphatype>straight</alphatype>"
      : "";
    const source = voice
      ? `<audio>${sound}<channelcount>2</channelcount></audio>`
      : `<video>${picture}</video>`;
    return `<clipitem id="clipitem-${id}"${voice ? ' premiereChannelType="stereo"' : ""}>
<name>${xml(item.name)}</name><enabled>TRUE</enabled><duration>${item.frames}</duration>${rate}${still}
<start>${item.at}</start><end>${item.at + item.duration}</end><in>${item.in}</in><out>${item.in + item.duration}</out>
<file id="file-${id}"><name>${xml(filename(item))}</name><pathurl>${xml(urls.get(item.file) ?? item.file)}</pathurl>${rate}<duration>${item.frames}</duration>${still}${timecode}<media>${source}</media></file>
<sourcetrack><mediatype>${voice ? "audio" : "video"}</mediatype><trackindex>1</trackindex></sourcetrack></clipitem>`;
  };
  const enabled = "<enabled>TRUE</enabled><locked>FALSE</locked>";
  const tracks = audio.map(
    (item, i) =>
      `<track currentExplodedTrackIndex="0" totalExplodedTrackCount="1" premiereTrackType="Stereo">${clip(item, "a" + i, true)}${enabled}</track>`,
  );
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE xmeml>
<xmeml version="5"><sequence id="sequence-1">
<name>${xml(project.name)}</name><duration>${duration}</duration>${rate}${timecode}
<media><video><format>${picture}</format><track>
${clips.map((item, i) => clip(item, "v" + i, false)).join("\n")}${enabled}</track>
${project.titles.length ? "<track>" + project.titles.map((item, i) => clip(item, "t" + i, false)).join("\n") + enabled + "</track>" : ""}</video>
<audio><numOutputChannels>2</numOutputChannels><format>${sound}</format>${tracks.join("\n")}</audio></media>
</sequence></xmeml>
`;
}

/** A connected clip's offset is in its parent's source coordinates, including the left handle. */
export function finalCutProject(project: EditorProject, urls: Urls) {
  const {
    format: { width, height, fps },
    clips,
    audio,
    captions,
    duration,
  } = project;
  const sec = (n: number) => (n === 0 ? "0s" : `${n}/${fps}s`);
  const assets = [...clips, ...audio, ...project.titles].map((item, i) => {
    const attrs =
      i < clips.length || i >= clips.length + audio.length
        ? 'hasVideo="1" format="r1" videoSources="1"'
        : 'hasAudio="1" audioRate="48000" audioChannels="2" audioSources="1"';
    return `<asset id="r${i + 2}" name="${xml(filename(item))}" start="0s" duration="${sec(item.frames)}" ${attrs}><media-rep kind="original-media" src="${xml(urls.get(item.file) ?? item.file)}"/></asset>`;
  });
  const shots = clips.map((item, i) => {
    const title = project.titles.findIndex((t) => t.at === item.at);
    const graphic =
      title >= 0
        ? `<asset-clip name="${xml(project.titles[title]!.name)}" ref="r${clips.length + audio.length + 2 + title}" lane="2" offset="${sec(item.in)}" start="0s" duration="${sec(item.duration)}" srcEnable="video"/>`
        : "";
    const beds =
      i === 0
        ? audio.map(
            (a, j) =>
              `<asset-clip name="${xml(a.name)}" ref="r${clips.length + 2 + j}" lane="-${j + 1}" offset="${sec(item.in + a.at)}" start="${sec(a.in)}" duration="${sec(a.duration)}" srcEnable="audio"/>`,
          )
        : [];
    const cues = captions.flatMap((cue) =>
      cue.startFrame >= item.at && cue.startFrame < item.at + item.duration
        ? [
            `<caption lane="1" offset="${sec(item.in + cue.startFrame - item.at)}" duration="${sec(cue.endFrame - cue.startFrame)}" start="0s"><text><text-style>${xml(cue.text)}</text-style></text></caption>`,
          ]
        : [],
    );
    return `<asset-clip name="${xml(item.name)}" ref="r${i + 2}" offset="${sec(item.at)}" start="${sec(item.in)}" duration="${sec(item.duration)}" srcEnable="video">${[...beds, graphic, ...cues].join("\n")}</asset-clip>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE fcpxml>
<fcpxml version="1.10">
<resources>
<format id="r1" frameDuration="1/${fps}s" width="${width}" height="${height}" fieldOrder="progressive" colorSpace="1-1-1 (Rec. 709)"/>
${assets.join("\n")}
</resources>
<library><event name="Fieldwork"><project name="${xml(project.name)}">
<sequence format="r1" duration="${sec(duration)}" tcStart="0s" tcFormat="NDF" audioLayout="stereo" audioRate="48k">
<spine>${shots.join("\n")}</spine>
</sequence></project></event></library>
</fcpxml>
`;
}
