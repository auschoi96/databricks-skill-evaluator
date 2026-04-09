import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { ArrowLeft, Crown, Trophy, Minus, ExternalLink, FileCheck, CheckCircle, XCircle, Loader2, ChevronDown, ChevronUp, Sparkles } from 'lucide-react';
import type { WorkflowComparison, Workflow, CompositeScore, WorkflowComparisonResult, WorkflowStep, DetectedAsset, GroundTruth, GroundTruthResult, WorkflowComparisonMetrics, WorkflowComparisonSummary } from '@shared/types';
import WorkflowDAGView from './WorkflowDAGView';
import { GroundTruthResultDetail } from './GroundTruthPanel';
import JudgeVerdictPanel from './JudgeVerdictPanel';
import MetricsCards from './MetricsCards';
import TimelineComparison from './TimelineComparison';
import ToolCallEvidencePanel from './ToolCallEvidencePanel';
import OutputComparison from './OutputComparison';
import AISummaryCard from './AISummaryCard';
import { useStore } from '../../store';

interface WorkflowComparisonViewProps {
  comparison: WorkflowComparison;
}

type DimensionKey = 'assetCompleteness' | 'deploymentSuccess' | 'runtimeCorrectness' | 'codeQuality' | 'promptAdherence' | 'efficiency';

const DIMENSION_LABELS: Record<DimensionKey, string> = {
  assetCompleteness: 'Asset Completeness',
  deploymentSuccess: 'Deployment Success',
  runtimeCorrectness: 'Runtime Correctness',
  codeQuality: 'Code Quality',
  promptAdherence: 'Prompt Adherence',
  efficiency: 'Efficiency',
};

const DIMENSION_KEYS: DimensionKey[] = [
  'assetCompleteness',
  'deploymentSuccess',
  'runtimeCorrectness',
  'codeQuality',
  'promptAdherence',
  'efficiency',
];

function statusBadge(status: string): { label: string; color: string; bg: string } {
  switch (status) {
    case 'running': return { label: 'Running', color: 'var(--accent)', bg: 'rgba(var(--accent-rgb, 99, 102, 241), 0.12)' };
    case 'completed': return { label: 'Completed', color: 'var(--success)', bg: 'rgba(var(--success-rgb, 34, 197, 94), 0.12)' };
    case 'failed': return { label: 'Failed', color: 'var(--error)', bg: 'rgba(var(--error-rgb, 239, 68, 68), 0.12)' };
    case 'cancelled': return { label: 'Cancelled', color: 'var(--text-muted)', bg: 'var(--bg-l3)' };
    default: return { label: status, color: 'var(--text-muted)', bg: 'var(--bg-l3)' };
  }
}

function scoreColor(val: number): string {
  if (val >= 7) return 'var(--success)';
  if (val >= 4) return 'var(--warning)';
  return 'var(--error)';
}

function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

