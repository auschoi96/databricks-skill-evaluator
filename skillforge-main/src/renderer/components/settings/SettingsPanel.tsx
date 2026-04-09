import React, { useState, useEffect, useCallback } from 'react';
import { Sun, Moon, Sparkles, Info, Database, CheckCircle, AlertCircle, FolderOpen, Shield, Plus, Copy, Pencil, Trash2, X } from 'lucide-react';
import { useStore } from '../../store';
import { THEME_LABELS } from '../../styles/theme';
import type { ThemeMode } from '../../styles/theme';
import type { PermissionProfile } from '@shared/types';
import { BUILTIN_PERMISSION_PROFILES } from '@shared/types';

const MODELS = [
  { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' },
  { value: 'claude-opus-4-6', label: 'Claude Opus 4.6' },
  { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5' },
];

const TIMEOUTS = [
  { value: 60000, label: '1 minute' },
  { value: 120000, label: '2 minutes' },
  { value: 180000, label: '3 minutes' },
  { value: 300000, label: '5 minutes' },
  { value: 600000, label: '10 minutes' },
];

const THEME_ICONS: Record<ThemeMode, React.ReactNode> = {
  'dbx-dark': <Moon size={16} />,
  'neon': <Sparkles size={16} />,
  'light': <Sun size={16} />,
};

const SettingsPanel: React.FC = () => {
  const themeMode = useStore((s) => s.themeMode);
  const toggleTheme = useStore((s) => s.toggleTheme);

  const [dbProfile, setDbProfile] = useState('DEFAULT');
  const [dbHost, setDbHost] = useState('');
  const [dbTestStatus, setDbTestStatus] = useState<'idle' | 'ok' | 'none'>('idle');
  const [defaultProjectDir, setDefaultProjectDir] = useState('');
  const [customProfiles, setCustomProfiles] = useState<PermissionProfile[]>([]);
  const [defaultProfileId, setDefaultProfileId] = useState('full-access');
  const [editingProfile, setEditingProfile] = useState<PermissionProfile | null>(null);
  const [isCreatingProfile, setIsCreatingProfile] = useState(false);

  // Load config on mount
  useEffect(() => {
    const api = (window as any).configAPI;
    if (!api) return;
    api.getConfig().then((cfg: any) => {
      if (cfg?.databricksProfile) setDbProfile(cfg.databricksProfile);
      if (cfg?.databricksHost) setDbHost(cfg.databricksHost);
      if (cfg?.defaultProjectDir) setDefaultProjectDir(cfg.defaultProjectDir);
      if (cfg?.permissionProfiles) setCustomProfiles(cfg.permissionProfiles);
      if (cfg?.defaultPermissionProfileId) setDefaultProfileId(cfg.defaultPermissionProfileId);
    }).catch(console.error);
  }, []);

  const handleDbProfileChange = useCallback((value: string) => {
    setDbProfile(value);
    const api = (window as any).configAPI;
    if (api) api.setConfig('databricksProfile', value).catch(console.error);
  }, []);

  const handleDbHostChange = useCallback((value: string) => {
    setDbHost(value);
    const api = (window as any).configAPI;
    if (api) api.setConfig('databricksHost', value || undefined).catch(console.error);
  }, []);

  const handleProjectDirChange = useCallback((value: string) => {
    setDefaultProjectDir(value);
    const api = (window as any).configAPI;
    if (api) api.setConfig('defaultProjectDir', value || undefined).catch(console.error);
  }, []);

  const allProfiles = [...BUILTIN_PERMISSION_PROFILES, ...customProfiles];

  const handleDefaultProfileChange = useCallback((value: string) => {
    setDefaultProfileId(value);
    const api = (window as any).configAPI;
    if (api) api.setConfig('defaultPermissionProfileId', value).catch(console.error);
  }, []);

  const handleSaveCustomProfile = useCallback((profile: PermissionProfile) => {
    const updated = profile.id
      ? customProfiles.map((p) => p.id === profile.id ? profile : p)
      : [...customProfiles, { ...profile, id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` }];
    setCustomProfiles(updated);
    setEditingProfile(null);
    setIsCreatingProfile(false);
    const api = (window as any).configAPI;
    if (api) api.setConfig('permissionProfiles', updated).catch(console.error);
  }, [customProfiles]);

  const handleDeleteCustomProfile = useCallback((profileId: string) => {
    const updated = customProfiles.filter((p) => p.id !== profileId);
    setCustomProfiles(updated);
    const api = (window as any).configAPI;
    if (api) api.setConfig('permissionProfiles', updated).catch(console.error);
    if (defaultProfileId === profileId) handleDefaultProfileChange('full-access');
  }, [customProfiles, defaultProfileId, handleDefaultProfileChange]);

  const handleDuplicateProfile = useCallback((profile: PermissionProfile) => {
    const dup: PermissionProfile = {
      ...profile,
      id: '',
      name: `${profile.name} (Copy)`,
      builtin: false,
    };
    setEditingProfile(dup);
    setIsCreatingProfile(true);
  }, []);

  const handleBrowseProjectDir = useCallback(async () => {
    const api = (window as any).configAPI;
    if (!api?.openDirectoryDialog) return;
    const selected = await api.openDirectoryDialog({
      defaultPath: defaultProjectDir || undefined,
      title: 'Select Default Project Directory',
      createDirectory: true,
    });
    if (selected) handleProjectDirChange(selected);
  }, [defaultProjectDir, handleProjectDirChange]);

  const handleTestConnection = useCallback(() => {
    // For now, just show whether profile/host are configured
    setDbTestStatus(dbProfile ? 'ok' : 'none');
  }, [dbProfile]);

  return (
    <div style={styles.wrapper}>
      <h2 style={styles.title}>Settings</h2>

      {/* Theme */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>Appearance</h3>
        <div style={styles.themeRow}>
          {(['dbx-dark', 'neon', 'light'] as ThemeMode[]).map((mode) => (
            <button
              key={mode}
              style={{
                ...styles.themeCard,
                ...(themeMode === mode ? styles.themeCardActive : {}),
              }}
              onClick={() => {
                // Toggle until we land on the desired theme
                let current = themeMode;
                while (current !== mode) {
                  toggleTheme();
                  // Re-read from store after toggle
                  current = useStore.getState().themeMode;
                }
              }}
            >
              <span style={{ color: themeMode === mode ? 'var(--accent)' : 'var(--text-muted)' }}>
                {THEME_ICONS[mode]}
              </span>
              <span style={styles.themeLabel}>{THEME_LABELS[mode]}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Default Model */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>Default Model</h3>
        <p style={styles.sectionDesc}>Model used for new evaluations</p>
        <select style={styles.select} defaultValue="claude-sonnet-4-6">
          {MODELS.map((m) => (
            <option key={m.value} value={m.value}>{m.label}</option>
          ))}
        </select>
      </div>

      {/* Default Timeout */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>Default Timeout</h3>
        <p style={styles.sectionDesc}>Maximum time per eval run</p>
        <select style={styles.select} defaultValue={120000}>
          {TIMEOUTS.map((t) => (
            <option key={t.value} value={t.value}>{t.label}</option>
          ))}
        </select>
      </div>

      {/* Default Project Directory */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <FolderOpen size={14} /> Default Project Directory
          </span>
        </h3>
        <p style={styles.sectionDesc}>
          Directory where Claude runs evaluations. Should contain your .mcp.json and project files.
        </p>
        <div style={{ display: 'flex', gap: 4 }}>
          <input
            type="text"
            value={defaultProjectDir}
            onChange={(e) => handleProjectDirChange(e.target.value)}
            placeholder="/path/to/your/project"
            style={{ ...styles.textInput, flex: 1, fontFamily: "'Geist Mono', 'SF Mono', monospace" }}
          />
          <button
            onClick={handleBrowseProjectDir}
            style={{
              padding: '0 12px',
              background: 'var(--bg-l2)',
              border: '1px solid var(--border)',
              borderRadius: 4,
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              fontFamily: 'inherit',
              fontSize: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            <FolderOpen size={13} />
            Browse
          </button>
        </div>
      </div>

      {/* Permission Profiles */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Shield size={14} /> Permission Profiles
          </span>
        </h3>
        <p style={styles.sectionDesc}>
          Control which tools workflow steps can use. Select a default profile or create custom ones.
        </p>

        {/* Default Profile dropdown */}
        <div style={styles.fieldGroup}>
          <label style={styles.fieldLabel}>Default Profile</label>
          <select
            style={styles.select}
            value={defaultProfileId}
            onChange={(e) => handleDefaultProfileChange(e.target.value)}
          >
            {allProfiles.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>

        {/* Profile list */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 4 }}>
          {allProfiles.map((profile) => (
            <div key={profile.id} style={{
              display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px',
              background: 'var(--bg-l1)', border: '1px solid var(--border)', borderRadius: 6,
            }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-primary)' }}>
                    {profile.name}
                  </span>
                  <span style={{
                    fontSize: 10, padding: '1px 6px', borderRadius: 8,
                    background: 'var(--bg-l3)', color: 'var(--text-muted)',
                  }}>
                    {profile.allowedTools.length + (profile.mcpPatterns?.length ?? 0)} tools
                  </span>
                  {profile.builtin && (
                    <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 8, background: 'color-mix(in srgb, var(--accent) 15%, transparent)', color: 'var(--accent)' }}>
                      built-in
                    </span>
                  )}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {profile.description}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                <button
                  onClick={() => handleDuplicateProfile(profile)}
                  style={styles.profileActionBtn}
                  title="Duplicate"
                >
                  <Copy size={12} />
                </button>
                {!profile.builtin && (
                  <>
                    <button
                      onClick={() => { setEditingProfile(profile); setIsCreatingProfile(false); }}
                      style={styles.profileActionBtn}
                      title="Edit"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      onClick={() => handleDeleteCustomProfile(profile.id)}
                      style={{ ...styles.profileActionBtn, color: 'var(--error)' }}
                      title="Delete"
                    >
                      <Trash2 size={12} />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>

        {/* New Profile button or editor */}
        {!editingProfile && !isCreatingProfile && (
          <button
            onClick={() => {
              setEditingProfile({
                id: '',
                name: '',
                description: '',
                allowedTools: ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Agent'],
                mcpPatterns: [],
              });
              setIsCreatingProfile(true);
            }}
            style={{
              display: 'flex', alignItems: 'center', gap: 4,
              padding: '6px 12px', fontSize: 12, fontWeight: 500,
              color: 'var(--accent)',
              background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
              border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
              borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit',
              alignSelf: 'flex-start', marginTop: 4,
            }}
          >
            <Plus size={12} /> New Profile
          </button>
        )}

        {/* Inline profile editor */}
        {editingProfile && (
          <ProfileEditor
            profile={editingProfile}
            isNew={isCreatingProfile}
            onSave={handleSaveCustomProfile}
            onCancel={() => { setEditingProfile(null); setIsCreatingProfile(false); }}
          />
        )}
      </div>

      {/* Databricks */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Database size={14} /> Databricks
          </span>
        </h3>
        <p style={styles.sectionDesc}>
          Configure Databricks workspace for asset validation. Auth is read from ~/.databrickscfg.
        </p>

        <div style={styles.fieldGroup}>
          <label style={styles.fieldLabel}>Profile</label>
          <input
            type="text"
            value={dbProfile}
            onChange={(e) => handleDbProfileChange(e.target.value)}
            placeholder="DEFAULT"
            style={styles.textInput}
          />
        </div>

        <div style={styles.fieldGroup}>
          <label style={styles.fieldLabel}>Host URL</label>
          <input
            type="text"
            value={dbHost}
            onChange={(e) => handleDbHostChange(e.target.value)}
            placeholder="https://adb-123.azuredatabricks.net"
            style={styles.textInput}
          />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button style={styles.testButton} onClick={handleTestConnection}>
            Test Connection
          </button>
          {dbTestStatus === 'ok' && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--success)' }}>
              <CheckCircle size={12} /> Profile configured
            </span>
          )}
          {dbTestStatus === 'none' && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--warning)' }}>
              <AlertCircle size={12} /> No profile set
            </span>
          )}
        </div>
      </div>

      {/* About */}
      <div style={styles.section}>
        <h3 style={styles.sectionTitle}>About</h3>
        <div style={styles.aboutCard}>
          <Info size={16} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <div>
            <div style={styles.aboutName}>SkillForge</div>
            <div style={styles.aboutVersion}>v0.1.0</div>
            <div style={styles.aboutDesc}>Claude Code skills testing and evaluation framework</div>
          </div>
        </div>
      </div>
    </div>
  );
};

const PROFILE_EDITOR_TOOLS = ['Bash', 'Edit', 'NotebookEdit', 'Skill', 'WebFetch', 'WebSearch', 'Write', 'Read', 'Glob', 'Grep', 'Agent'];

const ProfileEditor: React.FC<{
  profile: PermissionProfile;
  isNew: boolean;
  onSave: (profile: PermissionProfile) => void;
  onCancel: () => void;
}> = ({ profile, isNew, onSave, onCancel }) => {
  const [name, setName] = useState(profile.name);
  const [description, setDescription] = useState(profile.description);
  const [tools, setTools] = useState<string[]>(profile.allowedTools.filter((t) => !t.startsWith('mcp__')));
  const [mcpPatterns, setMcpPatterns] = useState<string[]>(profile.mcpPatterns ?? profile.allowedTools.filter((t) => t.startsWith('mcp__')));

  const handleSave = () => {
    if (!name.trim()) return;
    onSave({
      ...profile,
      name: name.trim(),
      description: description.trim(),
      allowedTools: tools,
      mcpPatterns,
      builtin: false,
    });
  };

  const toggleTool = (tool: string) => {
    setTools((prev) => prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool]);
  };

  return (
    <div style={{
      padding: 12, background: 'var(--bg-l1)', border: '1px solid var(--accent)',
      borderRadius: 6, display: 'flex', flexDirection: 'column', gap: 10, marginTop: 4,
    }}>
      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-primary)' }}>
        {isNew ? 'New Profile' : `Edit: ${profile.name}`}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>Name</label>
        <input
          type="text" value={name} onChange={(e) => setName(e.target.value)}
          placeholder="My Custom Profile"
          style={{ fontSize: 13, fontFamily: 'inherit', color: 'var(--text-primary)', background: 'var(--bg-l0)', border: '1px solid var(--border)', borderRadius: 4, padding: '8px 10px', outline: 'none' }}
        />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>Description</label>
        <input
          type="text" value={description} onChange={(e) => setDescription(e.target.value)}
          placeholder="What this profile is for..."
          style={{ fontSize: 13, fontFamily: 'inherit', color: 'var(--text-primary)', background: 'var(--bg-l0)', border: '1px solid var(--border)', borderRadius: 4, padding: '8px 10px', outline: 'none' }}
        />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>Tools</label>
        <div style={{ display: 'flex', flexWrap: 'wrap' as const, gap: 4 }}>
          {PROFILE_EDITOR_TOOLS.map((tool) => {
            const active = tools.includes(tool);
            return (
              <button
                key={tool}
                onClick={() => toggleTool(tool)}
                style={{
                  fontSize: 11, padding: '3px 10px', borderRadius: 10,
                  border: '1px solid',
                  borderColor: active ? 'var(--accent)' : 'var(--border)',
                  background: active ? 'var(--accent)' : 'transparent',
                  color: active ? '#fff' : 'var(--text-muted)',
                  cursor: 'pointer', fontFamily: 'inherit',
                }}
              >
                {tool}
              </button>
            );
          })}
        </div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>MCP Patterns</label>
        {mcpPatterns.map((pattern, i) => (
          <div key={i} style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
            <input
              type="text" value={pattern}
              onChange={(e) => {
                const updated = [...mcpPatterns];
                updated[i] = e.target.value;
                setMcpPatterns(updated);
              }}
              placeholder="mcp__servername__*"
              style={{ flex: 1, padding: '6px 8px', fontSize: 12, background: 'var(--bg-l0)', border: '1px solid var(--border)', borderRadius: 4, color: 'var(--text-primary)', fontFamily: '"Geist Mono", "SF Mono", monospace', outline: 'none' }}
            />
            <button
              onClick={() => setMcpPatterns(mcpPatterns.filter((_, j) => j !== i))}
              style={{ background: 'none', border: 'none', color: 'var(--error)', cursor: 'pointer', padding: 2, display: 'flex' }}
            >
              <X size={12} />
            </button>
          </div>
        ))}
        <button
          onClick={() => setMcpPatterns([...mcpPatterns, 'mcp__'])}
          style={{
            fontSize: 10, padding: '3px 8px', color: 'var(--accent)',
            background: 'color-mix(in srgb, var(--accent) 8%, transparent)',
            border: '1px solid color-mix(in srgb, var(--accent) 25%, transparent)',
            borderRadius: 3, cursor: 'pointer', fontFamily: 'inherit', alignSelf: 'flex-start',
          }}
        >
          + Add MCP Pattern
        </button>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
        <button
          onClick={handleSave}
          style={{
            padding: '6px 16px', fontSize: 12, fontWeight: 500,
            color: '#fff', background: 'var(--accent)',
            border: 'none', borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          Save
        </button>
        <button
          onClick={onCancel}
          style={{
            padding: '6px 16px', fontSize: 12, fontWeight: 500,
            color: 'var(--text-muted)', background: 'var(--bg-l2)',
            border: '1px solid var(--border)', borderRadius: 4, cursor: 'pointer', fontFamily: 'inherit',
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  wrapper: {
    padding: 28,
    display: 'flex',
    flexDirection: 'column',
    gap: 28,
    maxWidth: 600,
  },
  title: {
    fontSize: 22,
    fontWeight: 700,
    color: 'var(--text-primary)',
    margin: 0,
  },
  section: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text-primary)',
    margin: 0,
  },
  sectionDesc: {
    fontSize: 12,
    color: 'var(--text-muted)',
    margin: 0,
  },
  themeRow: {
    display: 'flex',
    gap: 8,
  },
  themeCard: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 8,
    padding: '16px 12px',
    background: 'var(--bg-l1)',
    border: '2px solid var(--border)',
    borderRadius: 8,
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 150ms ease-out',
  },
  themeCardActive: {
    borderColor: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 8%, var(--bg-l1))',
  },
  themeLabel: {
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--text-primary)',
  },
  select: {
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    padding: '10px 12px',
    outline: 'none',
    cursor: 'pointer',
    width: '100%',
    maxWidth: 300,
    appearance: 'none' as const,
    backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%238b8b8b' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E\")",
    backgroundRepeat: 'no-repeat',
    backgroundPosition: 'right 12px center',
    paddingRight: 32,
  },
  aboutCard: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
    padding: 14,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
  },
  aboutName: {
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  aboutVersion: {
    fontSize: 12,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--text-muted)',
    marginTop: 2,
  },
  aboutDesc: {
    fontSize: 12,
    color: 'var(--text-secondary)',
    marginTop: 4,
  },
  fieldGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--text-secondary)',
  },
  textInput: {
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    padding: '10px 12px',
    outline: 'none',
    width: '100%',
    maxWidth: 300,
  },
  testButton: {
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
    borderRadius: 4,
    padding: '6px 12px',
    cursor: 'pointer',
  },
  profileActionBtn: {
    display: 'flex',
    alignItems: 'center',
    padding: 4,
    background: 'none',
    border: '1px solid var(--border)',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
  },
};

export default SettingsPanel;
