import React from 'react';
import { motion } from 'framer-motion';
import { Trophy } from 'lucide-react';

type ComparisonWinner = 'a' | 'b' | 'tie';

interface WinnerBadgeProps {
  winner: ComparisonWinner | null;
  size?: 'sm' | 'md';
  labels?: { a: string; b: string };
}

const DEFAULT_LABELS: Record<ComparisonWinner, string> = {
  a: 'Skill A Wins',
  b: 'Skill B Wins',
  tie: 'Draw',
};

const COLORS: Record<ComparisonWinner, string> = {
  a: 'var(--eval-winner, #22c55e)',
  b: 'var(--accent)',
  tie: 'var(--eval-tie, #f59e0b)',
};

const WinnerBadge: React.FC<WinnerBadgeProps> = ({ winner, size = 'md', labels }) => {
  if (!winner) return null;

  const color = COLORS[winner];
  const label = labels
    ? (winner === 'tie' ? 'Draw' : winner === 'a' ? `${labels.a} Wins` : `${labels.b} Wins`)
    : DEFAULT_LABELS[winner];
  const isSm = size === 'sm';

  return (
    <motion.span
      initial={{ scale: 0 }}
      animate={{ scale: 1 }}
      transition={{ type: 'spring', stiffness: 500, damping: 25 }}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: isSm ? 3 : 5,
        fontSize: isSm ? 10 : 11,
        fontWeight: 600,
        color,
        background: `color-mix(in srgb, ${color} 12%, transparent)`,
        padding: isSm ? '1px 6px' : '2px 8px',
        borderRadius: 12,
        whiteSpace: 'nowrap',
      }}
    >
      <Trophy size={isSm ? 10 : 12} strokeWidth={2} />
      {label}
    </motion.span>
  );
};

export default WinnerBadge;
