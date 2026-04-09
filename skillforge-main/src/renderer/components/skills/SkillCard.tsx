import React, { useState, useRef } from 'react';
import { Zap, Bot, ChevronDown, ChevronRight, FlaskConical } from 'lucide-react';
import { useStore } from '../../store';
import type { CatalogEntry } from '@shared/types';

interface SkillCardProps {
  item: CatalogEntry;
}

const SkillCard: React.FC<SkillCardProps> = ({ item }) => {
  const [expanded, setExpanded] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);

  // Safety check — item might be malformed
  if (!item || !item.type || !item.name) {
    return (
      <div style={{ padding: '8px 12px', fontSize: 11, color: 'var(--text-muted)', border: '1px solid var(--border)', borderRadius: 6 }}>
        Invalid skill entry: {JSON.stringify(item?.id ?? 'unknown').slice(0, 50)}
      </div>
    );
  }

  const isSkill = item.type === 'skill';
  const Icon = isSkill ? Zap : Bot;
  const levelLabel = item.level === 'project' ? 'Project' : 'User';

  return (
    <div ref={cardRef} style={{ ...styles.card, ...(expanded ? styles.cardExpanded : {}) }}>
      <div style={styles.row} onClick={() => setExpanded(!expanded)}>
        <div style={styles.icon}>
          <Icon size={14} />
        </div>
        <div style={styles.content}>
          <span style={styles.name}>{item.name || item.id || '(unnamed)'}</span>
          {item.description ? (
            <span style={styles.desc}>{item.description}</span>
          ) : null}
        </div>
        <span style={{ ...styles.badge, ...(item.level === 'project' ? styles.badgeProject : styles.badgeUser) }}>
          {levelLabel}
        </span>
        <span style={{ ...styles.badge, ...styles.badgeType }}>
          {isSkill ? 'Skill' : 'Subagent'}
        </span>
        {expanded ? <ChevronDown size={14} style={{ color: 'var(--text-muted)' }} /> : <ChevronRight size={14} style={{ color: 'var(--text-muted)' }} />}
      </div>

      {expanded && (
        <div style={styles.details}>
          {/* File path */}
          <div style={styles.detailSection}>
            <span style={styles.detailLabel}>File</span>
            <span style={styles.path}>{item.path}</span>
          </div>

          {isSkill && item.type === 'skill' && (
            <>
              {item.argumentHint && (
                <div style={styles.detailSection}>
                  <span style={styles.detailLabel}>Arguments</span>
                  <code style={styles.argumentHint}>/{item.dirName} {item.argumentHint}</code>
                </div>
              )}
              {item.allowedTools.length > 0 && (
                <div style={styles.detailSection}>
                  <span style={styles.detailLabel}>Allowed Tools</span>
                  <div style={styles.tools}>
                    {item.allowedTools.map((t) => (
                      <span key={t} style={styles.toolTag}>{t}</span>
                    ))}
                  </div>
                </div>
              )}
              <div style={styles.detailSection}>
                <span style={styles.detailLabel}>Invocable</span>
                <span style={styles.detailValue}>
                  {item.userInvocable ? 'Yes' : 'No'}
                </span>
              </div>
            </>
          )}

          {!isSkill && item.type === 'agent' && (
            <>
              {item.model && (
                <div style={styles.detailSection}>
                  <span style={styles.detailLabel}>Model</span>
                  <span style={styles.detailValue}>{item.model}</span>
                </div>
              )}
              {item.skills.length > 0 && (
                <div style={styles.detailSection}>
                  <span style={styles.detailLabel}>Skills</span>
                  <div style={styles.tools}>
                    {item.skills.map((s) => (
                      <span key={s} style={styles.toolTag}>{s}</span>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {item.fullBody && (
            <div style={styles.detailSection}>
              <span style={styles.detailLabel}>Body</span>
              <pre style={styles.bodyPreview}>{item.fullBody}</pre>
            </div>
          )}

          {isSkill && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                style={styles.evalBtn}
                onClick={(e) => {
                  e.stopPropagation();
                  useStore.getState().setShowQuickEvalModal(true);
                  useStore.getState().setActiveView('workflows');
                }}
                title="Evaluate this skill"
              >
                <FlaskConical size={12} />
                <span>Eval</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  card: {
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    transition: 'border-color 100ms ease-out',
  },
  cardExpanded: {
    borderColor: 'var(--accent)',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '10px 12px',
    cursor: 'pointer',
  },
  icon: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 24,
    height: 24,
    borderRadius: 4,
    color: 'var(--accent)',
    flexShrink: 0,
  },
  content: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
  },
  name: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  desc: {
    fontSize: 11,
    color: 'var(--text-muted)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  badge: {
    fontSize: 10,
    fontWeight: 500,
    padding: '1px 6px',
    borderRadius: 3,
    flexShrink: 0,
  },
  badgeProject: {
    background: 'color-mix(in srgb, var(--accent) 15%, transparent)',
    color: 'var(--accent)',
  },
  badgeUser: {
    background: 'var(--bg-l3)',
    color: 'var(--text-muted)',
  },
  badgeType: {
    background: 'var(--bg-l2)',
    color: 'var(--text-secondary)',
  },
  details: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    padding: '0 12px 12px 44px',
  },
  detailSection: {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
  },
  detailLabel: {
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase',
    letterSpacing: '0.5px',
  },
  detailValue: {
    fontSize: 12,
    color: 'var(--text-secondary)',
  },
  path: {
    fontSize: 11,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--text-muted)',
    wordBreak: 'break-all',
  },
  argumentHint: {
    fontSize: 12,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--text-secondary)',
    background: 'var(--bg-l0)',
    padding: '4px 8px',
    borderRadius: 4,
  },
  tools: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 4,
  },
  toolTag: {
    fontSize: 10,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--text-secondary)',
    background: 'var(--bg-l0)',
    padding: '2px 6px',
    borderRadius: 3,
  },
  bodyPreview: {
    fontSize: 11,
    fontFamily: '"Geist Mono", "SF Mono", "Fira Code", monospace',
    color: 'var(--text-secondary)',
    background: 'var(--bg-l0)',
    padding: '8px 10px',
    borderRadius: 4,
    margin: 0,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    lineHeight: 1.5,
    maxHeight: 200,
    overflow: 'auto',
  },
  evalBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '5px 12px',
    fontSize: 11,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
  },
};

export default SkillCard;
