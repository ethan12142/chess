/**
 * Clock data from imported PGNs: the TimeControl header and the per-move
 * [%clk] comments Chess.com and Lichess write. Pure functions.
 */

/**
 * "180+2" → { base: 180, increment: 2 } (seconds), or null.
 * @param {string|undefined} timeControl PGN TimeControl header
 */
export const parseTimeControl = (timeControl) => {
  const match = /^(\d+)(?:\+(\d+))?$/.exec(timeControl || "");
  return match
    ? { base: Number(match[1]), increment: Number(match[2] || 0) }
    : null;
};

/**
 * Human label in the usual "minutes+increment" form: "180+2" → "3+2",
 * "900+10" → "15+10", "45+0" → "¾+0". Null when the header is missing.
 * @param {string|undefined} timeControl
 */
export const timeControlLabel = (timeControl) => {
  const control = parseTimeControl(timeControl);
  if (!control) return null;
  const minutes = control.base / 60;
  const shown = Number.isInteger(minutes)
    ? String(minutes)
    : String(Math.round(minutes * 10) / 10);
  return `${shown}+${control.increment}`;
};

/**
 * Remaining seconds after every ply, from a PGN's [%clk] comments. Null unless
 * every ply has one, so positions can't silently pair with the wrong clock.
 * @param {string} pgn
 * @param {number} plyCount
 */
export const parseClocks = (pgn, plyCount) => {
  const clocks = [
    ...(pgn || "").matchAll(/\[%clk (\d+):(\d{2}):(\d{2}(?:\.\d+)?)\]/g),
  ].map(([, h, m, s]) => Number(h) * 3600 + Number(m) * 60 + Number(s));
  return clocks.length === plyCount && plyCount > 0 ? clocks : null;
};

/**
 * The mover's clock when ply `ply` began (before thinking about it): their
 * clock after their previous move, or the base time on their first move.
 * @param {number[]} clocks parseClocks output
 * @param {number} ply
 * @param {{ base: number }} control
 */
export const clockBeforePly = (clocks, ply, { base }) =>
  ply >= 2 ? clocks[ply - 2] : base;

/**
 * Low on time: under 10% of the base time, or under 30 seconds (below
 * which everyone is moving on instinct), whichever is larger.
 * 3+2 → 30 s, 15+10 → 90 s.
 * @param {number} secondsLeft
 * @param {{ base: number }} control
 */
export const isTimePressure = (secondsLeft, { base }) =>
  secondsLeft < Math.max(30, base * 0.1);

/**
 * For every ply of an archived game, whether its mover was in time trouble —
 * or null when the game has no complete clock data.
 * @param {object} game archived game record
 * @returns {boolean[]|null}
 */
export const timePressureByPly = (game) => {
  const control = parseTimeControl(game.headers?.TimeControl);
  const plyCount = game.analysis?.moveSummary?.length ?? 0;
  const clocks = control ? parseClocks(game.pgn, plyCount) : null;
  if (!clocks) return null;
  return clocks.map((_, ply) =>
    isTimePressure(clockBeforePly(clocks, ply, control), control),
  );
};
