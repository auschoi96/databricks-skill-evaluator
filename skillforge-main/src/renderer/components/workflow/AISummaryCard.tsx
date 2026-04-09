import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Sparkles, AlertTriangle, CheckCircle2, Lightbulb, ListChecks, Loader2, ChevronDown, ChevronUp, Eye } from 'lucide-react';
import MergedDraftView from './MergedDraftView';
import { useStore } from '../../store';
import type { WorkflowComparisonSummary } from '@shared/types';

interface AISummaryCardProps {
  comparisonId: string;
  summary?: WorkflowComparisonSummary | null;
  labels: { sideA: string; sideB: string };
  status?: string;
  skillAFiles?: Array<{ name: string; content: string }>;
  skillBFiles?: Array<{ name: string; content: string }>;
}

const STAGE_STEPS = [
  { key: 'judging', label: 'Running quality judge', icon: '(judge)' },
  { key: 'started', label: 'Generating AI recommendations', icon: '(AI)' },
];

const SummaryRawOutput: React.FC<{ comparisonId: string }> = ({ comparisonId }) => {
  const [expanded, setExpanded] = useState(false);
  const [autoExpanded, setAutoExpanded] = useState(false);
  const streamText = useStore((s) => s.summaryStreamBuffers[comparisonId] ?? '');
  const scrollRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (streamText.length > 0 && !autoExpanded) {
      setExpanded(true);
      setAutoExpanded(true);
    }
  }, [streamText, autoExpanded]);

  useEffect(() => {
    if (expanded && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [expanded, streamText]);

  if (!streamText) return null;

  return (
    <div style={{ width: '100%', marginTop: 12 }}>
      <button
        onClick={() => setExpanded(!expanded)}
        style={{
          display: 'flex', alignItems: 'center', gap: 6,
          fontSize: 11, fontWeight: 500,
          color: expanded ? 'var(--accent)' : 'var(--text-muted)',
          background: 'none', border: 'none', cursor: 'pointer',
          padding: '4px 0', fontFamily: 'inherit',
        }}
      >
        <Eye size={12} />
        {expanded ? 'Hide' : 'View'} live output
        <span style={{
          fontSize: 10, fontFamily: '"Geist Mono", monospace',
          padding: '1px 6px', borderRadius: 3,
          background: 'color-mix(in srgb, var(--accent) 15%, transparent)',
          color: 'var(--accent)',
        }}>
          {streamText.length.toLocaleString()} chars
        </span>
        {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
      </button>
      {expanded && (
        <pre
          ref={scrollRef}
          style={{
            fontSize: 11,
            fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
            color: 'var(--text-secondary)',
            background: 'var(--bg-l0)',
            border: '1px solid var(--border)',
            borderRadius: 4,
            padding: 10,
            marginTop: 4,
            maxHeight: 300,
            overflow: 'auto',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            lineHeight: 1.5,
          }}
        >
          {streamText}
        </pre>
      )}
    </div>
  );
};

const AISummaryCard: React.FC<AISummaryCardProps> = ({ comparisonId, summary, labels, status, skillAFiles, skillBFiles }) => {
  const analysisStage = useStore((s) => s.analysisStage[comparisonId]);

  if (!summary) {
    const currentStage = analysisStage?.stage ?? 'waiting';
    const currentMessage = analysisStage?.message ?? 'Waiting for analysis to start...';
    const isDone = status === 'completed' || status === 'failed';

    if (isDone) {
      return (
        <motion.div style={{ ...styles.loadingCard, borderColor: 'var(--border)' }} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
          <div style={styles.loadingContent}>
            <AlertTriangle size={24} style={{ color: 'var(--warning)' }} />
            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)', marginTop: 4 }}>
              AI Analysis Unavailable
            </div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', maxWidth: 360 }}>
              The summary generation timed out or failed. Metrics and comparison results are still available.
            </div>
            <button
              onClick={() => {
                const api = (window as any).workflowAPI;
                if (api?.generateSummary) {
                  useStore.getState().setAnalysisStage(comparisonId, 'started', 'Retrying AI analysis...');
                  api.generateSummary(comparisonId).then((s: WorkflowComparisonSummary | null) => {
                    if (s) useStore.getState().setComparisonSummary(comparisonId, s);
                  }).catch(console.error);
                }
              }}
              style={{
                marginTop: 8, padding: '6px 16px', fontSize: 12, fontWeight: 500,
                background: 'var(--accent)', color: '#fff', border: 'none',
                borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit',
              }}
            >
              Retry Analysis
            </button>
          </div>
        </motion.div>
      );
    }

    return (
      <motion.div style={styles.loadingCard} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
        <div style={styles.loadingContent}>
          <div style={styles.loadingIconWrap}>
            <Loader2 size={28} style={{ color: 'var(--accent)', animation: 'spin 1s linear infinite' }} />
          </div>
          <div style={styles.loadingTitle}>Analyzing Results</div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: '100%', maxWidth: 360, marginTop: 8 }}>
            {STAGE_STEPS.map((step) => {
              const isActive = currentStage === step.key;
              const isDoneStep = STAGE_STEPS.findIndex(s => s.key === currentStage) > STAGE_STEPS.findIndex(s => s.key === step.key);
              return (
                <div key={step.key} style={{
                  display: 'flex', alignItems: 'center', gap: 10, padding: '6px 10px',
                  borderRadius: 6, fontSize: 12,
                  background: isActive ? 'color-mix(in srgb, var(--accent) 10%, transparent)' : 'transparent',
                  color: isActive ? 'var(--accent)' : isDoneStep ? 'var(--success)' : 'var(--text-muted)',
                  fontWeight: isActive ? 600 : 400,
                  transition: 'all 200ms ease-out',
                }}>
                  {isDoneStep ? (
                    <CheckCircle2 size={14} style={{ color: 'var(--success)' }} />
                  ) : isActive ? (
                    <Loader2 size={14} style={{ animation: 'spin 1s linear infinite' }} />
                  ) : (
                    <span style={{ width: 14, height: 14, borderRadius: '50%', border: '1.5px solid var(--border)', display: 'inline-block' }} />
                  )}
                  <span>{step.icon} {step.label}</span>
                </div>
              );
            })}
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={currentMessage}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8, textAlign: 'center' }}
            >
              {currentMessage}
            </motion.div>
          </AnimatePresence>

          <SummaryRawOutput comparisonId={comparisonId} />
        </div>
      </motion.div>
    );
  }

  const hasIssues = summary.keyIssues.length > 0;
  const hasImprovements = summary.suggestedImprovements.length > 0;
  const hasActions = summary.actionItems.length > 0;

  return (
    <motion.div style={styles.card} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}>
      <div style={styles.header}>
        <Sparkles size={16} strokeWidth={1.5} style={{ color: 'var(--accent)' }} />
        <span style={styles.headerTitle}>AI Analysis</span>
        <span style={styles.headerTimestamp}>
          {new Date(summary.generatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
        </span>
      </div>

      <div style={styles.executiveSummary}>{summary.executiveSummary}</div>

      <div style={styles.section}>
        <div style={styles.sectionHeader}>
          {hasIssues ? <AlertTriangle size={13} strokeWidth={1.5} style={{ color: '#f59e0b' }} /> : <CheckCircle2 size={13} strokeWidth={1.5} style={{ color: '#22c55e' }} />}
          <span style={styles.sectionTitle}>{hasIssues ? 'Issues Found' : 'No Issues Found'}</span>
          {hasIssues && <span style={styles.countBadge}>{summary.keyIssues.length}</span>}
        </div>
        {hasIssues ? (
          <div style={styles.issuesList}>
            {summary.keyIssues.map((item, i) => (
              <div key={i} style={styles.issueRow}>
                <AlertTriangle size={12} strokeWidth={1.5} style={{ color: '#f59e0b', flexShrink: 0, marginTop: 1 }} />
                <span style={styles.issueText}>{item.issue}</span>
              </div>
            ))}
          </div>
        ) : (
          <div style={styles.noIssues}><CheckCircle2 size={12} strokeWidth={1.5} style={{ color: '#22c55e' }} /><span>No critical issues found</span></div>
        )}
      </div>

      {hasImprovements && (
        <div style={styles.section}>
          <div style={styles.sectionHeader}>
            <Lightbulb size={13} strokeWidth={1.5} style={{ color: 'var(--accent)' }} />
            <span style={styles.sectionTitle}>Suggested Improvements</span>
          </div>
          <div style={styles.improvementsList}>
            {summary.suggestedImprovements.map((imp, i) => (
              <div key={i} style={styles.improvementCard}>
                <div style={styles.improvementRow}><span style={styles.improvementLabel}>What:</span><span style={styles.improvementWhat}>{imp.what}</span></div>
                <div style={styles.improvementRow}><span style={styles.improvementLabel}>Why:</span><span style={styles.improvementWhy}>{imp.why}</span></div>
                {imp.section && (
                  <div style={styles.improvementRow}><span style={styles.improvementLabel}>Section:</span><span style={styles.sectionBadge}>{imp.section}</span></div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {hasActions && (
        <div style={styles.section}>
          <div style={styles.sectionHeader}>
            <ListChecks size={13} strokeWidth={1.5} style={{ color: 'var(--text-secondary)' }} />
            <span style={styles.sectionTitle}>Next Steps</span>
          </div>
          <div style={styles.actionsList}>
            {summary.actionItems.map((item, i) => (
              <div key={i} style={styles.actionRow}>
                <div style={styles.checkbox} />
                <span style={styles.actionText}>{item}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {summary.mergedDraft && (
        <>
          <div style={styles.separator} />
          <MergedDraftView
            comparisonId={comparisonId}
            draft={summary.mergedDraft}
            labels={labels}
            skillAFiles={skillAFiles}
            skillBFiles={skillBFiles}
          />
        </>
      )}
    </motion.div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  loadingCard: { display: 'flex', flexDirection: 'column', padding: 20, borderRadius: 8, border: '1px dashed var(--border)', background: 'color-mix(in srgb, var(--accent) 3%, var(--bg-l1))' },
  loadingContent: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 },
  loadingIconWrap: { display: 'flex', alignItems: 'center', justifyContent: 'center', width: 48, height: 48, borderRadius: '50%', background: 'color-mix(in srgb, var(--accent) 10%, transparent)' },
  loadingTitle: { fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' },
  card: { display: 'flex', flexDirection: 'column', gap: 14, padding: 16, borderRadius: 8, borderLeft: '3px solid var(--accent)', border: '1px solid var(--border)', borderLeftWidth: 3, borderLeftColor: 'var(--accent)', background: 'color-mix(in srgb, var(--accent) 3%, var(--bg-l1))' },
  header: { display: 'flex', alignItems: 'center', gap: 8 },
  headerTitle: { fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' },
  headerTimestamp: { marginLeft: 'auto', fontSize: 10, color: 'var(--text-muted)' },
  executiveSummary: { fontSize: 14, fontWeight: 500, lineHeight: 1.6, color: 'var(--text-primary)' },
  section: { display: 'flex', flexDirection: 'column', gap: 8 },
  sectionHeader: { display: 'flex', alignItems: 'center', gap: 6 },
  sectionTitle: { fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' },
  countBadge: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: 18, height: 18, padding: '0 5px', fontSize: 10, fontWeight: 700, borderRadius: 9, color: '#f59e0b', background: 'color-mix(in srgb, #f59e0b 12%, transparent)' },
  issuesList: { display: 'flex', flexDirection: 'column', gap: 4 },
  issueRow: { display: 'flex', alignItems: 'flex-start', gap: 6 },
  issueText: { fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 },
  noIssues: { display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#22c55e' },
  improvementsList: { display: 'flex', flexDirection: 'column', gap: 8 },
  improvementCard: { display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 10px', borderRadius: 6, background: 'var(--bg-l2)', border: '1px solid var(--border)' },
  improvementRow: { display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 12, lineHeight: 1.5 },
  improvementLabel: { fontWeight: 600, color: 'var(--text-muted)', minWidth: 52, flexShrink: 0 },
  improvementWhat: { fontWeight: 600, color: 'var(--text-primary)' },
  improvementWhy: { color: 'var(--text-muted)' },
  sectionBadge: { display: 'inline-flex', padding: '1px 6px', fontSize: 10, fontWeight: 600, fontFamily: '"Geist Mono", "SF Mono", monospace', borderRadius: 3, color: 'var(--text-secondary)', background: 'var(--bg-l3)' },
  actionsList: { display: 'flex', flexDirection: 'column', gap: 4 },
  actionRow: { display: 'flex', alignItems: 'flex-start', gap: 8 },
  checkbox: { width: 14, height: 14, borderRadius: 3, border: '1.5px solid var(--border)', flexShrink: 0, marginTop: 2 },
  actionText: { fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 },
  separator: { height: 1, background: 'var(--border)', margin: '2px 0' },
};

export default AISummaryCard;
