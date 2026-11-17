import { useState } from "react";

const W = 440;
const H = 120;
const PAD = { top: 10, right: 8, bottom: 20, left: 30 };
const INNER_W = W - PAD.left - PAD.right;
const INNER_H = H - PAD.top - PAD.bottom;

const shortDate = (date) => `${date.getMonth() + 1}/${date.getDate()}`;

/**
 * Small single-series weekly chart (line or bars) with a hover tooltip.
 * One measure per chart — accuracy and errors-per-game have different
 * units, so they get separate charts rather than a dual axis.
 * @param {{
 *   title: string,
 *   weeks: { start: Date, end: Date, games: number }[],
 *   values: (number|null)[],
 *   kind?: 'line'|'bar',
 *   domain: [number, number],
 *   format: (v: number) => string,
 *   hint?: string,
 * }} props
 */
export default function TrendChart({
  title,
  weeks,
  values,
  kind = "line",
  domain,
  format,
  hint,
}) {
  const [hover, setHover] = useState(null);
  const [min, max] = domain;
  const step = INNER_W / weeks.length;
  const x = (index) => PAD.left + step * (index + 0.5);
  const y = (v) => PAD.top + INNER_H * (1 - (v - min) / (max - min || 1));
  const ticks = [min, (min + max) / 2, max];

  // Break the line where a week has no games instead of drawing through 0.
  const segments = [];
  values.forEach((v, index) => {
    if (v === null) return;
    const point = `${x(index)},${y(v)}`;
    if (index > 0 && values[index - 1] !== null && segments.length) {
      segments.at(-1).push(point);
    } else segments.push([point]);
  });

  const latest = [...values].reverse().find((v) => v !== null);
  const hovered = hover === null ? null : weeks[hover];

  return (
    <figure className="space-y-1">
      <figcaption className="flex items-baseline justify-between">
        <span className="text-xs font-semibold text-foreground">{title}</span>
        <span className="text-[11px] text-muted-foreground">
          {hovered
            ? `${shortDate(hovered.start)}–${shortDate(hovered.end)} · ${hovered.games} 局 · ${values[hover] === null ? "沒有棋局" : format(values[hover])}`
            : hint || (latest === undefined ? "" : `最近：${format(latest)}`)}
        </span>
      </figcaption>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto overflow-visible"
        role="img"
        aria-label={`${title}：${values.map((v, index) => `${shortDate(weeks[index].start)} ${v === null ? "無" : format(v)}`).join("，")}`}
        onMouseLeave={() => setHover(null)}
      >
        {/* Recessive grid + y labels */}
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              className="stroke-border"
              strokeWidth="1"
            />
            <text
              x={PAD.left - 6}
              y={y(t)}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-muted-foreground text-[9px]"
            >
              {format(t)}
            </text>
          </g>
        ))}

        {/* Week labels (every other one to avoid crowding) */}
        {weeks.map((w, index) =>
          index % 2 === weeks.length % 2 || index === weeks.length - 1 ? (
            <text
              key={w.start.getTime()}
              x={x(index)}
              y={H - 4}
              textAnchor="middle"
              className="fill-muted-foreground text-[9px]"
            >
              {index === weeks.length - 1 ? "本週" : shortDate(w.start)}
            </text>
          ) : null,
        )}

        {/* Hover column highlight */}
        {hover !== null && (
          <rect
            x={x(hover) - step / 2}
            y={PAD.top}
            width={step}
            height={INNER_H}
            className="fill-foreground/5"
          />
        )}

        {kind === "bar"
          ? values.map((v, index) =>
              v === null ? null : (
                <rect
                  key={index}
                  x={x(index) - Math.min(step * 0.3, 10)}
                  y={y(v)}
                  width={Math.min(step * 0.6, 20)}
                  height={Math.max(PAD.top + INNER_H - y(v), 1)}
                  rx="3"
                  className="fill-primary"
                />
              ),
            )
          : segments.map((points, s) => (
              <polyline
                key={s}
                points={points.join(" ")}
                fill="none"
                className="stroke-primary"
                strokeWidth="2"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
        {kind === "line" &&
          values.map((v, index) =>
            v === null ? null : (
              <circle
                key={index}
                cx={x(index)}
                cy={y(v)}
                r={hover === index ? 5 : 4}
                className="fill-primary stroke-card"
                strokeWidth="2"
              />
            ),
          )}

        {/* Hit targets: whole week column, wider than the mark */}
        {weeks.map((w, index) => (
          <rect
            key={`hit-${w.start.getTime()}`}
            x={x(index) - step / 2}
            y={0}
            width={step}
            height={H}
            fill="transparent"
            onMouseEnter={() => setHover(index)}
          />
        ))}
      </svg>
    </figure>
  );
}
