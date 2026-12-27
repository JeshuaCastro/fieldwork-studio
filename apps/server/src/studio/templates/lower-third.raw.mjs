// Text over footage. Everything outside the shapes stays transparent, so the background shows through.
const escape = (value) =>
  String(value).replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

export function render({ width, height, seconds, fields }) {
  const unit = Math.min(width, height);
  const size = Math.round(unit * 0.055);
  const margin = Math.round(unit * 0.07);
  const enter = ease(seconds / 0.5);
  const y = height - Math.round(height * (fields.position === "Higher" ? 0.24 : 0.12));
  const shift = (1 - enter) * size;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="DM Sans">
    <defs><linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.6"/></linearGradient></defs>
    <rect y="${y - size * 3}" width="100%" height="${height - y + size * 3}" fill="url(#shade)" fill-opacity="${enter}"/>
    <text x="${margin}" y="${y + shift}" font-size="${size}" font-weight="700" fill="${escape(fields.color)}" fill-opacity="${enter}">${escape(fields.line)}</text>
    <text x="${margin}" y="${y + size * 1.05 + shift}" font-size="${Math.round(size * 0.62)}" fill="${escape(fields.color)}" fill-opacity="${enter * 0.85}">${escape(fields.detail)}</text>
  </svg>`;
}
