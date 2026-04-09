import React, { useEffect, useState, useCallback } from 'react';
import { GitBranch, Plus, BarChart3, GitCompare, Layers, Tag } from 'lucide-react';
import WorkflowList from './WorkflowList';
import WorkflowDetailView from './WorkflowDetailView';
import WorkflowComparisonView from './WorkflowComparisonView';
import ComparisonList from './ComparisonList';
import NewWorkflowModal from './NewWorkflowModal';
import NewComparisonModal from './NewComparisonModal';
import NewBatchModal from './NewBatchModal';
import BatchProgressView from './BatchProgressView';
import WorkflowAnalytics from './WorkflowAnalytics';
import VersionsTab from './VersionsTab';
import { useStore } from '../../store';
import type { Workflow, WorkflowComparison, WorkflowBatch } from '@shared/types';

const WorkflowPanel: React.FC = () => {
  const [tab, setTab] = useState<'workflows' | 'analytics' | 'compare' | 'batches' | 'versions'>('workflows');
  const workflows = useStore((s) => s.workflows);
  const setWorkflows = useStore((s) => s.setWorkflows);
  const activeWorkflowId = useStore((s) => s.activeWorkflowId);
  const setShowNewWorkflowModal = useStore((s) => s.setShowNewWorkflowModal);

  // Comparison state
  const comparisons = useStore((s) => s.comparisons);
  const setComparisons = useStore((s) => s.setComparisons);
  const activeComparisonId = useStore((s) => s.activeComparisonId);
  const setShowNewComparisonModal = useStore((s) => s.setShowNewComparisonModal);

  // Batch state
  const batches = useStore((s) => s.batches);
  const setBatches = useStore((s) => s.setBatches);
  const activeBatchId = useStore((s) => s.activeBatchId);
  const setShowBatchModal = useStore((s) => s.setShowBatchModal);

  // Load workflows on mount
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    api.listWorkflows().then((wfs: Workflow[]) => {
      setWorkflows(wfs);
    }).catch(console.error);
  }, [setWorkflows]);

  // Load comparisons on mount
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api?.listComparisons) return;
    api.listComparisons().then((comps: WorkflowComparison[]) => {
      setComparisons(comps);
    }).catch(console.error);
  }, [setComparisons]);

  // Load batches on mount
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api?.listBatches) return;
    api.listBatches().then((bs: WorkflowBatch[]) => {
      setBatches(bs);
    }).catch(console.error);
  }, [setBatches]);

  // Batch progress IPC subscription
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api?.onBatchProgress) return;

    const remove = api.onBatchProgress((data: { batchId: string; completedCount: number; promptCount: number; status: string }) => {
      const store = useStore.getState();
      store.setBatchProgress(data.batchId, {
        completedCount: data.completedCount,
        promptCount: data.promptCount,
        currentPrompt: '',
      });
      // Update the batch in the list
      store.updateBatch(data.batchId, {
        completedCount: data.completedCount,
        status: data.status as WorkflowBatch['status'],
      });
      // If completed, refresh the full batch from DB
      if (data.status === 'completed' || data.status === 'failed') {
        api.getBatch?.(data.batchId).then((b: WorkflowBatch | null) => {
          if (b) store.updateBatch(b.id, b);
        }).catch(console.error);
      }
    });

    return () => { remove?.(); };
  }, []);

  // Global streaming subscription — accumulates output in store even when not viewing a step.
  // This ensures we don't lose streaming output when switching between views.
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    const removers: (() => void)[] = [];

    removers.push(api.onStepStream?.((data: { workflowId: string; stepId: string; chunk: string }) => {
      useStore.getState().appendStepStream(data.stepId, data.chunk);
    }));

    removers.push(api.onStepStart?.((data: { workflowId: string; stepId: string }) => {
      useStore.getState().updateWorkflowStep(data.workflowId, data.stepId, { status: 'running', startedAt: Date.now() });
    }));

    removers.push(api.onStepComplete?.((data: { workflowId: string; stepId: string; status: string; score?: number }) => {
      // Reload full step data from DB
      api.getStep(data.stepId).then((step: any) => {
        if (step) useStore.getState().updateWorkflowStep(data.workflowId, data.stepId, step);
      }).catch(console.error);
      // Reload workflow for updated completedSteps
      api.getWorkflow(data.workflowId).then((w: Workflow | null) => {
        if (w) useStore.getState().updateWorkflow(w.id, w);
      }).catch(console.error);
      // Clear any pending permission prompt for this step
      useStore.getState().clearPermissionPrompt(data.stepId);
    }));

    removers.push(api.onAssetDetected?.((data: { workflowId: string; asset: any }) => {
      useStore.getState().addDetectedAsset(data.workflowId, data.asset);
    }));

    removers.push(api.onPermissionDenied?.((data: { workflowId: string; stepId: string; toolName: string; profileId: string; profileName: string; message: string; timestamp: number }) => {
      useStore.getState().addPermissionDenial(data.stepId, {
        toolName: data.toolName,
        profileId: data.profileId,
        profileName: data.profileName,
        message: data.message,
        timestamp: data.timestamp,
      });
    }));

    removers.push(api.onPermissionPrompt?.((data: { workflowId: string; stepId: string; prompt: string; timestamp: number }) => {
      useStore.getState().setPermissionPrompt(data.stepId, data.prompt, data.timestamp);
    }));

    return () => { removers.forEach((r) => r?.()); };
  }, []);

  // Refresh list when any workflow completes
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;

    const removeComplete = api.onComplete?.((data: { workflowId: string }) => {
      api.listWorkflows().then((wfs: Workflow[]) => {
        useStore.getState().setWorkflows(wfs);
      }).catch(console.error);
      // Also refresh comparisons as a completing workflow may be part of a comparison
      if (api.listComparisons) {
        api.listComparisons().then((comps: WorkflowComparison[]) => {
          useStore.getState().setComparisons(comps);
        }).catch(console.error);
      }
    });

    return () => { removeComplete?.(); };
  }, []);


  const [fetchedWorkflow, setFetchedWorkflow] = useState<Workflow | null>(null);
  const [fetchedComparison, setFetchedComparison] = useState<WorkflowComparison | null>(null);

  // Fetch workflow if activeWorkflowId is set but not in store (e.g. created by comparison)
  useEffect(() => {
    if (!activeWorkflowId) { setFetchedWorkflow(null); return; }
    const found = workflows.find((w) => w.id === activeWorkflowId);
    if (found) { setFetchedWorkflow(null); return; }
    const api = (window as any).workflowAPI;
    if (!api) return;
    api.getWorkflow(activeWorkflowId).then((w: Workflow | null) => {
      if (w) {
        setFetchedWorkflow(w);
        useStore.getState().addWorkflow(w);
      }
    }).catch(console.error);
  }, [activeWorkflowId, workflows]);

  // Fetch comparison if activeComparisonId is set but not in store
  useEffect(() => {
    if (!activeComparisonId) { setFetchedComparison(null); return; }
    const found = comparisons.find((c) => c.id === activeComparisonId);
    if (found) { setFetchedComparison(null); return; }
    const api = (window as any).workflowAPI;
    if (!api?.getComparison) return;
    api.getComparison(activeComparisonId).then((c: WorkflowComparison | null) => {
      if (c) {
        setFetchedComparison(c);
        useStore.getState().addComparison(c);
      }
    }).catch(console.error);
  }, [activeComparisonId, comparisons]);

  const activeWorkflow = activeWorkflowId
    ? workflows.find((w) => w.id === activeWorkflowId) ?? fetchedWorkflow
    : null;

  const activeComparison = activeComparisonId
    ? comparisons.find((c) => c.id === activeComparisonId) ?? fetchedComparison
    : null;

  const activeBatch = activeBatchId
    ? batches.find((b) => b.id === activeBatchId) ?? null
    : null;

  // If viewing a specific batch, show batch progress
  if (activeBatch) {
    return (
      <div style={styles.container}>
        <BatchProgressView batch={activeBatch} />
        <NewBatchModal />
      </div>
    );
  }

  // If viewing a specific comparison, show comparison detail
  if (activeComparison) {
    return (
      <div style={styles.container}>
        <WorkflowComparisonView comparison={activeComparison} />
        <NewComparisonModal />
      </div>
    );
  }

  // If viewing a specific workflow, show workflow detail
  if (activeWorkflow) {
    return (
      <div style={styles.container}>
        <WorkflowDetailView workflow={activeWorkflow} />
        <NewWorkflowModal />
        <NewComparisonModal />
      </div>
    );
  }

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <GitBranch size={18} style={{ color: 'var(--accent)' }} />
          <span style={styles.title}>Workflows</span>
          <span style={styles.count}>
            {tab === 'compare' ? comparisons.length : tab === 'batches' ? batches.length : workflows.length}
          </span>
          <div style={styles.tabGroup}>
            <button
              style={{
                ...styles.tabButton,
                ...(tab === 'workflows' ? styles.tabButtonActive : {}),
              }}
              onClick={() => setTab('workflows')}
            >
              Workflows
            </button>
            <button
              style={{
                ...styles.tabButton,
                ...(tab === 'compare' ? styles.tabButtonActive : {}),
              }}
              onClick={() => setTab('compare')}
            >
              <GitCompare size={12} />
              Compare
            </button>
            <button
              style={{
                ...styles.tabButton,
                ...(tab === 'analytics' ? styles.tabButtonActive : {}),
              }}
              onClick={() => setTab('analytics')}
            >
              <BarChart3 size={12} />
              Analytics
            </button>
            <button
              style={{
                ...styles.tabButton,
                ...(tab === 'batches' ? styles.tabButtonActive : {}),
              }}
              onClick={() => setTab('batches')}
            >
              <Layers size={12} />
              Batches
            </button>
            <button
              style={{
                ...styles.tabButton,
                ...(tab === 'versions' ? styles.tabButtonActive : {}),
              }}
              onClick={() => setTab('versions')}
            >
              <Tag size={12} />
              Versions
            </button>
          </div>
        </div>
        {tab === 'workflows' && (
          <button style={styles.newButton} onClick={() => setShowNewWorkflowModal(true)}>
            <Plus size={13} />
            New Workflow
          </button>
        )}
        {tab === 'compare' && (
          <button style={styles.newButton} onClick={() => setShowNewComparisonModal(true)}>
            <Plus size={13} />
            New Comparison
          </button>
        )}
        {tab === 'batches' && (
          <button style={styles.newButton} onClick={() => setShowBatchModal(true)}>
            <Layers size={13} />
            New Batch
          </button>
        )}
      </div>

      {tab === 'compare' ? (
        <ComparisonList />
      ) : tab === 'analytics' ? (
        <WorkflowAnalytics />
      ) : tab === 'batches' ? (
        <BatchList batches={batches} />
      ) : tab === 'versions' ? (
        <VersionsTab />
      ) : (
        <WorkflowList />
      )}

      <NewWorkflowModal />
      <NewComparisonModal />
      <NewBatchModal />
    </div>
  );
};

