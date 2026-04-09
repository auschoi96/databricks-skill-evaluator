import React, { useEffect, useState, useCallback } from 'react';
import { motion } from 'framer-motion';
import { Hash, CheckCircle, TrendingUp, Cpu, Clock, Star, GitCompare, Award, Download, Trophy } from 'lucide-react';
import type { WorkflowAggregateStats, Workflow, UnifiedStats } from '@shared/types';
import { useStore } from '../../store';

const DIMENSION_LABELS: Record<string, string> = {
  assetCompleteness: 'Asset Completeness',
  deploymentSuccess: 'Deployment Success',
  runtimeCorrectness: 'Runtime Correctness',
  codeQuality: 'Code Quality',
  promptAdherence: 'Prompt Adherence',
  efficiency: 'Efficiency',
};

const DIMENSION_ORDER = [
  'assetCompleteness',
  'deploymentSuccess',
  'runtimeCorrectness',
  'codeQuality',
  'promptAdherence',
  'efficiency',
];

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min === 0) return `${sec}s`;
  return `${min}m ${sec}s`;
}

function scoreColor(score: number): string {
  if (score >= 7) return 'var(--eval-winner, #22c55e)';
  if (score >= 4) return 'var(--warning)';
  return 'var(--error)';
}

function barColor(score: number): string {
  if (score >= 7) return 'var(--eval-winner, #22c55e)';
  if (score >= 4) return 'var(--warning)';
  return 'var(--error)';
}

