import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useState } from "react";
import { useAssetUrlState } from "../../assets/assetUrls";

/** Far enough for a poster or a story, small enough to fill in one frame. */
const LARGEST = 900;
/** Furthest a pixel may be from the backdrop, however uneven that is. */
const LOOSEST = 30;
/** A shadow on the backdrop: darker, the same colour, and never a hard edge. */
const DARKEST = 0.6;
const LIGHTEST = 1.08;
const TINT = 5;
/** Cloth and skin have grain. A backdrop, even in shadow, has next to none. */
const GRAIN = 5;
const STEP = 5;
/** Narrower than twice this is a crease in the subject, not backdrop. */
const THIN = 2;

export interface Region {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const basis = (x: number, y: number) => [1, x, y, x * x, y * y, x * y];

/** Least squares for the smooth surface that passes closest to the samples. */
const surface = (
  points: ReadonlyArray<{ readonly at: ReadonlyArray<number>; readonly value: number }>,
) => {
  const size = 6;
  const rows = Array.from({ length: size }, (_, i) =>
    Array.from<unknown, number>({ length: size + 1 }, (__, j) => (i === j ? 1e-6 : 0)),
  );
  for (const { at, value } of points)
    for (const [i, row] of rows.entries()) {
      for (let j = 0; j < size; j += 1) row[j] = (row[j] ?? 0) + (at[i] ?? 0) * (at[j] ?? 0);
      row[size] = (row[size] ?? 0) + (at[i] ?? 0) * value;
    }
  for (const [i, row] of rows.entries()) {
    const lead = row[i] || 1;
    for (let j = i; j <= size; j += 1) row[j] = (row[j] ?? 0) / lead;
    for (const other of rows) {
      const share = other === row ? 0 : (other[i] ?? 0);
      if (share)
        for (let j = i; j <= size; j += 1) other[j] = (other[j] ?? 0) - share * (row[j] ?? 0);
    }
  }
  return rows.map((row) => row[size] ?? 0);
};

/**
 * Clears a plain background in place, working inwards from the edges, and finds what is left. Null
 * when the edges are not one backdrop, because guessing would cut holes in the subject.
 */
export function clearBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  /** Also clears backdrop closed in by the subject, such as between an arm and a body. */
  gaps = false,
): Region | null {
  const at = (x: number, y: number) => (y * width + x) * 4;
  const channel = (index: number, offset: number) => pixels[index + offset] ?? 0;
  const edge: Array<{ x: number; y: number }> = [];
  for (let x = 0; x < width; x += 2) edge.push({ x, y: 0 }, { x, y: 1 });
  for (let y = 0; y < height; y += 2) edge.push({ x: 0, y }, { x: width - 1, y });
  const clear = edge.filter(({ x, y }) => channel(at(x, y), 3) < 16).length > edge.length * 0.5;
  if (!clear) {
    const samples = edge.map(({ x, y }) => {
      const i = at(x, y);
      return {
        at: basis(x / width, y / height),
        colour: [channel(i, 0), channel(i, 1), channel(i, 2)] as const,
        // Someone shown from the waist up touches the lower edges, so those only join in later.
        high: y < height * 0.6,
      };
    });
    const value = (fit: ReadonlyArray<number>, place: ReadonlyArray<number>) =>
      place.reduce((sum, part, index) => sum + part * (fit[index] ?? 0), 0);
    const fitTo = (some: typeof samples) =>
      ([0, 1, 2] as const).map((c) =>
        surface(some.map((sample) => ({ at: sample.at, value: sample.colour[c] }))),
      );
    const missBy = (fits: ReadonlyArray<ReadonlyArray<number>>, sample: (typeof samples)[number]) =>
      Math.hypot(...fits.map((fit, c) => value(fit, sample.at) - (sample.colour[c] ?? 0)));
    const middle = ([0, 1, 2] as const).map(
      (c) =>
        samples
          .filter(({ high }) => high)
          .map(({ colour }) => colour[c])
          .toSorted((a, b) => a - b)[samples.filter(({ high }) => high).length >> 1] ?? 0,
    );
    let used = samples.filter(
      ({ colour }) => Math.hypot(...middle.map((m, c) => m - (colour[c] ?? 0))) < 48,
    );
    if (used.filter(({ high }) => high).length < samples.filter(({ high }) => high).length * 0.72)
      return null;
    let fits = fitTo(used);
    used = used.filter((sample) => missBy(fits, sample) < 16);
    if (used.length < samples.length * 0.4) return null;
    fits = fitTo(used);
    const misses = used.map((sample) => missBy(fits, sample)).toSorted((a, b) => a - b);
    const noise = misses[Math.floor(misses.length * 0.97)] ?? 0;
    const near = Math.min(LOOSEST, noise * 1.25 + 4);

    const backdrop = new Float32Array(width * height * 3);
    for (let y = 0; y < height; y += 1)
      for (let x = 0; x < width; x += 1) {
        const place = basis(x / width, y / height);
        const cell = (y * width + x) * 3;
        for (const [c, fit] of fits.entries()) backdrop[cell + c] = value(fit, place);
      }
    const plain = (cell: number) =>
      Math.hypot(
        channel(cell * 4, 0) - (backdrop[cell * 3] ?? 0),
        channel(cell * 4, 1) - (backdrop[cell * 3 + 1] ?? 0),
        channel(cell * 4, 2) - (backdrop[cell * 3 + 2] ?? 0),
      );
    const flat = (cell: number) =>
      [cell + 2, cell - 2, cell + width * 2, cell - width * 2].every(
        (other) =>
          other < 0 ||
          other >= width * height ||
          Math.hypot(...[0, 1, 2].map((c) => channel(cell * 4, c) - channel(other * 4, c))) < GRAIN,
      );
    const shaded = (cell: number) => {
      const [r, g, b] = [0, 1, 2].map((c) => channel(cell * 4, c)) as [number, number, number];
      const [x, y, z] = [0, 1, 2].map((c) => backdrop[cell * 3 + c] ?? 0) as [
        number,
        number,
        number,
      ];
      const share = (r + g + b) / Math.max(1, x + y + z);
      return (
        share > DARKEST &&
        share < LIGHTEST &&
        Math.hypot(r - x * share, g - y * share, b - z * share) < (flat(cell) ? TINT * 2 : TINT)
      );
    };
    const gone = new Uint8Array(width * height);
    const queue: number[] = [];
    const visit = (x: number, y: number, from: number | null) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const cell = y * width + x;
      if (gone[cell]) return;
      const soft =
        from !== null &&
        Math.hypot(...[0, 1, 2].map((c) => channel(cell * 4, c) - channel(from * 4, c))) < STEP &&
        shaded(cell);
      if (!soft && plain(cell) >= near) return;
      gone[cell] = 1;
      queue.push(cell);
    };
    const spread = () => {
      for (let cell = queue.pop(); cell !== undefined; cell = queue.pop()) {
        const x = cell % width;
        const y = (cell - x) / width;
        visit(x + 1, y, cell);
        visit(x - 1, y, cell);
        visit(x, y + 1, cell);
        visit(x, y - 1, cell);
      }
    };
    for (let x = 0; x < width; x += 1) {
      visit(x, 0, null);
      visit(x, height - 1, null);
    }
    for (let y = 0; y < height; y += 1) {
      visit(0, y, null);
      visit(width - 1, y, null);
    }
    spread();
    const grown = (cells: Uint8Array, wanted: number) => {
      let now = cells;
      for (let round = 0; round < THIN; round += 1) {
        const next = now.slice();
        for (let y = 1; y < height - 1; y += 1)
          for (let x = 1; x < width - 1; x += 1) {
            const cell = y * width + x;
            if (
              now[cell - 1] === wanted ||
              now[cell + 1] === wanted ||
              now[cell - width] === wanted ||
              now[cell + width] === wanted
            )
              next[cell] = wanted;
          }
        now = next;
      }
      return now;
    };
    const open = grown(grown(gone, 0), 1);
    for (let cell = 0; cell < gone.length; cell += 1) if (!open[cell]) gone[cell] = 0;
    if (gaps) {
      const still = (cell: number) =>
        plain(cell) < noise + 1 || (flat(cell) && (plain(cell) < near || shaded(cell)));
      const seen = new Uint8Array(width * height);
      for (let start = 0; start < gone.length; start += 1) {
        if (gone[start] || seen[start] || !still(start)) continue;
        const hole = [start];
        seen[start] = 1;
        for (let at = 0; at < hole.length; at += 1) {
          const cell = hole[at] ?? 0;
          for (const next of [cell + 1, cell - 1, cell + width, cell - width])
            if (next >= 0 && next < gone.length && !gone[next] && !seen[next] && still(next)) {
              seen[next] = 1;
              hole.push(next);
            }
        }
        if (hole.length > width * height * 0.0008) for (const cell of hole) gone[cell] = 1;
      }
    }
    for (let cell = 0; cell < gone.length; cell += 1) {
      if (gone[cell]) pixels[cell * 4 + 3] = 0;
      else if (gone[cell - 1] || gone[cell + 1] || gone[cell - width] || gone[cell + width])
        pixels[cell * 4 + 3] = 150;
    }
  }
  // A speck far from the subject would stretch its measured size.
  const group = new Int32Array(width * height);
  const sizes = [0];
  for (let start = 0; start < group.length; start += 1) {
    if (group[start] || channel(start * 4, 3) <= 40) continue;
    const id = sizes.length;
    const cells = [start];
    group[start] = id;
    for (let index = 0; index < cells.length; index += 1) {
      const cell = cells[index] ?? 0;
      for (const next of [cell + 1, cell - 1, cell + width, cell - width])
        if (next >= 0 && next < group.length && !group[next] && channel(next * 4, 3) > 40) {
          group[next] = id;
          cells.push(next);
        }
    }
    sizes.push(cells.length);
  }
  const most = sizes.reduce((a, b) => Math.max(a, b), 0);
  for (let cell = 0; cell < group.length; cell += 1)
    if ((sizes[group[cell] ?? 0] ?? 0) < most * 0.01) pixels[cell * 4 + 3] = 0;
  let [left, top, right, bottom, kept] = [width, height, -1, -1, 0];
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      if (channel(at(x, y), 3) > 40) {
        kept += 1;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      }
  if (kept < width * height * 0.01) return null;
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

