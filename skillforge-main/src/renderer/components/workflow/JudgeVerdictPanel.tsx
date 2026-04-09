import React, { useEffect, useState, useCallback } from 'react';
import { Scale, ChevronDown, ChevronUp, CheckCircle, XCircle, Loader2, Settings } from 'lucide-react';
import type { JudgeVerdict, JudgePerspective } from '@shared/types';
import { PerspectiveManager } from './PerspectiveEditor';

interface JudgeVerdictPanelProps {
  comparisonId: string;
  workflowAName: string;
  workflowBName: string;
}

function scoreColor(val: number): string {
  if (val >= 7) return 'var(--success)';
  if (val >= 4) return 'var(--warning)';
  return 'var(--error)';
}

/** Render markdown-like text with basic formatting (headers, bold, code blocks) */
function renderMarkdown(text: string): React.ReactNode {
  if (!text) return null;
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith('```')) {
      if (inCodeBlock) {
        elements.push(
          <pre key={`code-${i}`} style={{ margin: '4px 0', padding: 8, background: 'var(--bg-l0)', borderRadius: 4, fontSize: 11, fontFamily: '"Geist Mono", monospace', color: 'var(--text-secondary)', overflowX: 'auto', whiteSpace: 'pre-wrap' }}>
            {codeLines.join('\n')}
          </pre>
        );
        codeLines = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    if (line.startsWith('### ')) {
      elements.push(<h4 key={i} style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', margin: '10px 0 4px' }}>{line.slice(4)}</h4>);
    } else if (line.startsWith('## ')) {
      elements.push(<h3 key={i} style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-primary)', margin: '12px 0 4px' }}>{line.slice(3)}</h3>);
    } else if (line.startsWith('# ')) {
      elements.push(<h2 key={i} style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)', margin: '14px 0 6px' }}>{line.slice(2)}</h2>);
    } else if (line.startsWith('- ')) {
      elements.push(
        <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 2, paddingLeft: 8 }}>
          <span style={{ color: 'var(--text-muted)' }}>•</span>
          <span>{renderInline(line.slice(2))}</span>
        </div>
      );
    } else if (line.trim() === '') {
      elements.push(<div key={i} style={{ height: 6 }} />);
    } else {
      elements.push(<p key={i} style={{ margin: '2px 0', lineHeight: 1.5 }}>{renderInline(line)}</p>);
    }
  }
  return <>{elements}</>;
}

function renderInline(text: string): React.ReactNode {
  // Simple bold (**text**) and code (`text`) rendering
  const parts: React.ReactNode[] = [];
  let remaining = text;
  let key = 0;
  while (remaining.length > 0) {
    const boldMatch = remaining.match(/\*\*(.+?)\*\*/);
    const codeMatch = remaining.match(/`(.+?)`/);
    const nextMatch = [boldMatch, codeMatch]
      .filter(Boolean)
      .sort((a, b) => (a!.index ?? 999) - (b!.index ?? 999))[0];

    if (!nextMatch || nextMatch.index === undefined) {
      parts.push(<span key={key++}>{remaining}</span>);
      break;
    }

    if (nextMatch.index > 0) {
      parts.push(<span key={key++}>{remaining.slice(0, nextMatch.index)}</span>);
    }

    if (nextMatch === boldMatch) {
      parts.push(<strong key={key++} style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{nextMatch[1]}</strong>);
    } else {
      parts.push(<code key={key++} style={{ padding: '1px 4px', background: 'var(--bg-l2)', borderRadius: 3, fontSize: '0.9em', fontFamily: '"Geist Mono", monospace' }}>{nextMatch[1]}</code>);
    }

    remaining = remaining.slice(nextMatch.index + nextMatch[0].length);
  }
  return <>{parts}</>;
}

