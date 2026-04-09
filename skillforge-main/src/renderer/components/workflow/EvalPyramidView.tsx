import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  CheckCircle, XCircle, ChevronDown, ChevronRight, Clock,
  FileCheck, Plug, FileText, Brain, GitCompare,
} from 'lucide-react';
import type { EvalPyramidResult, EvalLevelResult } from '../../../shared/types';

interface Props {
  result: EvalPyramidResult;
}

const LEVEL_ORDER = [
  { key: 'unit', num: 1, label: 'Unit Tests', icon: FileCheck, description: 'Syntax validation, tool checks, pytest' },
  { key: 'integration', num: 2, label: 'Integration Tests', icon: Plug, description: 'Workspace connectivity, user tests' },
  { key: 'static', num: 3, label: 'Static Eval', icon: FileText, description: '10-dimension document quality audit' },
  { key: 'thinking', num: 4, label: 'Thinking Eval', icon: Brain, description: 'Agent reasoning quality' },
  { key: 'output', num: 5, label: 'Output Eval', icon: GitCompare, description: 'WITH vs WITHOUT comparison' },
];

function scoreColor(score: number): string {
  if (score >= 0.8) return 'var(--success)';
  if (score >= 0.5) return 'var(--warning)';
  return 'var(--error)';
}

function scoreColorClass(score: number): string {
  if (score >= 0.8) return 'success';
  if (score >= 0.5) return 'warning';
  return 'error';
}