export interface Cutout {
  readonly url: string;
  readonly canvas: HTMLCanvasElement;
  readonly width: number;
  readonly height: number;
  /** The background was plain enough to take away. */
  readonly cut: boolean;
}

const canvasOf = (width: number, height: number) => {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
};

async function cutOut(url: string, whole: boolean, gaps: boolean): Promise<Cutout> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(String(response.status));
  const image = await createImageBitmap(await response.blob());
  const scale = Math.min(1, LARGEST / Math.max(image.width, image.height));
  const canvas = canvasOf(image.width * scale, image.height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("canvas");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  const picture = whole ? null : context.getImageData(0, 0, canvas.width, canvas.height);
  const region = picture && clearBackground(picture.data, canvas.width, canvas.height, gaps);
  let result = canvas;
  if (picture && region) {
    result = canvasOf(region.width, region.height);
    context.putImageData(picture, 0, 0);
    result.getContext("2d")?.drawImage(canvas, -region.x, -region.y);
  }
  return {
    url: result.toDataURL("image/png"),
    canvas: result,
    width: result.width,
    height: result.height,
    cut: region !== null,
  };
}

const KEPT = 40;
const made = new Map<string, Promise<Cutout>>();
const cutoutOf = (key: string, url: string, whole: boolean, gaps: boolean) => {
  const known = made.get(key);
  if (known) return known;
  const next = cutOut(url, whole, gaps);
  made.set(key, next);
  next.catch(() => made.delete(key));
  const [oldest] = made.keys();
  if (made.size > KEPT && oldest) made.delete(oldest);
  return next;
};

/** A library picture without its plain background and margins, so its size on screen is its own. */
export function useCutout(
  environmentId: EnvironmentId,
  assetId: string | null,
  whole = false,
  /** People have gaps to see through. On a product those could be a pale label. */
  person = false,
) {
  const state = useAssetUrlState(
    environmentId,
    assetId === null ? null : { _tag: "studio-media", assetId },
  );
  const url = state._tag === "Success" ? state.url : null;
  const key = `${environmentId}/${assetId ?? ""}/${String(whole)}/${String(person)}`;
  const [found, set] = useState<{ key: string; cutout: Cutout | null } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Pixels are read from a file that arrives over the network.
  useEffect(() => {
    if (!url) return;
    let current = true;
    cutoutOf(key, url, whole, person).then(
      (cutout) => {
        if (current) set({ key, cutout });
      },
      () => {
        if (current) set({ key, cutout: null });
      },
    );
    return () => {
      current = false;
    };
  }, [key, url, whole, person]);
  return found?.key === key
    ? { cutout: found.cutout, failed: found.cutout === null }
    : { cutout: null, failed: assetId === null || state._tag === "Failure" };
}
