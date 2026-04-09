import React, { useState, useCallback, useEffect } from 'react';
import { Plus, Trash2, ChevronDown, ChevronUp, GitBranch, MessageSquare, ShieldCheck, Filter, BarChart3, Shield, X } from 'lucide-react';
import type { WorkflowStepType, PermissionProfile } from '@shared/types';
import { BUILTIN_PERMISSION_PROFILES } from '@shared/types';
import PromptPicker from './PromptPicker';

// -- Types --

export interface StepDraft {
  id: string;
  name: string;
  type: WorkflowStepType;
  prompt: string;
  dependsOn: string[];
  timeoutMinutes: number;
  resumeFromPrevious: boolean;
  // Permission fields
  permissionProfileId?: string;
  allowedToolsOverride?: string[];
  // Validation fields
  autoDetect: boolean;
  validatorTypes: string[];
  // Gate fields
  gateCondition: 'all_passed' | 'any_passed' | 'score_above';
  gateThreshold: number;
  gateSourceSteps: string[];
  // Aggregate fields
  aggregateWeights: Record<string, number>;
}

export function createEmptyStep(allSteps: StepDraft[]): StepDraft {
  return {
    id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name: `Step ${allSteps.length + 1}`,
    type: 'claude_prompt',
    prompt: '',
    dependsOn: [],
    timeoutMinutes: 10,
    resumeFromPrevious: true,
    autoDetect: true,
    validatorTypes: [],
    gateCondition: 'all_passed',
    gateThreshold: 0.7,
    gateSourceSteps: [],
    aggregateWeights: {},
  };
}

export function createStepOfType(type: WorkflowStepType, allSteps: StepDraft[]): StepDraft {
  const names: Record<WorkflowStepType, string> = {
    claude_prompt: `Prompt ${allSteps.filter((s) => s.type === 'claude_prompt').length + 1}`,
    validation: `Validate ${allSteps.filter((s) => s.type === 'validation').length + 1}`,
    gate: `Gate ${allSteps.filter((s) => s.type === 'gate').length + 1}`,
    aggregate: `Score ${allSteps.filter((s) => s.type === 'aggregate').length + 1}`,
    judge: `Judge ${allSteps.filter((s) => s.type === 'judge').length + 1}`,
  };
  return {
    ...createEmptyStep(allSteps),
    name: names[type] || `Step ${allSteps.length + 1}`,
    type,
  };
}

// -- Props --

interface WorkflowBuilderProps {
  steps: StepDraft[];
  onStepsChange: (steps: StepDraft[]) => void;
}

const WorkflowBuilder: React.FC<WorkflowBuilderProps> = ({ steps, onStepsChange }) => {
  const addStep = useCallback((type: WorkflowStepType) => {
    onStepsChange([...steps, createStepOfType(type, steps)]);
  }, [steps, onStepsChange]);

  const updateStep = useCallback((id: string, patch: Partial<StepDraft>) => {
    onStepsChange(steps.map((s) => s.id === id ? { ...s, ...patch } : s));
  }, [steps, onStepsChange]);

  const removeStep = useCallback((id: string) => {
    onStepsChange(
      steps.filter((s) => s.id !== id).map((s) => ({
        ...s,
        dependsOn: s.dependsOn.filter((d) => d !== id),
        gateSourceSteps: s.gateSourceSteps.filter((d) => d !== id),
      }))
    );
  }, [steps, onStepsChange]);

  return (
    <div style={styles.container}>
      <div style={styles.mainArea}>
        {/* Step list */}
        <div style={styles.stepList}>
          <div style={styles.stepsHeader}>
            <label style={styles.label}>Steps ({steps.length})</label>
          </div>

          {steps.length === 0 && (
            <div style={styles.emptyState}>
              No steps yet. Add steps using the buttons below.
            </div>
          )}

          {steps.map((step, idx) => (
            <StepCard
              key={step.id}
              step={step}
              index={idx}
              allSteps={steps}
              onUpdate={updateStep}
              onRemove={removeStep}
            />
          ))}

          {/* Add step buttons */}
          <div style={styles.addButtons}>
            <button style={styles.addBtn} onClick={() => addStep('claude_prompt')}>
              <MessageSquare size={11} /> + Prompt
            </button>
            <button style={styles.addBtn} onClick={() => addStep('validation')}>
              <ShieldCheck size={11} /> + Validation
            </button>
            <button style={styles.addBtn} onClick={() => addStep('gate')}>
              <Filter size={11} /> + Gate
            </button>
            <button style={styles.addBtn} onClick={() => addStep('aggregate')}>
              <BarChart3 size={11} /> + Score
            </button>
          </div>
        </div>

        {/* Dependency preview */}
        {steps.length > 0 && (
          <div style={styles.depPreview}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8 }}>
              <GitBranch size={12} style={{ color: 'var(--accent)' }} />
              <label style={styles.label}>Dependency Chain</label>
            </div>
            <DependencyPreview steps={steps} />
          </div>
        )}
      </div>
    </div>
  );
};

