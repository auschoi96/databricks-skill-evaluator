import React, { useState, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { ChevronDown, Copy, AlertCircle } from 'lucide-react';

interface ToolEvent {
  eventType?: string;
  timestamp: number;
  toolName?: string | null;
  toolInput?: string | null;
  toolResult?: string | null;
}

interface ToolCallEvidenceProps {
  events: ToolEvent[];
  label: string;
  labelColor: string;
}

interface ToolCallEntry {
  toolName: string;
  startTimestamp: number;
  durationMs: number;
  input: string;
  result: string;
  isError: boolean;
}

function parseToolCalls(events: ToolEvent[]): ToolCallEntry[] {
  const hasEventType = events.some((e) => e.eventType);

  if (!hasEventType) {
    // Workflow format: each event is a complete tool call
    return events
      .filter((e) => e.toolName)
      .map((e, i, arr) => {
        const next = arr[i + 1];
        const durationMs = next ? next.timestamp - e.timestamp : 1000;
        const resultText = e.toolResult ?? '';
        const isError = resultText.toLowerCase().includes('error') ||
          resultText.toLowerCase().includes('exception') ||
          resultText.toLowerCase().includes('failed');
        return {
          toolName: e.toolName ?? 'unknown',
          startTimestamp: e.timestamp,
          durationMs: Math.max(durationMs, 0),
          input: e.toolInput ?? '',
          result: resultText,
          isError,
        };
      });
  }

  // Legacy eval format: start/end/result event triples
  const entries: ToolCallEntry[] = [];
  const starts = events.filter((e) => e.eventType === 'tool_use_start');
  const ends = events.filter((e) => e.eventType === 'tool_use_end');
  const results = events.filter((e) => e.eventType === 'tool_result');

  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const end = ends[i];
    const result = results[i];

    const durationMs = end ? end.timestamp - start.timestamp : 0;
    const resultText = result?.toolResult ?? end?.toolResult ?? '';
    const isError = resultText.toLowerCase().includes('error') ||
      resultText.toLowerCase().includes('exception') ||
      resultText.toLowerCase().includes('failed');

    entries.push({
      toolName: start.toolName ?? 'unknown',
      startTimestamp: start.timestamp,
      durationMs: Math.max(durationMs, 0),
      input: start.toolInput ?? '',
      result: resultText,
      isError,
    });
  }
  return entries;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const s = ms / 1000;
  return s >= 60 ? `${Math.floor(s / 60)}m ${Math.round(s % 60)}s` : `${s.toFixed(1)}s`;
}

function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return text.slice(0, max) + '...';
}

function copyToClipboard(text: string) {
  navigator.clipboard.writeText(text).catch(console.error);
}

const MONO_FONT = '"Geist Mono", "SF Mono", "Fira Code", monospace';

