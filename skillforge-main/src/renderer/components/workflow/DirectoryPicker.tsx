import React, { useCallback } from 'react';
import { FolderOpen } from 'lucide-react';

interface DirectoryPickerProps {
  value: string;
  onChange: (path: string) => void;
  label?: string;
  placeholder?: string;
}

const DirectoryPicker: React.FC<DirectoryPickerProps> = ({
  value,
  onChange,
  label = 'Project Directory',
  placeholder = '/path/to/project',
}) => {
  const handleBrowse = useCallback(async () => {
    const api = (window as any).configAPI;
    if (!api?.openDirectoryDialog) return;
    const selected = await api.openDirectoryDialog({
      defaultPath: value || undefined,
      title: 'Select Project Directory',
      createDirectory: true,
    });
    if (selected) onChange(selected);
  }, [value, onChange]);

  return (
    <div style={styles.field}>
      {label && <label style={styles.label}>{label}</label>}
      <div style={styles.row}>
        <input
          style={styles.input}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
        />
        <button
          style={styles.browseBtn}
          onClick={handleBrowse}
          type="button"
          title="Browse..."
        >
          <FolderOpen size={14} />
        </button>
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
  },
  row: {
    display: 'flex',
    gap: 4,
  },
  input: {
    flex: 1,
    fontSize: 13,
    fontFamily: "'Geist Mono', 'SF Mono', 'Fira Code', monospace",
    color: 'var(--text-primary)',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
  },
  browseBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '0 12px',
    background: 'var(--bg-l2)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 100ms ease-out',
    flexShrink: 0,
  },
};

export default DirectoryPicker;