// -- Step Card --

interface StepCardProps {
  step: StepDraft;
  index: number;
  allSteps: StepDraft[];
  onUpdate: (id: string, patch: Partial<StepDraft>) => void;
  onRemove: (id: string) => void;
}

const typeIcons: Record<WorkflowStepType, React.ReactNode> = {
  claude_prompt: <MessageSquare size={11} />,
  validation: <ShieldCheck size={11} />,
  gate: <Filter size={11} />,
  aggregate: <BarChart3 size={11} />,
  judge: <BarChart3 size={11} />,
};

const typeColors: Record<WorkflowStepType, string> = {
  claude_prompt: 'var(--accent)',
  validation: '#10B981',
  gate: '#F59E0B',
  aggregate: '#8B5CF6',
  judge: '#EC4899',
};

const VALIDATOR_OPTIONS = [
  { value: 'pipeline', label: 'Pipeline' },
  { value: 'job', label: 'Job' },
  { value: 'dashboard', label: 'Dashboard' },
  { value: 'table', label: 'Table' },
  { value: 'workspace', label: 'Workspace' },
  { value: 'bundle', label: 'Bundle' },
];

const PERMISSION_TOOLS = ['Bash', 'Edit', 'NotebookEdit', 'Skill', 'WebFetch', 'WebSearch', 'Write', 'Read', 'Glob', 'Grep', 'Agent'];