const WorkflowComparisonView: React.FC<WorkflowComparisonViewProps> = ({ comparison }) => {
  const setActiveComparisonId = useStore((s) => s.setActiveComparisonId);
  const setActiveWorkflowId = useStore((s) => s.setActiveWorkflowId);
  const updateComparison = useStore((s) => s.updateComparison);

  const [workflowA, setWorkflowA] = useState<Workflow | null>(null);
  const [workflowB, setWorkflowB] = useState<Workflow | null>(null);
  const [stepsA, setStepsA] = useState<WorkflowStep[]>([]);
  const [stepsB, setStepsB] = useState<WorkflowStep[]>([]);
  const [assetsA, setAssetsA] = useState<DetectedAsset[]>([]);
  const [assetsB, setAssetsB] = useState<DetectedAsset[]>([]);
  const [comparisonResult, setComparisonResult] = useState<WorkflowComparisonResult | null>(null);
  const [groundTruths, setGroundTruths] = useState<GroundTruth[]>([]);
  const [gtResultA, setGtResultA] = useState<GroundTruthResult | null>(null);
  const [gtResultB, setGtResultB] = useState<GroundTruthResult | null>(null);
  const [gtValidating, setGtValidating] = useState(false);
  const [selectedGtId, setSelectedGtId] = useState<string>('');

  // New eval-merged state
  const [comparisonMetrics, setComparisonMetrics] = useState<WorkflowComparisonMetrics | null>(null);
  const [toolEventsA, setToolEventsA] = useState<any[]>([]);
  const [toolEventsB, setToolEventsB] = useState<any[]>([]);
  const [outputA, setOutputA] = useState<string>('');
  const [outputB, setOutputB] = useState<string>('');
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const comparisonSummary = useStore((s) => s.comparisonSummaries[comparison.id] ?? null);
  const [skillAFiles, setSkillAFiles] = useState<Array<{ name: string; content: string }>>([]);
  const [skillBFiles, setSkillBFiles] = useState<Array<{ name: string; content: string }>>([]);

  // Judge progress state
  const [judgeProgress, setJudgeProgress] = useState<{
    stage: string; totalPerspectives: number; completedPerspectives: number;
    completedPerspective?: string; activePerspectives?: string[]; message: string;
  } | null>(null);
  const [judgeRefreshKey, setJudgeRefreshKey] = useState(0);

  // Collapsible section state
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const toggleSection = useCallback((key: string) => {
    setExpandedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const api = (window as any).workflowAPI;
    if (!api) return;

    const load = async () => {
      const [a, b] = await Promise.all([
        api.getWorkflow(comparison.workflowAId),
        api.getWorkflow(comparison.workflowBId),
      ]);
      if (cancelled) return;
      setWorkflowA(a);
      setWorkflowB(b);

      // Load steps and assets for both workflows
      const [sA, sB, aA, aB] = await Promise.all([
        api.getSteps(comparison.workflowAId).catch(() => []),
        api.getSteps(comparison.workflowBId).catch(() => []),
        api.getAssets(comparison.workflowAId).catch(() => []),
        api.getAssets(comparison.workflowBId).catch(() => []),
      ]);
      if (cancelled) return;
      setStepsA(sA);
      setStepsB(sB);
      setAssetsA(aA);
      setAssetsB(aB);

      if (comparison.comparisonJson) {
        try {
          setComparisonResult(JSON.parse(comparison.comparisonJson));
        } catch { /* ignore */ }
      }
    };

    load();

    // Poll while running
    if (comparison.status === 'running') {
      const interval = setInterval(async () => {
        const updated = await api.getComparison(comparison.id);
        if (!updated || cancelled) return;
        updateComparison(comparison.id, updated);

        const [a, b] = await Promise.all([
          api.getWorkflow(updated.workflowAId),
          api.getWorkflow(updated.workflowBId),
        ]);
        if (cancelled) return;
        setWorkflowA(a);
        setWorkflowB(b);

        const [sA, sB, aA, aB] = await Promise.all([
          api.getSteps(updated.workflowAId).catch(() => []),
          api.getSteps(updated.workflowBId).catch(() => []),
          api.getAssets(updated.workflowAId).catch(() => []),
          api.getAssets(updated.workflowBId).catch(() => []),
        ]);
        if (cancelled) return;
        setStepsA(sA);
        setStepsB(sB);
        setAssetsA(aA);
        setAssetsB(aB);

        if (updated.comparisonJson) {
          try {
            setComparisonResult(JSON.parse(updated.comparisonJson));
          } catch { /* ignore */ }
        }

        if (updated.status !== 'running') {
          clearInterval(interval);
          // Final re-fetch after a short delay to ensure toolEventsJson is persisted
          setTimeout(async () => {
            const [finalSA, finalSB] = await Promise.all([
              api.getSteps(updated.workflowAId).catch(() => []),
              api.getSteps(updated.workflowBId).catch(() => []),
            ]);
            if (!cancelled) {
              setStepsA(finalSA);
              setStepsB(finalSB);
            }
          }, 1500);
        }
      }, 3000);

      return () => { cancelled = true; clearInterval(interval); };
    }

    return () => { cancelled = true; };
  }, [comparison.id, comparison.workflowAId, comparison.workflowBId, comparison.status, comparison.comparisonJson, updateComparison]);

  // Load ground truths for the workflow definition
  useEffect(() => {
    const gtApi = (window as any).groundTruthAPI;
    if (!gtApi || !workflowA) return;
    let defId = workflowA.id;
    try {
      const def = JSON.parse(workflowA.definitionJson);
      if (def.id) defId = def.id;
    } catch { /* use workflowId */ }
    gtApi.list(defId).then((gts: GroundTruth[]) => setGroundTruths(gts)).catch(() => {});
  }, [workflowA]);

  // Load comparison metrics
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api?.getComparisonMetrics || comparison.status !== 'completed') return;
    api.getComparisonMetrics(comparison.id).then((m: WorkflowComparisonMetrics | null) => {
      if (m) setComparisonMetrics(m);
    }).catch(console.error);
  }, [comparison.id, comparison.status]);

  // Load comparison summary
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api?.getComparisonSummary || comparison.status !== 'completed') return;
    api.getComparisonSummary(comparison.id).then((s: WorkflowComparisonSummary | null) => {
      if (s) useStore.getState().setComparisonSummary(comparison.id, s);
    }).catch(console.error);
  }, [comparison.id, comparison.status]);

  // Load original skill files from run directories for diff view
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api?.getSkillFiles) return;
    if (comparison.workflowAId) {
      api.getSkillFiles(comparison.workflowAId).then((f: any[]) => setSkillAFiles(f ?? [])).catch(() => {});
    }
    if (comparison.workflowBId) {
      api.getSkillFiles(comparison.workflowBId).then((f: any[]) => setSkillBFiles(f ?? [])).catch(() => {});
    }
  }, [comparison.workflowAId, comparison.workflowBId]);

  // Extract tool events and output text from workflow steps
  useEffect(() => {
    if (!stepsA.length && !stepsB.length) return;

    // Extract tool events from step toolEventsJson
    const parseEvents = (steps: WorkflowStep[]): any[] => {
      const events: any[] = [];
      for (const step of steps) {
        if (step.toolEventsJson) {
          try {
            const parsed = JSON.parse(step.toolEventsJson);
            if (Array.isArray(parsed)) events.push(...parsed);
          } catch { /* ignore */ }
        }
      }
      return events;
    };

    setToolEventsA(parseEvents(stepsA));
    setToolEventsB(parseEvents(stepsB));

    // Extract output text from last prompt step
    const getOutput = (steps: WorkflowStep[]): string => {
      const promptSteps = steps.filter((s) => s.type === 'claude_prompt' && s.outputText);
      if (promptSteps.length === 0) return '';
      return promptSteps[promptSteps.length - 1].outputText || '';
    };

    setOutputA(getOutput(stepsA));
    setOutputB(getOutput(stepsB));
  }, [stepsA, stepsB]);

  // Subscribe to summary streaming events
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    const removers: (() => void)[] = [];

    if (api.onSummaryStream) {
      removers.push(api.onSummaryStream((data: { comparisonId: string; stage: string; message: string }) => {
        if (data.comparisonId === comparison.id) {
          useStore.getState().setAnalysisStage(data.comparisonId, data.stage, data.message);
        }
      }));
    }

    if (api.onSummaryReady) {
      removers.push(api.onSummaryReady((data: { comparisonId: string; summary: WorkflowComparisonSummary }) => {
        if (data.comparisonId === comparison.id) {
          useStore.getState().setComparisonSummary(data.comparisonId, data.summary);
          setGeneratingSummary(false);
        }
      }));
    }

    // Subscribe to judge progress
    const judgeApi = (window as any).judgeAPI;
    if (judgeApi?.onProgress) {
      removers.push(judgeApi.onProgress((data: any) => {
        if (data.comparisonId === comparison.id) {
          setJudgeProgress(data);
          if (data.stage === 'complete') {
            setTimeout(() => setJudgeProgress(null), 3000);
            // Force JudgeVerdictPanel to re-mount and reload verdicts
            setJudgeRefreshKey(k => k + 1);
            // Trigger comparison reload to pick up verdicts and synthesis
            api.getComparison(comparison.id).then((updated: any) => {
              if (updated) updateComparison(comparison.id, updated);
            }).catch(console.error);
            // Also reload steps to get final tool events
            Promise.all([
              api.getSteps(comparison.workflowAId).catch(() => []),
              api.getSteps(comparison.workflowBId).catch(() => []),
            ]).then(([sA, sB]: [any[], any[]]) => {
              setStepsA(sA);
              setStepsB(sB);
            }).catch(console.error);
          }
        }
      }));
    }

    return () => { removers.forEach((r) => r?.()); };
  }, [comparison.id]);

  // Generate summary handler
  const handleGenerateSummary = useCallback(async () => {
    const api = (window as any).workflowAPI;
    if (!api?.generateSummary || generatingSummary) return;
    setGeneratingSummary(true);
    useStore.getState().setAnalysisStage(comparison.id, 'started', 'Starting AI analysis...');
    try {
      const result = await api.generateSummary(comparison.id);
      if (result) {
        useStore.getState().setComparisonSummary(comparison.id, result);
      }
    } catch (err) {
      console.error('[WorkflowComparisonView] generateSummary failed:', err);
    } finally {
      setGeneratingSummary(false);
    }
  }, [comparison.id, generatingSummary]);

  const handleGtValidate = useCallback(async () => {
    const gtApi = (window as any).groundTruthAPI;
    if (!gtApi || !selectedGtId) return;
    setGtValidating(true);
    setGtResultA(null);
    setGtResultB(null);
    try {
      const [resA, resB] = await Promise.all([
        gtApi.validate(selectedGtId, comparison.workflowAId),
        gtApi.validate(selectedGtId, comparison.workflowBId),
      ]);
      setGtResultA(resA);
      setGtResultB(resB);
    } catch (err: any) {
      console.error('Ground truth validation failed:', err);
    } finally {
      setGtValidating(false);
    }
  }, [selectedGtId, comparison.workflowAId, comparison.workflowBId]);

  const badge = statusBadge(comparison.status);
  const isComplete = comparison.status === 'completed';

  // Parse composite scores
  let scoreA: CompositeScore | null = null;
  let scoreB: CompositeScore | null = null;
  if (comparisonResult) {
    scoreA = comparisonResult.scoreA;
    scoreB = comparisonResult.scoreB;
  } else if (workflowA?.scoreBreakdownJson || workflowB?.scoreBreakdownJson) {
    try { if (workflowA?.scoreBreakdownJson) scoreA = JSON.parse(workflowA.scoreBreakdownJson); } catch { /* ignore */ }
    try { if (workflowB?.scoreBreakdownJson) scoreB = JSON.parse(workflowB.scoreBreakdownJson); } catch { /* ignore */ }
  }

  const nameA = comparison.skillAName ?? 'Skill A';
  const nameB = comparison.skillBName ?? 'Skill B';

  const handleBack = () => {
    setActiveComparisonId(null);
  };

  const handleViewWorkflow = (workflowId: string) => {
    setActiveComparisonId(null);
    setActiveWorkflowId(workflowId);
  };

  // Calculate elapsed time for running workflows
  const elapsedA = useMemo(() => {
    if (!workflowA) return null;
    if (workflowA.status === 'running') return Date.now() - workflowA.createdAt;
    if (workflowA.completedAt) return workflowA.completedAt - workflowA.createdAt;
    return null;
  }, [workflowA]);

  const elapsedB = useMemo(() => {
    if (!workflowB) return null;
    if (workflowB.status === 'running') return Date.now() - workflowB.createdAt;
    if (workflowB.completedAt) return workflowB.completedAt - workflowB.createdAt;
    return null;
  }, [workflowB]);

  return (
    <div style={styles.container}>
      {/* Top bar */}
      <div style={styles.topBar}>
        <div style={styles.topBarLeft}>
          <button style={styles.backButton} onClick={handleBack} title="Back to comparisons">
            <ArrowLeft size={13} />
          </button>
          <span style={styles.comparisonName}>{comparison.name}</span>
          <span style={{ ...styles.badge, color: badge.color, background: badge.bg }}>
            {badge.label}
          </span>
          {isComplete && comparison.winner && (
            <span style={{
              ...styles.winnerBadge,
              color: comparison.winner === 'tie' ? 'var(--warning)' : 'var(--success)',
              background: comparison.winner === 'tie'
                ? 'rgba(var(--warning-rgb, 234, 179, 8), 0.12)'
                : 'rgba(var(--success-rgb, 34, 197, 94), 0.12)',
            }}>
              {comparison.winner === 'tie' ? (
                <><Minus size={10} /> Tie</>
              ) : (
                <><Trophy size={10} /> {comparison.winner === 'a' ? nameA : nameB} Wins</>
              )}
            </span>
          )}
        </div>
        {isComplete && scoreA && scoreB && (
          <div style={styles.topBarScores}>
            <span style={{ fontSize: 12, fontWeight: 600, color: scoreColor(scoreA.overall), fontFamily: '"Geist Mono", "SF Mono", monospace' }}>
              {scoreA.overall.toFixed(1)}
            </span>
            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>vs</span>
            <span style={{ fontSize: 12, fontWeight: 600, color: scoreColor(scoreB.overall), fontFamily: '"Geist Mono", "SF Mono", monospace' }}>
              {scoreB.overall.toFixed(1)}
            </span>
          </div>
        )}
      </div>

      {/* Main body */}
      <div style={styles.body}>
        {/* Judge Progress Animation */}
        {judgeProgress && judgeProgress.stage !== 'complete' && (
          <div style={{
            padding: '14px 16px', background: 'var(--bg-l1)', border: '1px solid var(--accent)',
            borderRadius: 8, display: 'flex', flexDirection: 'column', gap: 8,
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{ width: 14, height: 14, borderRadius: '50%', border: '2px solid var(--accent)', borderTopColor: 'transparent', animation: 'spin 1s linear infinite' }} />
              <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                {judgeProgress.stage === 'judging' ? 'Running Judge Perspectives' : 'Running Synthesis Agent (Opus)'}
              </span>
              <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 'auto' }}>
                {judgeProgress.stage === 'judging'
                  ? `${judgeProgress.completedPerspectives}/${judgeProgress.totalPerspectives}`
                  : 'Analyzing...'}
              </span>
            </div>
            {judgeProgress.stage === 'judging' && judgeProgress.totalPerspectives > 0 && (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {(judgeProgress.activePerspectives ?? []).map((name) => {
                  const isDone = judgeProgress.completedPerspective === name
                    || (judgeProgress.completedPerspectives ?? 0) >= (judgeProgress.totalPerspectives ?? 0);
                  return (
                    <span key={name} style={{
                      fontSize: 11, padding: '3px 10px', borderRadius: 10,
                      border: '1px solid',
                      borderColor: isDone ? 'var(--success, #22c55e)' : 'var(--accent)',
                      background: isDone ? 'color-mix(in srgb, var(--success, #22c55e) 15%, transparent)' : 'color-mix(in srgb, var(--accent) 10%, transparent)',
                      color: isDone ? 'var(--success, #22c55e)' : 'var(--accent)',
                      fontWeight: 500,
                    }}>
                      {isDone ? '\u2713 ' : ''}{name}
                    </span>
                  );
                })}
              </div>
            )}
            {/* Progress bar */}
            {judgeProgress.stage === 'judging' && (
              <div style={{ height: 3, borderRadius: 2, background: 'var(--bg-l3)', overflow: 'hidden' }}>
                <div style={{
                  height: '100%', borderRadius: 2, background: 'var(--accent)',
                  width: `${(judgeProgress.completedPerspectives / judgeProgress.totalPerspectives) * 100}%`,
                  transition: 'width 300ms ease-out',
                }} />
              </div>
            )}
          </div>
        )}

        {/* LLM Judge Verdict — Hero section */}
        {isComplete && (
          <div style={styles.judgeHero}>
            <JudgeVerdictPanel
              key={judgeRefreshKey}
              comparisonId={comparison.id}
              workflowAName={nameA}
              workflowBName={nameB}
            />
          </div>
        )}

        {/* Side-by-side compact summary */}
        <div style={styles.columns}>
          {/* Side A */}
          <SideColumn
            label="A"
            name={nameA}
            isWinner={comparison.winner === 'a'}
            workflow={workflowA}
            steps={stepsA}
            assets={assetsA}
            elapsed={elapsedA}
            onViewDetails={() => workflowA && handleViewWorkflow(workflowA.id)}
          />

          {/* Side B */}
          <SideColumn
            label="B"
            name={nameB}
            isWinner={comparison.winner === 'b'}
            workflow={workflowB}
            steps={stepsB}
            assets={assetsB}
            elapsed={elapsedB}
            onViewDetails={() => workflowB && handleViewWorkflow(workflowB.id)}
          />
        </div>

        {/* Comparison Results Section */}
        {isComplete && comparisonResult && scoreA && scoreB && (
          <div style={styles.resultsSection}>
            <h3 style={styles.resultsSectionTitle}>Comparison Results</h3>

            {/* Overlaid radar chart — both skills on one chart */}
            <OverlaidRadarChart
              scoreA={scoreA}
              scoreB={scoreB}
              nameA={nameA}
              nameB={nameB}
            />

            {/* Per-dimension comparison bars */}
            <div style={styles.dimensionSection}>
              <h4 style={styles.dimensionTitle}>Per-Dimension Breakdown</h4>
              <div style={styles.dimensionGrid}>
                {DIMENSION_KEYS.map((key) => {
                  const valA = scoreA!.dimensions[key] ?? 0;
                  const valB = scoreB!.dimensions[key] ?? 0;
                  const dimWinner = comparisonResult.dimensionWinners[key];
                  return (
                    <DimensionBar
                      key={key}
                      label={DIMENSION_LABELS[key]}
                      valueA={valA}
                      valueB={valB}
                      winner={dimWinner}
                      nameA={nameA}
                      nameB={nameB}
                    />
                  );
                })}
              </div>
            </div>

            {/* Asset comparison */}
            {(assetsA.length > 0 || assetsB.length > 0) && (
              <div style={styles.assetCompareSection}>
                <h4 style={styles.dimensionTitle}>Asset Comparison</h4>
                <div style={styles.assetCompareRow}>
                  <AssetSummary label={nameA} assets={assetsA} isWinner={assetsA.length > assetsB.length} />
                  <AssetSummary label={nameB} assets={assetsB} isWinner={assetsB.length > assetsA.length} />
                </div>
              </div>
            )}

            {/* Summary text */}
            {comparisonResult.summary && (
              <div style={styles.summarySection}>
                <h4 style={styles.dimensionTitle}>Summary</h4>
                <p style={styles.summaryText}>{comparisonResult.summary}</p>
              </div>
            )}
          </div>
        )}

        {/* Ground Truth Validation Section */}
        {isComplete && groundTruths.length > 0 && (
          <div style={styles.resultsSection}>
            <h3 style={styles.resultsSectionTitle}>
              <FileCheck size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />
              Ground Truth Validation
            </h3>

            <div style={styles.gtSelectRow}>
              <select
                style={styles.gtSelect}
                value={selectedGtId}
                onChange={(e) => { setSelectedGtId(e.target.value); setGtResultA(null); setGtResultB(null); }}
              >
                <option value="">-- Select Ground Truth --</option>
                {groundTruths.map((gt) => (
                  <option key={gt.id} value={gt.id}>
                    {gt.name} ({gt.expectedFiles.length} files, {gt.expectedAssets.length} assets)
                  </option>
                ))}
              </select>
              <button
                style={styles.gtValidateBtn}
                onClick={handleGtValidate}
                disabled={!selectedGtId || gtValidating}
              >
                {gtValidating ? (
                  <><Loader2 size={11} style={{ animation: 'spin 1s linear infinite' }} /> Validating...</>
                ) : (
                  <><FileCheck size={11} /> Validate Both</>
                )}
              </button>
            </div>

            {/* Side-by-side GT results -- note: matching pair below */}
            {(gtResultA || gtResultB) && (
              <div style={styles.gtResultsRow}>
                <div style={{
                  ...styles.gtResultCard,
                  borderColor: gtResultA?.passed ? 'var(--success)' : gtResultA ? 'var(--error)' : 'var(--border)',
                }}>
                  <div style={styles.gtResultHeader}>
                    <span style={styles.gtResultLabel}>{nameA}</span>
                    {gtResultA && (
                      <span style={{
                        ...styles.gtResultBadge,
                        color: gtResultA.passed ? 'var(--success)' : 'var(--error)',
                        background: gtResultA.passed
                          ? 'rgba(var(--success-rgb, 34, 197, 94), 0.12)'
                          : 'rgba(var(--error-rgb, 239, 68, 68), 0.12)',
                      }}>
                        {gtResultA.passed ? <CheckCircle size={10} /> : <XCircle size={10} />}
                        {gtResultA.passed ? 'PASS' : 'FAIL'} ({gtResultA.score.toFixed(1)}/10)
                      </span>
                    )}
                  </div>
                  {gtResultA && <GroundTruthResultDetail result={gtResultA} />}
                </div>
                <div style={{
                  ...styles.gtResultCard,
                  borderColor: gtResultB?.passed ? 'var(--success)' : gtResultB ? 'var(--error)' : 'var(--border)',
                }}>
                  <div style={styles.gtResultHeader}>
                    <span style={styles.gtResultLabel}>{nameB}</span>
                    {gtResultB && (
                      <span style={{
                        ...styles.gtResultBadge,
                        color: gtResultB.passed ? 'var(--success)' : 'var(--error)',
                        background: gtResultB.passed
                          ? 'rgba(var(--success-rgb, 34, 197, 94), 0.12)'
                          : 'rgba(var(--error-rgb, 239, 68, 68), 0.12)',
                      }}>
                        {gtResultB.passed ? <CheckCircle size={10} /> : <XCircle size={10} />}
                        {gtResultB.passed ? 'PASS' : 'FAIL'} ({gtResultB.score.toFixed(1)}/10)
                      </span>
                    )}
                  </div>
                  {gtResultB && <GroundTruthResultDetail result={gtResultB} />}
                </div>
              </div>
            )}
          </div>
        )}

        {/* --- Eval-merged sections (collapsible) --- */}

        {/* Efficiency Metrics */}
        {isComplete && comparisonMetrics && (
          <CollapsibleSection
            title="Efficiency Metrics"
            sectionKey="metrics"
            expanded={expandedSections['metrics'] ?? false}
            onToggle={toggleSection}
          >
            <MetricsCards
              metrics={comparisonMetrics}
              labels={{ sideA: nameA, sideB: nameB }}
            />
          </CollapsibleSection>
        )}

        {/* Timeline */}
        {isComplete && (toolEventsA.length > 0 || toolEventsB.length > 0) && (
          <CollapsibleSection
            title="Tool Timeline"
            sectionKey="timeline"
            expanded={expandedSections['timeline'] ?? false}
            onToggle={toggleSection}
          >
            <TimelineComparison
              eventsA={toolEventsA}
              eventsB={toolEventsB}
              maxDurationMs={Math.max(
                ...(toolEventsA.length > 0 ? toolEventsA.map((e: any) => e.timestamp) : [0]),
                ...(toolEventsB.length > 0 ? toolEventsB.map((e: any) => e.timestamp) : [0]),
              ) - Math.min(
                ...(toolEventsA.length > 0 ? toolEventsA.map((e: any) => e.timestamp) : [Infinity]),
                ...(toolEventsB.length > 0 ? toolEventsB.map((e: any) => e.timestamp) : [Infinity]),
              )}
              labels={{ sideA: nameA, sideB: nameB }}
            />
          </CollapsibleSection>
        )}

        {/* Tool Evidence */}
        {isComplete && (toolEventsA.length > 0 || toolEventsB.length > 0) && (
          <CollapsibleSection
            title="Tool Call Evidence"
            sectionKey="toolEvidence"
            expanded={expandedSections['toolEvidence'] ?? false}
            onToggle={toggleSection}
          >
            <ToolCallEvidencePanel
              eventsA={toolEventsA}
              eventsB={toolEventsB}
              labels={{ sideA: nameA, sideB: nameB }}
            />
          </CollapsibleSection>
        )}

        {/* Output Comparison */}
        {isComplete && (outputA || outputB) && (
          <CollapsibleSection
            title="Output Comparison"
            sectionKey="output"
            expanded={expandedSections['output'] ?? false}
            onToggle={toggleSection}
          >
            <OutputComparison
              outputA={outputA}
              outputB={outputB}
              winner={comparison.winner ?? null}
              labels={{ sideA: nameA, sideB: nameB }}
            />
          </CollapsibleSection>
        )}

        {/* AI Summary & Merged Draft */}
        {isComplete && (
          <div style={styles.resultsSection}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <h3 style={{ ...styles.resultsSectionTitle, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Sparkles size={14} style={{ color: 'var(--accent)' }} />
                AI Summary & Merged Draft
              </h3>
              {!comparisonSummary && !generatingSummary && (
                <button
                  style={{
                    display: 'flex', alignItems: 'center', gap: 6,
                    padding: '6px 14px', fontSize: 12, fontWeight: 600,
                    color: '#FFFFFF', background: 'var(--accent)',
                    border: 'none', borderRadius: 4, cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                  onClick={handleGenerateSummary}
                >
                  <Sparkles size={12} />
                  Generate Summary
                </button>
              )}
            </div>
            {(comparisonSummary || generatingSummary) && (
              <AISummaryCard
                comparisonId={comparison.id}
                summary={comparisonSummary}
                labels={{ sideA: nameA, sideB: nameB }}
                status={generatingSummary ? 'running' : (comparisonSummary ? 'completed' : 'failed')}
                skillAFiles={skillAFiles}
                skillBFiles={skillBFiles}
              />
            )}
            {!comparisonSummary && !generatingSummary && (
              <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
                Click "Generate Summary" to run AI analysis comparing both skills and produce a merged draft.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

// -- Collapsible Section Component --

interface CollapsibleSectionProps {
  title: string;
  sectionKey: string;
  expanded: boolean;
  onToggle: (key: string) => void;
  children: React.ReactNode;
}

const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({ title, sectionKey, expanded, onToggle, children }) => (
  <div style={styles.resultsSection}>
    <button
      onClick={() => onToggle(sectionKey)}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        width: '100%', padding: 0, background: 'none', border: 'none',
        cursor: 'pointer', fontFamily: 'inherit',
      }}
    >
      <h3 style={styles.resultsSectionTitle}>{title}</h3>
      {expanded ? <ChevronUp size={14} color="var(--text-muted)" /> : <ChevronDown size={14} color="var(--text-muted)" />}
    </button>
    {expanded && <div style={{ marginTop: 10 }}>{children}</div>}
  </div>
);

// -- Side Column Component --

interface SideColumnProps {
  label: string;
  name: string;
  isWinner: boolean;
  workflow: Workflow | null;
  steps: WorkflowStep[];
  assets: DetectedAsset[];
  elapsed: number | null;
  onViewDetails: () => void;
}

const SideColumn: React.FC<SideColumnProps> = ({
  label, name, isWinner, workflow, steps, assets, elapsed, onViewDetails,
}) => {
  const statusColor = workflow
    ? workflow.status === 'completed' ? 'var(--success)'
      : workflow.status === 'failed' ? 'var(--error)'
      : workflow.status === 'running' ? 'var(--accent)'
      : 'var(--text-muted)'
    : 'var(--text-muted)';

  return (
    <div style={{
      ...sideStyles.column,
      borderColor: isWinner ? 'var(--success)' : 'var(--border)',
      boxShadow: isWinner ? '0 0 0 2px rgba(var(--success-rgb, 34, 197, 94), 0.2)' : 'none',
    }}>
      {/* Header */}
      <div style={sideStyles.header}>
        <div style={sideStyles.headerLeft}>
          <span style={sideStyles.sideLabel}>{label}</span>
          <span style={sideStyles.skillName}>{name}</span>
        </div>
        {isWinner && (
          <span style={sideStyles.crownBadge}>
            <Crown size={11} /> Winner
          </span>
        )}
      </div>

      {workflow ? (
        <div style={sideStyles.body}>
          {/* Mini DAG */}
          {steps.length > 0 && (
            <div style={sideStyles.dagWrap}>
              <WorkflowDAGView
                steps={steps}
                selectedStepId={null}
                onSelectStep={() => {}}
              />
            </div>
          )}

          {/* Meta rows */}
          <div style={sideStyles.metaGrid}>
            <div style={sideStyles.metaRow}>
              <span style={sideStyles.metaLabel}>Status</span>
              <span style={{ ...sideStyles.metaValue, color: statusColor }}>
                {workflow.status}
              </span>
            </div>
            <div style={sideStyles.metaRow}>
              <span style={sideStyles.metaLabel}>Steps</span>
              <span style={sideStyles.metaValue}>
                {workflow.completedSteps} / {workflow.totalSteps}
              </span>
            </div>
            <div style={sideStyles.metaRow}>
              <span style={sideStyles.metaLabel}>Assets</span>
              <span style={sideStyles.metaValue}>{assets.length}</span>
            </div>
            {elapsed !== null && (
              <div style={sideStyles.metaRow}>
                <span style={sideStyles.metaLabel}>Time</span>
                <span style={sideStyles.metaValue}>{formatElapsed(elapsed)}</span>
              </div>
            )}
            {workflow.compositeScore !== null && (
              <div style={sideStyles.metaRow}>
                <span style={sideStyles.metaLabel}>Score</span>
                <span style={{
                  ...sideStyles.scoreValue,
                  color: scoreColor(workflow.compositeScore),
                }}>
                  {workflow.compositeScore.toFixed(1)}/10
                </span>
              </div>
            )}
          </div>

          {/* View Details link */}
          <button style={sideStyles.viewButton} onClick={onViewDetails}>
            <ExternalLink size={11} />
            Open Full Details
          </button>
        </div>
      ) : (
        <div style={sideStyles.loading}>Loading workflow...</div>
      )}
    </div>
  );
};

// -- Overlaid Radar Chart Component --

const RADAR_DIMENSION_LABELS: Record<string, string> = {
  assetCompleteness: 'Assets',
  deploymentSuccess: 'Deploy',
  runtimeCorrectness: 'Runtime',
  codeQuality: 'Quality',
  promptAdherence: 'Adherence',
  efficiency: 'Efficiency',
};

function radarPolarToCartesian(cx: number, cy: number, radius: number, angle: number): { x: number; y: number } {
  return { x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
}

function radarHexagonPath(cx: number, cy: number, radius: number, startAngle: number, sides: number): string {
  const step = (Math.PI * 2) / sides;
  const points = Array.from({ length: sides }, (_, i) => {
    const pt = radarPolarToCartesian(cx, cy, radius, startAngle + i * step);
    return `${pt.x},${pt.y}`;
  });
  return `M${points.join('L')}Z`;
}

interface OverlaidRadarChartProps {
  scoreA: CompositeScore;
  scoreB: CompositeScore;
  nameA: string;
  nameB: string;
}

const OverlaidRadarChart: React.FC<OverlaidRadarChartProps> = ({ scoreA, scoreB, nameA, nameB }) => {
  const chartSize = 220;
  const cx = chartSize / 2;
  const cy = chartSize / 2;
  const maxRadius = 72;
  const labelOffset = 20;
  const angleStep = (Math.PI * 2) / 6;
  const startAngle = -Math.PI / 2;
  const gridLevels = [2, 4, 6, 8, 10];

  const buildPath = (score: CompositeScore): string => {
    const points = DIMENSION_KEYS.map((key, i) => {
      const val = Math.max(0, Math.min(10, score.dimensions[key] ?? 0));
      const r = (val / 10) * maxRadius;
      return radarPolarToCartesian(cx, cy, r, startAngle + i * angleStep);
    });
    return `M${points.map((p) => `${p.x},${p.y}`).join('L')}Z`;
  };

  const pathA = buildPath(scoreA);
  const pathB = buildPath(scoreB);

  const axisEnds = DIMENSION_KEYS.map((_, i) =>
    radarPolarToCartesian(cx, cy, maxRadius, startAngle + i * angleStep)
  );
  const labelPositions = DIMENSION_KEYS.map((_, i) =>
    radarPolarToCartesian(cx, cy, maxRadius + labelOffset, startAngle + i * angleStep)
  );

  return (
    <div style={overlaidRadarStyles.container}>
      <svg
        width={chartSize}
        height={chartSize}
        viewBox={`0 0 ${chartSize} ${chartSize}`}
        style={{ display: 'block', margin: '0 auto' }}
      >
        {/* Grid hexagons */}
        {gridLevels.map((level) => {
          const r = (level / 10) * maxRadius;
          return (
            <path
              key={level}
              d={radarHexagonPath(cx, cy, r, startAngle, 6)}
              fill="none"
              stroke="var(--border)"
              strokeWidth={0.5}
              opacity={0.5}
            />
          );
        })}

        {/* Axis lines */}
        {axisEnds.map((end, i) => (
          <line
            key={i}
            x1={cx}
            y1={cy}
            x2={end.x}
            y2={end.y}
            stroke="var(--border)"
            strokeWidth={0.5}
            opacity={0.4}
          />
        ))}

        {/* Skill A polygon */}
        <path
          d={pathA}
          fill="var(--accent)"
          fillOpacity={0.15}
          stroke="var(--accent)"
          strokeWidth={1.5}
          strokeLinejoin="round"
        />

        {/* Skill B polygon */}
        <path
          d={pathB}
          fill="var(--success)"
          fillOpacity={0.12}
          stroke="var(--success)"
          strokeWidth={1.5}
          strokeLinejoin="round"
          strokeDasharray="4 2"
        />

        {/* Axis labels */}
        {DIMENSION_KEYS.map((key, i) => {
          const pos = labelPositions[i];
          const dx = pos.x - cx;
          let anchor: 'start' | 'middle' | 'end' = 'middle';
          if (dx > 1) anchor = 'start';
          else if (dx < -1) anchor = 'end';
          return (
            <text
              key={key}
              x={pos.x}
              y={pos.y}
              textAnchor={anchor}
              dominantBaseline="central"
              style={{
                fontSize: 8,
                fontWeight: 500,
                fill: 'var(--text-muted)',
                fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
              }}
            >
              {RADAR_DIMENSION_LABELS[key]}
            </text>
          );
        })}
      </svg>

      {/* Legend */}
      <div style={overlaidRadarStyles.legend}>
        <div style={overlaidRadarStyles.legendItem}>
          <div style={{ ...overlaidRadarStyles.legendSwatch, background: 'var(--accent)' }} />
          <span style={overlaidRadarStyles.legendLabel}>
            {nameA} <span style={{ fontWeight: 600, color: scoreColor(scoreA.overall) }}>{scoreA.overall.toFixed(1)}</span>
          </span>
        </div>
        <div style={overlaidRadarStyles.legendItem}>
          <div style={{ ...overlaidRadarStyles.legendSwatch, background: 'var(--success)', borderStyle: 'dashed' }} />
          <span style={overlaidRadarStyles.legendLabel}>
            {nameB} <span style={{ fontWeight: 600, color: scoreColor(scoreB.overall) }}>{scoreB.overall.toFixed(1)}</span>
          </span>
        </div>
      </div>
    </div>
  );
};

const overlaidRadarStyles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 8,
    padding: '4px 0',
  },
  legend: {
    display: 'flex',
    gap: 16,
    justifyContent: 'center',
  },
  legendItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  legendSwatch: {
    width: 16,
    height: 3,
    borderRadius: 2,
    flexShrink: 0,
  },
  legendLabel: {
    fontSize: 10,
    color: 'var(--text-secondary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
};

// -- Dimension Bar Component --

interface DimensionBarProps {
  label: string;
  valueA: number;
  valueB: number;
  winner: string;
  nameA: string;
  nameB: string;
}

const DimensionBar: React.FC<DimensionBarProps> = ({ label, valueA, valueB, winner, nameA, nameB }) => {
  const pctA = Math.max(0, Math.min(100, valueA * 10));
  const pctB = Math.max(0, Math.min(100, valueB * 10));
  const colorA = winner === 'a' ? 'var(--success)' : winner === 'b' ? 'var(--error)' : 'var(--text-muted)';
  const colorB = winner === 'b' ? 'var(--success)' : winner === 'a' ? 'var(--error)' : 'var(--text-muted)';

  return (
    <div style={barStyles.row}>
      <span style={barStyles.label}>{label}</span>
      <div style={barStyles.barContainer}>
        {/* A bar */}
        <div style={barStyles.barRow}>
          <span style={{ ...barStyles.barName, color: colorA, fontWeight: winner === 'a' ? 600 : 400 }}>{nameA}</span>
          <div style={barStyles.barTrack}>
            <div style={{
              ...barStyles.barFill,
              width: `${pctA}%`,
              background: colorA,
            }} />
          </div>
          <span style={{ ...barStyles.barValue, color: colorA, fontWeight: winner === 'a' ? 600 : 400 }}>
            {valueA.toFixed(1)}
          </span>
        </div>
        {/* B bar */}
        <div style={barStyles.barRow}>
          <span style={{ ...barStyles.barName, color: colorB, fontWeight: winner === 'b' ? 600 : 400 }}>{nameB}</span>
          <div style={barStyles.barTrack}>
            <div style={{
              ...barStyles.barFill,
              width: `${pctB}%`,
              background: colorB,
            }} />
          </div>
          <span style={{ ...barStyles.barValue, color: colorB, fontWeight: winner === 'b' ? 600 : 400 }}>
            {valueB.toFixed(1)}
          </span>
        </div>
      </div>
      {/* Delta indicator */}
      <span style={{
        ...barStyles.delta,
        color: winner === 'tie' ? 'var(--text-muted)' : winner === 'a' ? 'var(--success)' : 'var(--error)',
      }}>
        {winner === 'tie' ? '=' : winner === 'a'
          ? `A +${(valueA - valueB).toFixed(1)}`
          : `B +${(valueB - valueA).toFixed(1)}`
        }
      </span>
    </div>
  );
};

// -- Asset Summary Component --

interface AssetSummaryProps {
  label: string;
  assets: DetectedAsset[];
  isWinner: boolean;
}

const AssetSummary: React.FC<AssetSummaryProps> = ({ label, assets, isWinner }) => {
  const validated = assets.filter((a) => a.validationPassed === true).length;
  const failed = assets.filter((a) => a.validationPassed === false).length;
  const typeGroups = useMemo(() => {
    const groups: Record<string, number> = {};
    for (const a of assets) {
      groups[a.assetType] = (groups[a.assetType] || 0) + 1;
    }
    return Object.entries(groups).sort((a, b) => b[1] - a[1]);
  }, [assets]);

  return (
    <div style={{
      ...assetStyles.card,
      borderColor: isWinner ? 'var(--success)' : 'var(--border)',
    }}>
      <div style={assetStyles.cardHeader}>
        <span style={assetStyles.cardLabel}>{label}</span>
        <span style={assetStyles.assetCount}>{assets.length} assets</span>
      </div>
      {typeGroups.length > 0 && (
        <div style={assetStyles.typeList}>
          {typeGroups.map(([type, count]) => (
            <span key={type} style={assetStyles.typeChip}>
              {type}: {count}
            </span>
          ))}
        </div>
      )}
      <div style={assetStyles.validationRow}>
        {validated > 0 && <span style={{ color: 'var(--success)', fontSize: 10 }}>{validated} passed</span>}
        {failed > 0 && <span style={{ color: 'var(--error)', fontSize: 10 }}>{failed} failed</span>}
        {validated === 0 && failed === 0 && assets.length > 0 && (
          <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>not validated</span>
        )}
      </div>
    </div>
  );
};

// -- Styles --

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflow: 'hidden',
  },
  topBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 14px',
    borderBottom: '1px solid var(--border)',
    background: 'var(--bg-l1)',
    gap: 12,
  },
  topBarLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    minWidth: 0,
  },
  backButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 26,
    height: 26,
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
    flexShrink: 0,
  },
  comparisonName: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    padding: '2px 8px',
    borderRadius: 4,
    fontSize: 10,
    fontWeight: 500,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  winnerBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '2px 8px',
    borderRadius: 4,
    fontSize: 11,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  topBarScores: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  body: {
    flex: 1,
    overflow: 'auto',
    padding: 16,
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
  },
  judgeHero: {
    border: '1px solid var(--accent)',
    borderRadius: 8,
    padding: 2,
    background: 'rgba(var(--accent-rgb, 99, 102, 241), 0.04)',
    boxShadow: '0 0 0 1px rgba(var(--accent-rgb, 99, 102, 241), 0.08)',
  },
  columns: {
    display: 'flex',
    gap: 10,
    alignItems: 'stretch',
  },
  resultsSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    padding: 16,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
  },
  resultsSectionTitle: {
    margin: 0,
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  dimensionSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  dimensionTitle: {
    margin: 0,
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  dimensionGrid: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  assetCompareSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  assetCompareRow: {
    display: 'flex',
    gap: 12,
  },
  summarySection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
  },
  summaryText: {
    margin: 0,
    fontSize: 12,
    color: 'var(--text-secondary)',
    lineHeight: 1.6,
  },
  gtSelectRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  gtSelect: {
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
  gtValidateBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '6px 12px',
    fontSize: 11,
    fontWeight: 600,
    color: '#FFFFFF',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
    flexShrink: 0,
  },
  gtResultsRow: {
    display: 'flex',
    gap: 12,
  },
  gtResultCard: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 10,
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    transition: 'border-color 300ms',
  },
  gtResultHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  gtResultLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  gtResultBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '2px 6px',
    borderRadius: 3,
    fontSize: 10,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
};

