import React, { useState, useEffect, useCallback } from 'react';
import { ArrowLeft, X, Loader2, BarChart3, ChevronDown, ChevronRight } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import WinnerBadge from './WinnerBadge';
import { useStore } from '../../store';
import type { WorkflowBatch, WorkflowComparison } from '@shared/types';

interface BatchProgressViewProps {
  batch: WorkflowBatch;
}

function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

const CIRCLE_SIZE = 120;
const STROKE_WIDTH = 8;
const RADIUS = (CIRCLE_SIZE - STROKE_WIDTH) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const BatchProgressView: React.FC<BatchProgressViewProps> = ({ batch }) => {
  const batchProgress = useStore((s) => s.batchProgress[batch.id]);
  const setActiveBatchId = useStore((s) => s.setActiveBatchId);

  const [elapsed, setElapsed] = useState(0);
  const [completedComparisons, setCompletedComparisons] = useState<WorkflowComparison[]>([]);

  const completedCount = batchProgress?.completedCount ?? batch.completedCount;
  const promptCount = batchProgress?.promptCount ?? batch.promptCount;
  const currentPrompt = batchProgress?.currentPrompt ?? '';
  const isRunning = batch.status === 'running';
  const progress = promptCount > 0 ? completedCount / promptCount : 0;
  const strokeDashoffset = CIRCUMFERENCE * (1 - progress);

  // Elapsed timer
  useEffect(() => {
    const startTime = batch.createdAt;
    const tick = () => setElapsed(Date.now() - startTime);
    tick();
    if (!isRunning) return;
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [batch.createdAt, isRunning]);

  // Fetch completed comparisons for this batch
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;

    const fetchComparisons = () => {
      if (batch.comparisonIds.length === 0) return;
      Promise.all(
        batch.comparisonIds.map((id: string) => api.getComparison(id).catch(() => null))
      ).then((results: (WorkflowComparison | null)[]) => {
        setCompletedComparisons(
          results.filter((c): c is WorkflowComparison => c !== null && c.status !== 'running')
        );
      }).catch(console.error);
    };

    fetchComparisons();

    if (isRunning) {
      const interval = setInterval(fetchComparisons, 3000);
      return () => clearInterval(interval);
    }
  }, [batch.id, batch.comparisonIds, isRunning, completedCount]);

  const handleCancel = useCallback(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    api.cancelBatch(batch.id).catch(console.error);
  }, [batch.id]);

  const handleBack = useCallback(() => {
    setActiveBatchId(null);
  }, [setActiveBatchId]);

  return (
    <div style={styles.container}>
      {/* Top bar */}
      <div style={styles.topBar}>
        <div style={styles.topBarLeft}>
          <button style={styles.backButton} onClick={handleBack} title="Back to batch list">
            <ArrowLeft size={13} />
            Back
          </button>
          <span style={styles.batchName}>{batch.name}</span>
          <span style={styles.skillNames}>
            {batch.skillAName} vs {batch.skillBName}
          </span>
          <span style={styles.progressText}>
            {completedCount} of {promptCount} complete
          </span>
        </div>
        <div style={styles.topBarRight}>
          {isRunning && (
            <>
              <span style={styles.elapsed}>
                <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />
                {formatElapsed(elapsed)}
              </span>
              <button style={styles.cancelButton} onClick={handleCancel}>
                <X size={13} />
                Cancel
              </button>
            </>
          )}
          {batch.status === 'completed' && (
            <button style={styles.analyticsButton} onClick={handleBack}>
              <BarChart3 size={13} />
              View Analytics
            </button>
          )}
        </div>
      </div>

      {/* Main content */}
      <div style={styles.body}>
        {/* Progress ring */}
        <div style={styles.progressSection}>
          <div style={styles.ringContainer}>
            <svg width={CIRCLE_SIZE} height={CIRCLE_SIZE} style={{ transform: 'rotate(-90deg)' }}>
              <circle
                cx={CIRCLE_SIZE / 2}
                cy={CIRCLE_SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke="var(--border)"
                strokeWidth={STROKE_WIDTH}
              />
              <circle
                cx={CIRCLE_SIZE / 2}
                cy={CIRCLE_SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={STROKE_WIDTH}
                strokeDasharray={CIRCUMFERENCE}
                strokeDashoffset={strokeDashoffset}
                strokeLinecap="round"
                style={{ transition: 'stroke-dashoffset 500ms ease-out' }}
              />
            </svg>
            <div style={styles.ringLabel}>
              <span style={styles.ringPercent}>{Math.round(progress * 100)}%</span>
            </div>
          </div>

          {isRunning && currentPrompt && (
            <div style={styles.currentPrompt}>
              <span style={styles.currentLabel}>Currently evaluating:</span>
              <span style={styles.currentText}>
                {currentPrompt.length > 80 ? currentPrompt.slice(0, 80) + '...' : currentPrompt}
              </span>
            </div>
          )}
        </div>

        {/* Results list */}
        <div style={styles.resultsList}>
          <div style={styles.resultsHeader}>
            Completed Comparisons ({completedComparisons.length})
          </div>
          <AnimatePresence>
            {completedComparisons.map((comp) => (
              <BatchResultRow key={comp.id} comparison={comp} />
            ))}
          </AnimatePresence>
          {completedComparisons.length === 0 && isRunning && (
            <div style={styles.waitingText}>Waiting for first comparison to complete...</div>
          )}
        </div>
      </div>
    </div>
  );
};

const BatchResultRow: React.FC<{ comparison: WorkflowComparison }> = ({ comparison }) => {
  const [expanded, setExpanded] = useState(false);
  const nameA = comparison.skillAName ?? 'Skill A';
  const nameB = comparison.skillBName ?? 'Skill B';

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      style={styles.resultRow}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <button
          onClick={(e) => { e.stopPropagation(); setExpanded(!expanded); }}
          style={{ display: 'flex', alignItems: 'center', background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0 }}
        >
          {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        <span style={styles.resultPrompt}>
          {comparison.name || `${nameA} vs ${nameB}`}
        </span>
        <div style={styles.resultMeta}>
          <WinnerBadge winner={comparison.winner ?? null} size="sm" labels={{ a: nameA, b: nameB }} />
          <span style={styles.timeDelta}>
            {formatElapsed((comparison.completedAt ?? Date.now()) - comparison.createdAt)}
          </span>
        </div>
      </div>
      {expanded && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 0 4px 18px', borderTop: '1px solid var(--border)', marginTop: 6 }}>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '0.5px', color: 'var(--eval-winner, #22c55e)', textTransform: 'uppercase' as const, marginBottom: 3 }}>SKILL A: {nameA}</div>
          </div>
          <div>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '0.5px', color: 'var(--accent)', textTransform: 'uppercase' as const, marginBottom: 3 }}>SKILL B: {nameB}</div>
          </div>
        </div>
      )}
    </motion.div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflow: 'hidden',
  },
  topBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 14px',
    borderBottom: '1px solid var(--border)',
    background: 'var(--bg-l1)',
    gap: 12,
  },
  topBarLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
    flex: 1,
  },
  backButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 26,
    height: 26,
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
    flexShrink: 0,
  },
  batchName: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
    flexShrink: 0,
  },
  skillNames: {
    fontSize: 12,
    color: 'var(--accent)',
    flexShrink: 0,
  },
  progressText: {
    fontSize: 12,
    color: 'var(--text-muted)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  topBarRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flexShrink: 0,
  },
  elapsed: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    fontSize: 12,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--accent)',
  },
  cancelButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '5px 10px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--error)',
    background: 'color-mix(in srgb, var(--error) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--error) 30%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  analyticsButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '5px 12px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  body: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 20,
    padding: 20,
    overflowY: 'auto',
  },
  progressSection: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 14,
  },
  ringContainer: {
    position: 'relative',
    width: CIRCLE_SIZE,
    height: CIRCLE_SIZE,
  },
  ringLabel: {
    position: 'absolute',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringPercent: {
    fontSize: 22,
    fontWeight: 700,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--text-primary)',
  },
  currentPrompt: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 4,
    maxWidth: 400,
    textAlign: 'center',
  },
  currentLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
  },
  currentText: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    lineHeight: '1.4',
  },
  resultsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
    border: '1px solid var(--border)',
    borderRadius: 6,
    overflow: 'hidden',
  },
  resultsHeader: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
    padding: '10px 12px',
    background: 'var(--bg-l1)',
    borderBottom: '1px solid var(--border)',
  },
  resultRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    padding: '10px 12px',
    borderBottom: '1px solid var(--border)',
  },
  resultPrompt: {
    flex: 1,
    fontSize: 12,
    color: 'var(--text-primary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  resultMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  timeDelta: {
    fontSize: 11,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--text-muted)',
  },
  waitingText: {
    padding: 20,
    fontSize: 12,
    color: 'var(--text-muted)',
    textAlign: 'center',
  },
};

export default BatchProgressView;
