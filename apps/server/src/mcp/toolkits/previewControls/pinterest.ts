import { StudioInspiration } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

// Fixed DOM reader. Neither the search terms nor any page text is evaluated as code.
export const readPublicPins = `(async () => {
  if (location.origin !== "https://www.pinterest.com" || !location.pathname.startsWith("/search/pins")) return [];
  const read = () => Array.from(document.querySelectorAll('a[href*="/pin/"]')).slice(0, 36).flatMap(a => {
    const image = a.querySelector("img");
    return image ? [{url: a.href, title: image.alt.slice(0,160), thumbnail: image.currentSrc || image.src}] : [];
  });
  for (let i = 0; i < 20; i++) {
    const pins = read();
    if (pins.length >= 6) return pins;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  return read();
})()`;

const isPin = Schema.is(StudioInspiration.fields.pins);
export function publicPins(raw: unknown) {
  const pins: Array<(typeof StudioInspiration.Type.pins)[number]> = [];
  if (!Array.isArray(raw)) return pins;
  for (const candidate of raw.slice(0, 36)) {
    if (!candidate || typeof candidate.url !== "string") continue;
    const id = /^https:\/\/(?:www\.)?pinterest\.com\/pin\/([0-9]{1,30})\/?(?:[?#].*)?$/u.exec(
      candidate.url,
    )?.[1];
    if (!id) continue;
    const url = "https://www.pinterest.com/pin/" + id + "/";
    if (pins.some((pin) => pin.url === url)) continue;
    const title =
      (typeof candidate.title === "string" && candidate.title.trim().slice(0, 160).trim()) ||
      "Pin " + id;
    const pin = { url, title, thumbnail: candidate.thumbnail };
    pins.push(isPin([pin]) ? pin : { url, title });
    if (pins.length === 6) break;
  }
  return pins;
}
