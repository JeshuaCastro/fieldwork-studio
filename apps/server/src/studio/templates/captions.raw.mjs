// The words on screen while someone talks. Change this and every new video uses the new look.
const escape = (value) =>
  String(value).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );

function wrap(text, limit) {
  const lines = [""];
  for (const word of String(text).trim().split(/\s+/)) {
    const line = lines[lines.length - 1];
    if (line && (line + " " + word).length > limit) lines.push(word);
    else lines[lines.length - 1] = line ? line + " " + word : word;
  }
  return lines;
}

export function render({ width, height, fields }) {
  const size = Math.round(Math.min(width, height) * 0.064);
  const lines = wrap(fields.text, Math.max(8, Math.floor((width * 0.78) / (size * 0.56))));
  const middle = height * (fields.position === "Middle" ? 0.5 : 0.77);
  const top = middle - ((lines.length - 1) * size * 1.2) / 2 + size * 0.35;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="DM Sans" font-weight="700" font-size="${size}" text-anchor="middle" fill="${escape(fields.color)}" stroke="${escape(fields.outline)}" stroke-width="${size * 0.2}" stroke-linejoin="round" paint-order="stroke">
    ${lines.map((line, i) => `<text x="${width / 2}" y="${top + i * size * 1.2}">${escape(line)}</text>`).join("")}
  </svg>`;
}
