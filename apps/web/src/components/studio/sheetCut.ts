import { clearBackground, type Region } from "./cutout";

/** Small enough to read in one go. The pictures themselves are cut from the full file. */
const LOOK = 900;
/** Less than this much of the largest one is a shadow, a label or a stray prop. */
const SMALL = 0.12;
/** The top part of a row of people, where heads stand apart even when their arms touch. */
const HEADS = 0.25;

const runsOf = (filled: ReadonlyArray<boolean>, gap: number) => {
  const runs: Array<{ from: number; to: number }> = [];
  filled.forEach((on, at) => {
    if (!on) return;
    const last = runs.at(-1);
    if (last && at - last.to <= gap) last.to = at;
    else runs.push({ from: at, to: at });
  });
  return runs;
};

/** Every separate figure on a sheet with one plain background, in reading order. */
export function figuresOn(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  person: boolean,
): ReadonlyArray<Region> {
  // A product keeps its pale parts, which could pass for a gap.
  if (!clearBackground(pixels, width, height, person)) return [];
  const solid = (x: number, y: number) => (pixels[(y * width + x) * 4 + 3] ?? 0) > 200;
  const count = (length: number, on: (at: number) => boolean) => {
    let total = 0;
    for (let at = 0; at < length; at += 1) if (on(at)) total += 1;
    return total;
  };
  const bands = runsOf(
    Array.from({ length: height }, (_, y) => count(width, (x) => solid(x, y)) > width * 0.01),
    Math.round(height * 0.01),
  ).filter(({ from, to }) => to - from > height * 0.12);
  const found = bands.flatMap((band) => {
    const tall = band.to - band.from + 1;
    const filled = Array.from({ length: width }, (_, x) =>
      count(tall, (y) => solid(x, band.from + y)),
    );
    const apart = runsOf(
      filled.map((total) => total > tall * 0.015),
      1,
    );
    const high = Math.round(tall * HEADS);
    const heads = person
      ? runsOf(
          Array.from({ length: width }, (_, x) => count(high, (y) => solid(x, band.from + y)) > 2),
          2,
        ).filter(({ from, to }) => to - from > tall * 0.07)
      : [];
    const split = apart.flatMap((run) => {
      const own = heads.filter((head) => head.from <= run.to && run.from <= head.to);
      const cuts = own.slice(1).map((head, index) => {
        const from = own[index]?.to ?? run.from;
        let thinnest = from;
        for (let x = from; x <= head.from; x += 1)
          if ((filled[x] ?? 0) < (filled[thinnest] ?? 0)) thinnest = x;
        return thinnest;
      });
      return [run.from, ...cuts].map((from, index) => ({ from, to: cuts[index] ?? run.to }));
    });
    return split.flatMap(({ from, to }): Region[] => {
      const wide = to - from + 1;
      const rows = runsOf(
        Array.from(
          { length: tall },
          (_, y) => count(wide, (x) => solid(from + x, band.from + y)) > 1,
        ),
        tall,
      )[0];
      return rows
        ? [{ x: from, y: band.from + rows.from, width: wide, height: rows.to - rows.from + 1 }]
        : [];
    });
  });
  const area = (region: Region) => region.width * region.height;
  const largest = Math.max(0, ...found.map(area));
  return found.filter((region) => area(region) > largest * SMALL);
}

export interface SheetCut {
  readonly file: File;
  readonly url: string;
  /** What it most likely shows, named like the views of a sheet. */
  readonly role: string;
}

const STANDING = 2.1;
const ORDERS = {
  standing: ["Full body", "Three-quarter", "Side", "Back"],
  close: ["Front", "Three-quarter", "Side", "Smiling"],
  product: ["Front", "Three-quarter", "Side", "Back", "Top", "Detail", "Open", "In hand"],
};

/** Names for the figures of one sheet, going by their shape and their place in it. */
export const namesFor = (figures: ReadonlyArray<Region>, person: boolean, height: number) => {
  const seen = { standing: 0, close: 0, product: 0 };
  // Someone who runs off the bottom of the sheet has no feet to stand on.
  const stands = (figure: Region) =>
    figure.height / figure.width > STANDING && figure.y + figure.height < height - 2;
  // One floor shadow can hide where someone ends, so a figure goes by the row it stands in.
  const rowOf = (figure: Region) =>
    figures.filter(
      (other) => other.y < figure.y + figure.height && figure.y < other.y + other.height,
    );
  return figures.map((figure) => {
    const kind = !person
      ? "product"
      : rowOf(figure).filter(stands).length * 2 >= rowOf(figure).length
        ? "standing"
        : "close";
    const name = ORDERS[kind][seen[kind]] ?? "Reference";
    seen[kind] += 1;
    return name;
  });
};

