interface CurvePoint {
  index: number;
  label: string;
  primary: number;
  secondary?: number;
}

interface EquityChartProps {
  points: CurvePoint[];
  primaryLabel: string;
  secondaryLabel?: string;
}

export function EquityChart({
  points,
  primaryLabel,
  secondaryLabel,
}: EquityChartProps) {
  if (points.length < 2) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
        Legalább 1 lezárt ügylet szükséges a görbe megjelenítéséhez.
      </div>
    );
  }

  const width = 640;
  const height = 190;
  const padLeft = 44;
  const padRight = 16;
  const padTop = 16;
  const padBottom = 26;

  const allValues = points.flatMap((p) =>
    p.secondary !== undefined ? [p.primary, p.secondary, 0] : [p.primary, 0]
  );
  const rawMin = Math.min(...allValues);
  const rawMax = Math.max(...allValues);
  const span = Math.max(rawMax - rawMin, 4);
  const minVal = rawMin - span * 0.1;
  const maxVal = rawMax + span * 0.1;

  const innerW = width - padLeft - padRight;
  const innerH = height - padTop - padBottom;

  const toX = (idx: number) =>
    padLeft + (idx / Math.max(points.length - 1, 1)) * innerW;
  const toY = (val: number) =>
    padTop + ((maxVal - val) / Math.max(maxVal - minVal, 1)) * innerH;

  const primaryPath = points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(p.primary).toFixed(1)}`)
    .join(" ");

  const secondaryPath =
    secondaryLabel !== undefined
      ? points
          .map(
            (p, i) =>
              `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(p.secondary ?? 0).toFixed(1)}`
          )
          .join(" ")
      : null;

  const zeroY = toY(0);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400">
        <span className="flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-blue-600 inline-block" />
          <span>{primaryLabel}</span>
        </span>
        {secondaryLabel && (
          <span className="flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-violet-600 inline-block" />
            <span>{secondaryLabel}</span>
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-44 overflow-visible"
        role="img"
        aria-label="XAUUSD kumulatív eredmény görbe"
      >
        {/* Zero baseline */}
        <line
          x1={padLeft}
          y1={zeroY}
          x2={width - padRight}
          y2={zeroY}
          stroke="currentColor"
          className="text-slate-300 dark:text-slate-700"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <text
          x={padLeft - 6}
          y={zeroY + 4}
          textAnchor="end"
          className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
        >
          0%
        </text>
        <text
          x={padLeft - 6}
          y={padTop + 6}
          textAnchor="end"
          className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
        >
          {maxVal > 0 ? `+${maxVal.toFixed(0)}%` : `${maxVal.toFixed(0)}%`}
        </text>
        <text
          x={padLeft - 6}
          y={height - padBottom}
          textAnchor="end"
          className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
        >
          {minVal.toFixed(0)}%
        </text>

        {/* Primary series */}
        <path
          d={primaryPath}
          fill="none"
          stroke="#2563EB"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Secondary comparison series */}
        {secondaryPath && (
          <path
            d={secondaryPath}
            fill="none"
            stroke="#7C3AED"
            strokeWidth="2.5"
            strokeDasharray="6 3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {/* Dots */}
        {points.map((p, i) => (
          <g key={p.index}>
            <circle
              cx={toX(i)}
              cy={toY(p.primary)}
              r="3.2"
              className="fill-blue-600 stroke-white dark:stroke-slate-900"
              strokeWidth="1.5"
            />
            {p.secondary !== undefined && secondaryPath && (
              <circle
                cx={toX(i)}
                cy={toY(p.secondary)}
                r="3.2"
                className="fill-violet-600 stroke-white dark:stroke-slate-900"
                strokeWidth="1.5"
              />
            )}
          </g>
        ))}

        {/* X labels (first, middle, last) */}
        {[0, Math.floor((points.length - 1) / 2), points.length - 1]
          .filter((v, idx, arr) => arr.indexOf(v) === idx)
          .map((idx) => (
            <text
              key={idx}
              x={toX(idx)}
              y={height - 6}
              textAnchor={idx === 0 ? "start" : idx === points.length - 1 ? "end" : "middle"}
              className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
            >
              {points[idx].label}
            </text>
          ))}
      </svg>
    </div>
  );
}
