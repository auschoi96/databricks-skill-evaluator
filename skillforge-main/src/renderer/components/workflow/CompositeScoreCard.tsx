import React from 'react';
import type { CompositeScore } from '@shared/types';

interface CompositeScoreCardProps {
  score: CompositeScore;
  size?: 'small' | 'large';
}

const DIMENSION_LABELS: Record<string, string> = {
  assetCompleteness: 'Assets',
  deploymentSuccess: 'Deploy',
  runtimeCorrectness: 'Runtime',
  codeQuality: 'Quality',
  promptAdherence: 'Adherence',
  efficiency: 'Efficiency',
};

const DIMENSION_KEYS = [
  'assetCompleteness',
  'deploymentSuccess',
  'runtimeCorrectness',
  'codeQuality',
  'promptAdherence',
  'efficiency',
] as const;

const GRID_LEVELS = [2, 4, 6, 8, 10];

function polarToCartesian(cx: number, cy: number, radius: number, angle: number): { x: number; y: number } {
  return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
}

function hexagonPath(cx: number, cy: number, radius: number, startAngle: number, sides: number): string {
  const step = (Math.PI * 2) / sides;
  const points = Array.from({ length: sides }, (_, i) => {
    const pt = polarToCartesian(cx, cy, radius, startAngle + i * step);
    return `${pt.x},${pt.y}`;
  });
  return `M${points.join('L')}Z`;
}

function scoreColor(val: number): string {
  if (val >= 7) return 'var(--success)';
  if (val >= 4) return 'var(--warning)';
  return 'var(--error)';
}

const CompositeScoreCard: React.FC<CompositeScoreCardProps> = ({ score, size = 'large' }) => {
  const chartSize = size === 'small' ? 180 : 280;
  const cx = chartSize / 2;
  const cy = chartSize / 2;
  const maxRadius = size === 'small' ? 60 : 100;
  const labelOffset = size === 'small' ? 18 : 28;
  const angleStep = (Math.PI * 2) / 6;
  const startAngle = -Math.PI / 2;

  // Build data polygon points
  const dataPoints = DIMENSION_KEYS.map((key, i) => {
    const val = score.dimensions[key] ?? 0;
    const clamped = Math.max(0, Math.min(10, val));
    const r = (clamped / 10) * maxRadius;
    return polarToCartesian(cx, cy, r, startAngle + i * angleStep);
  });
  const dataPath = `M${dataPoints.map((p) => `${p.x},${p.y}`).join('L')}Z`;

  // Axis endpoints
  const axisEnds = DIMENSION_KEYS.map((_, i) =>
    polarToCartesian(cx, cy, maxRadius, startAngle + i * angleStep)
  );

  // Label positions (pushed outward)
  const labelPositions = DIMENSION_KEYS.map((_, i) =>
    polarToCartesian(cx, cy, maxRadius + labelOffset, startAngle + i * angleStep)
  );

  return (
    <div style={styles.card}>
      {/* SVG Radar Chart */}
      <svg
        width={chartSize}
        height={chartSize}
        viewBox={`0 0 ${chartSize} ${chartSize}`}
        style={{ display: 'block', margin: '0 auto' }}
      >
        {/* Grid hexagons */}
        {GRID_LEVELS.map((level) => {
          const r = (level / 10) * maxRadius;
          return (
            <path
              key={level}
              d={hexagonPath(cx, cy, r, startAngle, 6)}
              fill="none"
              stroke="var(--border)"
              strokeWidth={0.5}
              opacity={0.5}
            />
          );
        })}

        {/* Axis lines */}
        {axisEnds.map((end, i) => (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={end.x}
            y2={end.y}
            stroke="var(--border)"
            strokeWidth={0.5}
            opacity={0.4}
          />
        ))}

        {/* Data polygon fill */}
        <path
          d={dataPath}
          fill="var(--accent)"
          fillOpacity={0.2}
          stroke="var(--accent)"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />

        {/* Data points */}
        {dataPoints.map((pt, i) => (
          <circle
            key={i}
            cx={pt.x}
            cy={pt.y}
            r={size === 'small' ? 2.5 : 3.5}
            fill="var(--accent)"
          />
        ))}

        {/* Axis labels */}
        {DIMENSION_KEYS.map((key, i) => {
          const pos = labelPositions[i];
          // Determine text-anchor based on position relative to center
          const dx = pos.x - cx;
          let anchor: 'start' | 'middle' | 'end' = 'middle';
          if (dx > 1) anchor = 'start';
          else if (dx < -1) anchor = 'end';

          return (
            <text
              key={key}
              x={pos.x}
              y={pos.y}
              textAnchor={anchor}
              dominantBaseline="central"
              style={{
                fontSize: size === 'small' ? 8 : 10,
                fontWeight: 500,
                fill: 'var(--text-muted)',
                fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
              }}
            >
              {DIMENSION_LABELS[key]}
            </text>
          );
        })}

        {/* Center overall score */}
        <text
          x={cx}
          y={cy - (size === 'small' ? 4 : 6)}
          textAnchor="middle"
          dominantBaseline="central"
          style={{
            fontSize: size === 'small' ? 20 : 28,
            fontWeight: 700,
            fill: scoreColor(score.overall),
            fontFamily: '"Geist Mono", "SF Mono", monospace',
          }}
        >
          {score.overall.toFixed(1)}
        </text>
        <text
          x={cx}
          y={cy + (size === 'small' ? 10 : 14)}
          textAnchor="middle"
          dominantBaseline="central"
          style={{
            fontSize: size === 'small' ? 7 : 9,
            fontWeight: 500,
            fill: 'var(--text-muted)',
            fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
            textTransform: 'uppercase' as const,
            letterSpacing: '0.5px',
          }}
        >
          overall
        </text>
      </svg>

      {/* Breakdown table (large mode only) */}
      {size === 'large' && (
        <div style={styles.breakdown}>
          {DIMENSION_KEYS.map((key) => {
            const val = score.dimensions[key] ?? 0;
            const color = scoreColor(val);
            return (
              <div key={key} style={styles.breakdownRow}>
                <span style={styles.breakdownLabel}>
                  {DIMENSION_LABELS[key]}
                </span>
                <div style={styles.breakdownBarTrack}>
                  <div
                    style={{
                      width: `${Math.max(0, Math.min(10, val)) * 10}%`,
                      height: '100%',
                      background: color,
                      borderRadius: 3,
                      transition: 'width 300ms ease-out',
                    }}
                  />
                </div>
                <span
                  style={{
                    ...styles.breakdownValue,
                    color,
                  }}
                >
                  {val.toFixed(1)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    alignItems: 'center',
  },
  breakdown: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    width: '100%',
    padding: '0 8px',
  },
  breakdownRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 12,
  },
  breakdownLabel: {
    width: 72,
    flexShrink: 0,
    color: 'var(--text-secondary)',
    fontSize: 11,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
  },
  breakdownBarTrack: {
    flex: 1,
    height: 6,
    background: 'var(--bg-l3)',
    borderRadius: 3,
    overflow: 'hidden',
  },
  breakdownValue: {
    width: 32,
    textAlign: 'right' as const,
    fontSize: 11,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
};

export default CompositeScoreCard;
