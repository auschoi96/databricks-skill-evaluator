import React from 'react';
import ToolCallEvidence from './ToolCallEvidence';

interface ToolEvent {
  eventType: string;
  timestamp: number;
  toolName?: string | null;
  toolInput?: string | null;
  toolResult?: string | null;
}

interface ToolCallEvidencePanelProps {
  eventsA: ToolEvent[];
  eventsB: ToolEvent[];
  labels: { sideA: string; sideB: string };
  labelColors?: { sideA: string; sideB: string };
}

const ToolCallEvidencePanel: React.FC<ToolCallEvidencePanelProps> = ({
  eventsA,
  eventsB,
  labels,
  labelColors,
}) => {
  const colorA = labelColors?.sideA ?? 'var(--eval-winner, #22c55e)';
  const colorB = labelColors?.sideB ?? 'var(--accent)';

  if (eventsA.length === 0 && eventsB.length === 0) return null;

  return (
    <div style={styles.grid}>
      {eventsA.length > 0 ? (
        <ToolCallEvidence events={eventsA} label={labels.sideA} labelColor={colorA} />
      ) : (
        <div style={styles.placeholder}>No tool events</div>
      )}
      <div style={styles.divider} />
      {eventsB.length > 0 ? (
        <ToolCallEvidence events={eventsB} label={labels.sideB} labelColor={colorB} />
      ) : (
        <div style={styles.placeholder}>No tool events</div>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  grid: {
    display: 'grid', gridTemplateColumns: '1fr 1px 1fr', gap: 0,
    background: 'var(--border)', border: '1px solid var(--border)', borderRadius: 6, overflow: 'hidden',
  },
  divider: { background: 'var(--border)' },
  placeholder: {
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    padding: 24, fontSize: 12, color: 'var(--text-muted)', background: 'var(--bg-l1)',
  },
};

export default ToolCallEvidencePanel;
