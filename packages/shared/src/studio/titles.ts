import type { StudioCaption, StudioFormat, StudioOverlay } from "@t3tools/contracts";

const escape = (text: string) =>
  text
    .replaceAll(/\p{Cs}/gu, "\uFFFD")
    .replaceAll(/[\p{Cc}\uFFFE\uFFFF]/gu, " ")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const amount = (value: number) => Math.round(value * 100) / 100;

/** Budget by glyph width, including spaces and scripts without word separators. */
const advance = (text: string) =>
  Array.from(text).reduce((sum, ch) => {
    if (/\p{Mark}/u.test(ch)) return sum;
    if (/[\s.,:;|ilI!'’]/u.test(ch)) return sum + 0.31;
    if (/[tfrj()[\]-]/u.test(ch)) return sum + 0.44;
    if (/[MWmw@%&]/u.test(ch)) return sum + 0.99;
    if (/[a-z0-9]/u.test(ch)) return sum + 0.61;
    if (/[A-Z]/u.test(ch)) return sum + 0.76;
    return sum + 1.05;
  }, 0);

let segmenter: Intl.Segmenter | undefined;

function wrap(text: string, ems: number) {
  const rows: string[] = [];
  let row = "";
  let used = 0;
  for (const word of text.trim().split(/\s+/u)) {
    if (!word) continue;
    const width = advance(word);
    if (row && used + 0.31 + width > ems) {
      rows.push(row);
      row = "";
      used = 0;
    }
    if (row) {
      row += " ";
      used += 0.31;
    }
    if (width <= ems) {
      row += word;
      used += width;
      continue;
    }
    segmenter ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
    for (const { segment } of segmenter.segment(word)) {
      const glyph = advance(segment);
      if (row && used + glyph > ems) {
        rows.push(row);
        row = "";
        used = 0;
      }
      row += segment;
      used += glyph;
    }
  }
  if (row) rows.push(row);
  return rows;
}

type Size = Pick<StudioFormat, "width" | "height">;

export function captionLines(
  { width, height }: Size,
  text: string,
  size = Math.min(width, height) * 0.064,
) {
  return text.split(/\r?\n/u).flatMap((line) => wrap(line, (width * 0.716) / size));
}

/** Use the same line breaks, type size and placement in the player, encoder and handoff. */
export function captionArt(format: Size, cue: StudioCaption) {
  const { width, height } = format;
  const { style = "outline", position = "lower" } = cue.appearance ?? {};
  const unit = Math.min(width, height);
  const y = { top: 0.22, center: 0.48, lower: 0.765 }[position];
  const fg = style === "light" ? "#101010" : "#FFFFFF";
  const bg = style === "light" ? "#FFFFFF" : "#101010";
  let size = unit * 0.064;
  let lines = captionLines(format, cue.text, size);
  // Bound the interactive work even on very dense pasted subtitles.
  for (let n = 0; n < 12 && (lines.length + 0.5) * 1.16 * size > height * 0.264; n++) {
    size *= Math.min(0.94, Math.sqrt((height * 0.206) / (lines.length * size)));
    lines = captionLines(format, cue.text, size);
  }
  const span = Math.max(...lines.map(advance), 0);
  size = Math.min(
    size,
    (height * 0.264) / (lines.length * 1.16 + 0.55),
    (width * 0.72) / Math.max(1, span),
  );
  const w = Math.min(width * 0.81, (span + 0.98) * size);
  const h = (lines.length * 1.16 + 0.55) * size;
  const cx = width / 2;
  const cy = height * y;
  const label =
    style === "outline"
      ? ""
      : `<rect x="${amount(cx - w / 2)}" y="${amount(cy - h / 2)}" width="${amount(w)}" height="${amount(h)}" rx="${amount(size * 0.22)}" fill="${bg}" fill-opacity="0.94"/>`;
  const stroke =
    style === "outline"
      ? ` stroke="#080808" stroke-width="${amount(size * 0.176)}" stroke-linejoin="round" paint-order="stroke"`
      : "";
  const type = lines.map(
    (line, i) =>
      `<text x="${cx}" y="${amount(cy + (0.35 + (i - (lines.length - 1) / 2) * 1.16) * size)}">${escape(line)}</text>`,
  );
  return {
    lines,
    y,
    fg,
    bg,
    size,
    w,
    h,
    compact: size < unit * 0.043,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="DM Sans, sans-serif" font-weight="700" font-size="${amount(size)}" text-anchor="middle" fill="${fg}"${stroke}>${label}${type.join("")}</svg>`,
  };
}

function isLight(hex: string) {
  const linear = [1, 3, 5].map((index) => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return value < 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722 > 0.18;
}

/** A single deterministic layout for the monitor and the transparent title plates.
 * All geometry is in output pixels. No input can select fonts, markup or external assets. */
export function titleArt(
  { width, height }: Pick<StudioFormat, "width" | "height">,
  title: StudioOverlay,
) {
  const color = /^#[0-9a-f]{6}$/iu.test(title.color) ? title.color : "#FFFFFF";
  const ink = isLight(color) ? "#111111" : "#FFFFFF";
  const headline = title.style === "headline";
  const action = title.style === "action";
  const unit = Math.min(width, height);
  const x = width * 0.5;
  const y = height * { top: 0.218, center: 0.458, lower: 0.665 }[title.position];
  const max = Math.min(width * 0.78, unit * 1.12);
  let size = unit * (headline ? 0.1 : action ? 0.057 : 0.061) * (title.scale ?? 1);
  const geometry = (em: number) => {
    const space = headline ? 0 : em * (action ? 2.7 : 1.35);
    const columns = Math.max(2, (max - space) / em);
    const lines = wrap(title.text, columns);
    const ratio = headline ? 0.46 : 0.65;
    const detail = wrap(title.detail ?? "", columns / ratio);
    const span = Math.max(...lines.map(advance), ...detail.map((row) => advance(row) * ratio), 0);
    const total = lines.length * 1.04 + (detail.length ? 0.26 + detail.length * ratio * 1.12 : 0);
    return { lines, detail, ratio, span, total, space };
  };
  let g = geometry(size);
  // Keep copy away from the edge of the video even in the widest and narrowest variants.
  for (let i = 0; i < 40; i++) {
    if (
      (g.total + (headline ? 0 : 0.94)) * size <= height * 0.25 &&
      g.lines.length <= 3 &&
      g.detail.length <= 3 &&
      g.span * size + g.space <= max + 0.01
    )
      break;
    size *= 0.93;
    g = geometry(size);
  }
  const h = (g.total + 0.94) * size,
    w = g.span * size + g.space;
  const fg = headline ? color : ink;
  const center = x - (action ? 0.53 * size : 0);
  const top = y - g.total * size * 0.5;
  const type = (line: string, at: number, font: number, bold: boolean) =>
    `<text x="${amount(center)}" y="${amount(at)}" font-weight="${bold ? "700" : "500"}" font-size="${amount(font)}" letter-spacing="${amount(font * (bold ? -0.032 : 0))}">${escape(line)}</text>`;
  const main = g.lines.map((line, i) => type(line, top + (0.845 + i * 1.04) * size, size, true));
  const sub = g.detail.map((line, i) =>
    type(
      line,
      top + (g.lines.length * 1.04 + 0.26 + (0.86 + 1.12 * i) * g.ratio) * size,
      size * g.ratio,
      false,
    ),
  );
  const shade = `<defs><linearGradient id="shade" x1="0%" y1="0%" x2="0%" y2="100%">
    <stop offset="0" stop-color="${ink}" stop-opacity="0"/>
    <stop offset="0.5" stop-color="${ink}" stop-opacity="0.55"/>
    <stop offset="1" stop-color="${ink}" stop-opacity="0"/>
  </linearGradient></defs><rect x="0" y="${amount(y - height * 0.25)}" width="${width}" height="${amount(height * 0.5)}" fill="url(#shade)"/>`;
  const plate = `<rect x="${amount(x - w / 2)}" y="${amount(y - h / 2)}" width="${amount(w)}" height="${amount(h)}" rx="${amount(action ? Math.min(h / 2, size * 1.2) : size * 0.13)}" fill="${color}"/>`;
  const arrow = `<path d="M0 0.74 L0.74 0 M0.04 0 H0.74 V0.7" transform="translate(${amount(x + w / 2 - size * 1.47)} ${amount(y - size * 0.37)}) scale(${amount(size)})" fill="none" stroke="${fg}" stroke-width="0.105" stroke-linecap="round" stroke-linejoin="round"/>`;
  return {
    compact: size * (g.detail.length ? g.ratio : 1) < unit * 0.03,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="DM Sans, sans-serif" text-anchor="middle" fill="${fg}">${headline ? shade : plate}${main.join("")}${sub.join("")}${action ? arrow : ""}</svg>`,
  };
}
