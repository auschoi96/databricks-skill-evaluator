import React from 'react';
import { GitCompare, Plus, CheckCircle, XCircle, Loader2, Clock, Trophy, Minus } from 'lucide-react';
import { useStore } from '../../store';
import type { WorkflowComparison, WorkflowStatus } from '@shared/types';

function formatRelativeTime(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`;
  return `${Math.floor(diff / 86_400_000)}d ago`;
}

function statusColor(status: WorkflowStatus): string {
  switch (status) {
    case 'running': return 'var(--accent)';
    case 'completed': return 'var(--success)';
    case 'failed': return 'var(--error)';
    case 'cancelled': return 'var(--warning)';
    default: return 'var(--text-muted)';
  }
}

function statusIcon(status: WorkflowStatus) {
  switch (status) {
    case 'running': return <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />;
    case 'completed': return <CheckCircle size={12} />;
    case 'failed': return <XCircle size={12} />;
    default: return <Clock size={12} />;
  }
}

const ComparisonList: React.FC = () => {
  const comparisons = useStore((s) => s.comparisons);
  const setActiveComparisonId = useStore((s) => s.setActiveComparisonId);
  const setShowNewComparisonModal = useStore((s) => s.setShowNewComparisonModal);

  if (comparisons.length === 0) {
    return (
      <div style={styles.emptyState}>
        <GitCompare size={48} strokeWidth={1} color="var(--text-muted)" />
        <div style={styles.emptyTitle}>No comparisons yet</div>
        <div style={styles.emptySubtitle}>
          Compare two skills head-to-head by running the same workflow template with different skills.
        </div>
        <button style={styles.emptyButton} onClick={() => setShowNewComparisonModal(true)}>
          <Plus size={14} />
          New Comparison
        </button>
      </div>
    );
  }

  return (
    <div style={styles.list}>
      {comparisons.map((comparison) => (
        <ComparisonListItem
          key={comparison.id}
          comparison={comparison}
          onClick={() => setActiveComparisonId(comparison.id)}
        />
      ))}
    </div>
  );
};

const ComparisonListItem: React.FC<{ comparison: WorkflowComparison; onClick: () => void }> = ({
  comparison, onClick,
}) => {
  const color = statusColor(comparison.status);
  const nameA = comparison.skillAName ?? 'Skill A';
  const nameB = comparison.skillBName ?? 'Skill B';

  return (
    <div
      style={styles.item}
      onClick={onClick}
      onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-l2)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--bg-l1)'; }}
    >
      <div style={styles.itemLeft}>
        <GitCompare size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={styles.itemTitle}>
            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 13 }}>
              {comparison.name}
            </span>
          </div>
          <div style={styles.itemSkills}>
            <span style={styles.skillChip}>{nameA}</span>
            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>vs</span>
            <span style={styles.skillChip}>{nameB}</span>
          </div>
          {comparison.scoreA !== null && comparison.scoreB !== null && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, fontFamily: '"Geist Mono", "SF Mono", monospace' }}>
              {comparison.scoreA.toFixed(1)} vs {comparison.scoreB.toFixed(1)}
            </div>
          )}
        </div>
      </div>
      <div style={styles.itemRight}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color }}>
          {statusIcon(comparison.status)}
          {comparison.status}
        </span>
        {comparison.winner && comparison.status === 'completed' && (
          <span style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 3,
            fontSize: 10,
            fontWeight: 600,
            color: comparison.winner === 'tie' ? 'var(--warning)' : 'var(--success)',
          }}>
            {comparison.winner === 'tie' ? (
              <><Minus size={9} /> Tie</>
            ) : (
              <><Trophy size={9} /> {comparison.winner === 'a' ? nameA : nameB}</>
            )}
          </span>
        )}
        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
          {formatRelativeTime(comparison.createdAt)}
        </span>
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  list: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    height: 'calc(100% - 50px)',
    gap: 12,
    textAlign: 'center',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  emptySubtitle: {
    fontSize: 13,
    color: 'var(--text-muted)',
    maxWidth: 360,
    lineHeight: '1.5',
  },
  emptyButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
    padding: '8px 20px',
    fontSize: 13,
    fontWeight: 500,
    color: '#FFFFFF',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 6,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 12px',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    cursor: 'pointer',
    transition: 'background 100ms ease-out',
  },
  itemLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
    flex: 1,
  },
  itemTitle: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  itemSkills: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    marginTop: 3,
  },
  skillChip: {
    fontSize: 10,
    fontWeight: 500,
    padding: '1px 6px',
    borderRadius: 3,
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    color: 'var(--accent)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  itemRight: {
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'flex-end',
    gap: 3,
    flexShrink: 0,
  },
};

export default ComparisonList;
