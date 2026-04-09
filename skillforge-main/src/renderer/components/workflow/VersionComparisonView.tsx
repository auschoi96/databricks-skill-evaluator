import React from 'react';
import { motion } from 'framer-motion';
import { TrendingUp, TrendingDown, Minus, AlertTriangle, CheckCircle } from 'lucide-react';
import type { VersionComparisonResult } from '../../../shared/types';

interface Props {
  comparison: VersionComparisonResult;
}

const LEVEL_LABELS: Record<string, string> = {
  unit: 'L1 Unit',
  integration: 'L2 Integration',
  static: 'L3 Static',
  thinking: 'L4 Thinking',
  output: 'L5 Output',
};

function deltaColor(delta: number): string {
  if (delta > 0.05) return 'var(--success)';
  if (delta < -0.05) return 'var(--error)';
  return 'var(--text-muted)';
}

function formatDelta(delta: number): string {
  const sign = delta > 0 ? '+' : '';
  return `${sign}${(delta * 100).toFixed(1)}%`;
}

export default function VersionComparisonView({ comparison }: Props) {
  const ClassIcon = comparison.classification === 'IMPROVED' ? TrendingUp
    : comparison.classification === 'REGRESSED' ? TrendingDown
    : Minus;

  const classColor = comparison.classification === 'IMPROVED' ? 'var(--success)'
    : comparison.classification === 'REGRESSED' ? 'var(--error)'
    : 'var(--warning)';

  return (
    <div style={styles.container}>
      {/* Classification Badge */}
      <motion.div
        style={{ ...styles.classificationBadge, background: `color-mix(in srgb, ${classColor} 12%, transparent)`, borderColor: classColor }}
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
      >
        <ClassIcon size={18} style={{ color: classColor }} />
        <span style={{ fontSize: 18, fontWeight: 700, color: classColor }}>{comparison.classification}</span>
        <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          vs "{comparison.baseline_version_label}"
        </span>
      </motion.div>

      {/* Composite Delta */}
      <div style={styles.compositeRow}>
        <div style={styles.scoreBox}>
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Baseline</span>
          <span style={{ fontSize: 24, fontWeight: 600, fontFamily: '"Geist Mono", monospace' }}>
            {(comparison.baseline_composite * 100).toFixed(0)}%
          </span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
          <span style={{ fontSize: 20, color: deltaColor(comparison.composite_delta) }}>→</span>
          <span style={{
            fontSize: 12, fontWeight: 700, fontFamily: '"Geist Mono", monospace',
            color: deltaColor(comparison.composite_delta),
          }}>
            {formatDelta(comparison.composite_delta)}
          </span>
        </div>
        <div style={styles.scoreBox}>
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Current</span>
          <span style={{ fontSize: 24, fontWeight: 600, fontFamily: '"Geist Mono", monospace' }}>
            {(comparison.current_composite * 100).toFixed(0)}%
          </span>
        </div>
      </div>

      {/* Per-Level Deltas */}
      {Object.keys(comparison.per_level_deltas).length > 0 && (
        <div style={styles.section}>
          <div style={styles.sectionTitle}>Per-Level Deltas</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {Object.entries(comparison.per_level_deltas).map(([level, delta]) => (
              <div key={level} style={styles.deltaRow}>
                <span style={{ fontSize: 11, width: 100 }}>{LEVEL_LABELS[level] || level}</span>
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <div style={styles.deltaBarTrack}>
                    <div style={{
                      ...styles.deltaBarFill,
                      width: `${Math.min(Math.abs(delta) * 500, 100)}%`,
                      marginLeft: delta < 0 ? 'auto' : 0,
                      marginRight: delta >= 0 ? 'auto' : 0,
                      background: deltaColor(delta),
                    }} />
                  </div>
                  <span style={{
                    fontSize: 11, fontFamily: '"Geist Mono", monospace',
                    fontWeight: 600, color: deltaColor(delta), width: 50, textAlign: 'right',
                  }}>
                    {formatDelta(delta)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Regressions */}
      {comparison.regressions.length > 0 && (
        <div style={styles.section}>
          <div style={{ ...styles.sectionTitle, color: 'var(--error)' }}>
            <AlertTriangle size={12} /> Regressions ({comparison.num_regressions})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {comparison.regressions.slice(0, 10).map((reg, i) => (
              <div key={i} style={styles.issueRow}>
                <TrendingDown size={10} style={{ color: 'var(--error)', flexShrink: 0 }} />
                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{reg.detail}</span>
                {reg.delta !== undefined && (
                  <span style={{ fontSize: 10, fontFamily: '"Geist Mono", monospace', color: 'var(--error)', marginLeft: 'auto' }}>
                    {formatDelta(reg.delta)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Improvements */}
      {comparison.improvements.length > 0 && (
        <div style={styles.section}>
          <div style={{ ...styles.sectionTitle, color: 'var(--success)' }}>
            <CheckCircle size={12} /> Improvements ({comparison.num_improvements})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            {comparison.improvements.slice(0, 10).map((imp, i) => (
              <div key={i} style={styles.issueRow}>
                <TrendingUp size={10} style={{ color: 'var(--success)', flexShrink: 0 }} />
                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{imp.detail}</span>
                {imp.delta !== undefined && (
                  <span style={{ fontSize: 10, fontFamily: '"Geist Mono", monospace', color: 'var(--success)', marginLeft: 'auto' }}>
                    {formatDelta(imp.delta)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    padding: 16,
  },
  classificationBadge: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '12px 16px',
    borderRadius: 8,
    border: '1px solid',
  },
  compositeRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 24,
    padding: 16,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
  },
  scoreBox: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 2,
  },
  section: {
    padding: 12,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
  },
  sectionTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-secondary)',
    marginBottom: 8,
  },
  deltaRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '2px 0',
  },
  deltaBarTrack: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    background: 'var(--bg-l2)',
    overflow: 'hidden',
    display: 'flex',
  },
  deltaBarFill: {
    height: '100%',
    borderRadius: 2,
  },
  issueRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '3px 0',
  },
};
