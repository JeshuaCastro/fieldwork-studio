// Returns one SVG picture per frame. Copy this folder to start a new template.
const escape = (value) =>
  String(value).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

function wrap(text, limit) {
  const lines = [""];
  for (const word of String(text).split(/\s+/)) {
    const line = lines[lines.length - 1];
    if (line && (line + " " + word).length > limit) lines.push(word);
    else lines[lines.length - 1] = line ? line + " " + word : word;
  }
  return lines;
}

export function render({ width, height, seconds, fields }) {
  const size = Math.round(Math.min(width, height) * 0.09);
  const lines = wrap(fields.headline, Math.max(8, Math.floor((width * 0.84) / (size * 0.56))));
  const top = height / 2 - ((lines.length - 1) * size * 1.1) / 2;
  const enter = ease(seconds / 0.6);
  const text = lines
    .map(
      (line, i) =>
        `<text x="${width / 2}" y="${top + i * size * 1.1 + (1 - enter) * size * 0.4}" font-size="${size}" font-weight="700" text-anchor="middle" fill="${escape(fields.color)}" fill-opacity="${enter}">${escape(line)}</text>`,
    )
    .join("");
  const small = Math.round(size * 0.42);
  const later = ease((seconds - 0.25) / 0.6);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="DM Sans">
    <rect width="100%" height="100%" fill="${escape(fields.background)}" fill-opacity="${Number(fields.dim) / 100}"/>
    ${text}
    <text x="${width / 2}" y="${top + lines.length * size * 1.1 + small * 0.6}" font-size="${small}" text-anchor="middle" fill="${escape(fields.color)}" fill-opacity="${later * 0.85}">${escape(fields.detail)}</text>
  </svg>`;
}
