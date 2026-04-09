import React, { useState, useMemo } from 'react';

interface ToolEvent {
  eventType?: string;
  timestamp: number;
  toolName?: string | null;
  toolInput?: string | null;
  toolResult?: string | null;
}

interface TimelineComparisonProps {
  eventsA: ToolEvent[];
  eventsB: ToolEvent[];
  maxDurationMs: number;
  labels?: { sideA: string; sideB: string };
}

interface ToolBar {
  toolName: string;
  startMs: number;
  durationMs: number;
}

const BAR_COLORS = [
  'var(--accent)',
  'var(--success)',
  'var(--warning)',
  '#6366F1',
  '#14B8A6',
  'var(--error)',
];

function pairEvents(events: ToolEvent[]): ToolBar[] {
  // Handle workflow-format events (each event = one complete tool call with toolName + timestamp)
  const hasEventType = events.some((e) => e.eventType);

  if (!hasEventType) {
    // Workflow format: each event is a complete tool call
    const toolCalls = events.filter((e) => e.toolName);
    if (toolCalls.length === 0) return [];
    const runStart = Math.min(...toolCalls.map((e) => e.timestamp));
    return toolCalls.map((e, i) => {
      const next = toolCalls[i + 1];
      const durationMs = next ? next.timestamp - e.timestamp : 2000; // estimate for last call
      return {
        toolName: e.toolName ?? 'unknown',
        startMs: e.timestamp - runStart,
        durationMs: Math.max(durationMs, 100),
      };
    });
  }

  // Legacy eval format: start/end event pairs
  const starts = events.filter((e) => e.eventType === 'tool_use_start');
  const ends = events.filter((e) => e.eventType === 'tool_use_end');
  const allTimestamps = events.map((e) => e.timestamp);
  const runStart = allTimestamps.length > 0 ? Math.min(...allTimestamps) : 0;

  const bars: ToolBar[] = [];
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = ends[i];
    const startMs = start.timestamp - runStart;
    const durationMs = end ? end.timestamp - start.timestamp : 0;
    bars.push({
      toolName: start.toolName ?? 'unknown',
      startMs,
      durationMs: Math.max(durationMs, 1),
    });
  }
  return bars;
}

