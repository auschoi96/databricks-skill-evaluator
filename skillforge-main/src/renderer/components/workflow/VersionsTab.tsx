import React, { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Tag, GitCompare, Clock, Hash, RefreshCw } from 'lucide-react';
import type { TaggedVersion } from '../../../shared/types';

interface Props {
  skillDir?: string;
}

export default function VersionsTab({ skillDir }: Props) {
  const [versions, setVersions] = useState<TaggedVersion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTagModal, setShowTagModal] = useState(false);

  const loadVersions = useCallback(async () => {
    if (!skillDir) return;
    setLoading(true);
    setError(null);
    try {
      const api = (window as any).evalSuiteAPI;
      if (!api) {
        setError('Eval Suite API not available');
        return;
      }
      const result = await api.listVersions(skillDir);
      setVersions(result?.versions || []);
    } catch (e: any) {
      setError(e.message || 'Failed to load versions');
    } finally {
      setLoading(false);
    }
  }, [skillDir]);

  useEffect(() => {
    loadVersions();
  }, [loadVersions]);

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <Tag size={14} style={{ color: 'var(--accent)' }} />
          <span style={{ fontSize: 13, fontWeight: 600 }}>Tagged Versions</span>
          {versions.length > 0 && (
            <span style={styles.count}>{versions.length}</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button style={styles.refreshButton} onClick={loadVersions} disabled={loading}>
            <RefreshCw size={12} style={{ animation: loading ? 'spin 1s linear infinite' : 'none' }} />
          </button>
          <button style={styles.tagButton} onClick={() => setShowTagModal(true)}>
            <Tag size={12} />
            Tag Version
          </button>
        </div>
      </div>

      {error && (
        <div style={styles.errorBanner}>{error}</div>
      )}

      {!skillDir && (
        <div style={styles.emptyState}>
          <Tag size={24} style={{ color: 'var(--text-muted)' }} />
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            Select a skill directory to view tagged versions
          </span>
        </div>
      )}

      {skillDir && versions.length === 0 && !loading && !error && (
        <div style={styles.emptyState}>
          <Tag size={24} style={{ color: 'var(--text-muted)' }} />
          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>No tagged versions yet</span>
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            Run an evaluation, then tag it with a version label
          </span>
        </div>
      )}

      <div style={styles.list}>
        <AnimatePresence>
          {versions.map((v, i) => (
            <motion.div
              key={v.mlflow_run_id}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ delay: i * 0.05 }}
              style={styles.card}
            >
              <div style={styles.cardHeader}>
                <Tag size={12} style={{ color: 'var(--accent)' }} />
                <span style={{ fontWeight: 600, fontSize: 13 }}>{v.version_label}</span>
                {v.composite_score !== undefined && (
                  <span style={{
                    marginLeft: 'auto',
                    fontFamily: '"Geist Mono", monospace',
                    fontSize: 14,
                    fontWeight: 700,
                    color: v.composite_score >= 0.8 ? 'var(--success)' : v.composite_score >= 0.5 ? 'var(--warning)' : 'var(--error)',
                  }}>
                    {(v.composite_score * 100).toFixed(0)}%
                  </span>
                )}
              </div>

              <div style={styles.cardMeta}>
                <div style={styles.metaItem}>
                  <Clock size={10} />
                  <span>{v.start_time ? new Date(v.start_time).toLocaleDateString() : '—'}</span>
                </div>
                <div style={styles.metaItem}>
                  <Hash size={10} />
                  <span>{v.content_hash?.slice(0, 8) || '—'}</span>
                </div>
                <div style={styles.metaItem}>
                  <span style={{ fontFamily: '"Geist Mono", monospace' }}>{v.mlflow_run_id?.slice(0, 12)}</span>
                </div>
              </div>

              {/* Per-level scores if available */}
              <div style={styles.levelScores}>
                {['unit', 'integration', 'static', 'thinking', 'output'].map(level => {
                  const score = v[`${level}_score`];
                  if (score === undefined) return null;
                  return (
                    <div key={level} style={styles.levelPill}>
                      <span style={{ fontSize: 9, color: 'var(--text-muted)' }}>L{['unit','integration','static','thinking','output'].indexOf(level)+1}</span>
                      <span style={{
                        fontSize: 10, fontFamily: '"Geist Mono", monospace',
                        color: score >= 0.8 ? 'var(--success)' : score >= 0.5 ? 'var(--warning)' : 'var(--error)',
                      }}>
                        {(score * 100).toFixed(0)}%
                      </span>
                    </div>
                  );
                })}
              </div>

              <div style={styles.cardActions}>
                <button
                  style={styles.compareButton}
                  onClick={() => {
                    const api = (window as any).evalSuiteAPI;
                    if (api && skillDir) {
                      api.startEval(skillDir, ['unit', 'static', 'output'], {
                        baselineVersionLabel: v.version_label,
                      });
                    }
                  }}
                >
                  <GitCompare size={10} />
                  Compare Against
                </button>
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {/* Tag Version Modal */}
      <AnimatePresence>
        {showTagModal && (
          <TagVersionModal
            skillDir={skillDir || ''}
            onClose={() => setShowTagModal(false)}
            onTagged={() => {
              setShowTagModal(false);
              loadVersions();
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function TagVersionModal({ skillDir, onClose, onTagged }: {
  skillDir: string;
  onClose: () => void;
  onTagged: () => void;
}) {
  const [label, setLabel] = useState('');
  const [runId, setRunId] = useState('');
  const [loading, setLoading] = useState(false);

  const handleTag = async () => {
    if (!label || !runId) return;
    setLoading(true);
    try {
      const api = (window as any).evalSuiteAPI;
      await api.tagVersion(skillDir, label, runId);
      onTagged();
    } catch (e) {
      console.error('Tag failed:', e);
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      style={styles.modalOverlay}
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.95, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.95, opacity: 0 }}
        style={styles.modal}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>Tag Version</div>

        <div style={styles.formGroup}>
          <label style={styles.label}>Version Label</label>
          <input
            style={styles.input}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder='e.g., v1.0, production, before-refactor'
          />
        </div>

        <div style={styles.formGroup}>
          <label style={styles.label}>MLflow Run ID</label>
          <input
            style={styles.input}
            value={runId}
            onChange={(e) => setRunId(e.target.value)}
            placeholder='From a previous evaluation run'
          />
        </div>

        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
          <button style={styles.cancelButton} onClick={onClose}>Cancel</button>
          <button
            style={{ ...styles.tagButton, opacity: (!label || !runId || loading) ? 0.5 : 1 }}
            onClick={handleTag}
            disabled={!label || !runId || loading}
          >
            {loading ? 'Tagging...' : 'Tag'}
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  container: { display: 'flex', flexDirection: 'column', gap: 10, height: '100%' },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px' },
  headerLeft: { display: 'flex', alignItems: 'center', gap: 6 },
  count: { fontSize: 10, padding: '1px 6px', borderRadius: 8, background: 'var(--bg-l2)', color: 'var(--text-muted)' },
  refreshButton: {
    display: 'flex', alignItems: 'center', padding: 6,
    background: 'var(--bg-l1)', border: '1px solid var(--border)', borderRadius: 4,
    color: 'var(--text-muted)', cursor: 'pointer',
  },
  tagButton: {
    display: 'flex', alignItems: 'center', gap: 4, padding: '4px 10px',
    background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: 4,
    fontSize: 11, fontWeight: 500, cursor: 'pointer',
  },
  errorBanner: {
    padding: '6px 10px', borderRadius: 4, fontSize: 11,
    background: 'color-mix(in srgb, var(--error) 10%, transparent)',
    color: 'var(--error)', border: '1px solid color-mix(in srgb, var(--error) 25%, transparent)',
  },
  emptyState: {
    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
    gap: 8, padding: 40, color: 'var(--text-muted)',
  },
  list: { display: 'flex', flexDirection: 'column', gap: 6, flex: 1, overflow: 'auto' },
  card: {
    display: 'flex', flexDirection: 'column', gap: 6, padding: 12,
    background: 'var(--bg-l1)', border: '1px solid var(--border)', borderRadius: 6,
  },
  cardHeader: { display: 'flex', alignItems: 'center', gap: 6 },
  cardMeta: { display: 'flex', gap: 12, fontSize: 10, color: 'var(--text-muted)' },
  metaItem: { display: 'flex', alignItems: 'center', gap: 3 },
  levelScores: { display: 'flex', gap: 6, flexWrap: 'wrap' },
  levelPill: {
    display: 'flex', alignItems: 'center', gap: 3, padding: '2px 6px',
    borderRadius: 4, background: 'var(--bg-l2)',
  },
  cardActions: { display: 'flex', gap: 6, marginTop: 4 },
  compareButton: {
    display: 'flex', alignItems: 'center', gap: 4, padding: '3px 8px',
    background: 'var(--bg-l2)', border: '1px solid var(--border)', borderRadius: 4,
    fontSize: 10, color: 'var(--text-secondary)', cursor: 'pointer',
  },
  modalOverlay: {
    position: 'fixed', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(0,0,0,0.5)', zIndex: 100,
  },
  modal: {
    width: 400, padding: 20, background: 'var(--bg-l1)', border: '1px solid var(--border)',
    borderRadius: 10, boxShadow: '0 8px 32px rgba(0,0,0,0.3)',
  },
  formGroup: { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 10 },
  label: { fontSize: 11, fontWeight: 500, color: 'var(--text-secondary)' },
  input: {
    padding: '6px 10px', fontSize: 12, background: 'var(--bg-l0)', color: 'var(--text-primary)',
    border: '1px solid var(--border)', borderRadius: 4, outline: 'none',
  },
  cancelButton: {
    padding: '4px 10px', background: 'var(--bg-l2)', border: '1px solid var(--border)',
    borderRadius: 4, fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer',
  },
};
