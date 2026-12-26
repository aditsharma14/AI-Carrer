// A bar or a line chart in plain SVG, for the two small charts of the analytics page (ADR 0048: the charting library was 105 kB of the
// bundle for them). It scales with its card (viewBox), shows the value of a point on hover (the SVG <title>), and gives a screen reader the
// same numbers as a table. No animation, no legend: a series, an x label per point, a y axis with four steps.
const W = 520;
const H = 260;
const PAD = { top: 12, right: 12, bottom: 28, left: 40 };

/** Rounds the top of the axis up to 1, 2, 5 or 10 times a power of ten. @param {number} max */
function niceMax(max) {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 5, 10].find((m) => m * power >= max) ?? 10;
  return step * power;
}

/**
 * @param {{ data: any[]; xKey: string; yKey: string; kind: 'bar' | 'line'; color: string; label: string }} props
 */
export function SimpleChart(/** @type {any} */ { data, xKey, yKey, kind, color, label }) {
  /** @type {Array<Record<string, any>>} */
  const rows = data ?? [];
  const top = niceMax(Math.max(0, ...rows.map((r) => Number(r[yKey]) || 0)));
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const x = (/** @type {number} */ i) => PAD.left + (innerW * (i + 0.5)) / Math.max(rows.length, 1);
  const y = (/** @type {number} */ v) => PAD.top + innerH - (innerH * v) / top;
  const barW = Math.min(48, (innerW / Math.max(rows.length, 1)) * 0.6);
  const ticks = [0, 1, 2, 3, 4].map((i) => (top * i) / 4);
  return (
    <div className="relative h-full w-full min-w-0 overflow-hidden">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={label}
        className="block h-full w-full max-w-full"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
            <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end" fontSize="12" fill="#64748b">
              {Number.isInteger(t) ? t : t.toFixed(1)}
            </text>
          </g>
        ))}
        {kind === 'bar' &&
          rows.map((r, i) => (
            <rect
              key={i}
              x={x(i) - barW / 2}
              y={y(Number(r[yKey]) || 0)}
              width={barW}
              height={innerH - (y(Number(r[yKey]) || 0) - PAD.top)}
              rx="6"
              fill={color}
            >
              <title>{`${r[xKey]}: ${r[yKey]}`}</title>
            </rect>
          ))}
        {kind === 'line' && rows.length > 0 && (
          <>
            <polyline
              fill="none"
              stroke={color}
              strokeWidth="2"
              strokeLinejoin="round"
              points={rows.map((r, i) => `${x(i)},${y(Number(r[yKey]) || 0)}`).join(' ')}
            />
            {rows.map((r, i) => (
              <circle
                key={i}
                cx={x(i)}
                cy={y(Number(r[yKey]) || 0)}
                r="6"
                fill={color}
                fillOpacity="0"
              >
                <title>{`${r[xKey]}: ${r[yKey]}`}</title>
              </circle>
            ))}
          </>
        )}
        {rows.map((r, i) => (
          <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="12" fill="#64748b">
            {r[xKey]}
          </text>
        ))}
      </svg>
      <table className="sr-only">
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">{xKey}</th>
            <th scope="col">{yKey}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td>{r[xKey]}</td>
              <td>{r[yKey]}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