/** The empty background of a sheet, read from what was cleared around its figures. */
interface Backdrop {
  readonly colours: Uint8ClampedArray;
  readonly cleared: Uint8ClampedArray;
  readonly width: number;
  readonly scale: number;
}

/** Few enough that a card stays easy to clear when it is put on a set. */
const STOPS = 2;

/** The background's own tones from top to bottom, taken between two columns of the sheet. */
const tonesOf = (
  context: CanvasRenderingContext2D,
  { colours, cleared, width, scale }: Backdrop,
  area: { left: number; right: number; top: number; bottom: number },
  tall: number,
) => {
  const tones = context.createLinearGradient(0, 0, 0, tall);
  const step = (area.bottom - area.top) / STOPS;
  for (let stop = 0; stop < STOPS; stop += 1) {
    const sum = [0, 0, 0];
    let total = 0;
    const from = Math.floor((area.top + step * stop) * scale);
    const to = Math.floor((area.top + step * (stop + 1)) * scale);
    for (let y = from; y < to; y += 1)
      for (let x = Math.floor(area.left * scale); x < Math.min(width, area.right * scale); x += 1) {
        const at = (y * width + x) * 4;
        if (cleared[at + 3] !== 0) continue;
        for (const channel of [0, 1, 2])
          sum[channel] = (sum[channel] ?? 0) + (colours[at + channel] ?? 0);
        total += 1;
      }
    if (total > (to - from) * (area.right - area.left) * scale * 0.12)
      tones.addColorStop(
        (stop + 0.5) / STOPS,
        `rgb(${sum.map((value) => Math.round(value / total)).join(" ")})`,
      );
  }
  return tones;
};

/**
 * One picture from a sheet, on an upright card of the sheet's own background. The background is
 * laid down fresh, so no floor line, shadow or neighbour comes along with the figure.
 */
const cardOf = async (
  image: ImageBitmap,
  backdrop: Backdrop,
  /** The cleared sheet. Only its transparency is used. */
  mask: HTMLCanvasElement,
  figure: Region,
  between: { left: number; right: number },
) => {
  const margin = figure.height * 0.05;
  const top = Math.max(0, figure.y - margin);
  const bottom = Math.min(image.height, figure.y + figure.height + margin);
  const left = Math.max(between.left, figure.x - margin * 2);
  const right = Math.min(between.right, figure.x + figure.width + margin * 2);
  const tall = Math.round(bottom - top);
  const wide = Math.round(Math.max(right - left, tall * 0.75));
  const inset = (wide - (right - left)) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = wide;
  canvas.height = tall;
  const layer = document.createElement("canvas");
  layer.width = wide;
  layer.height = tall;
  const context = canvas.getContext("2d");
  const over = layer.getContext("2d");
  if (!context || !over) return null;
  const middle = figure.x + figure.width / 2;
  context.fillStyle = tonesOf(context, backdrop, { left, right: middle, top, bottom }, tall);
  context.fillRect(0, 0, wide, tall);

  over.fillStyle = tonesOf(over, backdrop, { left: middle, right, top, bottom }, tall);
  over.fillRect(0, 0, wide, tall);
  const across = over.createLinearGradient(0, 0, wide, 0);
  across.addColorStop(0, "transparent");
  across.addColorStop(1, "black");
  over.globalCompositeOperation = "destination-in";
  over.fillStyle = across;
  over.fillRect(0, 0, wide, tall);
  context.drawImage(layer, 0, 0);

  const place = [inset + figure.x - left, figure.y - top, figure.width, figure.height] as const;
  over.globalCompositeOperation = "copy";
  over.imageSmoothingQuality = "high";
  over.drawImage(
    mask,
    figure.x * backdrop.scale,
    figure.y * backdrop.scale,
    figure.width * backdrop.scale,
    figure.height * backdrop.scale,
    ...place,
  );
  over.globalCompositeOperation = "source-in";
  over.drawImage(image, figure.x, figure.y, figure.width, figure.height, ...place);
  context.drawImage(layer, 0, 0);
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", 0.92));
};

