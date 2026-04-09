import React, { useState, useCallback, useMemo } from 'react';
import { Save, ChevronDown, Copy, Check, FolderOpen, FileText } from 'lucide-react';
import type { WorkflowComparisonSummary, MergedDraftFile } from '@shared/types';

type MergedDraft = NonNullable<WorkflowComparisonSummary['mergedDraft']>;
type Annotation = NonNullable<MergedDraftFile['annotations']>[number];

interface MergedDraftViewProps {
  comparisonId: string;
  draft: MergedDraft;
  labels: { sideA: string; sideB: string };
  skillAFiles?: Array<{ name: string; content: string }>;
  skillBFiles?: Array<{ name: string; content: string }>;
}

function getLineAnnotation(line: number, annotations: Annotation[]): Annotation | null {
  for (const a of annotations) {
    if (a.line === line) return a;
  }
  return null;
}

const ORIGIN_COLORS: Record<string, string> = {
  skill_a: 'color-mix(in srgb, #22c55e 8%, transparent)',
  skill_b: 'color-mix(in srgb, var(--accent) 8%, transparent)',
  new: 'color-mix(in srgb, #f59e0b 8%, transparent)',
  merged: 'transparent',
};

const MergedDraftView: React.FC<MergedDraftViewProps> = ({ comparisonId, draft, labels, skillAFiles, skillBFiles }) => {
  const [activeFile, setActiveFile] = useState(0);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [savedPath, setSavedPath] = useState('');
  const [installOpen, setInstallOpen] = useState(false);
  const [copyLabel, setCopyLabel] = useState('Copy SKILL.md');
  const [hoveredLine, setHoveredLine] = useState<{ line: number; note: string; x: number; y: number } | null>(null);

  const file = draft.files[activeFile] ?? draft.files[0];

  const originalA = useMemo(() => {
    if (!skillAFiles) return null;
    const match = skillAFiles.find((f) => f.name === file.name);
    return match?.content ?? null;
  }, [file.name, skillAFiles]);

  const originalB = useMemo(() => {
    if (!skillBFiles) return null;
    const match = skillBFiles.find((f) => f.name === file.name);
    return match?.content ?? null;
  }, [file.name, skillBFiles]);

  const handleSaveDraft = useCallback(async () => {
    const api = (window as any).workflowAPI;
    if (!api?.saveDraft) return;
    setSaveState('saving');
    try {
      const result = await api.saveDraft(comparisonId);
      if (result.success) { setSaveState('saved'); setSavedPath(result.path); }
      else { setSaveState('error'); }
    } catch { setSaveState('error'); }
  }, [comparisonId]);

  const handleInstall = useCallback(async (target: 'project' | 'user') => {
    const api = (window as any).workflowAPI;
    if (!api?.installDraft || !savedPath) return;
    const name = draft.metadata?.skillAName?.toLowerCase().replace(/\s+/g, '-') ?? 'merged-skill';
    const targetDir = target === 'project'
      ? `./.claude/skills/${name}`
      : `~/.claude/skills/${name}`;
    try {
      const result = await api.installDraft(savedPath, targetDir);
      if (result.success) setSavedPath(result.path);
    } catch (err) { console.error('[MergedDraftView] install failed:', err); }
    setInstallOpen(false);
  }, [savedPath, draft.metadata?.skillAName]);

  const handleCopy = useCallback(() => {
    const skillMd = draft.files.find(f => f.name === 'SKILL.md');
    if (skillMd) {
      navigator.clipboard.writeText(skillMd.content);
      setCopyLabel('Copied!');
      setTimeout(() => setCopyLabel('Copy SKILL.md'), 2000);
    }
  }, [draft.files]);

  const handleLineHover = useCallback((e: React.MouseEvent, line: number, annotation: Annotation | null) => {
    if (annotation?.note) {
      setHoveredLine({ line, note: annotation.note, x: e.clientX, y: e.clientY });
    } else {
      setHoveredLine(null);
    }
  }, []);

  return (
    <div style={styles.root}>
      {draft.files.length > 1 && (
        <div style={styles.fileTabs}>
          {draft.files.map((f, i) => (
            <button key={f.name} style={{ ...styles.fileTab, ...(i === activeFile ? styles.fileTabActive : {}) }} onClick={() => setActiveFile(i)}>
              <FileText size={12} /> {f.name}
            </button>
          ))}
        </div>
      )}

      <div style={styles.panelGrid}>
        <div style={styles.sidePanel}>
          <div style={{ ...styles.panelHeader, borderLeftColor: '#22c55e' }}>
            <span style={{ ...styles.panelLabel, color: '#22c55e' }}>{labels.sideA}</span>
          </div>
          <div style={styles.panelBody}>
            {originalA !== null ? <OriginalCode content={originalA} /> : <div style={styles.noFile}>File not in this skill</div>}
          </div>
        </div>

        <div style={styles.centerPanel}>
          <div style={styles.centerPanelHeader}>
            <span style={styles.centerLabel}>Merged Draft</span>
            {draft.metadata?.mergeStrategy && (
              <span style={styles.draftDescription}>{draft.metadata.mergeStrategy}</span>
            )}
          </div>
          <div style={styles.centerBody}>
            {file.content.split('\n').map((line, i) => {
              const lineNum = i + 1;
              const annotations = file.annotations ?? [];
              const annotation = getLineAnnotation(lineNum, annotations);
              const bg = annotation ? ORIGIN_COLORS[annotation.origin] ?? 'transparent' : 'transparent';
              return (
                <div key={i} style={{ ...styles.codeLine, background: bg }}
                  onMouseEnter={(e) => handleLineHover(e, lineNum, annotation)}
                  onMouseLeave={() => setHoveredLine(null)}
                >
                  <span style={styles.lineNumber}>{lineNum}</span>
                  <span style={styles.lineContent}>{line || '\u00a0'}</span>
                </div>
              );
            })}
          </div>
          {hoveredLine && (
            <div style={{ ...styles.tooltip, left: hoveredLine.x + 12, top: hoveredLine.y - 28 }}>
              {hoveredLine.note}
            </div>
          )}
        </div>

        <div style={styles.sidePanel}>
          <div style={{ ...styles.panelHeader, borderLeftColor: 'var(--accent)' }}>
            <span style={{ ...styles.panelLabel, color: 'var(--accent)' }}>{labels.sideB}</span>
          </div>
          <div style={styles.panelBody}>
            {originalB !== null ? <OriginalCode content={originalB} /> : <div style={styles.noFile}>File not in this skill</div>}
          </div>
        </div>
      </div>

      <div style={styles.legend}>
        <span style={styles.legendItem}><span style={{ ...styles.legendDot, background: '#22c55e' }} /> From {labels.sideA}</span>
        <span style={styles.legendItem}><span style={{ ...styles.legendDot, background: 'var(--accent)' }} /> From {labels.sideB}</span>
        <span style={styles.legendItem}><span style={{ ...styles.legendDot, background: '#f59e0b' }} /> New improvement</span>
      </div>

      <div style={styles.saveSection}>
        <div style={styles.saveSectionHeader}>
          <Save size={14} style={{ color: 'var(--text-muted)' }} />
          <span style={styles.saveSectionTitle}>Save Merged Draft</span>
        </div>
        <div style={styles.saveButtons}>
          <button style={{ ...styles.saveButton, ...(saveState === 'saving' ? { opacity: 0.6, cursor: 'default' } : {}) }} onClick={handleSaveDraft} disabled={saveState === 'saving'}>
            {saveState === 'saving' ? 'Saving...' : saveState === 'saved' ? <><Check size={13} /> Saved</> : <><FolderOpen size={13} /> Save to Drafts</>}
          </button>
          <div style={styles.installWrap}>
            <button style={{ ...styles.installButton, ...(saveState !== 'saved' ? { opacity: 0.4, cursor: 'default' } : {}) }} onClick={() => saveState === 'saved' && setInstallOpen(!installOpen)} disabled={saveState !== 'saved'}>
              Install as Skill <ChevronDown size={11} />
            </button>
            {installOpen && (
              <div style={styles.installDropdown}>
                <button style={styles.installOption} onClick={() => handleInstall('project')}>To project skills</button>
                <button style={styles.installOption} onClick={() => handleInstall('user')}>To user skills</button>
              </div>
            )}
          </div>
          <button style={styles.copyButton} onClick={handleCopy}>
            {copyLabel === 'Copied!' ? <Check size={13} /> : <Copy size={13} />} {copyLabel}
          </button>
        </div>
        {saveState === 'saved' && savedPath && <div style={styles.savedMessage}><Check size={12} style={{ color: '#22c55e' }} /> Saved to {savedPath}</div>}
        {saveState === 'error' && <div style={{ ...styles.savedMessage, color: 'var(--error)' }}>Failed to save draft</div>}
      </div>
    </div>
  );
};

