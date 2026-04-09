import React, { useEffect, useCallback, useState } from 'react';
import { Zap, RefreshCw } from 'lucide-react';
import SkillCard from './SkillCard';
import type { SkillScanResult } from '@shared/types';

const SkillsPanel: React.FC = () => {
  const [skillScanResult, setSkillScanResult] = useState<SkillScanResult | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'skill' | 'agent'>('all');
  const [levelFilter, setLevelFilter] = useState<'all' | 'project' | 'user'>('all');

  const doScan = useCallback(async () => {
    const api = window.skillsAPI;
    if (!api) return;
    try {
      const result = await api.scan();
      setSkillScanResult(result);
    } catch (err) {
      console.error('[SkillsPanel] scan failed:', err);
    }
  }, []);

  useEffect(() => {
    doScan();
  }, [doScan]);

  const items = skillScanResult?.items ?? [];

  const filtered = items.filter((item) => {
    if (typeFilter !== 'all' && item.type !== typeFilter) return false;
    if (levelFilter !== 'all' && item.level !== levelFilter) return false;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      return (
        (item.name ?? '').toLowerCase().includes(q) ||
        (item.description ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totalCount = items.length;

  return (
    <div style={styles.panel}>
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <Zap size={16} strokeWidth={1.5} color="var(--text-secondary)" />
          <span style={styles.headerTitle}>Skills & Subagents</span>
          <span style={styles.count}>{filtered.length}{filtered.length !== totalCount ? ` / ${totalCount}` : ''}</span>
        </div>
        <button style={styles.refreshBtn} onClick={doScan} title="Re-scan filesystem">
          <RefreshCw size={14} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Search */}
      <div style={styles.toolbar}>
        <input
          style={styles.search}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search skills & subagents..."
        />
      </div>

      {/* Filter pills */}
      <div style={styles.filters}>
        <div style={styles.filterGroup}>
          {(['all', 'skill', 'agent'] as const).map((f) => (
            <button
              key={f}
              style={{
                ...styles.pill,
                ...(typeFilter === f ? styles.pillActive : {}),
              }}
              onClick={() => setTypeFilter(f)}
            >
              {f === 'all' ? 'All' : f === 'skill' ? 'Skills' : 'Subagents'}
            </button>
          ))}
        </div>
        <div style={styles.filterGroup}>
          {(['all', 'project', 'user'] as const).map((f) => (
            <button
              key={f}
              style={{
                ...styles.pill,
                ...(levelFilter === f ? styles.pillActive : {}),
              }}
              onClick={() => setLevelFilter(f)}
            >
              {f === 'all' ? 'All Levels' : f === 'project' ? 'Project' : 'User'}
            </button>
          ))}
        </div>
        {skillScanResult && (
          <div style={styles.stats}>
            <span>{skillScanResult.projectSkillCount} project</span>
            <span>{skillScanResult.userSkillCount} user</span>
            <span>{skillScanResult.agentCount} subagents</span>
          </div>
        )}
      </div>

      {/* List */}
      <div style={styles.list}>
        {filtered.length === 0 && (
          <div style={styles.empty}>
            No {typeFilter === 'skill' ? 'skills' : typeFilter === 'agent' ? 'subagents' : 'items'} {searchQuery ? 'matching your search' : 'found'}
          </div>
        )}
        {filtered.map((item) => (
          <SkillCard key={item.id} item={item} />
        ))}
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  panel: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 16px',
    borderBottom: '1px solid var(--border)',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  count: {
    fontSize: 12,
    color: 'var(--text-muted)',
    padding: '2px 8px',
    background: 'var(--bg-l2)',
    borderRadius: 10,
  },
  refreshBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    padding: '5px 10px',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--text-secondary)',
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 5,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  toolbar: {
    padding: '8px 16px',
    borderBottom: '1px solid var(--border)',
  },
  search: {
    width: '100%',
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
  },
  filters: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    padding: '8px 16px',
    borderBottom: '1px solid var(--border)',
    flexWrap: 'wrap',
  },
  filterGroup: {
    display: 'flex',
    gap: 4,
  },
  pill: {
    fontSize: 11,
    fontWeight: 500,
    padding: '3px 10px',
    borderRadius: 10,
    border: '1px solid var(--border)',
    background: 'transparent',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 100ms ease-out',
  },
  pillActive: {
    background: 'var(--accent)',
    color: '#fff',
    borderColor: 'var(--accent)',
  },
  stats: {
    display: 'flex',
    gap: 8,
    fontSize: 11,
    color: 'var(--text-muted)',
    marginLeft: 'auto',
  },
  list: {
    flex: 1,
    overflowY: 'auto',
    padding: '8px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  empty: {
    padding: 24,
    textAlign: 'center',
    fontSize: 13,
    color: 'var(--text-muted)',
  },
};

export default SkillsPanel;
