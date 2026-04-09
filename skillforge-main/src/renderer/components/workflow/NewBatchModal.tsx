import React, { useState, useEffect, useCallback } from 'react';
import { X, Layers, Plus } from 'lucide-react';
import SkillInput from './SkillInput';
import { useStore } from '../../store';
import type { SkillBConfig } from '@shared/types';

const MODELS = [
  { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
  { value: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
  { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' },
];

const TIMEOUTS = [
  { value: 60000, label: '1 minute' },
  { value: 120000, label: '2 minutes' },
  { value: 180000, label: '3 minutes' },
  { value: 300000, label: '5 minutes' },
  { value: 600000, label: '10 minutes' },
  { value: 900000, label: '15 minutes' },
];

const NewBatchModal: React.FC = () => {
  const show = useStore((s) => s.showBatchModal);
  const setShow = useStore((s) => s.setShowBatchModal);
  const addBatch = useStore((s) => s.addBatch);
  const setActiveBatchId = useStore((s) => s.setActiveBatchId);

  const [batchName, setBatchName] = useState('');
  const [skillA, setSkillA] = useState<SkillBConfig | null>(null);
  const [skillB, setSkillB] = useState<SkillBConfig | null>(null);
  const [prompts, setPrompts] = useState<string[]>(['', '']);
  const [model, setModel] = useState('claude-sonnet-4-6');
  const [timeoutMs, setTimeoutMs] = useState(300000);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (show) {
      setBatchName('');
      setSkillA(null);
      setSkillB(null);
      setPrompts(['', '']);
      setModel('claude-sonnet-4-6');
      setTimeoutMs(300000);
      setSubmitting(false);
      setError(null);
    }
  }, [show]);

  const handleClose = useCallback(() => {
    setShow(false);
  }, [setShow]);

  const handlePromptChange = useCallback((index: number, value: string) => {
    setPrompts((prev) => {
      const next = [...prev];
      next[index] = value;
      return next;
    });
  }, []);

  const handlePromptRemove = useCallback((index: number) => {
    setPrompts((prev) => {
      if (prev.length <= 2) return prev;
      return prev.filter((_, i) => i !== index);
    });
  }, []);

  const handlePromptAdd = useCallback(() => {
    setPrompts((prev) => [...prev, '']);
  }, []);

  const handleSubmit = useCallback(async () => {
    setError(null);
    if (!batchName.trim()) { setError('Please enter a batch name'); return; }
    if (!skillA?.skillName) { setError('Please select Skill A'); return; }
    if (!skillB?.skillName) { setError('Please select Skill B'); return; }
    const validPrompts = prompts.filter((p) => p.trim());
    if (validPrompts.length < 2) { setError('At least 2 prompts are required'); return; }

    setSubmitting(true);

    const api = (window as any).workflowAPI;
    if (!api?.startBatch) {
      setError('Batch API not available');
      setSubmitting(false);
      return;
    }

    try {
      const batch = await api.startBatch({
        name: batchName.trim(),
        prompts: validPrompts,
        skillA,
        skillB,
        model,
        timeoutMs,
      });
      addBatch(batch);
      setActiveBatchId(batch.id);
      handleClose();
    } catch (err: any) {
      setError(err.message || 'Failed to start batch');
      setSubmitting(false);
    }
  }, [batchName, skillA, skillB, prompts, model, timeoutMs, addBatch, setActiveBatchId, handleClose]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      handleClose();
    }
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSubmit();
    }
  }, [handleClose, handleSubmit]);

  if (!show) return null;

  const validPrompts = prompts.filter((p) => p.trim());
  const canSubmit = batchName.trim() && skillA?.skillName && skillB?.skillName && validPrompts.length >= 2 && !submitting;

  return (
    <div style={styles.backdrop} onClick={handleClose} onKeyDown={handleKeyDown}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div style={styles.header}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Layers size={14} style={{ color: 'var(--accent)' }} />
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>New Batch Comparison</span>
          </div>
          <button style={styles.closeButton} onClick={handleClose}>
            <X size={14} />
          </button>
        </div>

        <div style={styles.body}>
          <div style={styles.field}>
            <label style={styles.label}>Batch Name</label>
            <input
              style={styles.input}
              type="text"
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="e.g. Regression test suite v2"
              autoFocus
            />
          </div>

          <div style={styles.field}>
            <label style={styles.label}>
              <span style={{ color: 'var(--accent)' }}>A</span> — Skill A
            </label>
            <SkillInput value={skillA} onChange={setSkillA} />
          </div>

          <div style={styles.field}>
            <label style={styles.label}>
              <span style={{ color: 'var(--warning)' }}>B</span> — Skill B
            </label>
            <SkillInput value={skillB} onChange={setSkillB} />
          </div>

          <div style={styles.field}>
            <label style={styles.label}>Test Prompts ({validPrompts.length} valid)</label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {prompts.map((prompt, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <span style={styles.promptNumber}>#{i + 1}</span>
                  <textarea
                    style={styles.textarea}
                    value={prompt}
                    onChange={(e) => handlePromptChange(i, e.target.value)}
                    placeholder="Describe the task to evaluate..."
                    rows={2}
                  />
                  {prompts.length > 2 && (
                    <button
                      style={styles.removeButton}
                      onClick={() => handlePromptRemove(i)}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              ))}
              <button style={styles.addButton} onClick={handlePromptAdd}>
                <Plus size={14} />
                Add Prompt
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ ...styles.field, flex: 1 }}>
              <label style={styles.label}>Model</label>
              <select
                style={styles.select}
                value={model}
                onChange={(e) => setModel(e.target.value)}
              >
                {MODELS.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </div>
            <div style={{ ...styles.field, flex: 1 }}>
              <label style={styles.label}>Timeout</label>
              <select
                style={styles.select}
                value={timeoutMs}
                onChange={(e) => setTimeoutMs(Number(e.target.value))}
              >
                {TIMEOUTS.map((t) => (
                  <option key={t.value} value={t.value}>{t.label}</option>
                ))}
              </select>
            </div>
          </div>

          {error && (
            <div style={styles.error}>{error}</div>
          )}
        </div>

        <div style={styles.footer}>
          <button style={styles.cancelBtn} onClick={handleClose}>
            Cancel
          </button>
          <button
            style={{
              ...styles.submitBtn,
              ...(canSubmit ? {} : { opacity: 0.4, cursor: 'not-allowed' }),
            }}
            disabled={!canSubmit}
            onClick={handleSubmit}
          >
            <Layers size={13} />
            Run Batch
          </button>
        </div>
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  backdrop: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.5)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  modal: {
    width: 620,
    maxWidth: '90vw',
    maxHeight: '85vh',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 16px 48px rgba(0, 0, 0, 0.4)',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 16px',
    borderBottom: '1px solid var(--border)',
  },
  closeButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 24,
    height: 24,
    background: 'transparent',
    border: 'none',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
  },
  body: {
    padding: 16,
    display: 'flex',
    flexDirection: 'column',
    gap: 14,
    overflowY: 'auto',
    flex: 1,
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  label: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
  },
  input: {
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
    transition: 'border-color 100ms ease-out',
  },
  textarea: {
    flex: 1,
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
    resize: 'vertical' as const,
    minHeight: 48,
    transition: 'border-color 100ms ease-out',
  },
  promptNumber: {
    fontSize: 11,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--text-muted)',
    paddingTop: 8,
    flexShrink: 0,
    width: 24,
    textAlign: 'right',
  },
  removeButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 26,
    height: 26,
    marginTop: 5,
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
    flexShrink: 0,
  },
  addButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: '8px 0',
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: 'var(--text-muted)',
    background: 'transparent',
    border: '1px dashed var(--border)',
    borderRadius: 6,
    cursor: 'pointer',
  },
  select: {
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
    cursor: 'pointer',
    appearance: 'none' as const,
    backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%238b8b8b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E\")",
    backgroundRepeat: 'no-repeat',
    backgroundPosition: 'right 10px center',
    paddingRight: 28,
  },
  error: {
    fontSize: 12,
    color: 'var(--error)',
    padding: '6px 10px',
    background: 'color-mix(in srgb, var(--error) 8%, transparent)',
    borderRadius: 4,
  },
  footer: {
    display: 'flex',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 8,
    padding: '12px 16px',
    borderTop: '1px solid var(--border)',
  },
  cancelBtn: {
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: 'var(--text-secondary)',
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 6,
    padding: '8px 16px',
    cursor: 'pointer',
  },
  submitBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 12,
    fontWeight: 600,
    fontFamily: 'inherit',
    color: '#fff',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 6,
    padding: '8px 20px',
    cursor: 'pointer',
  },
};

export default NewBatchModal;
