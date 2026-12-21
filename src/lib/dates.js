/**
 * A date as YYYY-MM-DD in the browser's own time zone. toISOString() is
 * UTC, which in Taiwan (UTC+8) turns a game played on the 13th — stored as
 * local midnight — into the 12th.
 * @param {Date|number} date
 */
export const localDateKey = (date) => {
  const d = new Date(date);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
