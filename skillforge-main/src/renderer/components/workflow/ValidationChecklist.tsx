import React, { useState } from 'react';
import { CheckCircle, XCircle, ChevronDown, ChevronRight } from 'lucide-react';

interface ValidationCheck {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  details?: unknown;
}

interface ValidationChecklistProps {
  checks: ValidationCheck[];
  summary?: string;
  score?: number;
}

function scoreColor(score: number): string {
  if (score >= 7) return 'var(--success)';
  if (score >= 4) return 'var(--warning)';
  return 'var(--error)';
}

const ValidationChecklist: React.FC<ValidationChecklistProps> = ({ checks, summary, score }) => {
  const [expandedIdx, setExpandedIdx] = useState<Set<number>>(new Set());

  const passedCount = checks.filter((c) => c.passed).length;
  const totalCount = checks.length;

  const toggleExpand = (idx: number) => {
    setExpandedIdx((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  return (
    <div style={styles.container}>
      {/* Summary line */}
      <div style={styles.summaryRow}>
        <span style={{
          fontSize: 12,
          fontWeight: 600,
          color: passedCount === totalCount ? 'var(--success)' : passedCount > 0 ? 'var(--warning)' : 'var(--error)',
        }}>
          Validation: {passedCount}/{totalCount} checks passed
        </span>
        {score !== undefined && score !== null && (
          <span style={{
            ...styles.scorePill,
            background: `color-mix(in srgb, ${scoreColor(score)} 15%, transparent)`,
            color: scoreColor(score),
            borderColor: `color-mix(in srgb, ${scoreColor(score)} 30%, transparent)`,
          }}>
            {score.toFixed(1)}/10
          </span>
        )}
      </div>

      {summary && (
        <div style={styles.summaryText}>{summary}</div>
      )}

      {/* Checks list */}
      <div style={styles.checkList}>
        {checks.map((check, idx) => {
          const hasDetails = check.details !== undefined && check.details !== null;
          const isExpanded = expandedIdx.has(idx);

          return (
            <div key={idx} style={styles.checkItem}>
              <div
                style={{
                  ...styles.checkRow,
                  cursor: hasDetails ? 'pointer' : 'default',
                }}
                onClick={hasDetails ? () => toggleExpand(idx) : undefined}
              >
                <div style={styles.checkLeft}>
                  {check.passed ? (
                    <CheckCircle size={14} style={{ color: 'var(--success)', flexShrink: 0 }} />
                  ) : (
                    <XCircle size={14} style={{ color: 'var(--error)', flexShrink: 0 }} />
                  )}
                  <span style={styles.checkName}>{check.name}</span>
                  {hasDetails && (
                    isExpanded
                      ? <ChevronDown size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                      : <ChevronRight size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                  )}
                </div>
              </div>

              {/* Expected vs Actual */}
              <div style={styles.expectedActual}>
                <span style={styles.expectedActualLabel}>Expected:</span>
                <span style={styles.expectedActualValue}>{check.expected}</span>
                <span style={styles.expectedActualLabel}>Actual:</span>
                <span style={styles.expectedActualValue}>{check.actual}</span>
              </div>

              {/* Expandable details */}
              {hasDetails && isExpanded && (
                <pre style={styles.detailsPre}>
                  {typeof check.details === 'string'
                    ? check.details
                    : JSON.stringify(check.details, null, 2)}
                </pre>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
  },
  summaryRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 14px',
    borderBottom: '1px solid var(--border)',
  },
  scorePill: {
    fontSize: 11,
    fontWeight: 700,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    padding: '2px 8px',
    borderRadius: 10,
    border: '1px solid',
  },
  summaryText: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    padding: '8px 14px',
    borderBottom: '1px solid var(--border)',
    lineHeight: 1.5,
  },
  checkList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
  },
  checkItem: {
    borderBottom: '1px solid var(--border)',
  },
  checkRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '8px 14px 4px',
    gap: 8,
  },
  checkLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  checkName: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--text-primary)',
    flex: 1,
    minWidth: 0,
  },
  expectedActual: {
    display: 'grid',
    gridTemplateColumns: 'auto 1fr',
    gap: '2px 8px',
    padding: '2px 14px 8px 36px',
    fontSize: 11,
  },
  expectedActualLabel: {
    color: 'var(--text-muted)',
    fontWeight: 500,
  },
  expectedActualValue: {
    color: 'var(--text-secondary)',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
  },
  detailsPre: {
    margin: 0,
    padding: '8px 14px 10px 36px',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    fontSize: 11,
    lineHeight: 1.5,
    color: 'var(--text-secondary)',
    background: 'var(--bg-l1)',
    whiteSpace: 'pre-wrap' as const,
    wordBreak: 'break-word' as const,
    maxHeight: 200,
    overflow: 'auto',
  },
};

export default ValidationChecklist;