const sideStyles: Record<string, React.CSSProperties> = {
  column: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    border: '1px solid var(--border)',
    borderRadius: 8,
    background: 'var(--bg-l1)',
    overflow: 'hidden',
    transition: 'border-color 300ms, box-shadow 300ms',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '8px 10px',
    background: 'var(--bg-l2)',
    borderBottom: '1px solid var(--border)',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  sideLabel: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 22,
    height: 22,
    borderRadius: 4,
    background: 'var(--accent)',
    color: 'white',
    fontSize: 11,
    fontWeight: 700,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    flexShrink: 0,
  },
  skillName: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  crownBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--success)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    flexShrink: 0,
  },
  body: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: '8px 10px 10px',
  },
  dagWrap: {
    border: '1px solid var(--border)',
    borderRadius: 6,
    background: 'var(--bg-l0)',
    maxHeight: 140,
    overflow: 'auto',
  },
  metaGrid: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  metaRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '2px 4px',
  },
  metaLabel: {
    fontSize: 11,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  metaValue: {
    fontSize: 12,
    fontWeight: 500,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    color: 'var(--text-primary)',
  },
  scoreValue: {
    fontSize: 16,
    fontWeight: 700,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  viewButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 2,
    padding: '5px 10px',
    background: 'var(--bg-l2)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    color: 'var(--accent)',
    fontSize: 11,
    fontWeight: 500,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    cursor: 'pointer',
    textAlign: 'center' as const,
    transition: 'background 100ms',
  },
  loading: {
    padding: 30,
    textAlign: 'center' as const,
    color: 'var(--text-muted)',
    fontSize: 12,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
};

const barStyles: Record<string, React.CSSProperties> = {
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: '6px 8px',
    borderRadius: 6,
    background: 'var(--bg-l0)',
  },
  label: {
    width: 130,
    flexShrink: 0,
    fontSize: 11,
    color: 'var(--text-secondary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  barContainer: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
  },
  barRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  barName: {
    width: 60,
    fontSize: 10,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    textOverflow: 'ellipsis',
    overflow: 'hidden',
    whiteSpace: 'nowrap',
  },
  barTrack: {
    flex: 1,
    height: 6,
    background: 'var(--bg-l3)',
    borderRadius: 3,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
    transition: 'width 500ms ease-out',
  },
  barValue: {
    width: 28,
    textAlign: 'right' as const,
    fontSize: 10,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  delta: {
    width: 48,
    textAlign: 'right' as const,
    fontSize: 10,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
    flexShrink: 0,
  },
};

const assetStyles: Record<string, React.CSSProperties> = {
  card: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 10,
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 6,
  },
  cardHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  cardLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  assetCount: {
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--accent)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  typeList: {
    display: 'flex',
    flexWrap: 'wrap' as const,
    gap: 4,
  },
  typeChip: {
    fontSize: 9,
    padding: '1px 5px',
    borderRadius: 3,
    background: 'var(--bg-l2)',
    color: 'var(--text-muted)',
    border: '1px solid var(--border)',
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
  validationRow: {
    display: 'flex',
    gap: 8,
    fontFamily: '"Geist Mono", "SF Mono", monospace',
  },
};

export default WorkflowComparisonView;