export default function EvalPyramidView({ result }: Props) {
  const [expandedLevel, setExpandedLevel] = useState<string | null>(null);

  const toggleLevel = (key: string) => {
    setExpandedLevel(expandedLevel === key ? null : key);
  };

  return (
    <div style={styles.container}>
      {/* Composite Score Header */}
      <div style={styles.header}>
        <div style={styles.compositeScore}>
          <span style={{ fontSize: 36, fontWeight: 700, color: scoreColor(result.composite_score), fontFamily: '"Geist Mono", monospace' }}>
            {(result.composite_score * 100).toFixed(0)}%
          </span>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Composite Score</span>
        </div>
        <div style={styles.metaGrid}>
          <div style={styles.metaItem}>
            <Clock size={12} style={{ color: 'var(--text-muted)' }} />
            <span>{result.duration_seconds?.toFixed(0) || '—'}s</span>
          </div>
          <div style={styles.metaItem}>
            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Levels</span>
            <span>{Object.keys(result.levels).length}</span>
          </div>
          {result.mlflow_run_id && (
            <div style={styles.metaItem}>
              <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>MLflow</span>
              <span style={{ fontFamily: '"Geist Mono", monospace', fontSize: 10 }}>{result.mlflow_run_id.slice(0, 12)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Level Bars (Pyramid: L1 at bottom, L5 at top in visual, but list top-down) */}
      <div style={styles.levelList}>
        {LEVEL_ORDER.map((level) => {
          const lr = result.levels[level.key] as EvalLevelResult | undefined;
          const isExpanded = expandedLevel === level.key;
          const Icon = level.icon;

          return (
            <motion.div
              key={level.key}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: level.num * 0.05 }}
            >
              {/* Level Row */}
              <div
                style={{
                  ...styles.levelRow,
                  opacity: lr ? 1 : 0.4,
                  cursor: lr ? 'pointer' : 'default',
                }}
                onClick={() => lr && toggleLevel(level.key)}
              >
                <div style={styles.levelLabel}>
                  {lr ? (isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : <span style={{ width: 14 }} />}
                  <Icon size={14} style={{ color: lr ? scoreColor(lr.score) : 'var(--text-muted)' }} />
                  <span style={{ fontWeight: 500, fontSize: 12 }}>L{level.num}</span>
                  <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{level.label}</span>
                </div>

                <div style={styles.levelBar}>
                  <div style={styles.levelBarTrack}>
                    <motion.div
                      style={{
                        ...styles.levelBarFill,
                        background: lr ? scoreColor(lr.score) : 'var(--border)',
                      }}
                      initial={{ width: 0 }}
                      animate={{ width: lr ? `${lr.score * 100}%` : '0%' }}
                      transition={{ duration: 0.6, delay: level.num * 0.1 }}
                    />
                  </div>
                </div>

                <div style={styles.levelScore}>
                  {lr ? (
                    <>
                      {lr.passed
                        ? <CheckCircle size={12} style={{ color: 'var(--success)' }} />
                        : <XCircle size={12} style={{ color: 'var(--error)' }} />
                      }
                      <span style={{ color: scoreColor(lr.score), fontFamily: '"Geist Mono", monospace', fontWeight: 600, fontSize: 12 }}>
                        {(lr.score * 100).toFixed(0)}%
                      </span>
                    </>
                  ) : (
                    <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>--</span>
                  )}
                </div>
              </div>

              {/* Expanded Detail */}
              <AnimatePresence>
                {isExpanded && lr && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    style={{ overflow: 'hidden' }}
                  >
                    <LevelDetail level={level} result={lr} />
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.div>
          );
        })}
      </div>

      {/* Suggestions */}
      {result.suggestions && result.suggestions.length > 0 && (
        <div style={styles.suggestions}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 }}>Suggestions</div>
          {result.suggestions.slice(0, 5).map((s, i) => (
            <div key={i} style={styles.suggestionRow}>
              <span style={{ color: 'var(--warning)', flexShrink: 0 }}>+</span>
              <span style={{ fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{s}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function LevelDetail({ level, result }: { level: typeof LEVEL_ORDER[0]; result: EvalLevelResult }) {
  return (
    <div style={styles.detailPanel}>
      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 8 }}>{level.description}</div>

      {/* L3: Dimension scores */}
      {level.key === 'static' && result.metadata?.criteria && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {Object.entries(result.metadata.criteria as Record<string, number>).sort().map(([dim, score]) => (
            <div key={dim} style={styles.dimRow}>
              <span style={{ fontSize: 10, color: 'var(--text-secondary)', width: 120, flexShrink: 0 }}>
                {dim.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())}
              </span>
              <div style={{ flex: 1, height: 4, borderRadius: 2, background: 'var(--bg-l2)' }}>
                <div style={{ width: `${(score / 10) * 100}%`, height: '100%', borderRadius: 2, background: scoreColor(score / 10) }} />
              </div>
              <span style={{ fontSize: 10, fontFamily: '"Geist Mono", monospace', color: scoreColor(score / 10), width: 36, textAlign: 'right' }}>
                {score.toFixed(1)}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Feedbacks table */}
      {result.feedbacks && result.feedbacks.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
            Checks ({result.feedbacks.length})
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2, maxHeight: 200, overflow: 'auto' }}>
            {result.feedbacks.slice(0, 20).map((fb, i) => (
              <div key={i} style={styles.feedbackRow}>
                <span style={{
                  fontSize: 9,
                  fontWeight: 600,
                  padding: '1px 4px',
                  borderRadius: 3,
                  background: fb.value === 'pass' ? 'color-mix(in srgb, var(--success) 15%, transparent)' : 'color-mix(in srgb, var(--error) 15%, transparent)',
                  color: fb.value === 'pass' ? 'var(--success)' : 'var(--error)',
                }}>
                  {fb.value.toUpperCase()}
                </span>
                <span style={{ fontSize: 10, color: 'var(--text-secondary)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {fb.name}
                </span>
                <span style={{
                  fontSize: 9,
                  padding: '1px 4px',
                  borderRadius: 3,
                  background: 'var(--bg-l2)',
                  color: 'var(--text-muted)',
                }}>
                  {fb.source}
                </span>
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
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: 20,
    padding: 16,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
  },
  compositeScore: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 2,
  },
  metaGrid: {
    display: 'flex',
    gap: 16,
    marginLeft: 'auto',
  },
  metaItem: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 2,
    fontSize: 12,
    color: 'var(--text-primary)',
  },
  levelList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  levelRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '8px 12px',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
  },
  levelLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    width: 200,
    flexShrink: 0,
  },
  levelBar: {
    flex: 1,
  },
  levelBarTrack: {
    height: 6,
    borderRadius: 3,
    background: 'var(--bg-l2)',
    overflow: 'hidden',
  },
  levelBarFill: {
    height: '100%',
    borderRadius: 3,
    transition: 'width 0.6s ease-out',
  },
  levelScore: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    width: 60,
    justifyContent: 'flex-end',
  },
  detailPanel: {
    padding: '8px 12px 12px 40px',
    background: 'var(--bg-l0)',
    borderLeft: '2px solid var(--border)',
    marginLeft: 12,
  },
  dimRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  feedbackRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '2px 0',
  },
  suggestions: {
    padding: 12,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
  },
  suggestionRow: {
    display: 'flex',
    gap: 6,
    padding: '2px 0',
  },
};
