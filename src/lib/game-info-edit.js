/**
 * Editing an archived game's PGN headers (players, date, time control,
 * result) after import — mainly for pasted PGNs, which often carry
 * placeholder names ("?", "Player 1") and no TimeControl at all. The
 * headers object drives the archive/statistics, and the stored PGN text is
 * rewritten to match so exports and re-imports agree. Pure functions.
 */

export const EDITABLE_HEADERS = ["White", "Black", "Date", "TimeControl", "Result"];

export const RESULT_OPTIONS = [
  { value: "1-0", label: "白勝 1-0" },
  { value: "0-1", label: "黑勝 0-1" },
  { value: "1/2-1/2", label: "和棋 ½-½" },
  { value: "*", label: "未知 *" },
];

const escapeValue = (value) =>
  String(value).replaceAll("\\", "\\\\").replaceAll('"', '\\"');

/**
 * Set (or, with an empty value, remove) one tag pair in PGN text. New tags
 * go after the last existing tag, or at the top when there are none.
 * @param {string} pgn
 * @param {string} key
 * @param {string|null} value
 */
export const setPgnHeader = (pgn, key, value) => {
  const text = pgn || "";
  const pattern = new RegExp(`^\\[${key}\\s+"(?:[^"\\\\]|\\\\.)*"\\][ \\t]*$`, "m");
  const empty = value === null || value === undefined || value === "";
  const line = empty ? null : `[${key} "${escapeValue(value)}"]`;

  if (pattern.test(text)) {
    return empty
      ? text.replace(new RegExp(`${pattern.source}\\n?`, "m"), "")
      : text.replace(pattern, () => line);
  }
  if (empty) return text;

  const tags = [...text.matchAll(/^\[[A-Za-z0-9_]+\s+".*"\][ \t]*$/gm)];
  if (tags.length === 0) return `${line}\n\n${text}`;
  const last = tags.at(-1);
  const end = last.index + last[0].length;
  return `${text.slice(0, end)}\n${line}${text.slice(end)}`;
};

/**
 * What a person types — minutes+increment seconds, as in "15+10", "3+2",
 * "90+30" or "1.5+1" — → the PGN TimeControl value in seconds ("900+10").
 * Empty input → "" (unknown); anything unparseable → null.
 * @param {string} input
 */
export const normalizeTimeControlInput = (input) => {
  const trimmed = (input || "").replaceAll(/\s/g, "");
  if (!trimmed) return "";
  const match = /^(\d+(?:\.\d+)?)(?:\+(\d+))?$/.exec(trimmed);
  if (!match) return null;
  const base = Math.round(Number(match[1]) * 60);
  if (base <= 0) return null;
  return `${base}+${Number(match[2] || 0)}`;
};

/** "2026-11-02" (date input) ↔ "2026.11.02" (PGN). */
export const pgnDateToInput = (date) =>
  /^\d{4}\.\d{2}\.\d{2}$/.test(date || "") ? date.replaceAll(".", "-") : "";
export const inputDateToPgn = (date) =>
  /^\d{4}-\d{2}-\d{2}$/.test(date || "") ? date.replaceAll("-", ".") : "";

/**
 * A copy of an archived record with header edits applied to both its
 * headers object and its PGN text. Empty values remove the header. Date
 * edits also overwrite UTCDate when present, since the archive prefers it.
 * @param {object} record archived game record
 * @param {Record<string, string>} edits header → new value
 */
export const applyHeaderEdits = (record, edits) => {
  const changes = { ...edits };
  if ("Date" in changes && record.headers?.UTCDate) {
    changes.UTCDate = changes.Date;
  }

  const headers = { ...record.headers };
  let pgn = record.pgn || "";
  for (const [key, raw] of Object.entries(changes)) {
    const value = (raw ?? "").trim();
    if (value) headers[key] = value;
    else delete headers[key];
    pgn = setPgnHeader(pgn, key, value);
  }

  return {
    ...record,
    headers,
    pgn,
    name: `${headers.White || "White"} vs ${headers.Black || "Black"}`,
  };
};