const ToolCallEvidence: React.FC<ToolCallEvidenceProps> = ({ events, label, labelColor }) => {
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);
  const [filter, setFilter] = useState<string>('all');

  const entries = useMemo(() => parseToolCalls(events), [events]);

  const uniqueTools = useMemo(() => {
    const names = new Set<string>();
    for (const e of entries) names.add(e.toolName);
    return Array.from(names);
  }, [entries]);

  const filtered = useMemo(() => {
    if (filter === 'all') return entries;
    if (filter === 'errors') return entries.filter((e) => e.isError);
    return entries.filter((e) => e.toolName === filter);
  }, [entries, filter]);

  const errorCount = useMemo(() => entries.filter((e) => e.isError).length, [entries]);

  const handleToggle = useCallback((idx: number) => {
    setExpandedIdx((prev) => (prev === idx ? null : idx));
  }, []);

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <span style={{ fontSize: 12, fontWeight: 700, color: labelColor }}>
          {label}
        </span>
        <span style={styles.countBadge}>
          {entries.length} tool call{entries.length !== 1 ? 's' : ''}
        </span>
      </div>

      {entries.length > 0 && (
        <div style={styles.filterRow}>
          <FilterPill label="All" active={filter === 'all'} onClick={() => setFilter('all')} />
          {errorCount > 0 && (
            <FilterPill label={`Errors (${errorCount})`} active={filter === 'errors'} onClick={() => setFilter('errors')} isError />
          )}
          {uniqueTools.map((name) => (
            <FilterPill key={name} label={name} active={filter === name} onClick={() => setFilter(name)} />
          ))}
        </div>
      )}

      <div style={styles.list}>
        {filtered.length === 0 && <div style={styles.empty}>No tool calls</div>}
        {filtered.map((entry, idx) => {
          const isExpanded = expandedIdx === idx;
          return (
            <div key={idx}>
              <div
                style={{ ...styles.row, ...(entry.isError ? styles.errorRow : {}) }}
                onClick={() => handleToggle(idx)}
              >
                <div style={styles.rowLeft}>
                  <div style={{ ...styles.statusDot, background: entry.isError ? 'var(--error)' : 'var(--success, #22c55e)' }} />
                  <span style={styles.toolNameBadge}>{entry.toolName}</span>
                  {entry.isError && (
                    <span style={styles.errorBadge}><AlertCircle size={10} /> Error</span>
                  )}
                </div>
                <span style={styles.inputPreview}>{truncate(entry.input, 40)}</span>
                <div style={styles.rowRight}>
                  <span style={styles.durationBadge}>{formatDuration(entry.durationMs)}</span>
                  <motion.div
                    animate={{ rotate: isExpanded ? 180 : 0 }}
                    transition={{ duration: 0.15 }}
                    style={{ display: 'flex', alignItems: 'center' }}
                  >
                    <ChevronDown size={14} color="var(--text-muted)" />
                  </motion.div>
                </div>
              </div>

              <AnimatePresence>
                {isExpanded && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    style={{ overflow: 'hidden' }}
                  >
                    <div style={styles.expanded}>
                      <div style={styles.expandedSection}>
                        <div style={styles.expandedLabel}>
                          Input
                          <button style={styles.copyButton} onClick={(e) => { e.stopPropagation(); copyToClipboard(entry.input); }}>
                            <Copy size={10} /> Copy Input
                          </button>
                        </div>
                        <pre style={styles.codeBlock}>{entry.input || '(empty)'}</pre>
                      </div>
                      <div style={styles.expandedSection}>
                        <div style={styles.expandedLabel}>
                          Result
                          <button style={styles.copyButton} onClick={(e) => { e.stopPropagation(); copyToClipboard(entry.result); }}>
                            <Copy size={10} /> Copy Result
                          </button>
                        </div>
                        <pre style={{ ...styles.codeBlock, ...(entry.isError ? styles.errorCodeBlock : {}) }}>
                          {entry.result || '(empty)'}
                        </pre>
                      </div>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const FilterPill: React.FC<{
  label: string; active: boolean; onClick: () => void; isError?: boolean;
}> = ({ label, active, onClick, isError }) => (
  <button
    style={{
      ...styles.pill,
      ...(active ? {
        background: isError ? 'color-mix(in srgb, var(--error) 15%, transparent)' : 'var(--accent)',
        color: isError ? 'var(--error)' : '#fff',
        borderColor: isError ? 'color-mix(in srgb, var(--error) 30%, transparent)' : 'var(--accent)',
      } : {}),
    }}
    onClick={onClick}
  >
    {label}
  </button>
);

const styles: Record<string, React.CSSProperties> = {
  container: { background: 'var(--bg-l1)', border: '1px solid var(--border)', borderRadius: 6, display: 'flex', flexDirection: 'column', overflow: 'hidden' },
  header: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderBottom: '1px solid var(--border)' },
  countBadge: { fontSize: 11, color: 'var(--text-muted)', fontFamily: MONO_FONT },
  filterRow: { display: 'flex', flexWrap: 'wrap', gap: 4, padding: '6px 12px', borderBottom: '1px solid var(--border)' },
  pill: { fontSize: 11, fontWeight: 500, padding: '2px 8px', borderRadius: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' },
  list: { maxHeight: 420, overflow: 'auto' },
  empty: { padding: '16px 12px', fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' },
  row: { display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderBottom: '1px solid var(--border)', cursor: 'pointer', transition: 'background 0.1s' },
  errorRow: { borderLeft: '2px solid var(--error)', background: 'color-mix(in srgb, var(--error) 3%, transparent)' },
  rowLeft: { display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 },
  statusDot: { width: 6, height: 6, borderRadius: '50%', flexShrink: 0 },
  toolNameBadge: { fontSize: 11, fontWeight: 500, fontFamily: MONO_FONT, padding: '1px 6px', borderRadius: 3, background: 'var(--bg-l3)', color: 'var(--text-secondary)', whiteSpace: 'nowrap' },
  errorBadge: { display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10, fontWeight: 600, color: 'var(--error)', flexShrink: 0 },
  inputPreview: { flex: 1, fontSize: 11, fontFamily: MONO_FONT, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
  rowRight: { display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 },
  durationBadge: { fontSize: 11, fontWeight: 500, fontFamily: MONO_FONT, padding: '1px 6px', borderRadius: 3, background: 'var(--bg-l2)', color: 'var(--text-secondary)' },
  expanded: { padding: '8px 12px 12px 24px', background: 'var(--bg-l0)', borderBottom: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 },
  expandedSection: { display: 'flex', flexDirection: 'column', gap: 4 },
  expandedLabel: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase' as const, letterSpacing: '0.5px' },
  copyButton: { display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10, fontWeight: 500, color: 'var(--text-muted)', background: 'transparent', border: '1px solid var(--border)', borderRadius: 3, padding: '1px 6px', cursor: 'pointer', fontFamily: 'inherit' },
  codeBlock: { margin: 0, padding: '8px 10px', fontSize: 11, fontFamily: MONO_FONT, color: 'var(--text-secondary)', background: 'var(--bg-l1)', border: '1px solid var(--border)', borderRadius: 4, maxHeight: 200, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  errorCodeBlock: { borderLeft: '3px solid var(--error)', background: 'color-mix(in srgb, var(--error) 5%, var(--bg-l1))' },
};

export default ToolCallEvidence;