const OriginalCode: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.split('\n');
  return (
    <>
      {lines.map((line, i) => (
        <div key={i} style={styles.codeLine}>
          <span style={styles.lineNumber}>{i + 1}</span>
          <span style={styles.lineContent}>{line || '\u00a0'}</span>
        </div>
      ))}
    </>
  );
};

const styles: Record<string, React.CSSProperties> = {
  root: { display: 'flex', flexDirection: 'column', gap: 10 },
  fileTabs: { display: 'flex', gap: 0, borderBottom: '1px solid var(--border)' },
  fileTab: { display: 'flex', alignItems: 'center', gap: 5, padding: '6px 12px', fontSize: 11, fontWeight: 500, color: 'var(--text-muted)', background: 'transparent', border: 'none', borderBottom: '2px solid transparent', cursor: 'pointer', fontFamily: '"Geist Mono", "SF Mono", monospace' },
  fileTabActive: { color: 'var(--accent)', borderBottomColor: 'var(--accent)' },
  panelGrid: { display: 'grid', gridTemplateColumns: '1fr 1.2fr 1fr', gap: 1, background: 'var(--border)', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden' },
  sidePanel: { display: 'flex', flexDirection: 'column', background: 'var(--bg-l0)', opacity: 0.8 },
  centerPanel: { display: 'flex', flexDirection: 'column', background: 'var(--bg-l0)', position: 'relative', borderLeft: '1px solid var(--border)', borderRight: '1px solid var(--border)' },
  panelHeader: { display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderBottom: '1px solid var(--border)', borderLeft: '3px solid transparent', background: 'var(--bg-l1)' },
  panelLabel: { fontSize: 11, fontWeight: 600 },
  centerPanelHeader: { display: 'flex', flexDirection: 'column', gap: 2, padding: '6px 10px', borderBottom: '1px solid var(--border)', background: 'var(--bg-l1)' },
  centerLabel: { fontSize: 11, fontWeight: 700, color: 'var(--text-primary)' },
  draftDescription: { fontSize: 10, color: 'var(--text-muted)', lineHeight: 1.4 },
  panelBody: { overflow: 'auto', maxHeight: 500, padding: 0 },
  centerBody: { overflow: 'auto', maxHeight: 500, padding: 0 },
  noFile: { padding: 16, fontSize: 11, color: 'var(--text-muted)', fontStyle: 'italic', textAlign: 'center' },
  codeLine: { display: 'flex', alignItems: 'flex-start', minHeight: 18, lineHeight: '18px' },
  lineNumber: { display: 'inline-block', width: 32, minWidth: 32, paddingRight: 8, textAlign: 'right', fontSize: 10, fontFamily: '"Geist Mono", "SF Mono", monospace', color: 'var(--text-muted)', opacity: 0.5, userSelect: 'none' },
  lineContent: { flex: 1, fontSize: 11, fontFamily: '"Geist Mono", "SF Mono", monospace', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  tooltip: { position: 'fixed', padding: '4px 8px', fontSize: 11, fontWeight: 500, color: 'var(--text-primary)', background: 'var(--bg-l3)', border: '1px solid var(--border)', borderRadius: 4, zIndex: 1000, pointerEvents: 'none', whiteSpace: 'nowrap', boxShadow: '0 2px 8px rgba(0,0,0,0.3)' },
  legend: { display: 'flex', alignItems: 'center', gap: 16, padding: '4px 0' },
  legendItem: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, color: 'var(--text-muted)' },
  legendDot: { display: 'inline-block', width: 8, height: 8, borderRadius: '50%' },
  saveSection: { display: 'flex', flexDirection: 'column', gap: 8, padding: '10px 12px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg-l1)' },
  saveSectionHeader: { display: 'flex', alignItems: 'center', gap: 6 },
  saveSectionTitle: { fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' },
  saveButtons: { display: 'flex', alignItems: 'center', gap: 8 },
  saveButton: { display: 'flex', alignItems: 'center', gap: 5, padding: '6px 14px', fontSize: 12, fontWeight: 600, color: '#fff', background: 'var(--accent)', border: 'none', borderRadius: 5, cursor: 'pointer', fontFamily: 'inherit' },
  installWrap: { position: 'relative' },
  installButton: { display: 'flex', alignItems: 'center', gap: 4, padding: '6px 12px', fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)', background: 'transparent', border: '1px solid var(--border)', borderRadius: 5, cursor: 'pointer', fontFamily: 'inherit' },
  installDropdown: { position: 'absolute', top: '100%', left: 0, marginTop: 4, display: 'flex', flexDirection: 'column', minWidth: 180, background: 'var(--bg-l2)', border: '1px solid var(--border)', borderRadius: 5, boxShadow: '0 4px 12px rgba(0,0,0,0.3)', zIndex: 100, overflow: 'hidden' },
  installOption: { padding: '8px 12px', fontSize: 12, fontWeight: 500, color: 'var(--text-primary)', background: 'transparent', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' },
  copyButton: { display: 'flex', alignItems: 'center', gap: 5, padding: '6px 12px', fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)', background: 'transparent', border: '1px solid var(--border)', borderRadius: 5, cursor: 'pointer', fontFamily: 'inherit' },
  savedMessage: { display: 'flex', alignItems: 'center', gap: 5, fontSize: 11, fontWeight: 500, color: '#22c55e' },
};

export default MergedDraftView;
