import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { ArrowLeft, X, Loader2, Play, CheckCircle, XCircle, Clock, SkipForward, PauseCircle, RotateCcw, ExternalLink } from 'lucide-react';
import WorkflowStepDetail from './WorkflowStepDetail';
import AssetRegistryPanel from './AssetRegistryPanel';
import WorkflowDAGView from './WorkflowDAGView';
import CompositeScoreCard from './CompositeScoreCard';
import GroundTruthPanel from './GroundTruthPanel';
import FileBrowser from './FileBrowser';
import { useStore } from '../../store';
import type { Workflow, WorkflowStep, WorkflowStepStatus, DetectedAsset } from '@shared/types';

type ViewMode = 'dag' | 'timeline';

// Stable empty arrays to prevent Zustand re-renders from ?? [] creating new refs
const EMPTY_STEPS: WorkflowStep[] = [];
const EMPTY_ASSETS: any[] = [];

function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

function stepStatusColor(status: WorkflowStepStatus): string {
  switch (status) {
    case 'running': return 'var(--accent)';
    case 'completed': return 'var(--success)';
    case 'failed': return 'var(--error)';
    case 'skipped': return 'var(--text-muted)';
    case 'waiting': return 'var(--warning)';
    default: return 'var(--text-muted)';
  }
}

function stepStatusIcon(status: WorkflowStepStatus) {
  const color = stepStatusColor(status);
  switch (status) {
    case 'running': return <Loader2 size={14} style={{ color, animation: 'spin 1s linear infinite' }} />;
    case 'completed': return <CheckCircle size={14} style={{ color }} />;
    case 'failed': return <XCircle size={14} style={{ color }} />;
    case 'skipped': return <SkipForward size={14} style={{ color }} />;
    case 'waiting': return <PauseCircle size={14} style={{ color }} />;
    default: return <Clock size={14} style={{ color }} />;
  }
}

function stepTypeLabel(type: string): string {
  switch (type) {
    case 'claude_prompt': return 'Prompt';
    case 'validation': return 'Validation';
    case 'judge': return 'Judge';
    case 'gate': return 'Gate';
    case 'aggregate': return 'Score';
    default: return type;
  }
}

interface WorkflowDetailViewProps {
  workflow: Workflow;
}