/* ---------- Batch List ---------- */
const BatchList: React.FC<{ batches: WorkflowBatch[] }> = ({ batches: batchList }) => {
  const setActiveBatchId = useStore((s) => s.setActiveBatchId);

  if (batchList.length === 0) {
    return (
      <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
        No batches yet. Click <strong>New Batch</strong> to run a batch comparison.
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {batchList.map((batch) => {
        const progress = batch.promptCount > 0 ? Math.round((batch.completedCount / batch.promptCount) * 100) : 0;
        const statusColor =
          batch.status === 'running' ? 'var(--accent)' :
          batch.status === 'completed' ? 'var(--eval-winner, #22c55e)' :
          batch.status === 'failed' ? 'var(--error)' :
          batch.status === 'cancelled' ? 'var(--warning)' :
          'var(--text-muted)';

        return (
          <div
            key={batch.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 12,
              padding: '12px 14px',
              background: 'var(--bg-l1)',
              border: '1px solid var(--border)',
              borderRadius: 6,
              cursor: 'pointer',
              transition: 'border-color 0.15s ease',
            }}
            onClick={() => setActiveBatchId(batch.id)}
          >
            <Layers size={14} style={{ color: statusColor, flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {batch.name}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                {batch.skillAName} vs {batch.skillBName} — {batch.promptCount} prompts
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
              {batch.status === 'completed' && batch.winRate !== null && (
                <span style={{ fontSize: 11, fontWeight: 600, fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace', color: 'var(--accent)' }}>
                  {Math.round(batch.winRate * 100)}% win
                </span>
              )}
              <span style={{ fontSize: 11, fontWeight: 500, color: statusColor, textTransform: 'capitalize' }}>
                {batch.status === 'running' ? `${progress}%` : batch.status}
              </span>
              <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace' }}>
                {new Date(batch.createdAt).toLocaleDateString()}
              </span>
            </div>
          </div>
        );
      })}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    width: '100%',
    height: '100%',
    overflow: 'auto',
    padding: 20,
    background: 'var(--bg-l0)',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontSize: 20,
    fontWeight: 700,
    color: 'var(--text-primary)',
    letterSpacing: '-0.02em',
  },
  count: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    padding: '2px 8px',
    background: 'var(--bg-l2)',
    borderRadius: 10,
  },
  newButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '7px 14px',
    fontSize: 12,
    fontWeight: 500,
    color: '#FFFFFF',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 6,
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 0.15s ease',
  },
  tabGroup: {
    display: 'flex',
    gap: 2,
    marginLeft: 12,
    background: 'var(--bg-l1)',
    borderRadius: 6,
    padding: 2,
    border: '1px solid var(--border)',
  },
  tabButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '4px 12px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--text-muted)',
    background: 'transparent',
    border: 'none',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 0.15s ease',
  },
  tabButtonActive: {
    color: 'var(--text-primary)',
    background: 'var(--bg-l2)',
    fontWeight: 600,
  },
};

export default WorkflowPanel;
