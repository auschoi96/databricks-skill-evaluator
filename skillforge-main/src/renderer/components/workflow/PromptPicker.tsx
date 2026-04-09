import React, { useState, useEffect, useCallback } from 'react';
import { BookOpen, ChevronDown } from 'lucide-react';
import type { Prompt } from '@shared/types';

interface PromptPickerProps {
  onSelect: (body: string) => void;
}

const PromptPicker: React.FC<PromptPickerProps> = ({ onSelect }) => {
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const api = window.promptAPI;
    if (!api) return;
    api.list({}).then((ps: Prompt[]) => setPrompts(ps)).catch(console.error);
  }, []);

  const handleSelect = useCallback((prompt: Prompt) => {
    onSelect(prompt.body);
    setOpen(false);
    // Increment usage
    window.promptAPI?.incrementUsage?.(prompt.id).catch(() => {});
  }, [onSelect]);

  if (prompts.length === 0) return null;

  return (
    <div style={styles.wrapper}>
      <button style={styles.button} onClick={() => setOpen(!open)} type="button">
        <BookOpen size={12} />
        From Catalog
        <ChevronDown size={11} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />
      </button>
      {open && (
        <div style={styles.dropdown}>
          {prompts.map((p) => (
            <button
              key={p.id}
              style={styles.item}
              onClick={() => handleSelect(p)}
              type="button"
            >
              <span style={styles.itemTitle}>{p.title}</span>
              {p.category && <span style={styles.itemCategory}>{p.category}</span>}
              <span style={styles.itemPreview}>{p.body.slice(0, 80)}{p.body.length > 80 ? '...' : ''}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  wrapper: {
    position: 'relative',
  },
  button: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    fontSize: 11,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: 'var(--accent)',
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '4px 10px',
    cursor: 'pointer',
    transition: 'all 100ms ease-out',
  },
  dropdown: {
    position: 'absolute',
    top: '100%',
    left: 0,
    right: 0,
    minWidth: 320,
    maxHeight: 280,
    overflowY: 'auto',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    boxShadow: '0 8px 24px rgba(0,0,0,0.3)',
    zIndex: 100,
    marginTop: 4,
    display: 'flex',
    flexDirection: 'column',
  },
  item: {
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    padding: '8px 12px',
    background: 'transparent',
    border: 'none',
    borderBottom: '1px solid var(--border)',
    cursor: 'pointer',
    textAlign: 'left',
    fontFamily: 'inherit',
    transition: 'background 80ms ease-out',
  },
  itemTitle: {
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  itemCategory: {
    fontSize: 10,
    fontWeight: 500,
    color: 'var(--accent)',
  },
  itemPreview: {
    fontSize: 11,
    color: 'var(--text-muted)',
    lineHeight: 1.3,
  },
};

export default PromptPicker;
