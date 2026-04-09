import React, { useState, useCallback, useEffect } from 'react';
import { X, Plus, LayoutGrid, Save, FlaskConical } from 'lucide-react';
import { useStore } from '../../store';
import DirectoryPicker from './DirectoryPicker';
import PromptPicker from './PromptPicker';
import TemplateLibrary from './TemplateLibrary';
import WorkflowBuilder, { createEmptyStep, type StepDraft } from './WorkflowBuilder';
import type {
  WorkflowDefinition,
  WorkflowStepDef,
  WorkflowTemplate,
  PromptStepConfig,
  EvalSuiteStepConfig,
  ValidationStepConfig,
  GateStepConfig,
  AggregateStepConfig,
} from '@shared/types';

const NewWorkflowModal: React.FC = () => {
  const show = useStore((s) => s.showNewWorkflowModal);
  const setShow = useStore((s) => s.setShowNewWorkflowModal);
  const addWorkflow = useStore((s) => s.addWorkflow);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [mode, setMode] = useState<'quick' | 'eval' | 'multi'>('quick');
  const [quickPrompt, setQuickPrompt] = useState('');
  const [steps, setSteps] = useState<StepDraft[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [projectDir, setProjectDir] = useState('');

  // Eval mode state
  const [skillDir, setSkillDir] = useState('');
  const [evalLevels, setEvalLevels] = useState<Record<string, boolean>>({
    unit: true, integration: false, static: true, thinking: false, output: true,
  });
  const [baselineVersion, setBaselineVersion] = useState('');

  // Convenience aliases for backward compat within this component
  const quickMode = mode === 'quick';

  // Load default project dir from config
  useEffect(() => {
    const api = (window as any).configAPI;
    if (!api) return;
    api.getConfig().then((cfg: any) => {
      if (cfg?.defaultProjectDir) setProjectDir(cfg.defaultProjectDir);
    }).catch(console.error);
  }, []);

  const reset = useCallback(() => {
    setName('');
    setDescription('');
    setMode('quick');
    setQuickPrompt('');
    setSteps([]);
    setStarting(false);
    setError(null);
    setShowTemplates(false);
    setSaveAsTemplate(false);
    setSkillDir('');
    setEvalLevels({ unit: true, integration: false, static: true, thinking: false, output: true });
    setBaselineVersion('');
    const api = (window as any).configAPI;
    if (api) {
      api.getConfig().then((cfg: any) => {
        setProjectDir(cfg?.defaultProjectDir ?? '');
      }).catch(() => setProjectDir(''));
    } else {
      setProjectDir('');
    }
  }, []);

  const handleClose = useCallback(() => {
    setShow(false);
    reset();
  }, [setShow, reset]);

  const handleTemplateSelect = useCallback((template: WorkflowTemplate) => {
    try {
      const def: WorkflowDefinition = JSON.parse(template.definitionJson);
      setName(def.name);
      setDescription(def.description || '');
      setQuickMode(false);

      // Convert WorkflowStepDef[] into StepDraft[]
      const drafts: StepDraft[] = def.steps.map((stepDef) => {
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

      setSteps(drafts);
      setShowTemplates(false);
    } catch {
      setError('Failed to parse template');
      setShowTemplates(false);
    }
  }, []);

  const buildStepDefs = useCallback((): WorkflowStepDef[] | null => {
    if (mode === 'eval') {
      if (!skillDir.trim()) {
        setError('Please enter a skill directory path');
        return null;
      }
      const selectedLevels = Object.entries(evalLevels)
        .filter(([, enabled]) => enabled)
        .map(([level]) => level) as EvalSuiteStepConfig['levels'];
      if (selectedLevels.length === 0) {
        setError('Select at least one evaluation level');
        return null;
      }
      const config: EvalSuiteStepConfig = {
        skillDir: skillDir.trim(),
        levels: selectedLevels,
        baselineVersionLabel: baselineVersion.trim() || undefined,
      };
      return [{
        id: 'eval_step',
        name: 'Skill Evaluation',
        type: 'eval_suite',
        dependsOn: [],
        config,
      }];
    }

    if (mode === 'quick') {
      if (!quickPrompt.trim()) {
        setError('Please enter a prompt');
        return null;
      }
      const config: PromptStepConfig = { prompt: quickPrompt.trim(), timeoutMs: 600_000 };
      return [{
        id: 'step_1',
        name: 'Main Task',
        type: 'claude_prompt',
        dependsOn: [],
        config,
      }];
    }

    if (steps.length === 0) {
      setError('Add at least one step');
      return null;
    }

    // Validate prompt steps have content
    const emptyPrompt = steps.find((s) => s.type === 'claude_prompt' && !s.prompt.trim());
    if (emptyPrompt) {
      setError(`Step "${emptyPrompt.name}" has no prompt`);
      return null;
    }

    return steps.map((s): WorkflowStepDef => {
      let config: WorkflowStepDef['config'];

      switch (s.type) {
        case 'claude_prompt':
          config = { prompt: s.prompt.trim(), timeoutMs: (s.timeoutMinutes || 10) * 60 * 1000, resumeFromPrevious: s.resumeFromPrevious !== false } as PromptStepConfig;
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
  }, [mode, quickPrompt, steps, skillDir, evalLevels, baselineVersion]);

  const handleStart = useCallback(async () => {
    setError(null);
    const api = (window as any).workflowAPI;
    if (!api) {
      setError('Workflow API not available');
      return;
    }

    const stepDefs = buildStepDefs();
    if (!stepDefs) return;

    const defaultName = mode === 'eval'
      ? `Eval: ${skillDir.split('/').pop() || 'skill'}`
      : 'Untitled Workflow';
    const workflowName = name.trim() || defaultName;

    const definition: WorkflowDefinition = {
      id: `wf_def_${Date.now()}`,
      name: workflowName,
      description: description.trim(),
      steps: stepDefs,
    };

    setStarting(true);
    try {
      // Save as template if checkbox is checked
      if (saveAsTemplate) {
        try {
          await api.saveTemplate(definition);
        } catch {
          // Non-blocking: template save failure shouldn't prevent workflow start
        }
      }

      // For eval mode, derive projectDir from skillDir
      // e.g., /repo/skills/my-skill → /repo (go up 2 levels past skills/)
      let resolvedProjectDir = projectDir.trim();
      if (mode === 'eval' && !resolvedProjectDir && skillDir.trim()) {
        const sd = skillDir.trim();
        const skillsIdx = sd.lastIndexOf('/skills/');
        if (skillsIdx > 0) {
          // /repo/skills/my-skill → /repo
          resolvedProjectDir = sd.substring(0, skillsIdx);
        } else {
          // Fallback: go up 2 directories
          resolvedProjectDir = sd.split('/').slice(0, -2).join('/');
        }
      }

      const options = resolvedProjectDir ? { projectDir: resolvedProjectDir } : undefined;
      const workflow = await api.startWorkflow(definition, options);
      addWorkflow(workflow);
      handleClose();
    } catch (err: any) {
      setError(err.message || 'Failed to start workflow');
      setStarting(false);
    }
  }, [name, description, mode, skillDir, buildStepDefs, saveAsTemplate, addWorkflow, handleClose]);

  if (!show) return null;

  return (
    <>
      <div style={styles.overlay} onClick={handleClose}>
        <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
          {/* Header */}
          <div style={styles.header}>
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>New Workflow</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button style={styles.templateBtn} onClick={() => setShowTemplates(true)}>
                <LayoutGrid size={12} />
                Templates
              </button>
              <button style={styles.closeButton} onClick={handleClose}>
                <X size={14} />
              </button>
            </div>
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
                placeholder="Workflow name"
                autoFocus
              />
            </div>

            {/* Description */}
            <div style={styles.field}>
              <label style={styles.label}>Description (optional)</label>
              <input
                style={styles.input}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief description"
              />
            </div>

            {/* Directory — context-aware label */}
            {mode === 'eval' ? (
              <>
                <DirectoryPicker
                  value={skillDir}
                  onChange={setSkillDir}
                  placeholder="/path/to/skills/my-skill (folder containing SKILL.md)"
                  label="Skill Directory"
                />
                <span style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: -4 }}>
                  The skill folder to evaluate. Must contain a SKILL.md file.
                </span>
              </>
            ) : (
              <>
                <DirectoryPicker
                  value={projectDir}
                  onChange={setProjectDir}
                  placeholder="/path/to/project (where .mcp.json is installed)"
                />
                <span style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: -4 }}>
                  Claude will run in this directory. Leave empty to use home directory.
                </span>
              </>
            )}

            {/* Mode toggle */}
            <div style={styles.modeToggle}>
              <button
                style={{
                  ...styles.modeButton,
                  background: mode === 'quick' ? 'var(--accent)' : 'transparent',
                  color: mode === 'quick' ? '#FFFFFF' : 'var(--text-secondary)',
                }}
                onClick={() => setMode('quick')}
              >
                Quick Mode
              </button>
              <button
                style={{
                  ...styles.modeButton,
                  background: mode === 'eval' ? 'var(--accent)' : 'transparent',
                  color: mode === 'eval' ? '#FFFFFF' : 'var(--text-secondary)',
                }}
                onClick={() => setMode('eval')}
              >
                <FlaskConical size={12} />
                Evaluate Skill
              </button>
              <button
                style={{
                  ...styles.modeButton,
                  background: mode === 'multi' ? 'var(--accent)' : 'transparent',
                  color: mode === 'multi' ? '#FFFFFF' : 'var(--text-secondary)',
                }}
                onClick={() => setMode('multi')}
              >
                Multi-Step
              </button>
            </div>

            {mode === 'eval' ? (
              /* Eval mode: levels + baseline */
              <>
                <div style={styles.field}>
                  <label style={styles.label}>Evaluation Levels</label>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {[
                      { key: 'unit', label: 'L1 Unit', desc: 'Syntax, tool checks' },
                      { key: 'integration', label: 'L2 Integration', desc: 'Connectivity tests' },
                      { key: 'static', label: 'L3 Static', desc: '10-dim quality audit' },
                      { key: 'thinking', label: 'L4 Thinking', desc: 'Reasoning quality' },
                      { key: 'output', label: 'L5 Output', desc: 'WITH vs WITHOUT' },
                    ].map(({ key, label, desc }) => (
                      <button
                        key={key}
                        style={{
                          display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
                          padding: '6px 10px', borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit',
                          border: '1px solid',
                          borderColor: evalLevels[key] ? 'var(--accent)' : 'var(--border)',
                          background: evalLevels[key] ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'var(--bg-l0)',
                          color: evalLevels[key] ? 'var(--accent)' : 'var(--text-muted)',
                        }}
                        onClick={() => setEvalLevels(prev => ({ ...prev, [key]: !prev[key] }))}
                      >
                        <span style={{ fontSize: 11, fontWeight: 600 }}>{label}</span>
                        <span style={{ fontSize: 9, color: 'var(--text-muted)' }}>{desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Compare Against Baseline (optional)</label>
                  <input
                    style={styles.input}
                    value={baselineVersion}
                    onChange={(e) => setBaselineVersion(e.target.value)}
                    placeholder='Version label (e.g., "v1.0") — leave empty to skip comparison'
                  />
                  <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    Tag versions in the Versions tab after an evaluation completes.
                  </span>
                </div>
              </>
            ) : mode === 'quick' ? (
              /* Quick mode: single prompt */
              <div style={styles.field}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <label style={styles.label}>Prompt</label>
                  <PromptPicker onSelect={(body) => setQuickPrompt(body)} />
                </div>
                <textarea
                  style={styles.textarea}
                  value={quickPrompt}
                  onChange={(e) => setQuickPrompt(e.target.value)}
                  placeholder="Enter your prompt..."
                  rows={5}
                />
              </div>
            ) : (
              /* Multi-step mode: WorkflowBuilder */
              <WorkflowBuilder steps={steps} onStepsChange={setSteps} />
            )}

            {/* Save as template */}
            {mode === 'multi' && steps.length > 0 && (
              <label style={styles.templateCheck}>
                <input
                  type="checkbox"
                  checked={saveAsTemplate}
                  onChange={(e) => setSaveAsTemplate(e.target.checked)}
                  style={{ accentColor: 'var(--accent)' }}
                />
                <Save size={11} style={{ color: 'var(--text-muted)' }} />
                <span style={{ fontSize: 11, color: 'var(--text-secondary)' }}>Save as template</span>
              </label>
            )}

            {error && (
              <div style={styles.error}>{error}</div>
            )}
          </div>

          {/* Footer */}
          <div style={styles.footer}>
            <button style={styles.cancelBtn} onClick={handleClose}>Cancel</button>
            <button style={styles.startBtn} onClick={handleStart} disabled={starting}>
              {starting ? 'Starting...' : mode === 'eval' ? 'Run Evaluation' : 'Start Workflow'}
            </button>
          </div>
        </div>
      </div>

      {/* Template library modal */}
      {showTemplates && (
        <TemplateLibrary
          onSelect={handleTemplateSelect}
          onClose={() => setShowTemplates(false)}
        />
      )}
    </>
  );
};

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.5)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
  },
  modal: {
    width: 640,
    maxHeight: '85vh',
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
  templateBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '4px 10px',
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
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    outline: 'none',
    resize: 'vertical' as const,
    lineHeight: 1.5,
  },
  modeToggle: {
    display: 'flex',
    gap: 0,
    border: '1px solid var(--border)',
    borderRadius: 4,
    overflow: 'hidden',
  },
  modeButton: {
    flex: 1,
    padding: '6px 12px',
    fontSize: 12,
    fontWeight: 500,
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 0.15s ease',
  },
  templateCheck: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 0',
    cursor: 'pointer',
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
  startBtn: {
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

export default NewWorkflowModal;