const StepCard: React.FC<StepCardProps> = ({ step, index, allSteps, onUpdate, onRemove }) => {
  const [expanded, setExpanded] = useState(true);
  const [permExpanded, setPermExpanded] = useState(false);
  const [customProfiles, setCustomProfiles] = useState<PermissionProfile[]>([]);
  const otherSteps = allSteps.filter((s) => s.id !== step.id);

  useEffect(() => {
    const api = (window as any).configAPI;
    if (!api) return;
    api.getConfig().then((cfg: any) => {
      setCustomProfiles(cfg?.permissionProfiles ?? []);
    }).catch(console.error);
  }, []);

  const allProfiles = [...BUILTIN_PERMISSION_PROFILES, ...customProfiles];
  const currentProfileId = step.permissionProfileId || 'full-access';
  const currentProfile = allProfiles.find((p) => p.id === currentProfileId) || BUILTIN_PERMISSION_PROFILES[0];

  // Derive active tools from profile or override
  const activeTools = step.allowedToolsOverride ?? [...currentProfile.allowedTools, ...(currentProfile.mcpPatterns ?? [])];
  const builtinTools = activeTools.filter((t) => !t.startsWith('mcp__'));
  const mcpPatterns = activeTools.filter((t) => t.startsWith('mcp__'));

  const handleProfileChange = (profileId: string) => {
    const profile = allProfiles.find((p) => p.id === profileId);
    if (profile) {
      onUpdate(step.id, {
        permissionProfileId: profileId,
        allowedToolsOverride: undefined,  // clear override when selecting a profile
      });
    }
  };

  const handleToolToggle = (tool: string) => {
    const currentTools = step.allowedToolsOverride ?? [...currentProfile.allowedTools, ...(currentProfile.mcpPatterns ?? [])];
    const newTools = currentTools.includes(tool)
      ? currentTools.filter((t) => t !== tool)
      : [...currentTools, tool];
    onUpdate(step.id, {
      permissionProfileId: 'custom',
      allowedToolsOverride: newTools,
    });
  };

  const handleAddMcpPattern = () => {
    const currentTools = step.allowedToolsOverride ?? [...currentProfile.allowedTools, ...(currentProfile.mcpPatterns ?? [])];
    onUpdate(step.id, {
      permissionProfileId: 'custom',
      allowedToolsOverride: [...currentTools, 'mcp__'],
    });
  };

  const handleUpdateMcpPattern = (oldPattern: string, newPattern: string) => {
    const currentTools = step.allowedToolsOverride ?? [...currentProfile.allowedTools, ...(currentProfile.mcpPatterns ?? [])];
    const newTools = currentTools.map((t) => t === oldPattern ? newPattern : t);
    onUpdate(step.id, {
      permissionProfileId: 'custom',
      allowedToolsOverride: newTools,
    });
  };

  const handleRemoveMcpPattern = (pattern: string) => {
    const currentTools = step.allowedToolsOverride ?? [...currentProfile.allowedTools, ...(currentProfile.mcpPatterns ?? [])];
    onUpdate(step.id, {
      permissionProfileId: 'custom',
      allowedToolsOverride: currentTools.filter((t) => t !== pattern),
    });
  };

  return (
    <div style={{
      ...styles.stepCard,
      borderLeftColor: typeColors[step.type] || 'var(--border)',
    }}>
      <div style={styles.stepCardHeader}>
        <button
          style={styles.expandBtn}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
        </button>
        <span style={{ ...styles.typeBadge, background: `color-mix(in srgb, ${typeColors[step.type]} 15%, transparent)`, color: typeColors[step.type] }}>
          {typeIcons[step.type]}
          {step.type.replace('_', ' ')}
        </span>
        <input
          style={styles.nameInput}
          value={step.name}
          onChange={(e) => onUpdate(step.id, { name: e.target.value })}
          placeholder={`Step ${index + 1}`}
        />
        <button
          style={styles.removeBtn}
          onClick={() => onRemove(step.id)}
          title="Remove step"
        >
          <Trash2 size={12} />
        </button>
      </div>

      {expanded && (
        <div style={styles.stepBody}>
          {/* Type selector */}
          <div style={styles.fieldRow}>
            <label style={styles.fieldLabel}>Type</label>
            <select
              style={styles.select}
              value={step.type}
              onChange={(e) => onUpdate(step.id, { type: e.target.value as WorkflowStepType })}
            >
              <option value="claude_prompt">Claude Prompt</option>
              <option value="validation">Validation</option>
              <option value="gate">Gate</option>
              <option value="aggregate">Aggregate</option>
            </select>
          </div>

          {/* Type-specific config */}
          {step.type === 'claude_prompt' && (
            <div style={styles.fieldRow}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label style={styles.fieldLabel}>Prompt</label>
                <PromptPicker onSelect={(body) => onUpdate(step.id, { prompt: body })} />
              </div>
              <textarea
                style={styles.textarea}
                value={step.prompt}
                onChange={(e) => onUpdate(step.id, { prompt: e.target.value })}
                placeholder="Enter the prompt for this step..."
                rows={4}
              />
            </div>
          )}

          {step.type === 'claude_prompt' && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
              <label style={{ fontSize: 11, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                Timeout
              </label>
              <input
                type="number"
                min={1}
                max={60}
                value={step.timeoutMinutes}
                onChange={(e) => onUpdate(step.id, { timeoutMinutes: Number(e.target.value) || 10 })}
                style={{ width: 60, padding: '4px 8px', fontSize: 12, background: 'var(--bg-l2)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text-primary)', fontFamily: 'inherit' }}
              />
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>minutes</span>
              <span style={{ width: 1, height: 16, background: 'var(--border)', margin: '0 4px' }} />
              <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--text-muted)', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={step.resumeFromPrevious}
                  onChange={(e) => onUpdate(step.id, { resumeFromPrevious: e.target.checked })}
                  style={{ margin: 0 }}
                />
                Resume previous session
              </label>
            </div>
          )}

          {/* Permissions section (collapsible) */}
          {step.type === 'claude_prompt' && (
            <div style={{ marginTop: 8, border: '1px solid var(--border)', borderRadius: 4, overflow: 'hidden' }}>
              <button
                onClick={() => setPermExpanded(!permExpanded)}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6, width: '100%',
                  padding: '6px 8px', fontSize: 11, fontWeight: 500,
                  color: 'var(--text-muted)', background: 'var(--bg-l2)',
                  border: 'none', cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                <Shield size={11} />
                Permissions
                <span style={{ fontSize: 10, color: 'var(--text-muted)', marginLeft: 'auto', marginRight: 4 }}>
                  {currentProfileId === 'custom' ? 'Custom' : currentProfile.name} ({activeTools.length} tools)
                </span>
                {permExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
              </button>

              {permExpanded && (
                <div style={{ padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {/* Profile dropdown */}
                  <div style={styles.fieldRow}>
                    <label style={styles.fieldLabel}>Profile</label>
                    <select
                      style={styles.select}
                      value={currentProfileId}
                      onChange={(e) => handleProfileChange(e.target.value)}
                    >
                      {allProfiles.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                      {step.allowedToolsOverride && (
                        <option value="custom">Custom</option>
                      )}
                    </select>
                  </div>

                  {/* Tool chip grid */}
                  <div style={styles.fieldRow}>
                    <label style={styles.fieldLabel}>Tools</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 4 }}>
                      {PERMISSION_TOOLS.map((tool) => {
                        const active = builtinTools.includes(tool);
                        return (
                          <button
                            key={tool}
                            onClick={() => handleToolToggle(tool)}
                            style={{
                              fontSize: 11, padding: '3px 10px', borderRadius: 10,
                              border: '1px solid',
                              borderColor: active ? 'var(--accent)' : 'var(--border)',
                              background: active ? 'var(--accent)' : 'transparent',
                              color: active ? '#fff' : 'var(--text-muted)',
                              cursor: 'pointer', fontFamily: 'inherit',
                            }}
                          >
                            {tool}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* MCP Patterns */}
                  <div style={styles.fieldRow}>
                    <label style={styles.fieldLabel}>MCP Patterns</label>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {mcpPatterns.map((pattern, i) => (
                        <div key={i} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                          <input
                            type="text"
                            value={pattern}
                            onChange={(e) => handleUpdateMcpPattern(pattern, e.target.value)}
                            placeholder="mcp__servername__*"
                            style={{
                              flex: 1, padding: '4px 8px', fontSize: 11,
                              background: 'var(--bg-l0)', border: '1px solid var(--border)',
                              borderRadius: 3, color: 'var(--text-primary)', fontFamily: '"Geist Mono", "SF Mono", monospace',
                              outline: 'none',
                            }}
                          />
                          <button
                            onClick={() => handleRemoveMcpPattern(pattern)}
                            style={{ background: 'none', border: 'none', color: 'var(--error)', cursor: 'pointer', padding: 2, display: 'flex' }}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                      <button
                        onClick={handleAddMcpPattern}
                        style={{
                          fontSize: 10, padding: '3px 8px', color: 'var(--accent)',
                          background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
                          border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)',
                          borderRadius: 3, cursor: 'pointer', fontFamily: 'inherit',
                          alignSelf: 'flex-start',
                        }}
                      >
                        + Add MCP Pattern
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {step.type === 'validation' && (
            <>
              <div style={styles.fieldRow}>
                <label style={{ ...styles.fieldLabel, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input
                    type="checkbox"
                    checked={step.autoDetect}
                    onChange={(e) => onUpdate(step.id, { autoDetect: e.target.checked })}
                    style={{ accentColor: 'var(--accent)' }}
                  />
                  Auto-detect assets to validate
                </label>
              </div>
              <div style={styles.fieldRow}>
                <label style={styles.fieldLabel}>Validators</label>
                <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 4 }}>
                  {VALIDATOR_OPTIONS.map((opt) => {
                    const selected = step.validatorTypes.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        style={{
                          ...styles.chipButton,
                          borderColor: selected ? 'var(--accent)' : 'var(--border)',
                          background: selected ? 'color-mix(in srgb, var(--accent) 15%, transparent)' : 'transparent',
                          color: selected ? 'var(--accent)' : 'var(--text-muted)',
                        }}
                        onClick={() => {
                          const types = selected
                            ? step.validatorTypes.filter((v) => v !== opt.value)
                            : [...step.validatorTypes, opt.value];
                          onUpdate(step.id, { validatorTypes: types });
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {step.type === 'gate' && (
            <>
              <div style={styles.fieldRow}>
                <label style={styles.fieldLabel}>Condition</label>
                <select
                  style={styles.select}
                  value={step.gateCondition}
                  onChange={(e) => onUpdate(step.id, { gateCondition: e.target.value as StepDraft['gateCondition'] })}
                >
                  <option value="all_passed">All passed</option>
                  <option value="any_passed">Any passed</option>
                  <option value="score_above">Score above threshold</option>
                </select>
              </div>
              {step.gateCondition === 'score_above' && (
                <div style={styles.fieldRow}>
                  <label style={styles.fieldLabel}>Threshold: {step.gateThreshold}</label>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={step.gateThreshold}
                    onChange={(e) => onUpdate(step.id, { gateThreshold: parseFloat(e.target.value) })}
                    style={{ width: '100%', accentColor: 'var(--accent)' }}
                  />
                </div>
              )}
              <div style={styles.fieldRow}>
                <label style={styles.fieldLabel}>Source steps</label>
                <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 4 }}>
                  {otherSteps.map((other) => {
                    const selected = step.gateSourceSteps.includes(other.id);
                    return (
                      <button
                        key={other.id}
                        style={{
                          ...styles.chipButton,
                          borderColor: selected ? '#F59E0B' : 'var(--border)',
                          background: selected ? 'rgba(245, 158, 11, 0.12)' : 'transparent',
                          color: selected ? '#F59E0B' : 'var(--text-muted)',
                        }}
                        onClick={() => {
                          const newSources = selected
                            ? step.gateSourceSteps.filter((d) => d !== other.id)
                            : [...step.gateSourceSteps, other.id];
                          onUpdate(step.id, { gateSourceSteps: newSources });
                        }}
                      >
                        {other.name || `Step ${allSteps.indexOf(other) + 1}`}
                      </button>
                    );
                  })}
                  {otherSteps.length === 0 && (
                    <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>No other steps</span>
                  )}
                </div>
              </div>
            </>
          )}

          {step.type === 'aggregate' && (
            <div style={styles.fieldRow}>
              <label style={styles.fieldLabel}>Weight overrides (optional)</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {['assetCompleteness', 'deploymentSuccess', 'runtimeCorrectness', 'codeQuality', 'promptAdherence', 'efficiency'].map((dim) => (
                  <div key={dim} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', width: 120, textTransform: 'capitalize' as const }}>
                      {dim.replace(/([A-Z])/g, ' $1').trim()}
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={step.aggregateWeights[dim] ?? 0.5}
                      onChange={(e) => {
                        const w = { ...step.aggregateWeights, [dim]: parseFloat(e.target.value) };
                        onUpdate(step.id, { aggregateWeights: w });
                      }}
                      style={{ flex: 1, accentColor: 'var(--accent)' }}
                    />
                    <span style={{ fontSize: 10, color: 'var(--text-muted)', width: 28, textAlign: 'right' as const }}>
                      {(step.aggregateWeights[dim] ?? 0.5).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Dependencies (common to all types) */}
          {otherSteps.length > 0 && (
            <div style={styles.fieldRow}>
              <label style={styles.fieldLabel}>Depends on</label>
              <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 4 }}>
                {otherSteps.map((other) => {
                  const selected = step.dependsOn.includes(other.id);
                  return (
                    <button
                      key={other.id}
                      style={{
                        ...styles.chipButton,
                        borderColor: selected ? 'var(--accent)' : 'var(--border)',
                        background: selected ? 'color-mix(in srgb, var(--accent) 15%, transparent)' : 'transparent',
                        color: selected ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                      onClick={() => {
                        const newDeps = selected
                          ? step.dependsOn.filter((d) => d !== other.id)
                          : [...step.dependsOn, other.id];
                        onUpdate(step.id, { dependsOn: newDeps });
                      }}
                    >
                      {other.name || `Step ${allSteps.indexOf(other) + 1}`}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

// -- Dependency Preview (text-based) --

const DependencyPreview: React.FC<{ steps: StepDraft[] }> = ({ steps }) => {
  // Build adjacency: find roots and chains
  const nameOf = (id: string) => {
    const s = steps.find((st) => st.id === id);
    return s ? s.name : '?';
  };

  const roots = steps.filter((s) => s.dependsOn.length === 0);
  const visited = new Set<string>();

  function renderChain(stepId: string, depth: number): React.ReactNode[] {
    if (visited.has(stepId)) return [];
    visited.add(stepId);
    const step = steps.find((s) => s.id === stepId);
    if (!step) return [];

    const children = steps.filter((s) => s.dependsOn.includes(stepId));
    const indent = depth * 16;
    const color = typeColors[step.type] || 'var(--text-muted)';

    const nodes: React.ReactNode[] = [
      <div key={stepId} style={{ display: 'flex', alignItems: 'center', gap: 4, paddingLeft: indent, marginBottom: 2 }}>
        {depth > 0 && <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>{'-->'}</span>}
        <span style={{ fontSize: 10, fontWeight: 500, color, padding: '1px 4px', borderRadius: 2, background: `color-mix(in srgb, ${color} 10%, transparent)` }}>
          {step.name}
        </span>
        <span style={{ fontSize: 9, color: 'var(--text-muted)' }}>({step.type.replace('_', ' ')})</span>
      </div>,
    ];

    for (const child of children) {
      nodes.push(...renderChain(child.id, depth + 1));
    }

    return nodes;
  }

  const elements: React.ReactNode[] = [];
  for (const root of roots) {
    elements.push(...renderChain(root.id, 0));
  }
  // Add any orphans not yet visited
  for (const step of steps) {
    if (!visited.has(step.id)) {
      elements.push(...renderChain(step.id, 0));
    }
  }

  return <div style={{ display: 'flex', flexDirection: 'column' }}>{elements}</div>;
};

// -- Styles --

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
  },
  mainArea: {
    display: 'flex',
    gap: 12,
  },
  stepList: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
  },
  stepsHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  label: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
  },
  emptyState: {
    fontSize: 12,
    color: 'var(--text-muted)',
    padding: '16px 0',
    textAlign: 'center' as const,
  },
  addButtons: {
    display: 'flex',
    gap: 4,
    marginTop: 8,
    flexWrap: 'wrap' as const,
  },
  addBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '4px 10px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  depPreview: {
    width: 180,
    flexShrink: 0,
    padding: 10,
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    overflowY: 'auto',
    maxHeight: 300,
  },
  // Step card
  stepCard: {
    border: '1px solid var(--border)',
    borderLeft: '3px solid var(--accent)',
    borderRadius: 4,
    background: 'var(--bg-l0)',
    marginBottom: 6,
    overflow: 'hidden',
  },
  stepCardHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 8px',
    background: 'var(--bg-l2)',
  },
  expandBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    padding: 0,
    display: 'flex',
  },
  typeBadge: {
    display: 'flex',
    alignItems: 'center',
    gap: 3,
    fontSize: 9,
    fontWeight: 600,
    padding: '2px 6px',
    borderRadius: 3,
    textTransform: 'capitalize' as const,
    flexShrink: 0,
  },
  nameInput: {
    flex: 1,
    fontSize: 12,
    padding: '3px 6px',
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 3,
    fontFamily: 'inherit',
    outline: 'none',
  },
  removeBtn: {
    background: 'none',
    border: 'none',
    color: 'var(--error)',
    cursor: 'pointer',
    padding: 2,
    display: 'flex',
  },
  stepBody: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: '8px 10px',
  },
  fieldRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
  },
  fieldLabel: {
    fontSize: 10,
    fontWeight: 500,
    color: 'var(--text-muted)',
  },
  select: {
    padding: '4px 8px',
    fontSize: 11,
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 3,
    fontFamily: 'inherit',
    outline: 'none',
  },
  textarea: {
    padding: '6px 8px',
    fontSize: 11,
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 3,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    outline: 'none',
    resize: 'vertical' as const,
    lineHeight: 1.5,
    minHeight: 60,
  },
  chipButton: {
    fontSize: 10,
    padding: '2px 8px',
    borderRadius: 3,
    border: '1px solid var(--border)',
    background: 'transparent',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
};

export default WorkflowBuilder;
