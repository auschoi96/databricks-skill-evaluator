import React from 'react';
import { GitBranch, Plus, Play, CheckCircle, XCircle, Loader2, Clock, PauseCircle } from 'lucide-react';
import { useStore } from '../../store';
import type { Workflow, WorkflowStatus } from '@shared/types';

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
    case 'paused': return 'var(--warning)';
    default: return 'var(--text-muted)';
  }
}

function statusIcon(status: WorkflowStatus) {
  switch (status) {
    case 'running': return <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} />;
    case 'completed': return <CheckCircle size={12} />;
    case 'failed': return <XCircle size={12} />;
    case 'cancelled': return <XCircle size={12} />;
    case 'paused': return <PauseCircle size={12} />;
    default: return <Clock size={12} />;
  }
}

const WorkflowList: React.FC = () => {
  const workflows = useStore((s) => s.workflows);
  const setActiveWorkflowId = useStore((s) => s.setActiveWorkflowId);
  const setShowNewWorkflowModal = useStore((s) => s.setShowNewWorkflowModal);

  if (workflows.length === 0) {
    return (
      <div style={styles.emptyState}>
        <GitBranch size={48} strokeWidth={1} color="var(--text-muted)" />
        <div style={styles.emptyTitle}>No workflows yet</div>
        <div style={styles.emptySubtitle}>
          Create multi-step workflows to orchestrate complex evaluations with asset detection and scoring.
        </div>
        <button style={styles.emptyButton} onClick={() => setShowNewWorkflowModal(true)}>
          <Plus size={14} />
          Create Workflow
        </button>
      </div>
    );
  }

  return (
    <div style={styles.list}>
      {workflows.map((workflow) => (
        <WorkflowListItem
          key={workflow.id}
          workflow={workflow}
          onClick={() => setActiveWorkflowId(workflow.id)}
        />
      ))}
    </div>
  );
};

const WorkflowListItem: React.FC<{ workflow: Workflow; onClick: () => void }> = ({ workflow, onClick }) => {
  const isRunning = workflow.status === 'running';
  const color = statusColor(workflow.status);

  return (
    <div
      style={styles.item}
      onClick={onClick}
      onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-l2)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--bg-l1)'; }}
    >
      <div style={styles.itemLeft}>
        <GitBranch size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={styles.itemTitle}>
            <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontSize: 13 }}>{workflow.name}</span>
            {workflow.skillName && (
              <span style={{ fontSize: 11, color: 'var(--accent)' }}>{workflow.skillName}</span>
            )}
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
            {workflow.completedSteps}/{workflow.totalSteps} steps
            {workflow.compositeScore !== null && (
              <span> &middot; Score: {Math.round(workflow.compositeScore)}%</span>
            )}
          </div>
          {workflow.description && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const }}>
              {workflow.description}
            </div>
          )}
        </div>
      </div>
      <div style={styles.itemRight}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color }}>
          {statusIcon(workflow.status)}
          <span style={{
            width: 6, height: 6, borderRadius: '50%',
            background: color,
            ...(isRunning ? { animation: 'bg-mini-pulse 1.5s ease-in-out infinite' } : {}),
          }} />
          {workflow.status}
        </span>
        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
          {formatRelativeTime(workflow.createdAt)}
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
  itemRight: {
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'flex-end',
    gap: 2,
    flexShrink: 0,
  },
};

export default WorkflowList;