const WorkflowAnalytics: React.FC = () => {
  const [stats, setStats] = useState<WorkflowAggregateStats | null>(null);
  const [unifiedStats, setUnifiedStats] = useState<UnifiedStats | null>(null);
  const [recentWorkflows, setRecentWorkflows] = useState<Workflow[]>([]);
  const setActiveWorkflowId = useStore((s) => s.setActiveWorkflowId);

  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;

    api.getWorkflowStats().then((s: WorkflowAggregateStats) => setStats(s)).catch(console.error);
    api.listWorkflows().then((wfs: Workflow[]) => {
      setRecentWorkflows(wfs.slice(0, 5));
    }).catch(console.error);
    api.getUnifiedStats?.().then((u: UnifiedStats) => setUnifiedStats(u)).catch(console.error);
  }, []);

  const handleExport = useCallback(async (format: 'json' | 'csv') => {
    const api = (window as any).workflowAPI;
    if (!api?.exportBatch) return;
    // Export all batches — collect data and download
    try {
      const batches = await api.listBatches?.();
      if (!batches || batches.length === 0) return;
      const exports = await Promise.all(
        batches.map((b: any) => api.exportBatch(b.id, format).catch(() => null))
      );
      const valid = exports.filter(Boolean);
      if (valid.length === 0) return;
      const content = format === 'json'
        ? JSON.stringify(valid, null, 2)
        : valid.join('\n');
      const blob = new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `skillforge-analytics.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      console.error('Export failed:', err);
    }
  }, []);

  return (
    <motion.div
      style={styles.wrapper}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
    >
      {/* Summary Cards */}
      {stats && (
        <motion.div
          style={styles.cardsGrid}
          initial="hidden"
          animate="visible"
          variants={{
            hidden: {},
            visible: { transition: { staggerChildren: 0.08 } },
          }}
        >
          <SummaryCard
            icon={<Hash size={14} strokeWidth={1.5} />}
            label="Total Workflows"
            value={String(stats.totalWorkflows)}
            color="var(--text-primary)"
          />
          <SummaryCard
            icon={<CheckCircle size={14} strokeWidth={1.5} />}
            label="Completion Rate"
            value={
              stats.totalWorkflows > 0
                ? `${Math.round((stats.completedWorkflows / stats.totalWorkflows) * 100)}%`
                : '--'
            }
            color={
              stats.totalWorkflows > 0 && stats.completedWorkflows / stats.totalWorkflows >= 0.7
                ? 'var(--eval-winner, #22c55e)'
                : stats.totalWorkflows > 0 && stats.completedWorkflows / stats.totalWorkflows >= 0.4
                ? 'var(--warning)'
                : 'var(--text-primary)'
            }
          />
          <SummaryCard
            icon={<TrendingUp size={14} strokeWidth={1.5} />}
            label="Avg Composite Score"
            value={
              stats.avgCompositeScore != null
                ? stats.avgCompositeScore.toFixed(1)
                : '--'
            }
            color={
              stats.avgCompositeScore != null
                ? scoreColor(stats.avgCompositeScore)
                : 'var(--text-muted)'
            }
          />
          <SummaryCard
            icon={<Cpu size={14} strokeWidth={1.5} />}
            label="Total Tokens Used"
            value={formatTokens(stats.totalTokensUsed)}
            color="var(--text-primary)"
          />
          <SummaryCard
            icon={<Clock size={14} strokeWidth={1.5} />}
            label="Avg Duration"
            value={
              stats.avgDurationMs !== null
                ? formatDuration(stats.avgDurationMs)
                : '--'
            }
            color="var(--text-primary)"
          />
        </motion.div>
      )}

      {/* Score by Dimension */}
      {stats && stats.avgScoreByDimension && Object.keys(stats.avgScoreByDimension).length > 0 && (
        <div style={styles.section}>
          <h3 style={styles.sectionTitle}>Score by Dimension</h3>
          <div style={styles.chartContainer}>
            <DimensionBarChart dimensions={stats.avgScoreByDimension} />
          </div>
        </div>
      )}

      {/* Skill Performance */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>Skill Performance</h3>
        {stats && stats.topSkills && stats.topSkills.length > 0 ? (
          <SkillPerformanceTable skills={stats.topSkills} />
        ) : (
          <div style={styles.empty}>No workflow data yet</div>
        )}
      </div>

      {/* Recent Workflows */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>Recent Workflows</h3>
        {recentWorkflows.length > 0 ? (
          <div style={styles.recentList}>
            {recentWorkflows.map((wf) => (
              <div
                key={wf.id}
                style={styles.recentRow}
                onClick={() => setActiveWorkflowId(wf.id)}
              >
                <span style={styles.recentName}>{wf.name}</span>
                <StatusBadge status={wf.status} />
                <span style={{
                  ...styles.recentScore,
                  color: wf.compositeScore !== null ? scoreColor(wf.compositeScore) : 'var(--text-muted)',
                }}>
                  {wf.compositeScore !== null ? wf.compositeScore.toFixed(1) : '--'}
                </span>
                <span style={styles.recentDate}>
                  {new Date(wf.createdAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div style={styles.empty}>No workflows yet</div>
        )}
      </div>

      {/* Comparison Stats */}
      {unifiedStats && (
        <div style={styles.section}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h3 style={styles.sectionTitle}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <GitCompare size={14} style={{ color: 'var(--accent)' }} />
                Comparison Stats
              </span>
            </h3>
            <div style={{ display: 'flex', gap: 6 }}>
              <button style={styles.exportBtn} onClick={() => handleExport('json')}>
                <Download size={11} />
                JSON
              </button>
              <button style={styles.exportBtn} onClick={() => handleExport('csv')}>
                <Download size={11} />
                CSV
              </button>
            </div>
          </div>
          <div style={styles.comparisonCards}>
            <ComparisonStatCard
              icon={<GitCompare size={14} strokeWidth={1.5} />}
              label="Total Comparisons"
              value={String(unifiedStats.totalComparisons)}
              sub={`${unifiedStats.completedComparisons} completed`}
            />
            <ComparisonStatCard
              icon={<Award size={14} strokeWidth={1.5} />}
              label="Overall Win Rate"
              value={unifiedStats.overallWinRate != null ? `${Math.round(unifiedStats.overallWinRate)}%` : '--'}
              sub="Skill A win rate"
              color={unifiedStats.overallWinRate != null && unifiedStats.overallWinRate >= 50 ? 'var(--eval-winner, #22c55e)' : 'var(--error)'}
            />
            <ComparisonStatCard
              icon={<TrendingUp size={14} strokeWidth={1.5} />}
              label="Avg Quality Delta"
              value={unifiedStats.avgQualityDelta != null ? `${unifiedStats.avgQualityDelta > 0 ? '+' : ''}${unifiedStats.avgQualityDelta.toFixed(1)}` : '--'}
              sub="A vs B quality"
              color={unifiedStats.avgQualityDelta != null && unifiedStats.avgQualityDelta > 0 ? 'var(--eval-winner, #22c55e)' : 'var(--error)'}
            />
            <ComparisonStatCard
              icon={<Hash size={14} strokeWidth={1.5} />}
              label="Skills Tested"
              value={String(unifiedStats.skillsTestedCount)}
              sub="Unique skills"
            />
          </div>
        </div>
      )}

      {/* Skill Leaderboard */}
      {unifiedStats && unifiedStats.topSkills && unifiedStats.topSkills.length > 0 && (
        <div style={styles.section}>
          <h3 style={styles.sectionTitle}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Trophy size={14} style={{ color: 'var(--warning)' }} />
              Skill Leaderboard
            </span>
          </h3>
          <SkillLeaderboard skills={unifiedStats.topSkills} />
        </div>
      )}

      {/* Token Savings Chart */}
      {unifiedStats && unifiedStats.totalTokensUsed > 0 && stats && stats.totalTokensUsed > 0 && (
        <div style={styles.section}>
          <h3 style={styles.sectionTitle}>Token Usage Breakdown</h3>
          <div style={styles.chartContainer}>
            <TokenSavingsChart
              workflowTokens={stats.totalTokensUsed}
              comparisonTokens={unifiedStats.totalTokensUsed - stats.totalTokensUsed}
            />
          </div>
        </div>
      )}
    </motion.div>
  );
};

// -- Sub-components --

interface SummaryCardProps {
  icon: React.ReactNode;
  label: string;
  value: string;
  color: string;
}

const SummaryCard: React.FC<SummaryCardProps> = ({ icon, label, value, color }) => (
  <motion.div
    style={styles.card}
    variants={{
      hidden: { opacity: 0, y: 10 },
      visible: { opacity: 1, y: 0 },
    }}
  >
    <div style={styles.cardHeader}>
      <span style={{ color: 'var(--text-muted)' }}>{icon}</span>
      <span style={styles.cardLabel}>{label}</span>
    </div>
    <div style={{ ...styles.cardValue, color }}>{value}</div>
  </motion.div>
);

interface DimensionBarChartProps {
  dimensions: Record<string, number>;
}

const BAR_HEIGHT = 24;
const ROW_GAP = 8;
const LABEL_WIDTH = 150;
const VALUE_WIDTH = 44;
const CHART_PADDING = 12;

const DimensionBarChart: React.FC<DimensionBarChartProps> = ({ dimensions }) => {
  const entries = DIMENSION_ORDER
    .filter((key) => key in dimensions)
    .map((key) => ({ key, label: DIMENSION_LABELS[key] ?? key, score: dimensions[key] }));

  const svgHeight = CHART_PADDING * 2 + entries.length * (BAR_HEIGHT + ROW_GAP) - ROW_GAP;

  return (
    <svg width="100%" height={svgHeight} style={{ display: 'block' }}>
      {entries.map((entry, i) => {
        const y = CHART_PADDING + i * (BAR_HEIGHT + ROW_GAP);
        const pct = Math.min(entry.score / 10, 1) * 100;
        const fill = barColor(entry.score);

        return (
          <g key={entry.key}>
            {/* Label */}
            <text
              x={LABEL_WIDTH - 8}
              y={y + BAR_HEIGHT / 2}
              dominantBaseline="central"
              textAnchor="end"
              style={{
                fontSize: 11,
                fontWeight: 500,
                fill: 'var(--text-secondary)',
                fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
              }}
            >
              {entry.label}
            </text>

            {/* Track */}
            <rect
              x={LABEL_WIDTH}
              y={y}
              width={`calc(100% - ${LABEL_WIDTH + VALUE_WIDTH}px)`}
              height={BAR_HEIGHT}
              rx={4}
              fill="var(--bg-l3)"
            />

            {/* Bar fill */}
            <svg
              x={LABEL_WIDTH}
              y={y}
              width={`calc(100% - ${LABEL_WIDTH + VALUE_WIDTH}px)`}
              height={BAR_HEIGHT}
              viewBox="0 0 100 1"
              preserveAspectRatio="none"
            >
              <rect
                x={0}
                y={0}
                width={Math.max(pct, 1)}
                height={1}
                fill={fill}
                opacity={0.85}
              />
            </svg>

            {/* Score value */}
            <text
              x="100%"
              dx={-4}
              y={y + BAR_HEIGHT / 2}
              dominantBaseline="central"
              textAnchor="end"
              style={{
                fontSize: 11,
                fontWeight: 600,
                fill,
                fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
              }}
            >
              {entry.score.toFixed(1)}
            </text>
          </g>
        );
      })}
    </svg>
  );
};

interface SkillPerformanceTableProps {
  skills: Array<{ skillName: string; avgScore: number; workflowCount: number }>;
}

const SkillPerformanceTable: React.FC<SkillPerformanceTableProps> = ({ skills }) => {
  const sorted = [...skills].sort((a, b) => b.avgScore - a.avgScore);
  const bestScore = sorted.length > 0 ? sorted[0].avgScore : 0;

  return (
    <div style={styles.tableContainer}>
      <div style={styles.tableHeader}>
        <span style={{ ...styles.tableCell, flex: 2 }}>Skill Name</span>
        <span style={{ ...styles.tableCell, flex: 1, textAlign: 'center' }}>Workflows</span>
        <span style={{ ...styles.tableCell, flex: 1, textAlign: 'center' }}>Avg Score</span>
        <span style={{ ...styles.tableCell, flex: 1, textAlign: 'center' }}>Best Score</span>
      </div>
      {sorted.map((skill, i) => (
        <div key={skill.skillName} style={styles.tableRow}>
          <span style={{ ...styles.tableCellBody, flex: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
            {i === 0 && skill.avgScore === bestScore && (
              <Star size={12} strokeWidth={1.5} style={{ color: 'var(--warning)', flexShrink: 0 }} />
            )}
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {skill.skillName}
            </span>
          </span>
          <span style={{ ...styles.tableCellBody, flex: 1, textAlign: 'center' }}>
            {skill.workflowCount}
          </span>
          <span style={{
            ...styles.tableCellBody,
            flex: 1,
            textAlign: 'center',
            color: scoreColor(skill.avgScore),
            fontWeight: 600,
          }}>
            {skill.avgScore.toFixed(1)}
          </span>
          <span style={{
            ...styles.tableCellBody,
            flex: 1,
            textAlign: 'center',
            color: scoreColor(skill.avgScore),
          }}>
            {skill.avgScore.toFixed(1)}
          </span>
        </div>
      ))}
    </div>
  );
};

/* ---------- Comparison Stat Card ---------- */
const ComparisonStatCard: React.FC<{
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  color?: string;
}> = ({ icon, label, value, sub, color = 'var(--text-primary)' }) => (
  <div style={styles.comparisonCard}>
    <div style={styles.cardHeader}>
      <span style={{ color: 'var(--text-muted)' }}>{icon}</span>
      <span style={styles.cardLabel}>{label}</span>
    </div>
    <div style={{ ...styles.cardValue, color, fontSize: 20 }}>{value}</div>
    {sub && <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: -4 }}>{sub}</div>}
  </div>
);

/* ---------- Skill Leaderboard ---------- */
const SkillLeaderboard: React.FC<{ skills: Array<{ name: string; winRate: number; count: number }> }> = ({ skills }) => {
  const sorted = [...skills].sort((a, b) => b.winRate - a.winRate);

  return (
    <div style={styles.tableContainer}>
      <div style={styles.tableHeader}>
        <span style={{ ...styles.tableCell, width: 32, textAlign: 'center' }}>#</span>
        <span style={{ ...styles.tableCell, flex: 2 }}>Skill</span>
        <span style={{ ...styles.tableCell, flex: 1, textAlign: 'center' }}>Comparisons</span>
        <span style={{ ...styles.tableCell, flex: 1, textAlign: 'center' }}>Win Rate</span>
        <span style={{ ...styles.tableCell, flex: 2 }}>Bar</span>
      </div>
      {sorted.map((skill, i) => {
        const pct = Math.round(skill.winRate * 100);
        const fill = pct >= 60 ? 'var(--eval-winner, #22c55e)' : pct >= 40 ? 'var(--warning)' : 'var(--error)';
        return (
          <div key={skill.name} style={styles.tableRow}>
            <span style={{ ...styles.tableCellBody, width: 32, textAlign: 'center', color: i < 3 ? 'var(--warning)' : 'var(--text-muted)' }}>
              {i === 0 ? <Trophy size={12} style={{ color: 'var(--warning)' }} /> : i + 1}
            </span>
            <span style={{ ...styles.tableCellBody, flex: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {skill.name}
            </span>
            <span style={{ ...styles.tableCellBody, flex: 1, textAlign: 'center' }}>
              {skill.count}
            </span>
            <span style={{ ...styles.tableCellBody, flex: 1, textAlign: 'center', fontWeight: 600, color: fill }}>
              {pct}%
            </span>
            <span style={{ flex: 2, display: 'flex', alignItems: 'center', gap: 6 }}>
              <div style={{ flex: 1, height: 6, background: 'var(--bg-l3)', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: '100%', background: fill, borderRadius: 3, transition: 'width 300ms ease-out' }} />
              </div>
            </span>
          </div>
        );
      })}
    </div>
  );
};

/* ---------- Token Savings Chart ---------- */
const TokenSavingsChart: React.FC<{ workflowTokens: number; comparisonTokens: number }> = ({ workflowTokens, comparisonTokens }) => {
  const total = workflowTokens + Math.max(comparisonTokens, 0);
  const wPct = total > 0 ? (workflowTokens / total) * 100 : 50;
  const cPct = total > 0 ? (Math.max(comparisonTokens, 0) / total) * 100 : 50;

  const BAR_H = 28;
  const GAP = 10;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)' }}>
        <span>Total: {formatTokens(total)} tokens</span>
      </div>
      <svg width="100%" height={BAR_H * 2 + GAP + 24} style={{ display: 'block' }}>
        {/* Workflows bar */}
        <text x={0} y={12} style={{ fontSize: 10, fontWeight: 600, fill: 'var(--text-muted)', textTransform: 'uppercase' }}>
          Workflows ({formatTokens(workflowTokens)})
        </text>
        <rect x={0} y={18} width="100%" height={BAR_H} rx={4} fill="var(--bg-l3)" />
        <rect x={0} y={18} width={`${wPct}%`} height={BAR_H} rx={4} fill="var(--accent)" opacity={0.8} />

        {/* Comparisons bar */}
        <text x={0} y={18 + BAR_H + GAP + 12} style={{ fontSize: 10, fontWeight: 600, fill: 'var(--text-muted)', textTransform: 'uppercase' }}>
          Comparisons ({formatTokens(Math.max(comparisonTokens, 0))})
        </text>
        <rect x={0} y={18 + BAR_H + GAP + 16} width="100%" height={BAR_H} rx={4} fill="var(--bg-l3)" />
        <rect x={0} y={18 + BAR_H + GAP + 16} width={`${cPct}%`} height={BAR_H} rx={4} fill="var(--warning)" opacity={0.8} />
      </svg>
    </div>
  );
};

const StatusBadge: React.FC<{ status: string }> = ({ status }) => {
  const colorMap: Record<string, string> = {
    completed: 'var(--eval-winner, #22c55e)',
    running: 'var(--accent)',
    failed: 'var(--error)',
    cancelled: 'var(--text-muted)',
    pending: 'var(--warning)',
    paused: 'var(--warning)',
  };
  const color = colorMap[status] ?? 'var(--text-muted)';

  return (
    <span style={{
      fontSize: 10,
      fontWeight: 600,
      color,
      padding: '2px 8px',
      background: 'var(--bg-l2)',
      borderRadius: 10,
      textTransform: 'uppercase',
      letterSpacing: '0.5px',
    }}>
      {status}
    </span>
  );
};

// -- Styles --

const styles: Record<string, React.CSSProperties> = {
  wrapper: {
    display: 'flex',
    flexDirection: 'column',
    gap: 20,
  },
  cardsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))',
    gap: 10,
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 16,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
  },
  cardHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  cardLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  cardValue: {
    fontSize: 22,
    fontWeight: 700,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
    margin: 0,
  },
  chartContainer: {
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    padding: 16,
  },
  empty: {
    padding: 24,
    textAlign: 'center',
    fontSize: 13,
    color: 'var(--text-muted)',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
  },
  tableContainer: {
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    overflow: 'hidden',
  },
  tableHeader: {
    display: 'flex',
    padding: '8px 12px',
    borderBottom: '1px solid var(--border)',
  },
  tableCell: {
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  tableRow: {
    display: 'flex',
    padding: '10px 12px',
    borderBottom: '1px solid var(--border)',
  },
  tableCellBody: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
  },
  recentList: {
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    overflow: 'hidden',
  },
  recentRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 12px',
    borderBottom: '1px solid var(--border)',
    cursor: 'pointer',
    transition: 'background 0.15s ease',
  },
  recentName: {
    flex: 1,
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--text-primary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  recentScore: {
    fontSize: 12,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    minWidth: 32,
    textAlign: 'right',
  },
  recentDate: {
    fontSize: 11,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    minWidth: 80,
    textAlign: 'right',
  },
  comparisonCards: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
    gap: 10,
  },
  comparisonCard: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 14,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
  },
  exportBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 4,
    padding: '4px 10px',
    fontSize: 10,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: 'var(--text-muted)',
    background: 'var(--bg-l2)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    cursor: 'pointer',
  },
};

export default WorkflowAnalytics;
