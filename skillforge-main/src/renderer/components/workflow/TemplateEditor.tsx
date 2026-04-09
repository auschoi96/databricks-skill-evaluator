import React, { useState, useCallback, useMemo } from 'react';
import { X, Save } from 'lucide-react';
import WorkflowBuilder, { type StepDraft } from './WorkflowBuilder';
import type {
  WorkflowTemplate,
  WorkflowDefinition,
  WorkflowStepDef,
  PromptStepConfig,
  ValidationStepConfig,
  GateStepConfig,
  AggregateStepConfig,
} from '@shared/types';

// -- Helpers: convert between StepDraft[] and WorkflowStepDef[] --

function stepDefsToDrafts(stepDefs: WorkflowStepDef[]): StepDraft[] {
  return stepDefs.map((stepDef): StepDraft => {
    const draft: StepDraft = {
      id: stepDef.id,
      name: stepDef.name,
      type: stepDef.type,
      prompt: '',
      dependsOn: stepDef.dependsOn,
      timeoutMinutes: 10,
      resumeFromPrevious: true,
      autoDetect: true,
      validatorTypes: [],
      gateCondition: 'all_passed',
      gateThreshold: 0.7,
      gateSourceSteps: [],
      aggregateWeights: {},
    };

    if (stepDef.type === 'claude_prompt') {
      const cfg = stepDef.config as PromptStepConfig;
      draft.prompt = cfg.prompt || '';
      draft.timeoutMinutes = cfg.timeoutMs ? Math.round(cfg.timeoutMs / 60000) : 10;
      draft.resumeFromPrevious = cfg.resumeFromPrevious !== false;
    } else if (stepDef.type === 'validation') {
      const cfg = stepDef.config as ValidationStepConfig;
      draft.autoDetect = cfg.autoDetect ?? true;
      draft.validatorTypes = (cfg.validators || []).map((v) => v.type);
    } else if (stepDef.type === 'gate') {
      const cfg = stepDef.config as GateStepConfig;
      draft.gateCondition = cfg.condition || 'all_passed';
      draft.gateThreshold = cfg.threshold ?? 0.7;
      draft.gateSourceSteps = cfg.sourceSteps || [];
    } else if (stepDef.type === 'aggregate') {
      const cfg = stepDef.config as AggregateStepConfig;
      draft.aggregateWeights = cfg.weights ? { ...cfg.weights } : {};
    }

    return draft;
  });
}

function draftsToStepDefs(drafts: StepDraft[]): WorkflowStepDef[] {
  return drafts.map((s): WorkflowStepDef => {
    let config: WorkflowStepDef['config'];

    switch (s.type) {
      case 'claude_prompt':
        config = {
          prompt: s.prompt.trim(),
          timeoutMs: (s.timeoutMinutes || 10) * 60 * 1000,
          resumeFromPrevious: s.resumeFromPrevious !== false,
        } as PromptStepConfig;
        break;
      case 'validation':
        config = {
          validators: s.validatorTypes.map((type) => ({ type })),
          autoDetect: s.autoDetect,
        } as ValidationStepConfig;
        break;
      case 'gate':
        config = {
          condition: s.gateCondition,
          threshold: s.gateThreshold,
          sourceSteps: s.gateSourceSteps,
        } as GateStepConfig;
        break;
      case 'aggregate':
        config = {
          weights: Object.keys(s.aggregateWeights).length > 0
            ? s.aggregateWeights as any
            : undefined,
        } as AggregateStepConfig;
        break;
      default:
        config = { prompt: s.prompt.trim() } as PromptStepConfig;
    }

    return {
      id: s.id,
      name: s.name,
      type: s.type,
      dependsOn: s.dependsOn,
      config,
    };
  });
}

// -- Category options --

const CATEGORY_OPTIONS = ['lakehouse', 'pipeline', 'agent', 'custom'];

// -- Props --

interface TemplateEditorProps {
  template?: WorkflowTemplate | null; // null/undefined = create new
  onSave: () => void;
  onClose: () => void;
}

