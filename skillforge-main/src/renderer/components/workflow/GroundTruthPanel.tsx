import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { BookmarkPlus, CheckCircle, XCircle, Loader2, Trash2, ChevronDown, ChevronRight, FileCheck, Database, FileText } from 'lucide-react';
import type { GroundTruth, GroundTruthResult } from '@shared/types';

/** "Record as Ground Truth" button + ground truth list for a workflow */
interface GroundTruthPanelProps {
  workflowId: string;
  workflowDefinitionId: string;
  workflowName: string;
  isComplete: boolean;
}

const GroundTruthPanel: React.FC<GroundTruthPanelProps> = ({
  workflowId,
  workflowDefinitionId,
  workflowName,
  isComplete,
}) => {
  const [groundTruths, setGroundTruths] = useState<GroundTruth[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordName, setRecordName] = useState('');
  const [recordDesc, setRecordDesc] = useState('');
  const [showRecordForm, setShowRecordForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(true);

  // Load ground truths for this workflow definition
  useEffect(() => {
    const api = (window as any).groundTruthAPI;
    if (!api) return;
    api.list(workflowDefinitionId).then((gts: GroundTruth[]) => {
      setGroundTruths(gts);
    }).catch(() => {});
  }, [workflowDefinitionId]);

  const handleRecord = useCallback(async () => {
    const api = (window as any).groundTruthAPI;
    if (!api) return;
    if (!recordName.trim()) {
      setError('Please enter a name for the ground truth');
      return;
    }
    setError(null);
    setRecording(true);
    try {
      const gt = await api.record(workflowId, recordName.trim(), recordDesc.trim() || undefined);
      setGroundTruths((prev) => [gt, ...prev]);
      setRecordName('');
      setRecordDesc('');
      setShowRecordForm(false);
    } catch (err: any) {
      setError(err.message || 'Failed to record ground truth');
    } finally {
      setRecording(false);
    }
  }, [workflowId, recordName, recordDesc]);

  const handleDelete = useCallback(async (id: string) => {
    const api = (window as any).groundTruthAPI;
    if (!api) return;
    try {
      await api.delete(id);
      setGroundTruths((prev) => prev.filter((gt) => gt.id !== id));
    } catch { /* ignore */ }
  }, []);

  return (
    <div style={styles.container}>
      {/* Header */}
      <button
        style={styles.sectionToggle}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <BookmarkPlus size={12} style={{ color: 'var(--accent)' }} />
        <span style={styles.sectionLabel}>Ground Truth ({groundTruths.length})</span>
      </button>

      {expanded && (
        <div style={styles.body}>
          {/* Record button (only for completed workflows) */}
          {isComplete && !showRecordForm && (
            <button
              style={styles.recordButton}
              onClick={() => {
                setShowRecordForm(true);
                setRecordName(`${workflowName} - Ground Truth`);
              }}
            >
              <BookmarkPlus size={12} />
              Record as Ground Truth
            </button>
          )}

          {/* Record form */}
          {showRecordForm && (
            <div style={styles.recordForm}>
              <div style={styles.field}>
                <label style={styles.fieldLabel}>Name</label>
                <input
                  style={styles.input}
                  value={recordName}
                  onChange={(e) => setRecordName(e.target.value)}
                  placeholder="Ground truth name"
                  autoFocus
                />
              </div>
              <div style={styles.field}>
                <label style={styles.fieldLabel}>Description (optional)</label>
                <input
                  style={styles.input}
                  value={recordDesc}
                  onChange={(e) => setRecordDesc(e.target.value)}
                  placeholder="Brief description"
                />
              </div>
              <div style={styles.recordInfo}>
                Will capture all files written, assets created, and output patterns from this run.
              </div>
              {error && <div style={styles.error}>{error}</div>}
              <div style={styles.recordActions}>
                <button style={styles.cancelBtn} onClick={() => { setShowRecordForm(false); setError(null); }}>
                  Cancel
                </button>
                <button style={styles.saveBtn} onClick={handleRecord} disabled={recording}>
                  {recording ? (
                    <><Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} /> Recording...</>
                  ) : (
                    <><BookmarkPlus size={11} /> Record</>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Ground truth list */}
          {groundTruths.length > 0 && (
            <div style={styles.gtList}>
              {groundTruths.map((gt) => (
                <GroundTruthItem
                  key={gt.id}
                  groundTruth={gt}
                  workflowId={workflowId}
                  onDelete={() => handleDelete(gt.id)}
                />
              ))}
            </div>
          )}

          {groundTruths.length === 0 && !showRecordForm && (
            <div style={styles.emptyText}>
              No ground truths recorded for this workflow template yet.
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// -- Ground Truth Item with validate button --

interface GroundTruthItemProps {
  groundTruth: GroundTruth;
  workflowId: string;
  onDelete: () => void;
}

const GroundTruthItem: React.FC<GroundTruthItemProps> = ({ groundTruth, workflowId, onDelete }) => {
  const [validating, setValidating] = useState(false);
  const [result, setResult] = useState<GroundTruthResult | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);

  const handleValidate = useCallback(async () => {
    const api = (window as any).groundTruthAPI;
    if (!api) return;
    setValidating(true);
    try {
      const res = await api.validate(groundTruth.id, workflowId);
      setResult(res);
      setShowDetails(true);
    } catch (err: any) {
      console.error('Validation failed:', err);
    } finally {
      setValidating(false);
    }
  }, [groundTruth.id, workflowId]);

  const fileCount = groundTruth.expectedFiles.length;
  const assetCount = groundTruth.expectedAssets.length;
  const patternCount = groundTruth.expectedOutputPatterns.length;

  return (
    <div style={gtStyles.item}>
      <div style={gtStyles.itemHeader}>
        <div style={gtStyles.itemLeft}>
          <span style={gtStyles.itemName}>{groundTruth.name}</span>
          <div style={gtStyles.itemMeta}>
            {fileCount > 0 && (
              <span style={gtStyles.chip}>
                <FileText size={9} /> {fileCount} files
              </span>
            )}
            {assetCount > 0 && (
              <span style={gtStyles.chip}>
                <Database size={9} /> {assetCount} assets
              </span>
            )}
            {patternCount > 0 && (
              <span style={gtStyles.chip}>
                <FileCheck size={9} /> {patternCount} patterns
              </span>
            )}
          </div>
        </div>
        <div style={gtStyles.itemActions}>
          {result ? (
            <span style={{
              ...gtStyles.resultBadge,
              color: result.passed ? 'var(--success)' : 'var(--error)',
              background: result.passed
                ? 'rgba(var(--success-rgb, 34, 197, 94), 0.12)'
                : 'rgba(var(--error-rgb, 239, 68, 68), 0.12)',
            }}>
              {result.passed ? <CheckCircle size={10} /> : <XCircle size={10} />}
              {result.passed ? 'PASS' : 'FAIL'} ({result.score.toFixed(1)}/10)
            </span>
          ) : (
            <button
              style={gtStyles.validateBtn}
              onClick={handleValidate}
              disabled={validating}
            >
              {validating ? (
                <Loader2 size={10} style={{ animation: 'spin 1s linear infinite' }} />
              ) : (
                <FileCheck size={10} />
              )}
              {validating ? 'Validating...' : 'Validate'}
            </button>
          )}
          {deleteConfirm ? (
            <div style={{ display: 'flex', gap: 3 }}>
              <button style={gtStyles.confirmDeleteBtn} onClick={onDelete}>Yes</button>
              <button style={gtStyles.cancelDeleteBtn} onClick={() => setDeleteConfirm(false)}>No</button>
            </div>
          ) : (
            <button style={gtStyles.deleteBtn} onClick={() => setDeleteConfirm(true)}>
              <Trash2 size={10} />
            </button>
          )}
        </div>
      </div>

      {groundTruth.description && (
        <div style={gtStyles.description}>{groundTruth.description}</div>
      )}

      {/* Validation result details */}
      {result && showDetails && (
        <GroundTruthResultDetail result={result} onToggle={() => setShowDetails(!showDetails)} />
      )}
      {result && !showDetails && (
        <button
          style={gtStyles.toggleDetailBtn}
          onClick={() => setShowDetails(true)}
        >
          Show details
        </button>
      )}
    </div>
  );
};

// -- Ground Truth Result Detail --

export interface GroundTruthResultDetailProps {
  result: GroundTruthResult;
  onToggle?: () => void;
}

export const GroundTruthResultDetail: React.FC<GroundTruthResultDetailProps> = ({ result, onToggle }) => {
  const totalChecks = result.fileChecks.length + result.assetChecks.length + result.outputChecks.length;
  const passedChecks = result.fileChecks.filter(c => c.passed).length
    + result.assetChecks.filter(c => c.passed).length
    + result.outputChecks.filter(c => c.passed).length;

  return (
    <div style={detailStyles.container}>
      {/* Summary bar */}
      <div style={detailStyles.summaryBar}>
        <span style={{
          ...detailStyles.summaryBadge,
          color: result.passed ? 'var(--success)' : 'var(--error)',
        }}>
          {result.passed ? <CheckCircle size={12} /> : <XCircle size={12} />}
          {passedChecks}/{totalChecks} checks passed
        </span>
        <span style={detailStyles.scoreText}>
          Score: {result.score.toFixed(1)}/10
        </span>
        {onToggle && (
          <button style={detailStyles.hideBtn} onClick={onToggle}>Hide</button>
        )}
      </div>

      {/* File checks */}
      {result.fileChecks.length > 0 && (
        <div style={detailStyles.checkGroup}>
          <span style={detailStyles.checkGroupLabel}>
            <FileText size={10} /> File Checks
          </span>
          {result.fileChecks.map((check, i) => (
            <div key={i} style={detailStyles.checkRow}>
              {check.passed
                ? <CheckCircle size={11} style={{ color: 'var(--success)', flexShrink: 0 }} />
                : <XCircle size={11} style={{ color: 'var(--error)', flexShrink: 0 }} />
              }
              <span style={detailStyles.checkPath}>{check.path}</span>
              <span style={{
                ...detailStyles.checkStatus,
                color: check.passed ? 'var(--success)' : 'var(--error)',
              }}>
                {check.actual}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Asset checks */}
      {result.assetChecks.length > 0 && (
        <div style={detailStyles.checkGroup}>
          <span style={detailStyles.checkGroupLabel}>
            <Database size={10} /> Asset Checks
          </span>
          {result.assetChecks.map((check, i) => (
            <div key={i} style={detailStyles.checkRow}>
              {check.passed
                ? <CheckCircle size={11} style={{ color: 'var(--success)', flexShrink: 0 }} />
                : <XCircle size={11} style={{ color: 'var(--error)', flexShrink: 0 }} />
              }
              <span style={detailStyles.checkPath}>
                [{check.type}] {check.name}
              </span>
              <span style={{
                ...detailStyles.checkStatus,
                color: check.passed ? 'var(--success)' : 'var(--error)',
              }}>
                {check.actual}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Output pattern checks */}
      {result.outputChecks.length > 0 && (
        <div style={detailStyles.checkGroup}>
          <span style={detailStyles.checkGroupLabel}>
            <FileCheck size={10} /> Output Pattern Checks
          </span>
          {result.outputChecks.map((check, i) => (
            <div key={i} style={detailStyles.checkRow}>
              {check.passed
                ? <CheckCircle size={11} style={{ color: 'var(--success)', flexShrink: 0 }} />
                : <XCircle size={11} style={{ color: 'var(--error)', flexShrink: 0 }} />
              }
              <code style={detailStyles.checkPattern}>{check.pattern}</code>
              <span style={{
                ...detailStyles.checkStatus,
                color: check.passed ? 'var(--success)' : 'var(--error)',
              }}>
                {check.passed ? 'matched' : 'not found'}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// -- Styles --

const styles: Record<string, React.CSSProperties> = {
  container: {
    borderTop: '1px solid var(--border)',
  },
  sectionToggle: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    width: '100%',
    padding: '8px 10px',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
    color: 'var(--text-secondary)',
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  body: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: '0 10px 10px',
  },
  recordButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 12px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
    width: '100%',
    justifyContent: 'center',
  },
  recordForm: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 10,
    background: 'var(--bg-l2)',
    borderRadius: 6,
    border: '1px solid var(--border)',
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
  },
  fieldLabel: {
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
  },
  input: {
    padding: '4px 8px',
    fontSize: 12,
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 3,
    fontFamily: 'inherit',
    outline: 'none',
  },
  recordInfo: {
    fontSize: 10,
    color: 'var(--text-muted)',
    lineHeight: 1.4,
  },
  error: {
    fontSize: 11,
    color: 'var(--error)',
    padding: '4px 8px',
    background: 'color-mix(in srgb, var(--error) 8%, transparent)',
    borderRadius: 3,
  },
  recordActions: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 6,
  },
  cancelBtn: {
    padding: '4px 10px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--text-muted)',
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 3,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  saveBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '4px 12px',
    fontSize: 11,
    fontWeight: 600,
    color: '#FFFFFF',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 3,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  gtList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  emptyText: {
    fontSize: 11,
    color: 'var(--text-muted)',
    textAlign: 'center' as const,
    padding: '8px 0',
  },
};

const gtStyles: Record<string, React.CSSProperties> = {
  item: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 8,
    background: 'var(--bg-l2)',
    border: '1px solid var(--border)',
    borderRadius: 4,
  },
  itemHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  itemLeft: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    minWidth: 0,
    flex: 1,
  },
  itemName: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  itemMeta: {
    display: 'flex',
    gap: 6,
    flexWrap: 'wrap' as const,
  },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    fontSize: 9,
    padding: '1px 5px',
    borderRadius: 3,
    background: 'var(--bg-l3)',
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  itemActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    flexShrink: 0,
  },
  validateBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '3px 8px',
    fontSize: 10,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)',
    borderRadius: 3,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  resultBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '2px 6px',
    borderRadius: 3,
    fontSize: 10,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  deleteBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 20,
    height: 20,
    background: 'transparent',
    border: 'none',
    borderRadius: 3,
    color: 'var(--text-muted)',
    cursor: 'pointer',
  },
  confirmDeleteBtn: {
    fontSize: 9,
    padding: '2px 5px',
    background: 'var(--error)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 2,
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontWeight: 600,
  },
  cancelDeleteBtn: {
    fontSize: 9,
    padding: '2px 5px',
    background: 'transparent',
    color: 'var(--text-muted)',
    border: '1px solid var(--border)',
    borderRadius: 2,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  description: {
    fontSize: 10,
    color: 'var(--text-muted)',
    lineHeight: 1.3,
    padding: '0 2px',
  },
  toggleDetailBtn: {
    fontSize: 10,
    color: 'var(--accent)',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
    padding: 0,
    textAlign: 'left' as const,
  },
};

const detailStyles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 8,
    background: 'var(--bg-l0)',
    borderRadius: 4,
    border: '1px solid var(--border)',
  },
  summaryBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  summaryBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 11,
    fontWeight: 600,
  },
  scoreText: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    marginLeft: 'auto',
  },
  hideBtn: {
    fontSize: 10,
    color: 'var(--text-muted)',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  checkGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
  },
  checkGroupLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
    padding: '2px 0',
  },
  checkRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '2px 4px',
    fontSize: 11,
  },
  checkPath: {
    flex: 1,
    fontSize: 10,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    color: 'var(--text-secondary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  checkPattern: {
    flex: 1,
    fontSize: 10,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    color: 'var(--text-secondary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  checkStatus: {
    fontSize: 9,
    fontWeight: 500,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    flexShrink: 0,
  },
};

export default GroundTruthPanel;
