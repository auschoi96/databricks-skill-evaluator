import React, { useState, useEffect, useCallback } from 'react';
import { X, Plus, Trash2, Copy, ArrowUp, ArrowDown, Settings, Edit3, Lock } from 'lucide-react';
import type { JudgePerspective } from '@shared/types';

const EVIDENCE_SAMPLE = `Workflow: Single Pipeline [skill-name]
Status: completed
Duration: 312s
Composite Score: 7.3

--- Step: Create SDP Pipeline (claude_prompt) ---
Status: completed
Duration: 180s
Output:
I'll create an SDP pipeline with bronze/silver/gold layers...
(full Claude output — up to 3,000 chars per step)

Tool calls: 15
  - Skill
  - Read
  - mcp__databricks__execute_sql
  - Write
  - Bash

Files created/modified: 3
  File: src/bronze_orders.sql
  \`\`\`sql
  CREATE STREAMING TABLE bronze_orders AS ...
  \`\`\`
  File: src/silver_orders.sql
  (actual file contents — up to 2,000 chars per file, max 5 files)

--- Step: Deploy & Run (claude_prompt) ---
Status: completed
(same structure)

--- Detected Assets (6) ---
  pipeline: retail_pipeline (succeeded, validated)
  notebook: bronze_orders.sql (local file)
  bundle: databricks.yml (local file)`;

const EVIDENCE_DOCS = `## What is Evidence?

Evidence is **automatically assembled** from the workflow run. You don't need to configure it — the engine collects everything for you.

### What's included:
- **Step outputs** — full text output from each Claude session (up to 3,000 chars/step)
- **Tool events** — list of every tool Claude called (Bash, Read, Write, MCP tools, etc.)
- **File contents** — actual code files created by Claude (SQL, Python, YAML — up to 2,000 chars each, max 5 files/step)
- **Assets detected** — pipelines, jobs, dashboards, tables found via tool interception + terraform state
- **Validation results** — which assets passed/failed validation checks
- **Workflow metadata** — status, duration, composite score

### Variables available in your template:
| Variable | Content |
|----------|---------|
| \`{{perspective_name}}\` | Your perspective's name |
| \`{{perspective_description}}\` | Your perspective's description |
| \`{{criteria_list}}\` | Numbered list of your evaluation criteria |
| \`{{skill_a_name}}\` | Name of Skill A being tested |
| \`{{skill_b_name}}\` | Name of Skill B being tested |
| \`{{evidence_a}}\` | Full evidence from Skill A's workflow run |
| \`{{evidence_b}}\` | Full evidence from Skill B's workflow run |`;

// -- PerspectiveEditor Modal --

interface PerspectiveEditorProps {
  perspective?: JudgePerspective | null;
  onSave: () => void;
  onClose: () => void;
}