const TemplateEditor: React.FC<TemplateEditorProps> = ({ template, onSave, onClose }) => {
  const isBuiltin = template?.id?.startsWith('builtin_') ?? false;
  const isEdit = !!template && !isBuiltin;

  // Parse the template definition if editing
  const initialDef = useMemo<WorkflowDefinition | null>(() => {
    if (!template) return null;
    try {
      return JSON.parse(template.definitionJson);
    } catch {
      return null;
    }
  }, [template]);

  const [name, setName] = useState(template?.name ?? '');
  const [description, setDescription] = useState(template?.description ?? '');
  const [category, setCategory] = useState(template?.category ?? 'custom');
  const [customCategory, setCustomCategory] = useState('');
  const [tagsInput, setTagsInput] = useState((template?.tags ?? []).join(', '));
  const [steps, setSteps] = useState<StepDraft[]>(
    initialDef ? stepDefsToDrafts(initialDef.steps) : []
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const effectiveCategory = category === '__new__' ? customCategory.trim() : category;

  const handleSave = useCallback(async () => {
    setError(null);

    if (!name.trim()) {
      setError('Template name is required');
      return;
    }
    if (steps.length === 0) {
      setError('Add at least one step');
      return;
    }
    const emptyPrompt = steps.find((s) => s.type === 'claude_prompt' && !s.prompt.trim());
    if (emptyPrompt) {
      setError(`Step "${emptyPrompt.name}" has no prompt`);
      return;
    }
    if (category === '__new__' && !customCategory.trim()) {
      setError('Enter a category name');
      return;
    }

    const api = (window as any).workflowAPI;
    if (!api) {
      setError('Workflow API not available');
      return;
    }

    const stepDefs = draftsToStepDefs(steps);
    const tags = tagsInput.split(',').map((t) => t.trim()).filter(Boolean);

    setSaving(true);
    try {
      if (isEdit && template) {
        // Update existing template
        const def: WorkflowDefinition = {
          id: template.id,
          name: name.trim(),
          description: description.trim(),
          steps: stepDefs,
        };
        await api.updateTemplate(template.id, {
          name: name.trim(),
          description: description.trim(),
          category: effectiveCategory,
          tags,
          definitionJson: JSON.stringify(def),
        });
      } else {
        // Create new template (also used for duplicating built-ins)
        const def: WorkflowDefinition = {
          id: `wf_tpl_${Date.now()}`,
          name: name.trim(),
          description: description.trim(),
          steps: stepDefs,
        };
        await api.saveTemplate(def);
        // The saveTemplate handler creates with category 'custom' and no tags,
        // so update it right after to set the correct category/tags
        // We need to list templates to find the one we just created
        const all = await api.listTemplates({});
        const created = all.find((t: WorkflowTemplate) => t.name === name.trim());
        if (created && (effectiveCategory !== 'custom' || tags.length > 0)) {
          await api.updateTemplate(created.id, {
            category: effectiveCategory,
            tags,
          });
        }
      }
      onSave();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to save template');
      setSaving(false);
    }
  }, [name, description, category, customCategory, effectiveCategory, tagsInput, steps, isEdit, template, onSave, onClose]);

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div style={styles.header}>
          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
            {isEdit ? 'Edit Template' : isBuiltin ? 'Duplicate Template' : 'Create Template'}
          </span>
          <button style={styles.closeButton} onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        {/* Body */}
        <div style={styles.body}>
          {/* Name */}
          <div style={styles.field}>
            <label style={styles.label}>Name</label>
            <input
              style={styles.input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Template name"
              autoFocus
            />
          </div>

          {/* Description */}
          <div style={styles.field}>
            <label style={styles.label}>Description</label>
            <textarea
              style={styles.textarea}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief description of this template"
              rows={2}
            />
          </div>

          {/* Category */}
          <div style={styles.field}>
            <label style={styles.label}>Category</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <select
                style={{ ...styles.input, flex: 1 }}
                value={CATEGORY_OPTIONS.includes(category) ? category : '__new__'}
                onChange={(e) => {
                  if (e.target.value === '__new__') {
                    setCategory('__new__');
                  } else {
                    setCategory(e.target.value);
                    setCustomCategory('');
                  }
                }}
              >
                {CATEGORY_OPTIONS.map((cat) => (
                  <option key={cat} value={cat}>{cat.charAt(0).toUpperCase() + cat.slice(1)}</option>
                ))}
                <option value="__new__">+ New category...</option>
              </select>
              {category === '__new__' && (
                <input
                  style={{ ...styles.input, flex: 1 }}
                  value={customCategory}
                  onChange={(e) => setCustomCategory(e.target.value)}
                  placeholder="Category name"
                />
              )}
            </div>
          </div>

          {/* Tags */}
          <div style={styles.field}>
            <label style={styles.label}>Tags (comma-separated)</label>
            <input
              style={styles.input}
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g. lakehouse, sdp, delta"
            />
          </div>

          {/* Workflow steps */}
          <WorkflowBuilder steps={steps} onStepsChange={setSteps} />

          {error && (
            <div style={styles.error}>{error}</div>
          )}
        </div>

        {/* Footer */}
        <div style={styles.footer}>
          <button style={styles.cancelBtn} onClick={onClose}>Cancel</button>
          <button style={styles.saveBtn} onClick={handleSave} disabled={saving}>
            <Save size={12} />
            {saving ? 'Saving...' : isEdit ? 'Update Template' : 'Save Template'}
          </button>
        </div>
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1200,
  },
  modal: {
    width: 680,
    maxHeight: '88vh',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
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
    flex: 1,
    overflowY: 'auto',
    padding: 16,
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
  },
  input: {
    padding: '6px 10px',
    fontSize: 13,
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    fontFamily: 'inherit',
    outline: 'none',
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
    lineHeight: 1.5,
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
    gap: 8,
    padding: '12px 16px',
    borderTop: '1px solid var(--border)',
  },
  cancelBtn: {
    padding: '6px 16px',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--text-secondary)',
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  saveBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 20px',
    fontSize: 12,
    fontWeight: 600,
    color: '#FFFFFF',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
};

export default TemplateEditor;