const SynthesisCard: React.FC<{ synthesis: any; workflowAName: string; workflowBName: string }> = ({ synthesis, workflowAName, workflowBName }) => {
  const [showRecommendation, setShowRecommendation] = useState(true);
  const winnerName = synthesis.overallWinner === 'a' ? workflowAName : synthesis.overallWinner === 'b' ? workflowBName : 'Tie';
  const winnerColor = synthesis.overallWinner === 'a' ? 'var(--accent)' : synthesis.overallWinner === 'b' ? 'var(--success)' : 'var(--warning)';

  return (
    <div style={{ margin: '8px 0', border: '1px solid color-mix(in srgb, var(--accent) 25%, var(--border))', borderRadius: 8, overflow: 'hidden' }}>
      {/* Header */}
      <div style={{ padding: '10px 14px', background: 'color-mix(in srgb, var(--accent) 8%, var(--bg-l1))', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Final Synthesis</span>
          <span style={{ fontSize: 18, fontWeight: 800, color: winnerColor }}>{winnerName} wins</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ fontSize: 13, fontWeight: 700, fontFamily: '"Geist Mono", monospace', color: synthesis.overallWinner === 'a' ? 'var(--accent)' : 'var(--text-muted)' }}>
            {synthesis.overallScoreA}
          </span>
          <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>vs</span>
          <span style={{ fontSize: 13, fontWeight: 700, fontFamily: '"Geist Mono", monospace', color: synthesis.overallWinner === 'b' ? 'var(--success)' : 'var(--text-muted)' }}>
            {synthesis.overallScoreB}
          </span>
        </div>
      </div>

      {/* Summary */}
      <div style={{ padding: '10px 14px', fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.6, borderBottom: '1px solid var(--border)' }}>
        {renderMarkdown(synthesis.summary)}
      </div>

      {/* Strengths & Weaknesses side by side */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', borderBottom: '1px solid var(--border)' }}>
        {/* Side A */}
        <div style={{ padding: '10px 14px', borderRight: '1px solid var(--border)' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.3px' }}>{workflowAName}</div>
          {synthesis.keyStrengthsA?.map((s: string, i: number) => (
            <div key={`sa${i}`} style={{ display: 'flex', gap: 6, marginBottom: 4, fontSize: 11 }}>
              <CheckCircle size={11} style={{ color: 'var(--success)', flexShrink: 0, marginTop: 2 }} />
              <span style={{ color: 'var(--text-secondary)', lineHeight: 1.4 }}>{s}</span>
            </div>
          ))}
          {synthesis.keyWeaknessesA?.map((w: string, i: number) => (
            <div key={`wa${i}`} style={{ display: 'flex', gap: 6, marginBottom: 4, fontSize: 11 }}>
              <XCircle size={11} style={{ color: 'var(--error)', flexShrink: 0, marginTop: 2 }} />
              <span style={{ color: 'var(--text-secondary)', lineHeight: 1.4 }}>{w}</span>
            </div>
          ))}
        </div>
        {/* Side B */}
        <div style={{ padding: '10px 14px' }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--success)', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.3px' }}>{workflowBName}</div>
          {synthesis.keyStrengthsB?.map((s: string, i: number) => (
            <div key={`sb${i}`} style={{ display: 'flex', gap: 6, marginBottom: 4, fontSize: 11 }}>
              <CheckCircle size={11} style={{ color: 'var(--success)', flexShrink: 0, marginTop: 2 }} />
              <span style={{ color: 'var(--text-secondary)', lineHeight: 1.4 }}>{s}</span>
            </div>
          ))}
          {synthesis.keyWeaknessesB?.map((w: string, i: number) => (
            <div key={`wb${i}`} style={{ display: 'flex', gap: 6, marginBottom: 4, fontSize: 11 }}>
              <XCircle size={11} style={{ color: 'var(--error)', flexShrink: 0, marginTop: 2 }} />
              <span style={{ color: 'var(--text-secondary)', lineHeight: 1.4 }}>{w}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Recommendation — collapsible, rendered as markdown */}
      {synthesis.recommendation && (
        <div>
          <button
            onClick={() => setShowRecommendation(!showRecommendation)}
            style={{ width: '100%', padding: '8px 14px', background: 'var(--bg-l2)', border: 'none', borderBottom: showRecommendation ? '1px solid var(--border)' : 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.5px', fontFamily: 'inherit' }}
          >
            {showRecommendation ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            Merge Plan & Recommendation
          </button>
          {showRecommendation && (
            <div style={{ padding: '10px 14px', fontSize: 11, color: 'var(--text-secondary)', lineHeight: 1.5, maxHeight: 500, overflowY: 'auto' }}>
              {renderMarkdown(synthesis.recommendation)}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const JudgeVerdictPanel: React.FC<JudgeVerdictPanelProps> = ({
  comparisonId,
  workflowAName,
  workflowBName,
}) => {
  const [verdicts, setVerdicts] = useState<JudgeVerdict[]>([]);
  const [perspectives, setPerspectives] = useState<JudgePerspective[]>([]);
  const [selectedPerspective, setSelectedPerspective] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [expandedVerdicts, setExpandedVerdicts] = useState<Record<string, boolean>>({});
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const [showManager, setShowManager] = useState(false);

  const api = (window as any).judgeAPI;

  // Load verdicts and perspectives on mount
  useEffect(() => {
    if (!api) return;
    let cancelled = false;

    const load = async () => {
      const [v, p] = await Promise.all([
        api.getVerdicts(comparisonId).catch(() => []),
        api.listPerspectives().catch(() => []),
      ]);
      if (cancelled) return;
      setVerdicts(v);
      setPerspectives(p);
      if (p.length > 0 && !selectedPerspective) {
        setSelectedPerspective(p[0].id);
      }
    };

    load();
    return () => { cancelled = true; };
  }, [comparisonId]); // eslint-disable-line react-hooks/exhaustive-deps

  const reloadPerspectives = useCallback(async () => {
    if (!api) return;
    const p = await api.listPerspectives().catch(() => []);
    setPerspectives(p);
  }, [api]);

  const [synthesis, setSynthesis] = useState<any>(null);
  const [runningAll, setRunningAll] = useState(false);

  // Load synthesis on mount
  useEffect(() => {
    if (!api?.getSynthesis) return;
    api.getSynthesis(comparisonId).then((s: any) => { if (s) setSynthesis(s); }).catch(() => {});
  }, [comparisonId]);

  const handleRunJudge = useCallback(async () => {
    if (!api || !selectedPerspective || running) return;
    setRunning(true);
    try {
      const verdict = await api.run(comparisonId, selectedPerspective, '', '');
      setVerdicts((prev) => [...prev, verdict]);
      setExpandedVerdicts((prev) => ({ ...prev, [verdict.id]: true }));
    } catch (err: any) {
      console.error('Judge run failed:', err);
    } finally {
      setRunning(false);
    }
  }, [api, comparisonId, selectedPerspective, running]);

  const handleRunAll = useCallback(async () => {
    if (!api?.runAll || runningAll) return;
    setRunningAll(true);
    try {
      const result = await api.runAll(comparisonId);
      setVerdicts(result.verdicts);
      setSynthesis(result.synthesis);
      // Auto-expand all verdicts
      const expanded: Record<string, boolean> = {};
      for (const v of result.verdicts) expanded[v.id] = true;
      setExpandedVerdicts(expanded);
    } catch (err: any) {
      console.error('Run all judges failed:', err);
    } finally {
      setRunningAll(false);
    }
  }, [api, comparisonId, runningAll]);

  const toggleVerdict = (id: string) => {
    setExpandedVerdicts((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleSection = (key: string) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (!api) return null;

  return (
    <div style={styles.container}>
      {/* Header */}
      <div style={styles.header}>
        <Scale size={14} style={{ color: 'var(--accent)' }} />
        <span style={styles.headerTitle}>LLM Judge Verdicts</span>
        {verdicts.length > 0 && (
          <span style={styles.countBadge}>{verdicts.length}</span>
        )}
      </div>

      {/* Run Judge controls */}
      <div style={styles.runRow}>
        <button
          style={{
            ...styles.runAllButton,
            opacity: runningAll ? 0.7 : 1,
            cursor: runningAll ? 'not-allowed' : 'pointer',
          }}
          onClick={handleRunAll}
          disabled={runningAll || running}
        >
          {runningAll ? (
            <>
              <Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} />
              Running all 4 judges...
            </>
          ) : (
            <>
              <Scale size={11} />
              Run All Judges
            </>
          )}
        </button>
        <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>or</span>
        <select
          style={styles.perspectiveSelect}
          value={selectedPerspective}
          onChange={(e) => setSelectedPerspective(e.target.value)}
          disabled={running || runningAll}
        >
          {perspectives.map((p) => (
            <option key={p.id} value={p.id}>{p.name}{p.isBuiltIn ? '' : ' (custom)'}</option>
          ))}
        </select>
        <button
          style={styles.gearButton}
          onClick={() => setShowManager(true)}
          title="Manage Perspectives"
        >
          <Settings size={13} />
        </button>
        <button
          style={{
            ...styles.runButton,
            opacity: running ? 0.7 : 1,
            cursor: running ? 'not-allowed' : 'pointer',
          }}
          onClick={handleRunJudge}
          disabled={running || runningAll || !selectedPerspective}
        >
          {running ? (
            <>
              <Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} />
              Running...
            </>
          ) : (
            <>
              <Scale size={11} />
              Run Single
            </>
          )}
        </button>
      </div>

      {/* Synthesis — final combined verdict */}
      {synthesis && <SynthesisCard synthesis={synthesis} workflowAName={workflowAName} workflowBName={workflowBName} />}

      {/* Verdicts list */}
      {verdicts.length === 0 && !running && !runningAll && (
        <div style={styles.emptyState}>
          Click "Run All Judges" to evaluate from all perspectives, or select one and run individually.
        </div>
      )}

      <div style={styles.verdictList}>
        {verdicts.map((verdict) => {
          const isExpanded = expandedVerdicts[verdict.id] ?? false;
          const winnerName = verdict.winner === 'a' ? workflowAName
            : verdict.winner === 'b' ? workflowBName
            : 'Tie';
          const winnerColor = verdict.winner === 'tie' ? 'var(--warning)' : 'var(--success)';
          const dimEntries = Object.entries(verdict.dimensionScores);

          return (
            <div key={verdict.id} style={styles.verdictCard}>
              {/* Verdict header — always visible */}
              <button
                style={styles.verdictHeader}
                onClick={() => toggleVerdict(verdict.id)}
              >
                <div style={styles.verdictHeaderLeft}>
                  <span style={styles.perspectiveBadge}>{verdict.perspectiveName}</span>
                  <div style={styles.scoreRow}>
                    <span style={{
                      ...styles.scoreLabel,
                      color: verdict.winner === 'a' ? 'var(--success)' : 'var(--text-secondary)',
                      fontWeight: verdict.winner === 'a' ? 700 : 400,
                    }}>
                      A: {verdict.scoreA.toFixed(1)}
                    </span>
                    <span style={styles.vsText}>vs</span>
                    <span style={{
                      ...styles.scoreLabel,
                      color: verdict.winner === 'b' ? 'var(--success)' : 'var(--text-secondary)',
                      fontWeight: verdict.winner === 'b' ? 700 : 400,
                    }}>
                      B: {verdict.scoreB.toFixed(1)}
                    </span>
                    <span style={{ fontSize: 11, color: winnerColor, fontWeight: 600 }}>
                      {verdict.winner === 'tie' ? '= Tie' : `${winnerName} wins`}
                    </span>
                  </div>
                </div>
                {isExpanded ? <ChevronUp size={13} color="var(--text-muted)" /> : <ChevronDown size={13} color="var(--text-muted)" />}
              </button>

              {/* Expanded detail */}
              {isExpanded && (
                <div style={styles.verdictBody}>
                  {/* Reasoning */}
                  <div style={styles.reasoningSection}>
                    <div style={styles.sectionLabel}>Reasoning</div>
                    <div style={styles.reasoningText}>{verdict.reasoning}</div>
                  </div>

                  {/* Strengths / Weaknesses — Side A */}
                  <CollapsibleList
                    id={`${verdict.id}-str-a`}
                    label={`Strengths ${workflowAName}`}
                    items={verdict.strengthsA}
                    icon="check"
                    expanded={expandedSections[`${verdict.id}-str-a`] ?? false}
                    onToggle={() => toggleSection(`${verdict.id}-str-a`)}
                  />
                  <CollapsibleList
                    id={`${verdict.id}-weak-a`}
                    label={`Weaknesses ${workflowAName}`}
                    items={verdict.weaknessesA}
                    icon="x"
                    expanded={expandedSections[`${verdict.id}-weak-a`] ?? false}
                    onToggle={() => toggleSection(`${verdict.id}-weak-a`)}
                  />

                  {/* Strengths / Weaknesses — Side B */}
                  <CollapsibleList
                    id={`${verdict.id}-str-b`}
                    label={`Strengths ${workflowBName}`}
                    items={verdict.strengthsB}
                    icon="check"
                    expanded={expandedSections[`${verdict.id}-str-b`] ?? false}
                    onToggle={() => toggleSection(`${verdict.id}-str-b`)}
                  />
                  <CollapsibleList
                    id={`${verdict.id}-weak-b`}
                    label={`Weaknesses ${workflowBName}`}
                    items={verdict.weaknessesB}
                    icon="x"
                    expanded={expandedSections[`${verdict.id}-weak-b`] ?? false}
                    onToggle={() => toggleSection(`${verdict.id}-weak-b`)}
                  />

                  {/* Dimension scores */}
                  {dimEntries.length > 0 && (
                    <div style={styles.dimensionSection}>
                      <div style={styles.sectionLabel}>Dimension Scores</div>
                      <div style={styles.dimensionGrid}>
                        {dimEntries.map(([dim, scores]) => {
                          const pctA = Math.max(0, Math.min(100, scores.a * 10));
                          const pctB = Math.max(0, Math.min(100, scores.b * 10));
                          const dimWinner = scores.a > scores.b ? 'a' : scores.b > scores.a ? 'b' : 'tie';
                          return (
                            <div key={dim} style={styles.dimRow}>
                              <span style={styles.dimLabel}>{dim}</span>
                              <div style={styles.dimBars}>
                                <div style={styles.dimBarRow}>
                                  <span style={{
                                    ...styles.dimBarName,
                                    color: dimWinner === 'a' ? 'var(--success)' : 'var(--text-muted)',
                                    fontWeight: dimWinner === 'a' ? 600 : 400,
                                  }}>A {scores.a.toFixed(1)}</span>
                                  <div style={styles.dimBarTrack}>
                                    <div style={{
                                      width: `${pctA}%`,
                                      height: '100%',
                                      borderRadius: 3,
                                      background: dimWinner === 'a' ? 'var(--success)' : 'var(--text-muted)',
                                      transition: 'width 300ms ease-out',
                                    }} />
                                  </div>
                                </div>
                                <div style={styles.dimBarRow}>
                                  <span style={{
                                    ...styles.dimBarName,
                                    color: dimWinner === 'b' ? 'var(--success)' : 'var(--text-muted)',
                                    fontWeight: dimWinner === 'b' ? 600 : 400,
                                  }}>B {scores.b.toFixed(1)}</span>
                                  <div style={styles.dimBarTrack}>
                                    <div style={{
                                      width: `${pctB}%`,
                                      height: '100%',
                                      borderRadius: 3,
                                      background: dimWinner === 'b' ? 'var(--success)' : 'var(--text-muted)',
                                      transition: 'width 300ms ease-out',
                                    }} />
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Perspective Manager modal */}
      {showManager && (
        <PerspectiveManager
          onClose={() => setShowManager(false)}
          onChanged={reloadPerspectives}
        />
      )}
    </div>
  );
};

// -- Collapsible list sub-component --

interface CollapsibleListProps {
  id: string;
  label: string;
  items: string[];
  icon: 'check' | 'x';
  expanded: boolean;
  onToggle: () => void;
}

const CollapsibleList: React.FC<CollapsibleListProps> = ({
  label, items, icon, expanded, onToggle,
}) => {
  if (items.length === 0) return null;

  const IconComp = icon === 'check' ? CheckCircle : XCircle;
  const iconColor = icon === 'check' ? 'var(--success)' : 'var(--error)';

  return (
    <div style={styles.collapsibleSection}>
      <button style={styles.collapsibleHeader} onClick={onToggle}>
        <IconComp size={12} style={{ color: iconColor, flexShrink: 0 }} />
        <span style={styles.collapsibleLabel}>{label}</span>
        <span style={styles.collapsibleCount}>({items.length})</span>
        {expanded ? <ChevronUp size={11} color="var(--text-muted)" /> : <ChevronDown size={11} color="var(--text-muted)" />}
      </button>
      {expanded && (
        <div style={styles.collapsibleItems}>
          {items.map((item, i) => (
            <div key={i} style={styles.collapsibleItem}>
              <IconComp size={10} style={{ color: iconColor, flexShrink: 0, marginTop: 2 }} />
              <span style={styles.collapsibleItemText}>{item}</span>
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
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
    padding: 16,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  countBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 18,
    height: 18,
    padding: '0 5px',
    fontSize: 10,
    fontWeight: 700,
    borderRadius: 9,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 12%, transparent)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  runRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  perspectiveSelect: {
    flex: 1,
    padding: '6px 10px',
    fontSize: 12,
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    fontFamily: 'inherit',
    outline: 'none',
  },
  runAllButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '6px 16px',
    fontSize: 11,
    fontWeight: 600,
    color: '#FFFFFF',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 4,
    fontFamily: 'inherit',
    flexShrink: 0,
  } as React.CSSProperties,
  runButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '6px 12px',
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)',
    borderRadius: 4,
    fontFamily: 'inherit',
    flexShrink: 0,
  },
  gearButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 28,
    height: 28,
    background: 'none',
    border: '1px solid var(--border)',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
    flexShrink: 0,
    fontFamily: 'inherit',
    padding: 0,
  },
  emptyState: {
    padding: '16px 0',
    textAlign: 'center' as const,
    fontSize: 12,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  verdictList: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  verdictCard: {
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    overflow: 'hidden',
  },
  verdictHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 12px',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
    width: '100%',
    textAlign: 'left' as const,
  },
  verdictHeaderLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
    flex: 1,
  },
  perspectiveBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px 8px',
    borderRadius: 4,
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 12%, transparent)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
    flexShrink: 0,
  },
  scoreRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  scoreLabel: {
    fontSize: 12,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  vsText: {
    fontSize: 10,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  verdictBody: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    padding: '0 12px 12px 12px',
    borderTop: '1px solid var(--border)',
  },
  reasoningSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    marginTop: 10,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  reasoningText: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    lineHeight: 1.6,
    whiteSpace: 'pre-wrap' as const,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    padding: '8px 10px',
    background: 'var(--bg-l1)',
    borderRadius: 4,
    border: '1px solid var(--border)',
  },
  // Collapsible
  collapsibleSection: {
    display: 'flex',
    flexDirection: 'column',
  },
  collapsibleHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '6px 0',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
    width: '100%',
    textAlign: 'left' as const,
  },
  collapsibleLabel: {
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--text-secondary)',
  },
  collapsibleCount: {
    fontSize: 10,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  collapsibleItems: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    paddingLeft: 18,
    paddingBottom: 4,
  },
  collapsibleItem: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 6,
  },
  collapsibleItemText: {
    fontSize: 11,
    color: 'var(--text-secondary)',
    lineHeight: 1.5,
  },
  // Dimension bars
  dimensionSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    marginTop: 4,
  },
  dimensionGrid: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  dimRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '4px 8px',
    borderRadius: 4,
    background: 'var(--bg-l1)',
  },
  dimLabel: {
    width: 120,
    flexShrink: 0,
    fontSize: 10,
    color: 'var(--text-secondary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  dimBars: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
  },
  dimBarRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  dimBarName: {
    width: 40,
    fontSize: 10,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    flexShrink: 0,
  },
  dimBarTrack: {
    flex: 1,
    height: 5,
    background: 'var(--bg-l3)',
    borderRadius: 3,
    overflow: 'hidden',
  },
};

export default JudgeVerdictPanel;
