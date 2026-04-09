import React, { useState, useCallback, useEffect } from 'react';
import type { SkillBConfig, SkillBSource, SkillItem, SkillScanResult } from '@shared/types';

const SkillSelector: React.FC<{ selectedSkillId: string | null; onSelect: (skill: SkillItem) => void }> = ({ selectedSkillId, onSelect }) => {
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const api = (window as any).skillsAPI;
    if (!api) { setLoading(false); return; }
    api.scan().then((result: SkillScanResult) => {
      setSkills(result.items.filter((i): i is SkillItem => i.type === 'skill'));
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  if (loading) return <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: 8 }}>Loading skills...</div>;
  if (skills.length === 0) return <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: 8 }}>No skills found</div>;

  return (
    <select
      style={{
        fontSize: 13, fontFamily: 'inherit', color: 'var(--text-primary)',
        background: 'var(--bg-l1)', border: '1px solid var(--border)',
        borderRadius: 4, padding: '8px 10px', outline: 'none', width: '100%',
      }}
      value={selectedSkillId ?? ''}
      onChange={(e) => {
        const skill = skills.find(s => s.id === e.target.value);
        if (skill) onSelect(skill);
      }}
    >
      <option value="">Select a skill...</option>
      {skills.map(s => (
        <option key={s.id} value={s.id}>{s.name} ({s.level})</option>
      ))}
    </select>
  );
};

interface SkillInputProps {
  value: SkillBConfig | null;
  onChange: (config: SkillBConfig) => void;
  label?: string;
}

const SOURCES: { value: SkillBSource; label: string }[] = [
  { value: 'installed', label: 'Installed' },
  { value: 'custom', label: 'Custom' },
  { value: 'github', label: 'GitHub' },
  { value: 'path', label: 'Path' },
];

function sanitizeDirName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9-_]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function basenameFromUrl(url: string): string {
  try {
    const parts = url.replace(/\/+$/, '').split('/');
    return parts[parts.length - 1] || 'github-skill';
  } catch {
    return 'github-skill';
  }
}

function basenameFromPath(p: string): string {
  const parts = p.replace(/[/\\]+$/, '').split(/[/\\]/);
  return parts[parts.length - 1] || 'local-skill';
}

