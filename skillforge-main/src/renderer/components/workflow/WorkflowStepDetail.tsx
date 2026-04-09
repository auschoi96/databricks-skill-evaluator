import React, { useRef, useEffect, useMemo, useState, useCallback } from 'react';
import { CheckCircle, XCircle, AlertTriangle, Database, Loader2, Wrench, FileText, FilePlus, FileEdit, ExternalLink, RotateCcw, Shield, ChevronDown, ChevronUp, Send } from 'lucide-react';
import ValidationChecklist from './ValidationChecklist';
import CompositeScoreCard from './CompositeScoreCard';
import FileBrowser from './FileBrowser';
import { useStore } from '../../store';
import type { WorkflowStep, DetectedAsset, CompositeScore, WorkflowToolEvent, PermissionProfile } from '@shared/types';
import { BUILTIN_PERMISSION_PROFILES } from '@shared/types';

const MAX_DISPLAY_CHARS = 50_000;
const EMPTY_ASSETS: DetectedAsset[] = [];

interface WorkflowStepDetailProps {
  step: WorkflowStep;
  workflowId: string;
}

const EMPTY_DENIALS: Array<{ toolName: string; profileId: string; profileName: string; message: string; timestamp: number }> = [];

const WorkflowStepDetail: React.FC<WorkflowStepDetailProps> = ({ step, workflowId }) => {
  const streamText = useStore((s) => s.workflowStepStreams[step.id] ?? '');
  const allAssets = useStore((s) => s.workflowAssets[workflowId] ?? EMPTY_ASSETS);
  const assets = useMemo(() => allAssets.filter((a) => a.stepId === step.id), [allAssets, step.id]);
  const permissionDenials = useStore((s) => s.permissionDenials[step.id] ?? EMPTY_DENIALS);
  const permissionPrompt = useStore((s) => s.permissionPrompts[step.id]);
  const containerRef = useRef<HTMLPreElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileBrowserPath, setFileBrowserPath] = useState<string | null>(null);
  const [inputValue, setInputValue] = useState('');

  const toolEvents: WorkflowToolEvent[] = useMemo(() => {
    if (!step.toolEventsJson) return [];
    try { return JSON.parse(step.toolEventsJson); } catch { return []; }
  }, [step.toolEventsJson]);

  // Extract loaded skills and spawned agents from tool events
  const loadedSkills = useMemo(() => {
    const skills: string[] = [];
    const agents: string[] = [];
    for (const evt of toolEvents) {
      if (evt.toolName === 'Skill') {
        try {
          const input = JSON.parse(evt.toolInput || '{}');
          if (input.skill) skills.push(input.skill);
        } catch {}
      }
      if (evt.toolName === 'Agent') {
        try {
          const input = JSON.parse(evt.toolInput || '{}');
          const agentType = input.subagent_type || '';
          const desc = input.description || '';
          const name = input.name || '';
          const label = [agentType, name, desc].filter(Boolean).join(' — ') || 'agent';
          agents.push(label);
        } catch {}
      }
    }
    return { skills: [...new Set(skills)], agents: [...new Set(agents)] };
  }, [toolEvents]);

  // Extract files created/modified from tool events
  const fileChanges = useMemo(() => {
    const files: Array<{ path: string; action: 'created' | 'modified' | 'read'; tool: string }> = [];
    const seen = new Set<string>();
    for (const evt of toolEvents) {
      let filePath = '';
      let action: 'created' | 'modified' | 'read' = 'created';
      try {
        const input = JSON.parse(evt.toolInput || '{}');
        if (evt.toolName === 'Write' && input.file_path) {
          filePath = input.file_path;
          action = 'created';
        } else if (evt.toolName === 'Edit' && input.file_path) {
          filePath = input.file_path;
          action = 'modified';
        } else if (evt.toolName === 'Read' && input.file_path) {
          filePath = input.file_path;
          action = 'read';
        }
      } catch { /* ignore parse errors */ }
      if (filePath && !seen.has(filePath)) {
        seen.add(filePath);
        files.push({ path: filePath, action, tool: evt.toolName });
      }
    }
    return files;
  }, [toolEvents]);

  const isRunning = step.status === 'running';
  const isComplete = step.status === 'completed' || step.status === 'failed';

  // Auto-scroll streaming output
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  }, [streamText]);

  const displayText = step.outputText || streamText;
  const truncated = displayText.length > MAX_DISPLAY_CHARS
    ? displayText.slice(-MAX_DISPLAY_CHARS)
    : displayText;

  const [rerunning, setRerunning] = useState(false);
  const [permExpanded, setPermExpanded] = useState(false);

  // Parse permissions from step config
  const permInfo = useMemo(() => {
    try {
      const config = step.configJson ? JSON.parse(step.configJson) : {};
      const profileId = config.permissionProfileId;
      const override = config.allowedToolsOverride as string[] | undefined;

      if (step.type === 'judge') {
        const judgeProfile = BUILTIN_PERMISSION_PROFILES.find((p) => p.id === 'judge-locked');
        return { name: 'Judge (Locked)', tools: judgeProfile?.disallowedTools ?? [], isDisallowed: true };
      }

      if (override?.length) {
        return { name: 'Custom', tools: override, isDisallowed: false };
      }

      const profile = profileId
        ? BUILTIN_PERMISSION_PROFILES.find((p) => p.id === profileId)
        : BUILTIN_PERMISSION_PROFILES.find((p) => p.id === 'full-access');
      const resolved = profile || BUILTIN_PERMISSION_PROFILES[0];
      const tools = [...resolved.allowedTools, ...(resolved.mcpPatterns ?? [])];
      return { name: resolved.name, tools, isDisallowed: !!resolved.useDisallowedMode };
    } catch {
      return { name: 'Full Access', tools: BUILTIN_PERMISSION_PROFILES[0].allowedTools, isDisallowed: false };
    }
  }, [step.configJson, step.type]);

  const handleRerun = useCallback(async () => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    setRerunning(true);
    try {
      await api.rerunStep(workflowId, step.stepDefId);
    } catch (err: any) {
      console.error('Re-run failed:', err);
    } finally {
      setRerunning(false);
    }
  }, [workflowId, step.stepDefId]);

  const handleSendInput = useCallback(async () => {
    if (!inputValue.trim()) return;
    const api = (window as any).workflowAPI;
    if (!api?.sendInput) return;
    const result = await api.sendInput(workflowId, step.id, inputValue.trim());
    if (result.success) {
      setInputValue('');
      useStore.getState().clearPermissionPrompt(step.id);
    } else {
      console.error('Failed to send input:', result.error);
    }
  }, [inputValue, workflowId, step.id]);

  const handleInputKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSendInput();
    }
  }, [handleSendInput]);

  // Auto-focus input when permission prompt arrives
  useEffect(() => {
    if (permissionPrompt && inputRef.current) {
      inputRef.current.focus();
    }
  }, [permissionPrompt]);

  return (
    <div style={styles.container}>
      {/* Step header */}
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <span style={styles.stepName}>{step.name}</span>
          <span style={styles.stepType}>{step.type}</span>
          <button
            onClick={() => setPermExpanded(!permExpanded)}
            style={{
              display: 'flex', alignItems: 'center', gap: 4,
              padding: '2px 8px', fontSize: 10,
              color: 'var(--text-muted)', background: 'var(--bg-l3)',
              border: '1px solid var(--border)', borderRadius: 10,
              cursor: 'pointer', fontFamily: 'inherit',
            }}
            title="Click to view permissions"
          >
            <Shield size={10} />
            {permInfo.name} ({permInfo.tools.length} tools)
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {isComplete && !rerunning && (
            <button
              onClick={handleRerun}
              style={{
                display: 'flex', alignItems: 'center', gap: 4,
                padding: '3px 8px', fontSize: 10, fontWeight: 500,
                color: 'var(--accent)',
                background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
                border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)',
                borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit',
              }}
              title="Re-run this step"
            >
              <RotateCcw size={10} />
              Re-run
            </button>
          )}
          {rerunning && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 10, color: 'var(--accent)' }}>
              <Loader2 size={10} style={{ animation: 'spin 1s linear infinite' }} />
              Re-running...
            </span>
          )}
          {step.score !== null && (
            <span style={{
              fontSize: 14,
              fontWeight: 700,
              fontFamily: '"Geist Mono", "SF Mono", monospace',
              color: step.score >= 7 ? 'var(--success)' : step.score >= 4 ? 'var(--warning)' : 'var(--error)',
            }}>
              {step.score.toFixed(1)}/10
            </span>
          )}
        </div>
      </div>

      {/* Permissions detail (expanded) */}
      {permExpanded && (
        <div style={{ padding: '6px 14px', borderBottom: '1px solid var(--border)', background: 'var(--bg-l0)' }}>
          <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' as const, letterSpacing: '0.3px', marginBottom: 4 }}>
            {permInfo.isDisallowed ? 'Disallowed Tools' : 'Allowed Tools'}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 4 }}>
            {permInfo.tools.map((tool, i) => (
              <span key={i} style={{
                fontSize: 10, padding: '2px 8px', borderRadius: 8,
                background: permInfo.isDisallowed
                  ? 'color-mix(in srgb, var(--error) 10%, transparent)'
                  : 'color-mix(in srgb, var(--accent) 10%, transparent)',
                color: permInfo.isDisallowed ? 'var(--error)' : 'var(--accent)',
                border: `1px solid ${permInfo.isDisallowed ? 'color-mix(in srgb, var(--error) 20%, transparent)' : 'color-mix(in srgb, var(--accent) 20%, transparent)'}`,
              }}>
                {tool}
              </span>
            ))}
            {permInfo.tools.length === 0 && (
              <span style={{ fontSize: 10, color: 'var(--text-muted)', fontStyle: 'italic' }}>No tools</span>
            )}
          </div>
        </div>
      )}

      {/* Loaded skills & agents */}
      {(loadedSkills.skills.length > 0 || loadedSkills.agents.length > 0) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '6px 14px', borderBottom: '1px solid var(--border)' }}>
          {loadedSkills.skills.map((s, i) => (
            <span key={`s-${i}`} style={{ fontSize: 10, fontWeight: 600, color: 'var(--accent)', padding: '1px 6px', background: 'color-mix(in srgb, var(--accent) 10%, transparent)', borderRadius: 3, border: '1px solid color-mix(in srgb, var(--accent) 20%, transparent)' }}>
              skill: {s}
            </span>
          ))}
          {loadedSkills.agents.map((a, i) => (
            <span key={`a-${i}`} style={{ fontSize: 10, fontWeight: 600, color: 'var(--warning)', padding: '1px 6px', background: 'color-mix(in srgb, var(--warning) 10%, transparent)', borderRadius: 3, border: '1px solid color-mix(in srgb, var(--warning) 20%, transparent)' }}>
              agent: {a}
            </span>
          ))}
        </div>
      )}

      {/* Status bar */}
      {step.errorMessage && (
        <div style={styles.errorBar}>
          <AlertTriangle size={12} />
          <span>{step.errorMessage}</span>
        </div>
      )}

      {/* Permission denial warnings */}
      {permissionDenials.length > 0 && (
        <div style={{
          display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px',
          background: 'color-mix(in srgb, var(--warning) 10%, transparent)',
          border: '1px solid color-mix(in srgb, var(--warning) 30%, transparent)',
          borderRadius: 6,
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 600, color: 'var(--warning)' }}>
            <AlertTriangle size={13} />
            Permission Denied ({permissionDenials.length} tool{permissionDenials.length > 1 ? 's' : ''} blocked)
          </div>
          {permissionDenials.map((d, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', gap: 8, fontSize: 11,
              padding: '4px 8px', background: 'var(--bg-l1)', borderRadius: 4,
            }}>
              <span style={{ fontWeight: 600, color: 'var(--text-primary)', fontFamily: "'Geist Mono', monospace" }}>{d.toolName}</span>
              <span style={{ color: 'var(--text-muted)' }}>blocked by</span>
              <span style={{
                fontSize: 10, padding: '1px 6px', borderRadius: 8,
                background: 'var(--bg-l3)', color: 'var(--text-secondary)', fontWeight: 500,
              }}>
                {d.profileName}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Output area */}
      {step.type === 'claude_prompt' && (
        <div style={styles.outputSection}>
          <div style={styles.outputLabel}>
            {isRunning && <Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} />}
            {isRunning ? 'Streaming output...' : isComplete ? 'Output' : 'Waiting...'}
          </div>
          <pre ref={containerRef} style={styles.output}>
            {truncated || (
              <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>
                {isRunning ? 'Waiting for output...' : 'No output yet.'}
              </span>
            )}
            {isRunning && <span style={styles.cursor}>|</span>}
          </pre>
          {/* Permission prompt highlight */}
          {isRunning && permissionPrompt && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
              background: 'color-mix(in srgb, var(--warning) 12%, transparent)',
              borderTop: '1px solid color-mix(in srgb, var(--warning) 30%, transparent)',
              fontSize: 12, color: 'var(--warning)', fontWeight: 600,
            }}>
              <AlertTriangle size={13} style={{ flexShrink: 0 }} />
              <span style={{ fontFamily: "'Geist Mono', 'SF Mono', monospace" }}>
                {permissionPrompt.prompt}
              </span>
            </div>
          )}
          {/* Stdin input field */}
          {isRunning && (
            <div style={{
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '6px 10px',
              borderTop: '1px solid var(--border)',
              background: 'var(--bg-l1)',
              borderRadius: '0 0 6px 6px',
            }}>
              <span style={{
                color: permissionPrompt ? 'var(--warning)' : 'var(--accent)',
                fontFamily: "'Geist Mono', 'SF Mono', monospace",
                fontSize: 12, fontWeight: 600, flexShrink: 0,
              }}>{'>'}</span>
              <input
                ref={inputRef}
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleInputKeyDown}
                placeholder={permissionPrompt ? 'Type y or n and press Enter...' : 'Type input and press Enter...'}
                style={{
                  flex: 1, background: 'transparent', border: 'none', outline: 'none',
                  color: 'var(--text-primary)',
                  fontFamily: "'Geist Mono', 'SF Mono', monospace",
                  fontSize: 12, padding: '4px 0',
                }}
              />
              <button
                onClick={handleSendInput}
                disabled={!inputValue.trim()}
                style={{
                  display: 'flex', alignItems: 'center', gap: 4,
                  padding: '3px 10px', fontSize: 11, fontWeight: 500,
                  color: inputValue.trim() ? 'var(--accent)' : 'var(--text-muted)',
                  background: inputValue.trim()
                    ? 'color-mix(in srgb, var(--accent) 10%, transparent)'
                    : 'transparent',
                  border: `1px solid ${inputValue.trim()
                    ? 'color-mix(in srgb, var(--accent) 25%, transparent)'
                    : 'var(--border)'}`,
                  borderRadius: 4,
                  cursor: inputValue.trim() ? 'pointer' : 'default',
                  fontFamily: 'inherit', flexShrink: 0,
                }}
              >
                <Send size={10} />
                Send
              </button>
            </div>
          )}
        </div>
      )}

      {/* Validation step: running spinner */}
      {step.type === 'validation' && isRunning && (
        <div style={styles.validationSection}>
          <div style={styles.outputLabel}>Validation</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '16px 14px', fontSize: 12, color: 'var(--text-muted)' }}>
            <Loader2 size={14} style={{ animation: 'spin 1s linear infinite', color: 'var(--accent)' }} />
            Running validation checks...
          </div>
        </div>
      )}

      {/* Validation step: completed results */}
      {step.type === 'validation' && isComplete && (
        <div style={styles.validationSection}>
          <div style={styles.outputLabel}>Validation Results</div>
          {step.outputJson ? (
            (() => {
              try {
                const parsed = JSON.parse(step.outputJson);
                if (parsed.checks && Array.isArray(parsed.checks)) {
                  return (
                    <ValidationChecklist
                      checks={parsed.checks}
                      summary={parsed.summary}
                      score={parsed.score}
                    />
                  );
                }
              } catch { /* fall through */ }
              return <ValidationResults json={step.outputJson} />;
            })()
          ) : (
            <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted)' }}>
              {step.status === 'completed' ? (
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--success)' }}>
                  <CheckCircle size={14} /> Validation passed
                </span>
              ) : (
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--error)' }}>
                  <XCircle size={14} /> Validation failed
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Aggregate step: composite score */}
      {step.type === 'aggregate' && isComplete && step.scoreDetailsJson && (
        <div style={styles.scoreSection}>
          <div style={styles.outputLabel}>Composite Score</div>
          {(() => {
            try {
              const parsed = JSON.parse(step.scoreDetailsJson) as CompositeScore;
              if (parsed.overall !== undefined && parsed.dimensions) {
                return (
                  <div style={{ padding: 12, overflow: 'auto' }}>
                    <CompositeScoreCard score={parsed} size="large" />
                  </div>
                );
              }
            } catch { /* fall through */ }
            return <ScoreBreakdown json={step.scoreDetailsJson} />;
          })()}
        </div>
      )}
      {step.type === 'aggregate' && isComplete && !step.scoreDetailsJson && step.outputJson && (
        <div style={styles.scoreSection}>
          <div style={styles.outputLabel}>Composite Score</div>
          {(() => {
            try {
              const parsed = JSON.parse(step.outputJson) as CompositeScore;
              if (parsed.overall !== undefined && parsed.dimensions) {
                return (
                  <div style={{ padding: 12, overflow: 'auto' }}>
                    <CompositeScoreCard score={parsed} size="large" />
                  </div>
                );
              }
            } catch { /* fall through */ }
            return <pre style={{ ...styles.output, padding: 12 }}>{step.outputJson}</pre>;
          })()}
        </div>
      )}

      {/* Judge step: output text */}
      {step.type === 'judge' && (
        <div style={styles.outputSection}>
          <div style={styles.outputLabel}>Judge Analysis</div>
          <pre ref={containerRef} style={styles.output}>
            {truncated || (
              <span style={{ color: 'var(--text-muted)', fontStyle: 'italic' }}>
                {isRunning ? 'Judge is analyzing...' : 'No analysis yet.'}
              </span>
            )}
            {isRunning && <span style={styles.cursor}>|</span>}
          </pre>
        </div>
      )}

      {/* Gate step */}
      {step.type === 'gate' && isComplete && (
        <div style={{ padding: 12 }}>
          {step.status === 'completed' ? (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--success)' }}>
              <CheckCircle size={14} /> Gate passed
            </span>
          ) : (
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--error)' }}>
              <XCircle size={14} /> Gate failed
            </span>
          )}
        </div>
      )}

      {/* Tool calls for completed prompt steps */}
      {step.type === 'claude_prompt' && isComplete && toolEvents.length > 0 && (
        <div style={styles.toolSection}>
          <div style={styles.outputLabel}>
            <Wrench size={11} /> Tool Calls ({toolEvents.length})
          </div>
          <div style={styles.toolList}>
            {toolEvents.map((evt, i) => (
              <ToolEventItem key={i} event={evt} />
            ))}
          </div>
        </div>
      )}

      {/* Files created/modified by this step */}
      {isComplete && fileChanges.length > 0 && (
        <div style={styles.toolSection}>
          <div style={styles.outputLabel}>
            <FileText size={11} /> Files ({fileChanges.length})
          </div>
          <div style={styles.toolList}>
            {fileChanges.map((f, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 14px', borderBottom: '1px solid var(--border)' }}>
                {f.action === 'created' ? <FilePlus size={12} style={{ color: 'var(--success)', flexShrink: 0 }} /> :
                 f.action === 'modified' ? <FileEdit size={12} style={{ color: 'var(--warning)', flexShrink: 0 }} /> :
                 <FileText size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />}
                <span
                  onClick={() => setFileBrowserPath(f.path)}
                  style={{ fontSize: 11, fontFamily: '"Geist Mono", "SF Mono", monospace', color: 'var(--accent)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'pointer' }}
                  title={`Click to view: ${f.path}`}
                >
                  {f.path}
                </span>
                <span style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.3px', flexShrink: 0 }}>
                  {f.action}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Detected assets for this step */}
      {assets.length > 0 && (
        <div style={styles.assetSection}>
          <div style={styles.outputLabel}>
            <Database size={11} /> Detected Assets ({assets.length})
          </div>
          <div style={styles.assetList}>
            {assets.map((asset) => (
              <div key={asset.id} style={styles.assetItem}>
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' as const }}>
                  {asset.assetName || asset.assetId}
                </span>
                <span style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase' as const, flexShrink: 0 }}>
                  {asset.assetType}
                </span>
                <span style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  fontSize: 10,
                  flexShrink: 0,
                  color: asset.runStatus === 'succeeded' ? 'var(--success)'
                    : asset.runStatus === 'failed' ? 'var(--error)'
                    : asset.runStatus === 'running' ? 'var(--accent)'
                    : 'var(--text-muted)',
                }}>
                  <span style={{
                    width: 5,
                    height: 5,
                    borderRadius: '50%',
                    background: asset.runStatus === 'succeeded' ? 'var(--success)'
                      : asset.runStatus === 'failed' ? 'var(--error)'
                      : asset.runStatus === 'running' ? 'var(--accent)'
                      : 'var(--text-muted)',
                  }} />
                  {asset.runStatus}
                </span>
                {asset.assetUrl && (
                  <a
                    href={asset.assetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 3,
                      fontSize: 10,
                      fontWeight: 500,
                      color: 'var(--accent)',
                      textDecoration: 'none',
                      padding: '1px 6px',
                      background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
                      borderRadius: 3,
                      border: '1px solid color-mix(in srgb, var(--accent) 20%, transparent)',
                      flexShrink: 0,
                      whiteSpace: 'nowrap' as const,
                    }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <ExternalLink size={9} />
                    Open in Databricks
                  </a>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* File browser modal */}
      {fileBrowserPath && (
        <FileBrowser filePath={fileBrowserPath} onClose={() => setFileBrowserPath(null)} />
      )}
    </div>
  );
};

const ValidationResults: React.FC<{ json: string }> = ({ json }) => {
  let results: Array<{ name: string; passed: boolean; message?: string }>;
  try {
    results = JSON.parse(json);
    if (!Array.isArray(results)) results = [{ name: 'Result', passed: false, message: json }];
  } catch {
    return <pre style={{ ...styles.output, padding: 12 }}>{json}</pre>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 12px' }}>
      {results.map((r, i) => (
        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          {r.passed ? (
            <CheckCircle size={13} style={{ color: 'var(--success)', flexShrink: 0 }} />
          ) : (
            <XCircle size={13} style={{ color: 'var(--error)', flexShrink: 0 }} />
          )}
          <span style={{ color: 'var(--text-primary)' }}>{r.name}</span>
          {r.message && <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>{r.message}</span>}
        </div>
      ))}
    </div>
  );
};

const ScoreBreakdown: React.FC<{ json: string }> = ({ json }) => {
  let data: Record<string, number>;
  try {
    data = JSON.parse(json);
    if (typeof data !== 'object') return <pre style={{ ...styles.output, padding: 12 }}>{json}</pre>;
  } catch {
    return <pre style={{ ...styles.output, padding: 12 }}>{json}</pre>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '8px 12px' }}>
      {Object.entries(data).map(([key, val]) => (
        <div key={key} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
          <span style={{ flex: 1, color: 'var(--text-secondary)', textTransform: 'capitalize' as const }}>
            {key.replace(/([A-Z])/g, ' $1').trim()}
          </span>
          <div style={{ width: 80, height: 6, background: 'var(--bg-l3)', borderRadius: 3, overflow: 'hidden' }}>
            <div style={{
              width: `${typeof val === 'number' ? Math.min(val, 100) : 0}%`,
              height: '100%',
              background: typeof val === 'number' && val >= 70 ? 'var(--success)' : typeof val === 'number' && val >= 40 ? 'var(--warning)' : 'var(--error)',
              borderRadius: 3,
              transition: 'width 300ms ease-out',
            }} />
          </div>
          <span style={{ fontSize: 11, fontWeight: 600, fontFamily: '"Geist Mono", "SF Mono", monospace', color: 'var(--text-primary)', width: 32, textAlign: 'right' as const }}>
            {typeof val === 'number' ? Math.round(val) : val}
          </span>
        </div>
      ))}
    </div>
  );
};

const ToolEventItem: React.FC<{ event: WorkflowToolEvent }> = ({ event }) => {
  const [expanded, setExpanded] = useState(false);

  const isMcp = event.toolName.startsWith('mcp__');
  const displayName = isMcp
    ? event.toolName.replace('mcp__databricks__', 'dbx:').replace('mcp__', '')
    : event.toolName;

  let inputPreview = '';
  try {
    const parsed = JSON.parse(event.toolInput);
    if (parsed.command) inputPreview = parsed.command;
    else if (parsed.file_path) inputPreview = parsed.file_path;
    else if (parsed.statement) inputPreview = parsed.statement;
    else inputPreview = event.toolInput.slice(0, 120);
  } catch {
    inputPreview = event.toolInput?.slice(0, 120) || '';
  }

  const resultPreview = event.toolResult
    ? event.toolResult.split('\n').slice(0, 3).join('\n')
    : '';
  const hasMoreResult = event.toolResult && event.toolResult.split('\n').length > 3;

  return (
    <div style={toolStyles.item} onClick={() => setExpanded(!expanded)}>
      <div style={toolStyles.header}>
        <span style={toolStyles.name}>{displayName}</span>
        <span style={toolStyles.time}>
          {new Date(event.timestamp).toLocaleTimeString()}
        </span>
      </div>
      {inputPreview && (
        <div style={toolStyles.preview}>
          <span style={toolStyles.previewLabel}>Input:</span>
          <code style={toolStyles.previewCode}>{inputPreview}</code>
        </div>
      )}
      {resultPreview && !expanded && (
        <div style={toolStyles.preview}>
          <span style={toolStyles.previewLabel}>Result:</span>
          <code style={toolStyles.previewCode}>
            {resultPreview}{hasMoreResult ? '...' : ''}
          </code>
        </div>
      )}
      {expanded && (
        <>
          <div style={{ marginTop: 4 }}>
            <span style={toolStyles.previewLabel}>Full Input:</span>
            <pre style={toolStyles.expandedResult}>{event.toolInput || '(empty)'}</pre>
          </div>
          <div style={{ marginTop: 4 }}>
            <span style={toolStyles.previewLabel}>Full Output:</span>
            <pre style={toolStyles.expandedResult}>
              {event.toolResult || '(no output captured — result may have arrived out of order)'}
            </pre>
          </div>
        </>
      )}
    </div>
  );
};

const toolStyles: Record<string, React.CSSProperties> = {
  item: {
    padding: '8px 14px',
    borderBottom: '1px solid var(--border)',
    cursor: 'pointer',
    transition: 'background 100ms ease',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  name: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--accent)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  time: {
    fontSize: 10,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  preview: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 4,
  },
  previewLabel: {
    fontSize: 10,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
    flexShrink: 0,
    paddingTop: 1,
  },
  previewCode: {
    fontSize: 11,
    color: 'var(--text-secondary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
    maxWidth: '100%',
  },
  expandedResult: {
    fontSize: 11,
    color: 'var(--text-secondary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    whiteSpace: 'pre-wrap' as const,
    wordBreak: 'break-word' as const,
    margin: '4px 0 0',
    padding: 8,
    background: 'var(--bg-l2)',
    borderRadius: 4,
    maxHeight: 200,
    overflow: 'auto',
  },
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 14px',
    borderBottom: '1px solid var(--border)',
    background: 'var(--bg-l1)',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  stepName: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  stepType: {
    fontSize: 10,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
    padding: '2px 6px',
    background: 'var(--bg-l3)',
    borderRadius: 3,
  },
  errorBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 14px',
    fontSize: 12,
    color: 'var(--error)',
    background: 'color-mix(in srgb, var(--error) 8%, transparent)',
    borderBottom: '1px solid color-mix(in srgb, var(--error) 20%, transparent)',
  },
  outputSection: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  },
  validationSection: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'auto',
  },
  scoreSection: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'auto',
  },
  outputLabel: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
    padding: '8px 14px',
    borderBottom: '1px solid var(--border)',
  },
  output: {
    flex: 1,
    margin: 0,
    padding: 10,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    fontSize: 12,
    lineHeight: 1.6,
    color: 'var(--text-secondary)',
    whiteSpace: 'pre-wrap' as const,
    wordBreak: 'break-word' as const,
    overflow: 'auto',
  },
  cursor: {
    color: 'var(--accent)',
    animation: 'blink 1s step-end infinite',
  },
  toolSection: {
    borderTop: '1px solid var(--border)',
    maxHeight: 300,
    overflow: 'auto',
  },
  toolList: {
    display: 'flex',
    flexDirection: 'column',
  },
  assetSection: {
    borderTop: '1px solid var(--border)',
    maxHeight: 160,
    overflow: 'auto',
  },
  assetList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 0,
  },
  assetItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '6px 14px',
    borderBottom: '1px solid var(--border)',
  },
};

export default WorkflowStepDetail;