const WorkflowDetailView: React.FC<WorkflowDetailViewProps> = ({ workflow }) => {
  const setActiveWorkflowId = useStore((s) => s.setActiveWorkflowId);
  const steps = useStore((s) => s.workflowSteps[workflow.id] ?? EMPTY_STEPS);
  const setWorkflowSteps = useStore((s) => s.setWorkflowSteps);
  const updateWorkflow = useStore((s) => s.updateWorkflow);
  const updateWorkflowStep = useStore((s) => s.updateWorkflowStep);
  const appendStepStream = useStore((s) => s.appendStepStream);
  const addDetectedAsset = useStore((s) => s.addDetectedAsset);
  const updateAssetStatus = useStore((s) => s.updateAssetStatus);
  const setWorkflowScore = useStore((s) => s.setWorkflowScore);
  const assets = useStore((s) => s.workflowAssets[workflow.id] ?? EMPTY_ASSETS);
  const compositeScore = useStore((s) => s.workflowScores[workflow.id] ?? null);

  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [showAssets, setShowAssets] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('dag');
  const [leftWidth, setLeftWidth] = useState(300);
  const [fileBrowserPath, setFileBrowserPath] = useState<string | null>(null);
  const isDragging = useRef(false);

  const isRunning = workflow.status === 'running';

  // Load steps on mount
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    api.getSteps(workflow.id).then((s: WorkflowStep[]) => {
      setWorkflowSteps(workflow.id, s);
      // Auto-select the first running step, or the first step
      const running = s.find((st: WorkflowStep) => st.status === 'running');
      const first = running ?? s[0];
      if (first && !selectedStepId) setSelectedStepId(first.id);
    }).catch(console.error);
  }, [workflow.id, setWorkflowSteps]);

  // Load assets on mount from DB
  const setWorkflowAssets = useStore((s) => s.setWorkflowAssets);
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    api.getAssets(workflow.id).then((a: any[]) => {
      if (a && a.length > 0) {
        setWorkflowAssets(workflow.id, a);
      }
    }).catch(console.error);
  }, [workflow.id, setWorkflowAssets]);

  // Elapsed timer
  useEffect(() => {
    const startTime = workflow.resumedAt ?? workflow.createdAt;
    const tick = () => setElapsed(Date.now() - startTime);
    tick();
    if (!isRunning) return;
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [workflow.createdAt, workflow.resumedAt, isRunning]);

  // Stable refs for store actions and local setters to prevent useEffect re-running
  const actionsRef = useRef({ updateWorkflowStep, appendStepStream, addDetectedAsset, updateAssetStatus, setWorkflowScore, setWorkflowAssets, setWorkflowSteps, updateWorkflow, setSelectedStepId });
  actionsRef.current = { updateWorkflowStep, appendStepStream, addDetectedAsset, updateAssetStatus, setWorkflowScore, setWorkflowAssets, setWorkflowSteps, updateWorkflow, setSelectedStepId };

  // Subscribe to IPC events — only re-subscribe when workflow.id changes
  // Detail-view specific subscriptions (auto-select step, reload on complete)
  // Streaming and step updates are handled globally by WorkflowPanel
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    const wId = workflow.id;
    const removers: (() => void)[] = [];

    // Auto-select the running step so streaming output is immediately visible
    removers.push(api.onStepStart?.((data: { workflowId: string; stepId: string }) => {
      if (data.workflowId !== wId) return;
      actionsRef.current.setSelectedStepId(data.stepId);
    }));

    // Reload all data on workflow completion (steps, assets, scores)
    removers.push(api.onComplete?.((data: { workflowId: string; score: any }) => {
      if (data.workflowId !== wId) return;
      if (data.score) actionsRef.current.setWorkflowScore(wId, data.score);
      api.getSteps(wId).then((s: WorkflowStep[]) => {
        actionsRef.current.setWorkflowSteps(wId, s);
      }).catch(console.error);
      api.getAssets(wId).then((a: DetectedAsset[]) => {
        actionsRef.current.setWorkflowAssets(wId, a);
      }).catch(console.error);
    }));

    return () => { removers.forEach((r) => r?.()); };
  }, [workflow.id]);

  const handleCancel = useCallback(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    api.cancelWorkflow(workflow.id).catch(console.error);
  }, [workflow.id]);

  const handleResume = useCallback(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    api.resumeWorkflow(workflow.id).catch(console.error);
  }, [workflow.id]);

  const handleBack = useCallback(() => {
    setActiveWorkflowId(null);
  }, [setActiveWorkflowId]);

  // Resizable divider drag handler
  const handleDividerMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isDragging.current = true;
    const startX = e.clientX;
    const startWidth = leftWidth;
    const onMouseMove = (ev: MouseEvent) => {
      if (!isDragging.current) return;
      const newWidth = Math.max(200, Math.min(600, startWidth + (ev.clientX - startX)));
      setLeftWidth(newWidth);
    };
    const onMouseUp = () => {
      isDragging.current = false;
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, [leftWidth]);

  const selectedStep = selectedStepId ? steps.find((s) => s.id === selectedStepId) ?? null : null;

  // Extract workspace host from any asset that has a URL
  const workspaceHost = useMemo(() => {
    const assetWithUrl = assets.find((a: DetectedAsset) => a.assetUrl);
    if (!assetWithUrl?.assetUrl) return null;
    try { return new URL(assetWithUrl.assetUrl).origin; } catch { return null; }
  }, [assets]);

  const statusColor = workflow.status === 'completed' ? 'var(--success)'
    : workflow.status === 'failed' ? 'var(--error)'
    : workflow.status === 'cancelled' ? 'var(--warning)'
    : 'var(--accent)';

  return (
    <div style={styles.container}>
      {/* Top bar */}
      <div style={styles.topBar}>
        <div style={styles.topBarLeft}>
          <button style={styles.backButton} onClick={handleBack} title="Back to workflow list">
            <ArrowLeft size={13} />
          </button>
          <span style={styles.workflowName}>{workflow.name}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: statusColor, fontWeight: 600 }}>
            {workflow.status}
          </span>
          <span style={styles.progressText}>
            {workflow.completedSteps}/{workflow.totalSteps} steps
          </span>
          {workflow.skillName && (
            <span style={{ fontSize: 10, fontWeight: 600, color: 'var(--accent)', padding: '2px 8px', background: 'color-mix(in srgb, var(--accent) 10%, transparent)', borderRadius: 3, border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)' }}
              title={`Skill: ${workflow.skillName}${workflow.skillVersionId ? ` (v${workflow.skillVersionId.slice(0, 8)})` : ''}`}>
              {workflow.skillName}
            </span>
          )}
          {workflow.runId && (
            <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: '"Geist Mono", "SF Mono", monospace', padding: '2px 6px', background: 'var(--bg-l2)', borderRadius: 3 }}>
              {workflow.runId}
            </span>
          )}
          {workspaceHost && (
            <a
              href={workspaceHost}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                fontSize: 10,
                color: 'var(--accent)',
                textDecoration: 'none',
              }}
            >
              <ExternalLink size={9} />
              {workspaceHost.replace('https://', '')}
            </a>
          )}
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
          {(workflow.status === 'paused' || workflow.status === 'failed') && (
            <button style={styles.resumeButton} onClick={handleResume}>
              <RotateCcw size={13} />
              Resume
            </button>
          )}
          {compositeScore ? (
            <span
              style={styles.scoreBadge}
              title={`Overall: ${compositeScore.overall.toFixed(1)}/10`}
            >
              Score: {compositeScore.overall.toFixed(1)}
            </span>
          ) : workflow.compositeScore !== null ? (
            <span style={styles.scoreBadge}>
              Score: {workflow.compositeScore.toFixed(1)}/10
            </span>
          ) : null}
        </div>
      </div>

      {/* Main body: split layout */}
      <div style={{ ...styles.body, gridTemplateColumns: `${leftWidth}px 4px 1fr` }}>
        {/* Left: step timeline / DAG */}
        <div style={styles.leftPanel}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 8px 8px' }}>
            <span style={styles.sectionHeaderInline}>Steps</span>
            <div style={styles.viewToggle}>
              <button
                style={{
                  ...styles.viewToggleBtn,
                  ...(viewMode === 'dag' ? styles.viewToggleBtnActive : {}),
                }}
                onClick={() => setViewMode('dag')}
              >
                DAG
              </button>
              <button
                style={{
                  ...styles.viewToggleBtn,
                  ...(viewMode === 'timeline' ? styles.viewToggleBtnActive : {}),
                }}
                onClick={() => setViewMode('timeline')}
              >
                Timeline
              </button>
            </div>
          </div>

          {viewMode === 'dag' ? (
            <WorkflowDAGView
              steps={steps}
              selectedStepId={selectedStepId}
              onSelectStep={(step) => setSelectedStepId(step.id)}
            />
          ) : (
            <div style={styles.stepList}>
              {steps.map((step, idx) => {
                const isSelected = step.id === selectedStepId;
                return (
                  <div
                    key={step.id}
                    style={{
                      ...styles.stepItem,
                      background: isSelected ? 'var(--bg-l3)' : 'transparent',
                      borderLeft: `3px solid ${stepStatusColor(step.status)}`,
                    }}
                    onClick={() => setSelectedStepId(step.id)}
                    onMouseEnter={(e) => { if (!isSelected) e.currentTarget.style.background = 'var(--bg-l2)'; }}
                    onMouseLeave={(e) => { if (!isSelected) e.currentTarget.style.background = 'transparent'; }}
                  >
                    <div style={styles.stepItemHeader}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {stepStatusIcon(step.status)}
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
                          {step.name}
                        </span>
                      </div>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' as const, letterSpacing: '0.3px' }}>
                        {stepTypeLabel(step.type)}
                      </span>
                    </div>
                    <div style={styles.stepItemMeta}>
                      <span style={{ fontSize: 11, color: stepStatusColor(step.status) }}>
                        {step.status}
                      </span>
                      {step.durationMs !== null && (
                        <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: '"Geist Mono", "SF Mono", monospace' }}>
                          {formatElapsed(step.durationMs)}
                        </span>
                      )}
                      {step.score !== null && (
                        <span style={{ fontSize: 11, fontWeight: 600, color: step.score >= 7 ? 'var(--success)' : step.score >= 4 ? 'var(--warning)' : 'var(--error)' }}>
                          {step.score.toFixed(1)}/10
                        </span>
                      )}
                    </div>
                    {/* Timeline connector */}
                    {idx < steps.length - 1 && (
                      <div style={styles.connector} />
                    )}
                  </div>
                );
              })}
              {steps.length === 0 && (
                <div style={{ padding: 20, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' as const }}>
                  {isRunning ? 'Loading steps...' : 'No steps defined.'}
                </div>
              )}
            </div>
          )}

          {/* Asset registry */}
          {assets.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <button
                onClick={() => setShowAssets(!showAssets)}
                style={styles.assetToggle}
              >
                <span>{showAssets ? 'Hide' : 'Show'} Assets ({assets.length})</span>
              </button>
              {showAssets && <AssetRegistryPanel assets={assets} onOpenFile={setFileBrowserPath} />}
            </div>
          )}

          {/* Ground Truth */}
          <GroundTruthPanel
            workflowId={workflow.id}
            workflowDefinitionId={(() => {
              try {
                const def = JSON.parse(workflow.definitionJson);
                return def.id || workflow.id;
              } catch { return workflow.id; }
            })()}
            workflowName={workflow.name}
            isComplete={workflow.status === 'completed'}
          />
        </div>

        {/* Resizable divider */}
        <div
          style={styles.divider}
          onMouseDown={handleDividerMouseDown}
        />

        {/* Right: step detail */}
        <div style={styles.rightPanel}>
          {selectedStep ? (
            <WorkflowStepDetail step={selectedStep} workflowId={workflow.id} />
          ) : (
            <div style={styles.noSelection}>
              <Play size={32} strokeWidth={1} color="var(--text-muted)" />
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Select a step to view details
              </div>
            </div>
          )}
        </div>
      </div>

      {/* File browser modal */}
      {fileBrowserPath && (
        <FileBrowser filePath={fileBrowserPath} onClose={() => setFileBrowserPath(null)} />
      )}
    </div>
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
  workflowName: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
    flexShrink: 0,
  },
  progressText: {
    fontSize: 12,
    color: 'var(--text-muted)',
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
  resumeButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '5px 10px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  scoreBadge: {
    fontSize: 12,
    fontWeight: 700,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    color: 'var(--success)',
    padding: '3px 8px',
    background: 'color-mix(in srgb, var(--success) 10%, transparent)',
    borderRadius: 4,
  },
  body: {
    flex: 1,
    display: 'grid',
    gridTemplateColumns: '300px 4px 1fr',
    minHeight: 0,
    overflow: 'hidden',
  },
  divider: {
    background: 'var(--border)',
    width: 4,
    cursor: 'col-resize',
    transition: 'background 150ms ease',
    // Hover effect via onMouseEnter/Leave would need state, so just use a wider hit area
  },
  leftPanel: {
    display: 'flex',
    flexDirection: 'column',
    padding: 12,
    overflowY: 'auto',
  },
  rightPanel: {
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  sectionHeader: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
    padding: '4px 8px 8px',
  },
  sectionHeaderInline: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  viewToggle: {
    display: 'flex',
    gap: 2,
    background: 'var(--bg-l1)',
    borderRadius: 4,
    padding: 2,
    border: '1px solid var(--border)',
  },
  viewToggleBtn: {
    fontSize: 10,
    fontWeight: 500,
    padding: '3px 8px',
    border: 'none',
    borderRadius: 3,
    cursor: 'pointer',
    background: 'transparent',
    color: 'var(--text-muted)',
    fontFamily: 'inherit',
  },
  viewToggleBtnActive: {
    background: 'var(--bg-l2)',
    color: 'var(--accent)',
    fontWeight: 600,
  },
  stepList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
  },
  stepItem: {
    position: 'relative' as const,
    padding: '10px 12px',
    borderRadius: 4,
    cursor: 'pointer',
    transition: 'background 100ms ease-out',
    marginBottom: 2,
  },
  stepItemHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  stepItemMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    paddingLeft: 22,
  },
  connector: {
    position: 'absolute' as const,
    left: 18,
    bottom: -4,
    width: 2,
    height: 6,
    background: 'var(--border)',
  },
  assetToggle: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 8px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--text-secondary)',
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
    width: '100%',
  },
  noSelection: {
    display: 'flex',
    flexDirection: 'column' as const,
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    gap: 12,
  },
};

export default WorkflowDetailView;
