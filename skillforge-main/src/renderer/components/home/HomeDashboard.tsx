import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  GitBranch,
  Hash,
  Zap,
  TrendingUp,
  Star,
  Trophy,
  ArrowRight,
} from 'lucide-react';
import { useStore } from '../../store';
import type { UnifiedStats, WorkflowComparison } from '@shared/types';

const HomeDashboard: React.FC = () => {
  const setActiveView = useStore((s) => s.setActiveView);
  const [stats, setStats] = useState<UnifiedStats | null>(null);
  const [recentComparisons, setRecentComparisons] = useState<WorkflowComparison[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) {
      setLoaded(true);
      return;
    }

    Promise.allSettled([
      api.getUnifiedStats?.().then((s: UnifiedStats) => setStats(s)),
      api.listComparisons?.().then((c: WorkflowComparison[]) => setRecentComparisons(c.slice(0, 5))),
    ]).finally(() => setLoaded(true));
  }, []);

  const hasData = stats && (stats.totalWorkflows > 0 || stats.totalComparisons > 0);

  const handleQuickEval = () => {
    useStore.getState().setShowQuickEvalModal(true);
    setActiveView('workflows');
  };

  return (
    <motion.div
      style={styles.wrapper}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.25 }}
    >
      {/* Welcome header */}
      <div style={styles.header}>
        <div style={styles.headerTop}>
          <Zap size={28} style={{ color: 'var(--accent)' }} />
          <div>
            <h1 style={styles.title}>SkillForge</h1>
            <p style={styles.subtitle}>Evaluate and improve Claude Code skills</p>
          </div>
        </div>
      </div>

      {loaded && !hasData ? (
        /* Empty state for first launch */
        <div style={styles.emptyState}>
          <GitBranch size={48} strokeWidth={1} style={{ color: 'var(--text-muted)' }} />
          <h2 style={styles.emptyTitle}>Welcome to SkillForge</h2>
          <p style={styles.emptyDesc}>
            Test and compare Claude Code skills with workflow-based evaluations.
            Start a quick eval or build a multi-step workflow to see results here.
          </p>
          <button style={styles.ctaButton} onClick={handleQuickEval}>
            <GitBranch size={16} />
            Start Your First Eval
          </button>
        </div>
      ) : loaded ? (
        <>
          {/* Stats row */}
          {stats && (
            <motion.div
              style={styles.statsRow}
              initial="hidden"
              animate="visible"
              variants={{
                hidden: {},
                visible: { transition: { staggerChildren: 0.08 } },
              }}
            >
              <StatCard icon={<Hash size={14} />} title="Workflows" value={String(stats.totalWorkflows)} />
              <StatCard icon={<Zap size={14} />} title="Comparisons" value={String(stats.totalComparisons)} />
              <StatCard
                icon={<TrendingUp size={14} />}
                title="Win Rate"
                value={stats.overallWinRate != null ? `${stats.overallWinRate.toFixed(0)}%` : '--'}
                valueColor={stats.overallWinRate != null && stats.overallWinRate > 50 ? 'var(--success)' : stats.overallWinRate != null && stats.overallWinRate < 50 ? 'var(--error)' : 'var(--warning)'}
              />
              <StatCard
                icon={<Star size={14} />}
                title="Avg Score"
                value={stats.avgCompositeScore != null ? stats.avgCompositeScore.toFixed(1) : '--'}
                valueColor={stats.avgCompositeScore != null && stats.avgCompositeScore >= 7 ? 'var(--success)' : 'var(--text-muted)'}
              />
            </motion.div>
          )}

          {/* Quick Eval CTA */}
          <div style={styles.ctaRow}>
            <button style={styles.ctaButton} onClick={handleQuickEval}>
              <GitBranch size={16} />
              Quick Eval
            </button>
          </div>

          {/* Recent comparisons */}
          {recentComparisons.length > 0 && (
            <div style={styles.section}>
              <div style={styles.sectionHeader}>
                <span style={styles.sectionTitle}>Recent Comparisons</span>
                <button style={styles.viewAllBtn} onClick={() => setActiveView('workflows')}>
                  View All <ArrowRight size={12} />
                </button>
              </div>
              <div style={styles.recentList}>
                {recentComparisons.map((comp) => (
                  <div
                    key={comp.id}
                    style={styles.recentItem}
                    onClick={() => {
                      useStore.getState().setActiveComparisonId(comp.id);
                      setActiveView('workflows');
                    }}
                  >
                    <span style={styles.recentSkill}>{comp.skillAName} vs {comp.skillBName}</span>
                    {comp.winner && (
                      <span style={{
                        ...styles.recentBadge,
                        color: comp.winner === 'a' ? 'var(--success)' : comp.winner === 'b' ? 'var(--accent)' : 'var(--warning)',
                      }}>
                        <Trophy size={10} />
                        {comp.winner === 'a' ? comp.skillAName : comp.winner === 'b' ? comp.skillBName : 'Tie'}
                      </span>
                    )}
                    <span style={styles.recentTime}>{formatTimeAgo(comp.createdAt)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Top skills preview */}
          {stats && stats.topSkills && stats.topSkills.length > 0 && (
            <div style={styles.section}>
              <div style={styles.sectionHeader}>
                <span style={styles.sectionTitle}>Top Skills</span>
                <button style={styles.viewAllBtn} onClick={() => setActiveView('workflows')}>
                  Full Leaderboard <ArrowRight size={12} />
                </button>
              </div>
              <div style={styles.leaderboardPreview}>
                {stats.topSkills.slice(0, 3).map((skill, i) => (
                  <div key={skill.name} style={styles.leaderboardRow}>
                    <span style={styles.leaderboardRank}>#{i + 1}</span>
                    <Zap size={13} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                    <span style={styles.leaderboardName}>{skill.name}</span>
                    <span style={{
                      ...styles.leaderboardRate,
                      color: skill.winRate > 50 ? 'var(--success)' : skill.winRate < 50 ? 'var(--error)' : 'var(--warning)',
                    }}>
                      {skill.winRate.toFixed(0)}%
                    </span>
                    <span style={styles.leaderboardCount}>{skill.count} comparison{skill.count !== 1 ? 's' : ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : null}
    </motion.div>
  );
};

function formatTimeAgo(timestamp: number): string {
  const delta = Date.now() - timestamp;
  const minutes = Math.floor(delta / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

interface StatCardProps {
  icon: React.ReactNode;
  title: string;
  value: string;
  valueColor?: string;
}

const StatCard: React.FC<StatCardProps> = ({ icon, title, value, valueColor }) => (
  <motion.div
    style={styles.statCard}
    variants={{
      hidden: { opacity: 0, y: 10 },
      visible: { opacity: 1, y: 0 },
    }}
  >
    <div style={styles.statHeader}>
      <span style={{ color: 'var(--text-muted)' }}>{icon}</span>
      <span style={styles.statTitle}>{title}</span>
    </div>
    <div style={{ ...styles.statValue, color: valueColor || 'var(--text-primary)' }}>
      {value}
    </div>
  </motion.div>
);

const styles: Record<string, React.CSSProperties> = {
  wrapper: {
    padding: 28,
    display: 'flex',
    flexDirection: 'column',
    gap: 24,
    maxWidth: 900,
  },
  header: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  headerTop: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  },
  title: {
    fontSize: 26,
    fontWeight: 700,
    color: 'var(--text-primary)',
    margin: 0,
    letterSpacing: '-0.02em',
  },
  subtitle: {
    fontSize: 14,
    color: 'var(--text-secondary)',
    margin: 0,
  },
  statsRow: {
    display: 'flex',
    gap: 10,
  },
  statCard: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 14,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
  },
  statHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  statTitle: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
  },
  statValue: {
    fontSize: 24,
    fontWeight: 700,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
  },
  ctaRow: {
    display: 'flex',
    justifyContent: 'center',
  },
  ctaButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '12px 28px',
    fontSize: 14,
    fontWeight: 600,
    fontFamily: 'inherit',
    color: '#fff',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 8,
    cursor: 'pointer',
    transition: 'background 100ms ease-out',
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  sectionHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  viewAllBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'transparent',
    border: 'none',
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  recentList: {
    display: 'flex',
    flexDirection: 'column',
    border: '1px solid var(--border)',
    borderRadius: 6,
    overflow: 'hidden',
  },
  recentItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '10px 14px',
    borderBottom: '1px solid var(--border)',
    cursor: 'pointer',
    transition: 'background 80ms ease-out',
  },
  recentSkill: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
    flex: 1,
  },
  recentBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    fontSize: 10,
    fontWeight: 600,
    padding: '1px 6px',
    borderRadius: 10,
    background: 'var(--bg-l2)',
  },
  recentTime: {
    fontSize: 11,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    flexShrink: 0,
  },
  leaderboardPreview: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    padding: 8,
  },
  leaderboardRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 10px',
    background: 'var(--bg-l2)',
    borderRadius: 5,
  },
  leaderboardRank: {
    fontSize: 13,
    fontWeight: 700,
    color: 'var(--text-primary)',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    minWidth: 28,
  },
  leaderboardName: {
    flex: 1,
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  leaderboardRate: {
    fontSize: 12,
    fontWeight: 600,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
  },
  leaderboardCount: {
    fontSize: 11,
    color: 'var(--text-muted)',
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
  },
  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 16,
    padding: '60px 20px',
    textAlign: 'center',
  },
  emptyTitle: {
    fontSize: 20,
    fontWeight: 700,
    color: 'var(--text-primary)',
    margin: 0,
  },
  emptyDesc: {
    fontSize: 14,
    color: 'var(--text-secondary)',
    maxWidth: 400,
    lineHeight: 1.5,
    margin: 0,
  },
};

export default HomeDashboard;