function buildColorMap(bars1: ToolBar[], bars2: ToolBar[]): Map<string, string> {
  const seen = new Set<string>();
  const allBars = [...bars1, ...bars2];
  for (const bar of allBars) seen.add(bar.toolName);
  const map = new Map<string, string>();
  let idx = 0;
  for (const name of seen) {
    map.set(name, BAR_COLORS[idx % BAR_COLORS.length]);
    idx++;
  }
  return map;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  return s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s.toFixed(1)}s`;
}

const LABEL_WIDTH = 120;
const TRACK_HEIGHT = 28;
const ROW_GAP = 12;
const PADDING = 16;
const DURATION_WIDTH = 70;

const TimelineComparison: React.FC<TimelineComparisonProps> = ({
  eventsA,
  eventsB,
  maxDurationMs,
  labels,
}) => {
  const [tooltip, setTooltip] = useState<{ x: number; y: number; text: string } | null>(null);

  const barsA = useMemo(() => pairEvents(eventsA), [eventsA]);
  const barsB = useMemo(() => pairEvents(eventsB), [eventsB]);

  const colorMap = useMemo(() => buildColorMap(barsA, barsB), [barsA, barsB]);

  const effectiveMax = maxDurationMs > 0 ? maxDurationMs : 1;

  const totalA = barsA.length > 0
    ? Math.max(...barsA.map((b) => b.startMs + b.durationMs))
    : 0;
  const totalB = barsB.length > 0
    ? Math.max(...barsB.map((b) => b.startMs + b.durationMs))
    : 0;

  if (eventsA.length === 0 && eventsB.length === 0) return null;

  const svgHeight = PADDING * 2 + TRACK_HEIGHT * 2 + ROW_GAP;

  const rows: { label: string; bars: ToolBar[]; totalMs: number }[] = [
    { label: labels?.sideA ?? 'Skill A', bars: barsA, totalMs: totalA },
    { label: labels?.sideB ?? 'Skill B', bars: barsB, totalMs: totalB },
  ];

  return (
    <div style={styles.container}>
      <div style={{ position: 'relative' }}>
        <svg
          width="100%"
          height={svgHeight}
          style={{ display: 'block' }}
          onMouseLeave={() => setTooltip(null)}
        >
          {rows.map((row, rowIdx) => {
            const y = PADDING + rowIdx * (TRACK_HEIGHT + ROW_GAP);
            return (
              <g key={rowIdx}>
                <text
                  x={0}
                  y={y + TRACK_HEIGHT / 2}
                  dominantBaseline="central"
                  style={{
                    fontSize: 11, fontWeight: 600, fill: 'var(--text-muted)',
                    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
                  }}
                >
                  {row.label}
                </text>

                <rect
                  x={LABEL_WIDTH}
                  y={y}
                  width={`calc(100% - ${LABEL_WIDTH + DURATION_WIDTH}px)`}
                  height={TRACK_HEIGHT}
                  rx={4}
                  fill="var(--bg-l3)"
                />

                <svg
                  x={LABEL_WIDTH}
                  y={y}
                  width={`calc(100% - ${LABEL_WIDTH + DURATION_WIDTH}px)`}
                  height={TRACK_HEIGHT}
                  viewBox={`0 0 ${effectiveMax} ${TRACK_HEIGHT}`}
                  preserveAspectRatio="none"
                >
                  {row.bars.map((bar, i) => (
                    <rect
                      key={i}
                      x={bar.startMs}
                      y={0}
                      width={bar.durationMs}
                      height={TRACK_HEIGHT}
                      rx={2}
                      fill={colorMap.get(bar.toolName) ?? 'var(--accent)'}
                      opacity={0.8}
                      style={{ cursor: 'pointer' }}
                      onMouseEnter={(e) => {
                        const rect = (e.target as SVGRectElement).getBoundingClientRect();
                        setTooltip({
                          x: rect.left + rect.width / 2,
                          y: rect.top - 8,
                          text: `${bar.toolName} — ${formatDuration(bar.durationMs)}`,
                        });
                      }}
                      onMouseLeave={() => setTooltip(null)}
                    />
                  ))}
                </svg>

                <text
                  x="100%"
                  y={y + TRACK_HEIGHT / 2}
                  dx={-4}
                  dominantBaseline="central"
                  textAnchor="end"
                  style={{
                    fontSize: 11, fontWeight: 500, fill: 'var(--text-primary)',
                    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
                  }}
                >
                  {formatDuration(row.totalMs)}
                </text>
              </g>
            );
          })}
        </svg>

        {tooltip && (
          <div
            style={{
              position: 'fixed', left: tooltip.x, top: tooltip.y,
              transform: 'translate(-50%, -100%)', padding: '4px 8px',
              fontSize: 11, fontWeight: 500,
              fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
              color: 'var(--text-primary)', background: 'var(--bg-l2)',
              border: '1px solid var(--border)', borderRadius: 4,
              pointerEvents: 'none', whiteSpace: 'nowrap', zIndex: 9999,
            }}
          >
            {tooltip.text}
          </div>
        )}
      </div>

      {colorMap.size > 0 && (
        <div style={styles.legend}>
          {Array.from(colorMap.entries()).map(([name, color]) => (
            <div key={name} style={styles.legendItem}>
              <div style={{ ...styles.legendSwatch, background: color }} />
              <span style={styles.legendLabel}>{name}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    background: 'var(--bg-l1)', border: '1px solid var(--border)', borderRadius: 6,
    padding: 16, display: 'flex', flexDirection: 'column', gap: 12,
  },
  legend: { display: 'flex', flexWrap: 'wrap', gap: 10, paddingTop: 4 },
  legendItem: { display: 'flex', alignItems: 'center', gap: 4 },
  legendSwatch: { width: 10, height: 10, borderRadius: 2, opacity: 0.8 },
  legendLabel: {
    fontSize: 10, color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
  },
};

export default TimelineComparison;