const SkillInput: React.FC<SkillInputProps> = ({ value, onChange }) => {
  const [activeSource, setActiveSource] = useState<SkillBSource>(value?.source ?? 'installed');
  const [customName, setCustomName] = useState(value?.source === 'custom' ? (value.skillName ?? '') : '');
  const [customBody, setCustomBody] = useState(value?.source === 'custom' ? (value.skillBody ?? '') : '');
  const [githubUrl, setGithubUrl] = useState(value?.source === 'github' ? (value.githubUrl ?? '') : '');
  const [localPath, setLocalPath] = useState(value?.source === 'path' ? (value.skillPath ?? '') : '');

  useEffect(() => {
    if (!value) return;
    setActiveSource(value.source);
    if (value.source === 'custom') {
      setCustomName(value.skillName ?? '');
      setCustomBody(value.skillBody ?? '');
    } else if (value.source === 'github') {
      setGithubUrl(value.githubUrl ?? '');
    } else if (value.source === 'path') {
      setLocalPath(value.skillPath ?? '');
    }
  }, [value?.source, value?.skillId, value?.githubUrl, value?.skillPath]);

  const handleSourceChange = useCallback((source: SkillBSource) => {
    setActiveSource(source);
    if (source === 'custom') {
      onChange({ source: 'custom', skillName: customName, skillBody: customBody, skillDirName: sanitizeDirName(customName) });
    } else if (source === 'github') {
      onChange({ source: 'github', githubUrl, skillName: basenameFromUrl(githubUrl), skillDirName: basenameFromUrl(githubUrl) });
    } else if (source === 'path') {
      onChange({ source: 'path', skillPath: localPath, skillName: basenameFromPath(localPath), skillDirName: basenameFromPath(localPath) });
    }
  }, [customName, customBody, githubUrl, localPath, onChange]);

  const handleInstalledSelect = useCallback((skill: SkillItem) => {
    onChange({
      source: 'installed',
      skillId: skill.id,
      skillName: skill.name,
      skillDirName: skill.dirName,
      skillPath: skill.path,
      skillBody: skill.fullBody,
    });
  }, [onChange]);

  const handleCustomNameChange = useCallback((name: string) => {
    setCustomName(name);
    onChange({ source: 'custom', skillName: name, skillBody: customBody, skillDirName: sanitizeDirName(name) });
  }, [customBody, onChange]);

  const handleCustomBodyChange = useCallback((body: string) => {
    setCustomBody(body);
    onChange({ source: 'custom', skillName: customName, skillBody: body, skillDirName: sanitizeDirName(customName) });
  }, [customName, onChange]);

  const handleGithubUrlChange = useCallback((url: string) => {
    setGithubUrl(url);
    onChange({ source: 'github', githubUrl: url, skillName: basenameFromUrl(url), skillDirName: basenameFromUrl(url) });
  }, [onChange]);

  const handleLocalPathChange = useCallback((p: string) => {
    setLocalPath(p);
    onChange({ source: 'path', skillPath: p, skillName: basenameFromPath(p), skillDirName: basenameFromPath(p) });
  }, [onChange]);

  const selectedInstalledId = (value?.source === 'installed' && value.skillId) ? value.skillId : null;

  return (
    <div style={styles.container}>
      <div style={styles.pillRow}>
        <span style={styles.pillLabel}>Source:</span>
        {SOURCES.map((s) => (
          <button
            key={s.value}
            style={{
              ...styles.pill,
              ...(activeSource === s.value ? styles.pillActive : {}),
            }}
            onClick={() => handleSourceChange(s.value)}
          >
            {s.label}
          </button>
        ))}
      </div>

      <div style={styles.content}>
        {activeSource === 'installed' && (
          <SkillSelector
            selectedSkillId={selectedInstalledId}
            onSelect={handleInstalledSelect}
          />
        )}

        {activeSource === 'custom' && (
          <>
            <div style={styles.field}>
              <label style={styles.fieldLabel}>Skill Name</label>
              <input
                style={styles.input}
                type="text"
                value={customName}
                onChange={(e) => handleCustomNameChange(e.target.value)}
                placeholder="My custom skill"
              />
            </div>
            <div style={styles.field}>
              <label style={styles.fieldLabel}>SKILL.md Body</label>
              <textarea
                style={styles.textarea}
                value={customBody}
                onChange={(e) => handleCustomBodyChange(e.target.value)}
                placeholder="Paste the skill body here..."
                rows={6}
              />
            </div>
          </>
        )}

        {activeSource === 'github' && (
          <div style={styles.field}>
            <label style={styles.fieldLabel}>GitHub URL</label>
            <input
              style={styles.input}
              type="text"
              value={githubUrl}
              onChange={(e) => handleGithubUrlChange(e.target.value)}
              placeholder="https://github.com/org/repo/tree/main/path/to/skill"
            />
            <span style={styles.helperText}>URL to a skill directory containing SKILL.md</span>
          </div>
        )}

        {activeSource === 'path' && (
          <div style={styles.field}>
            <label style={styles.fieldLabel}>Local Path</label>
            <input
              style={styles.input}
              type="text"
              value={localPath}
              onChange={(e) => handleLocalPathChange(e.target.value)}
              placeholder="/path/to/skill/directory"
            />
            <span style={styles.helperText}>Absolute path to a directory containing SKILL.md</span>
          </div>
        )}
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  pillRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  pillLabel: {
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--text-muted)',
    marginRight: 2,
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
  content: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  field: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  fieldLabel: {
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--text-muted)',
  },
  input: {
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
    transition: 'border-color 100ms ease-out',
  },
  textarea: {
    fontSize: 13,
    fontFamily: "'Geist Mono', 'SF Mono', 'Fira Code', monospace",
    color: 'var(--text-primary)',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
    resize: 'vertical' as const,
    minHeight: 100,
    transition: 'border-color 100ms ease-out',
  },
  helperText: {
    fontSize: 11,
    color: 'var(--text-muted)',
    lineHeight: 1.4,
  },
};

export default SkillInput;
