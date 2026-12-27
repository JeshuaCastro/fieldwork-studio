/** Detection may use a truncated sample. Only reject broken quoting on a complete report. */
export const parseCsv = (
  text: string,
  separator = ",",
  strictQuotes = false,
  limits?: { columns: number; rows: number; cells: number },
): ReadonlyArray<ReadonlyArray<string>> => {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const rows: Array<Array<string>> = [];
  let row: Array<string> = [];
  let cell = "";
  let count = 0;
  let quoted = false;
  let closed = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (char === '"' && cell === "" && !closed) quoted = true;
    else if (char === separator) {
      if (limits && (row.length + 1 >= limits.columns || ++count > limits.cells)) return [];
      row.push(cell);
      cell = "";
      closed = false;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell);
      if (limits && (rows.length >= limits.rows || ++count > limits.cells)) return [];
      rows.push(row);
      row = [];
      cell = "";
      closed = false;
    } else if (strictQuotes && (char === '"' || (closed && char?.trim()))) return [];
    else cell += char;
  }
  if (strictQuotes && quoted) return [];
  if (cell !== "" || row.length > 0) {
    if (limits && (rows.length >= limits.rows || ++count > limits.cells)) return [];
    rows.push([...row, cell]);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
};
