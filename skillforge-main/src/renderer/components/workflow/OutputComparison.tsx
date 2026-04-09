import React from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import WinnerBadge from './WinnerBadge';

interface OutputComparisonProps {
  outputA: string;
  outputB: string;
  winner: 'a' | 'b' | 'tie' | null;
  labels?: { sideA: string; sideB: string };
}

const OutputComparison: React.FC<OutputComparisonProps> = ({ outputA, outputB, winner, labels }) => {
  const sideALabel = labels?.sideA ?? 'Skill A';
  const sideBLabel = labels?.sideB ?? 'Skill B';

  return (
    <div style={styles.container}>
      <div style={styles.pane}>
        <div style={styles.paneHeader}>
          <span style={styles.paneTitle}>{sideALabel}</span>
          {winner === 'a' && <WinnerBadge winner="a" size="sm" labels={{ a: sideALabel, b: sideBLabel }} />}
        </div>
        <div style={styles.paneContent}>
          <div className="bg-agent-card__markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {outputA || 'No output'}
            </ReactMarkdown>
          </div>
        </div>
      </div>
      <div style={styles.pane}>
        <div style={styles.paneHeader}>
          <span style={styles.paneTitle}>{sideBLabel}</span>
          {winner === 'b' && <WinnerBadge winner="b" size="sm" labels={{ a: sideALabel, b: sideBLabel }} />}
        </div>
        <div style={styles.paneContent}>
          <div className="bg-agent-card__markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {outputB || 'No output'}
            </ReactMarkdown>
          </div>
        </div>
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1,
    background: 'var(--border)', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden',
  },
  pane: { display: 'flex', flexDirection: 'column', background: 'var(--bg-l0)' },
  paneHeader: {
    display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
    borderBottom: '1px solid var(--border)', background: 'var(--bg-l1)',
  },
  paneTitle: { fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' },
  paneContent: { padding: 12, overflow: 'auto', maxHeight: 400, fontSize: 13, lineHeight: 1.6 },
};

export default OutputComparison;