const PerspectiveEditor: React.FC<PerspectiveEditorProps> = ({ perspective, onSave, onClose }) => {
  const isEdit = !!perspective && !perspective.isBuiltIn;
  const isBuiltIn = !!perspective?.isBuiltIn;
  const api = (window as any).judgeAPI;

  const [name, setName] = useState(perspective?.name ?? '');
  const [description, setDescription] = useState(perspective?.description ?? '');
  const [criteria, setCriteria] = useState<string[]>(perspective?.evaluationCriteria ?? ['']);
  const [promptTemplate, setPromptTemplate] = useState(perspective?.promptTemplate ?? '');
  const [model, setModel] = useState(perspective?.model ?? 'claude-sonnet-4-6');
  const [showAdvanced, setShowAdvanced] = useState(!!perspective?.promptTemplate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  const defaultTemplate = `You are a {{perspective_name}} evaluating two implementations of the same Databricks workflow.

{{perspective_description}}

## Evaluation Criteria
{{criteria_list}}

## Side A: {{skill_a_name}}
{{evidence_a}}

## Side B: {{skill_b_name}}
{{evidence_b}}

## Instructions
Compare both implementations on each evaluation criterion. Score each side 0-10.
- 0-3: Poor (major issues, missing key elements)
- 4-6: Adequate (works but has notable gaps)
- 7-8: Good (solid implementation with minor issues)
- 9-10: Excellent (best practices, production-ready)

For dimension_scores, provide a score for each criterion by name.
Be specific in your reasoning — cite actual code, configurations, or patterns you observed.
If one side failed to deploy or produce results, that should heavily impact its score.`;

  // Generate a preview with variables filled in
  const previewPrompt = (promptTemplate || defaultTemplate)
    .replace(/\{\{perspective_name\}\}/g, name || 'Custom Perspective')
    .replace(/\{\{perspective_description\}\}/g, description || '(description)')
    .replace(/\{\{criteria_list\}\}/g, criteria.filter(Boolean).map((c, i) => `${i + 1}. ${c}`).join('\n') || '1. (no criteria defined)')
    .replace(/\{\{skill_a_name\}\}/g, 'databricks-pipelines')
    .replace(/\{\{skill_b_name\}\}/g, 'databricks-spark-declarative-pipelines')
    .replace(/\{\{evidence_a\}\}/g, EVIDENCE_SAMPLE)
    .replace(/\{\{evidence_b\}\}/g, '(same structure as Side A with Skill B data)');

  const handleAddCriterion = () => setCriteria([...criteria, '']);

  const handleRemoveCriterion = (idx: number) => {
    setCriteria(criteria.filter((_, i) => i !== idx));
  };

  const handleCriterionChange = (idx: number, value: string) => {
    const next = [...criteria];
    next[idx] = value;
    setCriteria(next);
  };

  const handleMoveUp = (idx: number) => {
    if (idx === 0) return;
    const next = [...criteria];
    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    setCriteria(next);
  };

  const handleMoveDown = (idx: number) => {
    if (idx === criteria.length - 1) return;
    const next = [...criteria];
    [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
    setCriteria(next);
  };

  const handleDuplicate = async () => {
    if (!api || !perspective) return;
    setSaving(true);
    setError(null);
    try {
      await api.createPerspective({
        name: `${perspective.name} (Copy)`,
        description: perspective.description,
        evaluationCriteria: [...perspective.evaluationCriteria],
      });
      onSave();
    } catch (err: any) {
      setError(err.message || 'Failed to duplicate');
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    if (!api) return;
    const trimmedName = name.trim();
    const trimmedDesc = description.trim();
    const trimmedCriteria = criteria.map(c => c.trim()).filter(Boolean);

    if (!trimmedName) { setError('Name is required'); return; }
    if (!trimmedDesc) { setError('Description is required'); return; }
    if (trimmedCriteria.length === 0) { setError('At least one evaluation criterion is required'); return; }

    setSaving(true);
    setError(null);
    try {
      const data = {
        name: trimmedName,
        description: trimmedDesc,
        evaluationCriteria: trimmedCriteria,
        promptTemplate: promptTemplate.trim() || undefined,
        model: model || undefined,
      };
      if (isEdit && perspective) {
        await api.updatePerspective(perspective.id, data);
      } else {
        await api.createPerspective(data);
      }
      onSave();
    } catch (err: any) {
      setError(err.message || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={editorStyles.overlay} onClick={onClose}>
      <div style={editorStyles.modal} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div style={editorStyles.header}>
          <span style={editorStyles.headerTitle}>
            {isBuiltIn ? 'View Built-in Perspective' : isEdit ? 'Edit Perspective' : 'New Perspective'}
          </span>
          <button style={editorStyles.closeBtn} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div style={editorStyles.body}>
          {isBuiltIn && (
            <div style={editorStyles.builtInNotice}>
              <Lock size={12} style={{ flexShrink: 0 }} />
              <span>Built-in perspectives are read-only. Duplicate to create an editable copy.</span>
            </div>
          )}

          <label style={editorStyles.label}>Name</label>
          <input
            style={editorStyles.input}
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="e.g. Databricks Best Practices"
            disabled={isBuiltIn}
          />

          <label style={editorStyles.label}>Description</label>
          <textarea
            style={editorStyles.textarea}
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder="e.g. Evaluates adherence to Databricks-specific patterns"
            rows={2}
            disabled={isBuiltIn}
          />

          <label style={editorStyles.label}>Evaluation Criteria</label>
          <div style={editorStyles.criteriaList}>
            {criteria.map((c, idx) => (
              <div key={idx} style={editorStyles.criterionRow}>
                <span style={editorStyles.criterionIndex}>{idx + 1}.</span>
                <input
                  style={{ ...editorStyles.input, flex: 1, marginBottom: 0 }}
                  value={c}
                  onChange={e => handleCriterionChange(idx, e.target.value)}
                  placeholder="Evaluation criterion..."
                  disabled={isBuiltIn}
                />
                {!isBuiltIn && (
                  <div style={editorStyles.criterionActions}>
                    <button
                      style={editorStyles.iconBtn}
                      onClick={() => handleMoveUp(idx)}
                      disabled={idx === 0}
                      title="Move up"
                    >
                      <ArrowUp size={12} />
                    </button>
                    <button
                      style={editorStyles.iconBtn}
                      onClick={() => handleMoveDown(idx)}
                      disabled={idx === criteria.length - 1}
                      title="Move down"
                    >
                      <ArrowDown size={12} />
                    </button>
                    <button
                      style={{ ...editorStyles.iconBtn, color: 'var(--error)' }}
                      onClick={() => handleRemoveCriterion(idx)}
                      disabled={criteria.length <= 1}
                      title="Remove"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {!isBuiltIn && (
            <button style={editorStyles.addBtn} onClick={handleAddCriterion}>
              <Plus size={12} /> Add Criterion
            </button>
          )}

          {error && <div style={editorStyles.error}>{error}</div>}
        </div>

        {/* Advanced: Prompt Template + Model */}
        {!isBuiltIn && (
          <div style={{ padding: '0 16px 12px' }}>
            <button
              onClick={() => setShowAdvanced(!showAdvanced)}
              style={{ background: 'none', border: 'none', color: 'var(--accent)', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: 0, textTransform: 'uppercase' as const, letterSpacing: '0.3px' }}
            >
              {showAdvanced ? '▼' : '▶'} Advanced: Prompt Template & Model
            </button>
            {showAdvanced && (
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div>
                  <label style={editorStyles.label}>Model</label>
                  <select
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    style={{ ...editorStyles.input, padding: '6px 8px' }}
                  >
                    <option value="claude-sonnet-4-6">Claude Sonnet 4.6 (fast, recommended)</option>
                    <option value="claude-opus-4-6">Claude Opus 4.6 (deeper analysis, slower)</option>
                    <option value="claude-haiku-4-5">Claude Haiku 4.5 (fastest, less detail)</option>
                  </select>
                </div>
                <div>
                  <label style={editorStyles.label}>Prompt Template</label>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, lineHeight: 1.4 }}>
                    Available variables: <code style={{ background: 'var(--bg-l2)', padding: '1px 3px', borderRadius: 2 }}>{'{{perspective_name}}'}</code>{' '}
                    <code style={{ background: 'var(--bg-l2)', padding: '1px 3px', borderRadius: 2 }}>{'{{perspective_description}}'}</code>{' '}
                    <code style={{ background: 'var(--bg-l2)', padding: '1px 3px', borderRadius: 2 }}>{'{{criteria_list}}'}</code>{' '}
                    <code style={{ background: 'var(--bg-l2)', padding: '1px 3px', borderRadius: 2 }}>{'{{skill_a_name}}'}</code>{' '}
                    <code style={{ background: 'var(--bg-l2)', padding: '1px 3px', borderRadius: 2 }}>{'{{skill_b_name}}'}</code>{' '}
                    <code style={{ background: 'var(--bg-l2)', padding: '1px 3px', borderRadius: 2 }}>{'{{evidence_a}}'}</code>{' '}
                    <code style={{ background: 'var(--bg-l2)', padding: '1px 3px', borderRadius: 2 }}>{'{{evidence_b}}'}</code>
                  </div>
                  <textarea
                    value={promptTemplate || defaultTemplate}
                    onChange={(e) => setPromptTemplate(e.target.value)}
                    rows={12}
                    style={{ ...editorStyles.input, fontFamily: '"Geist Mono", monospace', fontSize: 11, lineHeight: 1.5, resize: 'vertical' }}
                    placeholder="Leave empty to use the default template"
                  />
                  {promptTemplate && (
                    <button
                      onClick={() => setPromptTemplate('')}
                      style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: 10, cursor: 'pointer', fontFamily: 'inherit', padding: '4px 0' }}
                    >
                      Reset to default template
                    </button>
                  )}
                </div>

                {/* Evidence documentation */}
                <div style={{ padding: 10, background: 'var(--bg-l0)', border: '1px solid var(--border)', borderRadius: 4, fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>What is Evidence?</div>
                  <p style={{ margin: '0 0 6px' }}>Evidence is <strong>automatically assembled</strong> from the workflow run. The engine collects:</p>
                  <ul style={{ margin: 0, paddingLeft: 16 }}>
                    <li><strong>Step outputs</strong> — full Claude text (up to 3K chars/step)</li>
                    <li><strong>Tool events</strong> — every tool called (Bash, Write, MCP tools...)</li>
                    <li><strong>File contents</strong> — actual code files created (SQL, Python, YAML — up to 2K chars/file)</li>
                    <li><strong>Assets</strong> — detected pipelines, jobs, dashboards, tables</li>
                    <li><strong>Validation</strong> — which assets passed/failed REST API checks</li>
                  </ul>
                </div>

                {/* Preview button */}
                <button
                  onClick={() => setShowPreview(!showPreview)}
                  style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--accent)', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: '6px 12px' }}
                >
                  {showPreview ? 'Hide Preview' : 'Preview Full Prompt'}
                </button>
                {showPreview && (
                  <pre style={{ padding: 10, background: 'var(--bg-l0)', border: '1px solid var(--border)', borderRadius: 4, fontSize: 10, fontFamily: '"Geist Mono", monospace', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 400, overflow: 'auto', lineHeight: 1.4 }}>
                    {previewPrompt}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}

        {/* Built-in: show prompt template as read-only */}
        {isBuiltIn && (
          <div style={{ padding: '0 16px 12px' }}>
            <button
              onClick={() => setShowAdvanced(!showAdvanced)}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: 0, textTransform: 'uppercase' as const, letterSpacing: '0.3px' }}
            >
              {showAdvanced ? '▼' : '▶'} View Prompt Template (read-only)
            </button>
            {showAdvanced && (
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                  Model: <strong>{perspective?.model || 'claude-sonnet-4-6'}</strong>
                </div>

                {/* Template with variables */}
                <div>
                  <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>PROMPT TEMPLATE (with variables)</div>
                  <pre style={{ padding: 10, background: 'var(--bg-l0)', border: '1px solid var(--border)', borderRadius: 4, fontSize: 10, fontFamily: '"Geist Mono", monospace', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 200, overflow: 'auto', lineHeight: 1.5 }}>
                    {defaultTemplate}
                  </pre>
                </div>

                {/* Preview with variables filled in */}
                <button
                  onClick={() => setShowPreview(!showPreview)}
                  style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--accent)', fontSize: 11, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: '6px 12px', alignSelf: 'flex-start' }}
                >
                  {showPreview ? 'Hide Full Preview' : 'Preview with Sample Evidence'}
                </button>
                {showPreview && (
                  <pre style={{ padding: 10, background: 'var(--bg-l0)', border: '1px solid color-mix(in srgb, var(--accent) 30%, var(--border))', borderRadius: 4, fontSize: 10, fontFamily: '"Geist Mono", monospace', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 400, overflow: 'auto', lineHeight: 1.4 }}>
                    {previewPrompt}
                  </pre>
                )}

                {/* Evidence explanation */}
                <div style={{ padding: 10, background: 'var(--bg-l0)', border: '1px solid var(--border)', borderRadius: 4, fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  <div style={{ fontWeight: 700, color: 'var(--text-primary)', marginBottom: 4 }}>What is Evidence?</div>
                  <p style={{ margin: '0 0 4px' }}>Evidence is <strong>automatically assembled</strong> from each workflow run:</p>
                  <ul style={{ margin: 0, paddingLeft: 16 }}>
                    <li><strong>Step outputs</strong> — full Claude text (up to 3K chars/step)</li>
                    <li><strong>Tool events</strong> — every tool called (Bash, Write, MCP tools...)</li>
                    <li><strong>File contents</strong> — actual code files (SQL, Python, YAML)</li>
                    <li><strong>Assets</strong> — pipelines, jobs, dashboards, tables detected</li>
                    <li><strong>Validation</strong> — REST API check results</li>
                  </ul>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div style={editorStyles.footer}>
          {isBuiltIn ? (
            <>
              <button style={editorStyles.cancelBtn} onClick={onClose}>Close</button>
              <button style={editorStyles.saveBtn} onClick={handleDuplicate} disabled={saving}>
                <Copy size={12} /> {saving ? 'Duplicating...' : 'Duplicate as Custom'}
              </button>
            </>
          ) : (
            <>
              <button style={editorStyles.cancelBtn} onClick={onClose}>Cancel</button>
              <button style={editorStyles.saveBtn} onClick={handleSave} disabled={saving}>
                {saving ? 'Saving...' : isEdit ? 'Update' : 'Create'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

// -- PerspectiveManager Modal --

interface PerspectiveManagerProps {
  onClose: () => void;
  onChanged: () => void;
}

export const PerspectiveManager: React.FC<PerspectiveManagerProps> = ({ onClose, onChanged }) => {
  const api = (window as any).judgeAPI;
  const [perspectives, setPerspectives] = useState<JudgePerspective[]>([]);
  const [editTarget, setEditTarget] = useState<JudgePerspective | null | undefined>(undefined); // undefined = closed, null = new

  const load = useCallback(async () => {
    if (!api) return;
    const all = await api.listPerspectives().catch(() => []);
    setPerspectives(all);
  }, [api]);

  useEffect(() => { load(); }, [load]);

  const handleDelete = async (id: string) => {
    if (!api) return;
    await api.deletePerspective(id);
    await load();
    onChanged();
  };

  const handleEditorSave = async () => {
    setEditTarget(undefined);
    await load();
    onChanged();
  };

  if (editTarget !== undefined) {
    return (
      <PerspectiveEditor
        perspective={editTarget}
        onSave={handleEditorSave}
        onClose={() => setEditTarget(undefined)}
      />
    );
  }

  return (
    <div style={editorStyles.overlay} onClick={onClose}>
      <div style={{ ...editorStyles.modal, maxWidth: 560 }} onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div style={editorStyles.header}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Settings size={14} style={{ color: 'var(--accent)' }} />
            <span style={editorStyles.headerTitle}>Manage Judge Perspectives</span>
          </div>
          <button style={editorStyles.closeBtn} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div style={{ ...editorStyles.body, maxHeight: 420, overflowY: 'auto' }}>
          <button
            style={{ ...editorStyles.saveBtn, marginBottom: 12, alignSelf: 'flex-start' }}
            onClick={() => setEditTarget(null)}
          >
            <Plus size={12} /> Create New Perspective
          </button>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {perspectives.map(p => (
              <div key={p.id} style={mgrStyles.row}>
                <div style={mgrStyles.rowInfo}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={mgrStyles.name}>{p.name}</span>
                    {p.isBuiltIn ? (
                      <span style={mgrStyles.builtInBadge}>built-in</span>
                    ) : (
                      <span style={mgrStyles.customBadge}>custom</span>
                    )}
                  </div>
                  <span style={mgrStyles.desc}>{p.description}</span>
                  <span style={mgrStyles.criteria}>{p.evaluationCriteria.length} criteria</span>
                </div>
                <div style={mgrStyles.rowActions}>
                  <button
                    style={editorStyles.iconBtn}
                    onClick={() => setEditTarget(p)}
                    title={p.isBuiltIn ? 'View' : 'Edit'}
                  >
                    {p.isBuiltIn ? <Lock size={13} /> : <Edit3 size={13} />}
                  </button>
                  {!p.isBuiltIn && (
                    <button
                      style={{ ...editorStyles.iconBtn, color: 'var(--error)' }}
                      onClick={() => handleDelete(p.id)}
                      title="Delete"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div style={editorStyles.footer}>
          <button style={editorStyles.cancelBtn} onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
};

// -- Styles --

const editorStyles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0,0,0,0.6)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  modal: {
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 10,
    width: '90%',
    maxWidth: 500,
    maxHeight: '85vh',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 16px',
    borderBottom: '1px solid var(--border)',
  },
  headerTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  closeBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    background: 'none',
    border: 'none',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  body: {
    display: 'flex',
    flexDirection: 'column',
    padding: 16,
    gap: 4,
    overflowY: 'auto',
  },
  label: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
    marginTop: 8,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  input: {
    padding: '8px 10px',
    fontSize: 12,
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    fontFamily: 'inherit',
    outline: 'none',
    marginBottom: 4,
  },
  textarea: {
    padding: '8px 10px',
    fontSize: 12,
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    fontFamily: 'inherit',
    outline: 'none',
    resize: 'vertical' as const,
    marginBottom: 4,
  },
  criteriaList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    marginTop: 4,
  },
  criterionRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  criterionIndex: {
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    width: 18,
    textAlign: 'right' as const,
    flexShrink: 0,
  },
  criterionActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
  },
  iconBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 24,
    height: 24,
    background: 'none',
    border: 'none',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    padding: 0,
  },
  addBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '6px 10px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 20%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
    marginTop: 6,
    alignSelf: 'flex-start',
  },
  error: {
    fontSize: 11,
    color: 'var(--error)',
    padding: '6px 10px',
    background: 'color-mix(in srgb, var(--error) 8%, transparent)',
    borderRadius: 4,
    marginTop: 8,
  },
  footer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    padding: '12px 16px',
    borderTop: '1px solid var(--border)',
  },
  cancelBtn: {
    padding: '7px 16px',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--text-secondary)',
    background: 'var(--bg-l2)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  saveBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '7px 16px',
    fontSize: 12,
    fontWeight: 600,
    color: '#FFFFFF',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  builtInNotice: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontSize: 11,
    color: 'var(--warning)',
    padding: '8px 10px',
    background: 'color-mix(in srgb, var(--warning) 8%, transparent)',
    borderRadius: 4,
    border: '1px solid color-mix(in srgb, var(--warning) 20%, transparent)',
  },
};

const mgrStyles: Record<string, React.CSSProperties> = {
  row: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 12px',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 6,
  },
  rowInfo: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    minWidth: 0,
    flex: 1,
  },
  name: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  desc: {
    fontSize: 11,
    color: 'var(--text-secondary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
  },
  criteria: {
    fontSize: 10,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  builtInBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '1px 6px',
    borderRadius: 3,
    fontSize: 9,
    fontWeight: 600,
    color: 'var(--text-muted)',
    background: 'color-mix(in srgb, var(--text-muted) 12%, transparent)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  customBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '1px 6px',
    borderRadius: 3,
    fontSize: 9,
    fontWeight: 600,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 12%, transparent)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  rowActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    flexShrink: 0,
    marginLeft: 8,
  },
};

export default PerspectiveEditor;
