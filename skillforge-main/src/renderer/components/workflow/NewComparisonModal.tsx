import React, { useState, useCallback, useEffect } from 'react';
import { X, LayoutGrid, GitCompare, Zap } from 'lucide-react';
import { useStore } from '../../store';
import SkillInput from './SkillInput';
import DirectoryPicker from './DirectoryPicker';
import PromptPicker from './PromptPicker';
import TemplateLibrary from './TemplateLibrary';
import type { WorkflowTemplate, WorkflowDefinition, SkillBConfig } from '@shared/types';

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

const NewComparisonModal: React.FC = () => {
  const show = useStore((s) => s.showNewComparisonModal);
  const setShow = useStore((s) => s.setShowNewComparisonModal);
  const addComparison = useStore((s) => s.addComparison);
  const setActiveComparisonId = useStore((s) => s.setActiveComparisonId);

  const [mode, setMode] = useState<'quick' | 'full'>('full');
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<WorkflowTemplate | null>(null);
  const [showTemplates, setShowTemplates] = useState(false);
  const [skillA, setSkillA] = useState<SkillBConfig | null>(null);
  const [skillB, setSkillB] = useState<SkillBConfig | null>(null);
  const [projectDir, setProjectDir] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Quick eval fields
  const [quickPrompt, setQuickPrompt] = useState('');
  const [quickModel, setQuickModel] = useState('claude-sonnet-4-6');
  const [quickTimeout, setQuickTimeout] = useState(300000);

  // Load default project dir from config
  useEffect(() => {
    const api = (window as any).configAPI;
    if (!api) return;
    api.getConfig().then((cfg: any) => {
      if (cfg?.defaultProjectDir) setProjectDir(cfg.defaultProjectDir);
    }).catch(console.error);
  }, []);

  const reset = useCallback(() => {
    setMode('full');
    setName('');
    setTemplate(null);
    setSkillA(null);
    setSkillB(null);
    const api = (window as any).configAPI;
    if (api) {
      api.getConfig().then((cfg: any) => {
        setProjectDir(cfg?.defaultProjectDir ?? '');
      }).catch(() => setProjectDir(''));
    } else {
      setProjectDir('');
    }
    setStarting(false);
    setError(null);
    setShowTemplates(false);
    setQuickPrompt('');
    setQuickModel('claude-sonnet-4-6');
    setQuickTimeout(300000);
  }, []);

  const handleClose = useCallback(() => {
    setShow(false);
    reset();
  }, [setShow, reset]);

  const handleTemplateSelect = useCallback((t: WorkflowTemplate) => {
    setTemplate(t);
    if (!name.trim()) {
      setName(t.name + ' Comparison');
    }
    setShowTemplates(false);
  }, [name]);

  // Auto-generate name from skill selections
  useEffect(() => {
    if (skillA?.skillName && skillB?.skillName && !name.includes(' vs ')) {
      setName(`${skillA.skillName} vs ${skillB.skillName}`);
    }
  }, [skillA?.skillName, skillB?.skillName]);

  // Shared GitHub fetcher (used by both quick eval and full comparison)
  const fetchGithubSkill = useCallback(async (url: string): Promise<{ body: string; files: Array<{ name: string; content: string }>; dirName: string }> => {
    const match = url.match(/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)/);
    if (!match) return { body: '', files: [], dirName: 'github-skill' };
    const [, owner, repo, branch, dirPath] = match;
    const dirName = dirPath.split('/').pop() || 'github-skill';
    const files: Array<{ name: string; content: string }> = [];
    try {
      const treeRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`);
      if (!treeRes.ok) return { body: '', files: [], dirName };
      const tree = await treeRes.json();
      const entries = (tree.tree as Array<{ path: string; type: string }>)
        .filter((e) => e.type === 'blob' && e.path.startsWith(dirPath + '/'))
        .filter((e) => !e.path.match(/\.(png|svg|jpg|jpeg|gif|ico)$/i));
      for (const entry of entries) {
        try {
          const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${entry.path}`;
          const res = await fetch(rawUrl);
          if (res.ok) files.push({ name: entry.path.slice(dirPath.length + 1), content: await res.text() });
        } catch { /* skip */ }
      }
    } catch (err) { console.error('Failed to fetch GitHub skill:', err); }
    return { body: files.find(f => f.name === 'SKILL.md')?.content ?? '', files, dirName };
  }, []);

  // Resolve any skill config to body + files
  const resolveSkill = useCallback(async (config: SkillBConfig): Promise<{ body: string; files?: Array<{ name: string; content: string }>; dirName: string }> => {
    if (config.source === 'github' && config.githubUrl) return fetchGithubSkill(config.githubUrl);
    if (config.skillBody) return { body: config.skillBody, dirName: config.skillDirName || 'skill' };
    if (config.skillPath) {
      try {
        const body = await (window as any).skillsAPI.getSkillBody(config.skillPath);
        return { body: body || '', dirName: config.skillDirName || 'skill' };
      } catch { return { body: '', dirName: config.skillDirName || 'skill' }; }
    }
    return { body: '', dirName: config.skillDirName || 'skill' };
  }, [fetchGithubSkill]);

  const handleQuickEval = useCallback(async () => {
    setError(null);
    const api = (window as any).workflowAPI;
    if (!api?.quickEval) {
      setError('Quick eval not available');
      return;
    }
    if (!skillA?.skillName || !quickPrompt.trim()) {
      setError('Please select a skill and enter a prompt');
      return;
    }

    setStarting(true);
    try {
      // Resolve skill content (especially for GitHub sources)
      const resolvedA = await resolveSkill(skillA);
      if (!resolvedA.body) {
        setError('Failed to fetch Skill A content. Check the URL or path.');
        setStarting(false);
        return;
      }

      const resolvedB = skillB ? await resolveSkill(skillB) : null;

      const comparison = await api.quickEval({
        prompt: quickPrompt.trim(),
        skillA: { ...skillA, skillBody: resolvedA.body, skillDirName: resolvedA.dirName },
        skillB: resolvedB ? { ...skillB, skillBody: resolvedB.body, skillDirName: resolvedB.dirName } : undefined,
        model: quickModel,
        timeoutMs: quickTimeout,
        projectDir: projectDir.trim() || undefined,
      });
      addComparison(comparison);
      setActiveComparisonId(comparison.id);
      handleClose();
    } catch (err: any) {
      setError(err.message || 'Failed to start quick eval');
      setStarting(false);
    }
  }, [skillA, skillB, quickPrompt, quickModel, quickTimeout, projectDir, addComparison, handleClose]);

  const handleStart = useCallback(async () => {
    if (mode === 'quick') {
      return handleQuickEval();
    }

    setError(null);
    const api = (window as any).workflowAPI;
    if (!api) {
      setError('Workflow API not available');
      return;
    }

    if (!template) {
      setError('Please select a workflow template');
      return;
    }
    if (!skillA?.skillName || !skillB?.skillName) {
      setError('Please configure both Skill A and Skill B');
      return;
    }

    setStarting(true);
    try {
      const definition: WorkflowDefinition = JSON.parse(template.definitionJson);

      const [resolvedA, resolvedB] = await Promise.all([
        resolveSkill(skillA),
        resolveSkill(skillB),
      ]);

      if (!resolvedA.body) {
        setError('Failed to fetch Skill A content. Check the URL or path.');
        setStarting(false);
        return;
      }
      if (!resolvedB.body) {
        setError('Failed to fetch Skill B content. Check the URL or path.');
        setStarting(false);
        return;
      }

      const comparison = await api.startComparison(
        definition,
        {
          id: skillA.skillId || skillA.skillName || 'skill-a',
          name: skillA.skillName || 'Skill A',
          body: resolvedA.body,
          files: resolvedA.files,
          dirName: resolvedA.dirName,
          source: skillA.source,
        },
        {
          id: skillB.skillId || skillB.skillName || 'skill-b',
          name: skillB.skillName || 'Skill B',
          body: resolvedB.body,
          files: resolvedB.files,
          dirName: resolvedB.dirName,
          source: skillB.source,
        },
        projectDir.trim() || undefined,
      );
      addComparison(comparison);
      setActiveComparisonId(comparison.id);
      handleClose();
    } catch (err: any) {
      setError(err.message || 'Failed to start comparison');
      setStarting(false);
    }
  }, [mode, handleQuickEval, template, skillA, skillB, projectDir, addComparison, handleClose]);

  if (!show) return null;

  return (
    <>
      <div style={styles.overlay} onClick={handleClose}>
        <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
          {/* Header */}
          <div style={styles.header}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <GitCompare size={14} style={{ color: 'var(--accent)' }} />
              <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>New Skill Comparison</span>
            </div>
            <button style={styles.closeButton} onClick={handleClose}>
              <X size={14} />
            </button>
          </div>

          {/* Body */}
          <div style={styles.body}>
            {/* Mode toggle */}
            <div style={styles.modeToggle}>
              <button
                style={{
                  ...styles.modeBtn,
                  ...(mode === 'quick' ? styles.modeBtnActive : {}),
                }}
                onClick={() => setMode('quick')}
              >
                <Zap size={12} />
                Quick Eval
              </button>
              <button
                style={{
                  ...styles.modeBtn,
                  ...(mode === 'full' ? styles.modeBtnActive : {}),
                }}
                onClick={() => setMode('full')}
              >
                <GitCompare size={12} />
                Full Comparison
              </button>
            </div>

            {mode === 'quick' ? (
              <>
                {/* Quick Eval form */}
                <div style={styles.field}>
                  <label style={styles.label}>Skill A</label>
                  <SkillInput value={skillA} onChange={setSkillA} />
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Skill B (optional — omit for baseline)</label>
                  <SkillInput value={skillB} onChange={setSkillB} />
                </div>

                <div style={styles.field}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <label style={styles.label}>Prompt</label>
                    <PromptPicker onSelect={(body) => setQuickPrompt(body)} />
                  </div>
                  <textarea
                    style={{ ...styles.input, minHeight: 80, resize: 'vertical' as const }}
                    value={quickPrompt}
                    onChange={(e) => setQuickPrompt(e.target.value)}
                    placeholder="Describe the task to evaluate..."
                  />
                </div>

                <div style={{ display: 'flex', gap: 12 }}>
                  <div style={{ ...styles.field, flex: 1 }}>
                    <label style={styles.label}>Model</label>
                    <select
                      style={styles.selectField}
                      value={quickModel}
                      onChange={(e) => setQuickModel(e.target.value)}
                    >
                      {MODELS.map((m) => (
                        <option key={m.value} value={m.value}>{m.label}</option>
                      ))}
                    </select>
                  </div>
                  <div style={{ ...styles.field, flex: 1 }}>
                    <label style={styles.label}>Timeout</label>
                    <select
                      style={styles.selectField}
                      value={quickTimeout}
                      onChange={(e) => setQuickTimeout(Number(e.target.value))}
                    >
                      {TIMEOUTS.map((t) => (
                        <option key={t.value} value={t.value}>{t.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </>
            ) : (
              <>
                {/* Full Comparison form */}
                <div style={styles.field}>
                  <label style={styles.label}>Comparison Name</label>
                  <input
                    style={styles.input}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. SDP Skill v1.2 vs v1.3"
                    autoFocus
                  />
                </div>

                <div style={styles.field}>
                  <label style={styles.label}>Workflow Template</label>
                  {template ? (
                    <div style={styles.templateSelected}>
                      <span style={{ fontSize: 12, color: 'var(--text-primary)', fontWeight: 500 }}>
                        {template.name}
                      </span>
                      <button
                        style={styles.changeBtn}
                        onClick={() => setShowTemplates(true)}
                      >
                        Change
                      </button>
                    </div>
                  ) : (
                    <button style={styles.selectTemplateBtn} onClick={() => setShowTemplates(true)}>
                      <LayoutGrid size={12} />
                      Select Template
                    </button>
                  )}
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

                <DirectoryPicker
                  value={projectDir}
                  onChange={setProjectDir}
                  placeholder="/path/to/project"
                />
                <span style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: -4 }}>
                  Each side runs in an isolated directory with symlinked config from this project.
                </span>
              </>
            )}

            {error && (
              <div style={styles.error}>{error}</div>
            )}
          </div>

          {/* Footer */}
          <div style={styles.footer}>
            <button style={styles.cancelBtn} onClick={handleClose}>Cancel</button>
            <button style={styles.startBtn} onClick={handleStart} disabled={starting}>
              {mode === 'quick' ? <Zap size={12} /> : <GitCompare size={12} />}
              {starting ? 'Starting...' : mode === 'quick' ? 'Run Quick Eval' : 'Start Comparison'}
            </button>
          </div>
        </div>
      </div>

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
    width: 560,
    maxHeight: '90vh',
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
    gap: 14,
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
  templateSelected: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '6px 10px',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
  },
  changeBtn: {
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  selectTemplateBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 12px',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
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
  modeToggle: {
    display: 'flex',
    gap: 0,
    border: '1px solid var(--border)',
    borderRadius: 6,
    overflow: 'hidden',
    width: 'fit-content',
  },
  modeBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'inherit',
    padding: '6px 14px',
    background: 'transparent',
    border: 'none',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    transition: 'all 100ms ease-out',
  },
  modeBtnActive: {
    background: 'var(--accent)',
    color: '#fff',
  },
  selectField: {
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '6px 10px',
    outline: 'none',
    cursor: 'pointer',
    appearance: 'none' as const,
    backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%238b8b8b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E\")",
    backgroundRepeat: 'no-repeat',
    backgroundPosition: 'right 10px center',
    paddingRight: 28,
  },
};

export default NewComparisonModal;