/** Cuts a sheet with several views into one picture each. Empty when it is just one picture. */
export async function cutSheet(file: File, person: boolean): Promise<ReadonlyArray<SheetCut>> {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(1, LOOK / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return [];
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const picture = context.getImageData(0, 0, canvas.width, canvas.height);
    const { data } = picture;
    const colours = data.slice();
    const found = figuresOn(data, canvas.width, canvas.height, person);
    if (found.length < 2) return [];
    context.putImageData(picture, 0, 0);
    const names = namesFor(found, person, canvas.height);
    const cards = await Promise.all(
      found.map(async (figure, index) => {
        const inRow = (other: Region | undefined) =>
          other && other.y < figure.y + figure.height && figure.y < other.y + other.height;
        const before = found[index - 1];
        const after = found[index + 1];
        const blob = await cardOf(
          image,
          { colours, cleared: data, width: canvas.width, scale },
          canvas,
          {
            x: figure.x / scale,
            y: figure.y / scale,
            width: figure.width / scale,
            height: figure.height / scale,
          },
          {
            left: before && inRow(before) ? (before.x + before.width + 2) / scale : 0,
            right: after && inRow(after) ? (after.x - 2) / scale : image.width,
          },
        );
        const role = names[index] ?? "Reference";
        if (!blob) return null;
        const cut = new File(
          [blob],
          `${file.name.replace(/\.[^.]+$/u, "").slice(0, 40)} ${role}.webp`,
          {
            type: "image/webp",
          },
        );
        return { file: cut, url: URL.createObjectURL(cut), role };
      }),
    );
    return cards.flatMap((card) => (card ? [card] : []));
  } finally {
    image.close();
  }
}

const FACES = ["Face", "Face turned", "Face side"];

/**
 * Cuts a row of three head shots into even panels. Hair that fills the frame leaves no background
 * between them to go by. Empty when the picture is not wide enough to be such a row.
 */
async function cutFaces(file: File): Promise<ReadonlyArray<SheetCut>> {
  const image = await createImageBitmap(file);
  try {
    if (image.width < image.height * 1.3) return [];
    const wide = Math.floor(image.width / FACES.length);
    const tall = Math.min(image.height, Math.round((wide * 4) / 3));
    // Below the chin there is only shoulder, so most of what goes comes off the bottom.
    const top = (image.height - tall) / 10;
    const cuts = await Promise.all(
      FACES.map(async (role, index) => {
        const canvas = document.createElement("canvas");
        canvas.width = wide;
        canvas.height = tall;
        canvas.getContext("2d")?.drawImage(image, wide * index, top, wide, tall, 0, 0, wide, tall);
        const blob = await new Promise<Blob | null>((done) =>
          canvas.toBlob(done, "image/webp", 0.92),
        );
        if (!blob) return [];
        const cut = new File([blob], `${role}.webp`, { type: "image/webp" });
        return [{ file: cut, url: URL.createObjectURL(cut), role }];
      }),
    );
    return cuts.flat();
  } finally {
    image.close();
  }
}

/** Every view on the pictures of one visit. Of two pictures of one side, the later one counts. */
export async function cutVisit(
  pictures: ReadonlyArray<{ readonly file: File; readonly ask: string }>,
  person: boolean,
): Promise<{ readonly cuts: ReadonlyArray<SheetCut>; readonly whole: ReadonlyArray<File> }> {
  const cuts = new Map<string, SheetCut>();
  const whole: File[] = [];
  for (const { file, ask } of pictures) {
    const faces = person && ask === "faces" ? await cutFaces(file).catch(() => []) : [];
    const found = faces.length > 0 ? faces : await cutSheet(file, person).catch(() => []);
    if (found.length < 2) whole.push(file);
    else
      for (const cut of found) {
        const role = cut.role === "Reference" ? cut.url : cut.role;
        const before = cuts.get(role);
        if (before) URL.revokeObjectURL(before.url);
        cuts.set(role, cut);
      }
  }
  return { cuts: [...cuts.values()], whole };
}
