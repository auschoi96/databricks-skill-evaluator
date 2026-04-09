import React from 'react';
import { motion } from 'framer-motion';
import { Clock, Hash, Wrench, Star, Loader2 } from 'lucide-react';
import type { WorkflowComparisonMetrics } from '@shared/types';

interface MetricsCardsProps {
  metrics: WorkflowComparisonMetrics;
  labels?: { sideA: string; sideB: string };
}

function formatMs(ms: number | null): string {
  if (ms === null) return '--';
  const s = ms / 1000;
  return s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s.toFixed(1)}s`;
}

function formatTokens(n: number | null): string {
  if (n === null) return '--';
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function formatDelta(delta: number | null, pct: number | null): string {
  if (delta === null || pct === null) return '--';
  const sign = delta < 0 ? '' : '+';
  return `${sign}${delta < 0 ? Math.abs(delta) : delta} (${sign}${pct.toFixed(1)}%)`;
}

function deltaColor(delta: number | null, lowerIsBetter: boolean): string {
  if (delta === null) return 'var(--text-muted)';
  const improved = lowerIsBetter ? delta < 0 : delta > 0;
  return improved ? 'var(--eval-winner, #22c55e)' : 'var(--error)';
}

interface CardData {
  icon: React.ReactNode;
  title: string;
  valueA: string;
  valueB: string;
  delta: string;
  deltaColor: string;
  winner: 'a' | 'b' | 'tie' | null;
}

const MetricsCards: React.FC<MetricsCardsProps> = ({ metrics, labels }) => {
  const sideA = labels?.sideA ?? 'Skill A';
  const sideB = labels?.sideB ?? 'Skill B';

  const cards: CardData[] = [
    {
      icon: <Clock size={14} strokeWidth={1.5} />,
      title: 'Time',
      valueA: formatMs(metrics.timeAMs),
      valueB: formatMs(metrics.timeBMs),
      delta: formatDelta(metrics.timeDeltaMs, metrics.timeDeltaPct),
      deltaColor: deltaColor(metrics.timeDeltaPct, true),
      winner: metrics.timeDeltaMs !== null
        ? metrics.timeDeltaMs < 0 ? 'a' : metrics.timeDeltaMs > 0 ? 'b' : 'tie'
        : null,
    },
    {
      icon: <Hash size={14} strokeWidth={1.5} />,
      title: 'Tokens',
      valueA: formatTokens(metrics.tokensA),
      valueB: formatTokens(metrics.tokensB),
      delta: formatDelta(metrics.tokenDelta, metrics.tokenDeltaPct),
      deltaColor: deltaColor(metrics.tokenDeltaPct, true),
      winner: metrics.tokenDelta !== null
        ? metrics.tokenDelta < 0 ? 'a' : metrics.tokenDelta > 0 ? 'b' : 'tie'
        : null,
    },
  ];

  return (
    <motion.div
      style={styles.grid}
      initial="hidden"
      animate="visible"
      variants={{ hidden: {}, visible: { transition: { staggerChildren: 0.1 } } }}
    >
      {cards.map((card, i) => (
        <motion.div key={i} style={styles.card} variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0 } }}>
          <div style={styles.cardHeader}>
            <span style={styles.cardIcon}>{card.icon}</span>
            <span style={styles.cardTitle}>{card.title}</span>
          </div>
          <div style={styles.cardBody}>
            <div style={styles.cardRow}>
              <span style={styles.cardLabel}>{sideA}:</span>
              <span style={styles.cardValue}>{card.valueA}</span>
            </div>
            <div style={styles.cardRow}>
              <span style={styles.cardLabel}>{sideB}:</span>
              <span style={styles.cardValue}>{card.valueB}</span>
            </div>
            {card.delta && (
              <div style={styles.cardRow}>
                <span style={styles.cardLabel}>Delta:</span>
                <span style={{ ...styles.cardDelta, color: card.deltaColor }}>{card.delta}</span>
              </div>
            )}
          </div>
          {card.winner && (
            <div style={{ ...styles.cardWinner, color: card.winner === 'a' ? 'var(--eval-winner, #22c55e)' : card.winner === 'b' ? 'var(--accent)' : 'var(--text-muted)' }}>
              {card.winner === 'a' ? `${sideA} wins` : card.winner === 'b' ? `${sideB} wins` : 'Tie'}
            </div>
          )}
        </motion.div>
      ))}

      {/* Tools Card */}
      <motion.div
        style={{ ...styles.card, gridColumn: '1 / -1' }}
        variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0 } }}
      >
        <div style={styles.cardHeader}>
          <Wrench size={14} strokeWidth={1.5} style={{ color: 'var(--text-muted)' }} />
          <span style={styles.cardTitle}>Tool Usage</span>
          {metrics.toolsA !== null && metrics.toolsB !== null && (
            <span style={{
              marginLeft: 'auto', fontSize: 11, fontWeight: 600,
              fontFamily: '"Geist Mono", "SF Mono", monospace',
              color: (metrics.toolsA ?? 0) <= (metrics.toolsB ?? 0) ? 'var(--eval-winner, #22c55e)' : 'var(--error)',
            }}>
              {metrics.toolsA} vs {metrics.toolsB} calls
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 16, padding: '4px 0' }}>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: 6 }}>
              {sideA} — {metrics.toolsA ?? 0} calls
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {metrics.toolsUniqueA.length > 0 ? metrics.toolsUniqueA.map((tool) => {
                const isOverlap = metrics.toolsOverlap.includes(tool);
                return (
                  <span key={tool} style={{
                    display: 'inline-flex', padding: '2px 8px', fontSize: 11, fontWeight: 500,
                    fontFamily: '"Geist Mono", "SF Mono", monospace', borderRadius: 4,
                    color: isOverlap ? 'var(--text-secondary)' : 'var(--eval-winner, #22c55e)',
                    background: isOverlap ? 'var(--bg-l3)' : 'color-mix(in srgb, var(--eval-winner, #22c55e) 10%, transparent)',
                    border: isOverlap ? 'none' : '1px solid color-mix(in srgb, var(--eval-winner, #22c55e) 20%, transparent)',
                  }}>{tool}</span>
                );
              }) : <span style={{ fontSize: 11, color: 'var(--text-muted)', fontStyle: 'italic' }}>No tools used</span>}
            </div>
          </div>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: 6 }}>
              {sideB} — {metrics.toolsB ?? 0} calls
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {metrics.toolsUniqueB.length > 0 ? metrics.toolsUniqueB.map((tool) => {
                const isOverlap = metrics.toolsOverlap.includes(tool);
                return (
                  <span key={tool} style={{
                    display: 'inline-flex', padding: '2px 8px', fontSize: 11, fontWeight: 500,
                    fontFamily: '"Geist Mono", "SF Mono", monospace', borderRadius: 4,
                    color: isOverlap ? 'var(--text-secondary)' : 'var(--accent)',
                    background: isOverlap ? 'var(--bg-l3)' : 'color-mix(in srgb, var(--accent) 10%, transparent)',
                    border: isOverlap ? 'none' : '1px solid color-mix(in srgb, var(--accent) 20%, transparent)',
                  }}>{tool}</span>
                );
              }) : <span style={{ fontSize: 11, color: 'var(--text-muted)', fontStyle: 'italic' }}>No tools used</span>}
            </div>
          </div>
        </div>
        {metrics.toolsOverlap.length > 0 && (
          <div style={{ fontSize: 10, color: 'var(--text-muted)', paddingTop: 6, borderTop: '1px solid var(--border)', marginTop: 6 }}>
            Shared tools: {metrics.toolsOverlap.join(', ')} · Unique to {sideA}: {metrics.toolsUniqueA.filter(t => !metrics.toolsOverlap.includes(t)).join(', ') || 'none'} · Unique to {sideB}: {metrics.toolsUniqueB.filter(t => !metrics.toolsOverlap.includes(t)).join(', ') || 'none'}
          </div>
        )}
      </motion.div>

      {/* Quality Score Card */}
      <motion.div
        style={{
          ...styles.card, gridColumn: '1 / -1',
          border: metrics.qualityA !== null ? '1px solid var(--accent)' : '1px solid var(--border)',
          background: metrics.qualityA !== null ? 'color-mix(in srgb, var(--accent) 5%, var(--bg-l1))' : 'var(--bg-l1)',
        }}
        variants={{ hidden: { opacity: 0, y: 10 }, visible: { opacity: 1, y: 0 } }}
      >
        <div style={styles.cardHeader}>
          <Star size={14} strokeWidth={1.5} style={{ color: 'var(--accent)' }} />
          <span style={styles.cardTitle}>Quality Score</span>
        </div>

        {metrics.qualityA !== null && metrics.qualityB !== null ? (
          <div style={styles.cardBody}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '4px 0' }}>
              <div style={{ textAlign: 'center', flex: 1 }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: 4 }}>{sideA}</div>
                <div style={{
                  fontSize: 28, fontWeight: 700, fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
                  color: metrics.qualityDelta !== null && metrics.qualityDelta > 0 ? 'var(--eval-winner, #22c55e)' : metrics.qualityDelta !== null && metrics.qualityDelta < 0 ? 'var(--error)' : 'var(--text-primary)',
                }}>{metrics.qualityA}/10</div>
              </div>
              <div style={{ fontSize: 14, color: 'var(--text-muted)' }}>vs</div>
              <div style={{ textAlign: 'center', flex: 1 }}>
                <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' as const, letterSpacing: '0.5px', marginBottom: 4 }}>{sideB}</div>
                <div style={{
                  fontSize: 28, fontWeight: 700, fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
                  color: metrics.qualityDelta !== null && metrics.qualityDelta < 0 ? 'var(--eval-winner, #22c55e)' : metrics.qualityDelta !== null && metrics.qualityDelta > 0 ? 'var(--error)' : 'var(--text-primary)',
                }}>{metrics.qualityB}/10</div>
              </div>
            </div>
            {metrics.qualityDelta !== null && (
              <div style={{
                textAlign: 'center', fontSize: 13, fontWeight: 600, padding: '4px 0 2px',
                color: metrics.qualityDelta > 0 ? 'var(--eval-winner, #22c55e)' : metrics.qualityDelta < 0 ? 'var(--error)' : 'var(--text-muted)',
              }}>
                {metrics.qualityDelta > 0 ? '+' : ''}{metrics.qualityDelta.toFixed(1)} {metrics.qualityDelta > 0 ? `— ${sideA} wins on quality` : metrics.qualityDelta < 0 ? `— ${sideB} wins on quality` : '— Same quality'}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '16px 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 40, height: 40, borderRadius: '50%', background: 'color-mix(in srgb, var(--accent) 10%, transparent)' }}>
              <Loader2 size={20} style={{ animation: 'spin 1s linear infinite', color: 'var(--accent)' }} />
            </div>
            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>Computing quality scores...</div>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  grid: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 },
  card: { display: 'flex', flexDirection: 'column', gap: 8, padding: 12, background: 'var(--bg-l1)', border: '1px solid var(--border)', borderRadius: 6 },
  cardHeader: { display: 'flex', alignItems: 'center', gap: 6 },
  cardIcon: { color: 'var(--text-muted)' },
  cardTitle: { fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' },
  cardBody: { display: 'flex', flexDirection: 'column', gap: 3 },
  cardRow: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 11 },
  cardLabel: { color: 'var(--text-muted)', minWidth: 50 },
  cardValue: { color: 'var(--text-secondary)', fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace' },
  cardDelta: { fontWeight: 600, fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace' },
  cardWinner: { fontSize: 10, fontWeight: 600, textTransform: 'uppercase' as const, letterSpacing: '0.5px', paddingTop: 4, borderTop: '1px solid var(--border)' },
};

export default MetricsCards;
