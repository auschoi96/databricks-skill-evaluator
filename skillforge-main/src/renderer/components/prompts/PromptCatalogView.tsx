import React, { useState, useEffect, useCallback } from 'react';
import { Plus, Search, Pencil, Trash2, Pin, BookOpen, LayoutGrid, Copy } from 'lucide-react';
import type { Prompt, WorkflowTemplate } from '@shared/types';
import TemplateLibrary from '../workflow/TemplateLibrary';

type Tab = 'prompts' | 'templates';

const PromptCatalogView: React.FC = () => {
  const [tab, setTab] = useState<Tab>('prompts');
  const [prompts, setPrompts] = useState<Prompt[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [editingPrompt, setEditingPrompt] = useState<Prompt | null>(null);
  const [showForm, setShowForm] = useState(false);

  // Form state
  const [formTitle, setFormTitle] = useState('');
  const [formBody, setFormBody] = useState('');
  const [formCategory, setFormCategory] = useState('');
  const [formTags, setFormTags] = useState('');

  const loadPrompts = useCallback(async () => {
    const api = window.promptAPI;
    if (!api) return;
    const filters: { search?: string; category?: string } = {};
    if (search.trim()) filters.search = search.trim();
    if (selectedCategory) filters.category = selectedCategory;
    const result = await api.list(filters);
    setPrompts(result);
    const cats = await api.getCategories();
    setCategories(cats);
  }, [search, selectedCategory]);

  useEffect(() => {
    if (tab === 'prompts') loadPrompts();
  }, [loadPrompts, tab]);

  const openNewForm = useCallback(() => {
    setEditingPrompt(null);
    setFormTitle('');
    setFormBody('');
    setFormCategory('');
    setFormTags('');
    setShowForm(true);
  }, []);

  const openEditForm = useCallback((prompt: Prompt) => {
    setEditingPrompt(prompt);
    setFormTitle(prompt.title);
    setFormBody(prompt.body);
    setFormCategory(prompt.category);
    setFormTags(prompt.tags.join(', '));
    setShowForm(true);
  }, []);

  const handleSave = useCallback(async () => {
    const api = window.promptAPI;
    if (!api || !formTitle.trim()) return;

    const tags = formTags.split(',').map((t) => t.trim()).filter(Boolean);

    if (editingPrompt) {
      await api.update(editingPrompt.id, {
        title: formTitle.trim(),
        body: formBody,
        category: formCategory.trim(),
        tags,
      });
    } else {
      await api.create({
        title: formTitle.trim(),
        body: formBody,
        category: formCategory.trim(),
        tags,
      });
    }

    setShowForm(false);
    loadPrompts();
  }, [editingPrompt, formTitle, formBody, formCategory, formTags, loadPrompts]);

  const handleDelete = useCallback(async (id: string) => {
    const api = window.promptAPI;
    if (!api) return;
    await api.delete(id);
    loadPrompts();
  }, [loadPrompts]);

  const handleTogglePin = useCallback(async (prompt: Prompt) => {
    const api = window.promptAPI;
    if (!api) return;
    await api.update(prompt.id, { pinned: !prompt.pinned });
    loadPrompts();
  }, [loadPrompts]);

  const handleCopyPrompt = useCallback((body: string) => {
    navigator.clipboard.writeText(body).catch(console.error);
  }, []);

  return (
    <div style={styles.container}>
      <div style={styles.header}>
        <div style={styles.headerLeft}>
          <BookOpen size={20} style={{ color: 'var(--accent)' }} />
          <h1 style={styles.title}>Prompts & Templates</h1>
          <div style={styles.tabGroup}>
            <button
              style={{ ...styles.tabButton, ...(tab === 'prompts' ? styles.tabButtonActive : {}) }}
              onClick={() => setTab('prompts')}
            >
              <BookOpen size={12} />
              Prompts
              <span style={styles.tabCount}>{prompts.length}</span>
            </button>
            <button
              style={{ ...styles.tabButton, ...(tab === 'templates' ? styles.tabButtonActive : {}) }}
              onClick={() => setTab('templates')}
            >
              <LayoutGrid size={12} />
              Templates
            </button>
          </div>
        </div>
        {tab === 'prompts' && (
          <button style={styles.newButton} onClick={openNewForm}>
            <Plus size={14} />
            New Prompt
          </button>
        )}
      </div>

      {tab === 'templates' ? (
        <TemplateLibrary
          onSelect={() => {}}
          standalone
        />
      ) : (
        <>
          <div style={styles.toolbar}>
            <div style={styles.searchContainer}>
              <Search size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
              <input
                style={styles.searchInput}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search prompts..."
              />
            </div>
            <div style={styles.categoryFilters}>
              <button
                style={{
                  ...styles.categoryPill,
                  ...(selectedCategory === null ? styles.categoryPillActive : {}),
                }}
                onClick={() => setSelectedCategory(null)}
              >
                All
              </button>
              {categories.map((cat) => (
                <button
                  key={cat}
                  style={{
                    ...styles.categoryPill,
                    ...(selectedCategory === cat ? styles.categoryPillActive : {}),
                  }}
                  onClick={() => setSelectedCategory(cat === selectedCategory ? null : cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {showForm && (
            <div style={styles.formCard}>
              <div style={styles.formHeader}>
                <span style={styles.formTitle}>{editingPrompt ? 'Edit Prompt' : 'New Prompt'}</span>
              </div>
              <div style={styles.formBody}>
                <div style={styles.formField}>
                  <label style={styles.formLabel}>Title</label>
                  <input
                    style={styles.formInput}
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder="Prompt title"
                  />
                </div>
                <div style={styles.formField}>
                  <label style={styles.formLabel}>Body</label>
                  <textarea
                    style={styles.formTextarea}
                    value={formBody}
                    onChange={(e) => setFormBody(e.target.value)}
                    placeholder="Prompt body..."
                    rows={6}
                  />
                </div>
                <div style={styles.formRow}>
                  <div style={{ ...styles.formField, flex: 1 }}>
                    <label style={styles.formLabel}>Category</label>
                    <input
                      style={styles.formInput}
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value)}
                      placeholder="e.g. Jobs"
                    />
                  </div>
                  <div style={{ ...styles.formField, flex: 1 }}>
                    <label style={styles.formLabel}>Tags (comma-separated)</label>
                    <input
                      style={styles.formInput}
                      value={formTags}
                      onChange={(e) => setFormTags(e.target.value)}
                      placeholder="e.g. jobs, scheduling"
                    />
                  </div>
                </div>
              </div>
              <div style={styles.formFooter}>
                <button style={styles.cancelButton} onClick={() => setShowForm(false)}>
                  Cancel
                </button>
                <button
                  style={{
                    ...styles.saveButton,
                    ...(formTitle.trim() ? {} : { opacity: 0.4, cursor: 'not-allowed' }),
                  }}
                  disabled={!formTitle.trim()}
                  onClick={handleSave}
                >
                  {editingPrompt ? 'Save Changes' : 'Create Prompt'}
                </button>
              </div>
            </div>
          )}

          <div style={styles.grid}>
            {prompts.map((prompt) => (
              <div key={prompt.id} style={styles.card}>
                <div style={styles.cardHeader}>
                  <span style={styles.cardTitle}>{prompt.title}</span>
                  <div style={styles.cardActions}>
                    <button
                      style={{
                        ...styles.iconButton,
                        color: prompt.pinned ? 'var(--accent)' : 'var(--text-muted)',
                      }}
                      onClick={() => handleTogglePin(prompt)}
                      title={prompt.pinned ? 'Unpin' : 'Pin'}
                    >
                      <Pin size={13} />
                    </button>
                    <button
                      style={styles.iconButton}
                      onClick={() => handleCopyPrompt(prompt.body)}
                      title="Copy prompt"
                    >
                      <Copy size={13} />
                    </button>
                    <button
                      style={styles.iconButton}
                      onClick={() => openEditForm(prompt)}
                      title="Edit"
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      style={{ ...styles.iconButton, color: 'var(--error, #e55)' }}
                      onClick={() => handleDelete(prompt.id)}
                      title="Delete"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
                <div style={styles.cardBody}>
                  {prompt.body.slice(0, 150)}{prompt.body.length > 150 ? '...' : ''}
                </div>
                <div style={styles.cardFooter}>
                  <div style={styles.cardMeta}>
                    {prompt.category && (
                      <span style={styles.categoryBadge}>{prompt.category}</span>
                    )}
                    {prompt.tags.map((tag) => (
                      <span key={tag} style={styles.tagBadge}>{tag}</span>
                    ))}
                  </div>
                  {prompt.usageCount > 0 && (
                    <span style={styles.usageCount}>Used {prompt.usageCount}x</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {prompts.length === 0 && !showForm && (
            <div style={styles.emptyState}>
              <BookOpen size={32} style={{ color: 'var(--text-muted)', marginBottom: 8 }} />
              <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: 4 }}>
                No prompts found
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                Create a new prompt or adjust your search filters.
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    padding: 24,
    maxWidth: 960,
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    height: '100%',
    overflowY: 'auto',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: 700,
    color: 'var(--text-primary)',
    margin: 0,
  },
  tabGroup: {
    display: 'flex',
    gap: 2,
    marginLeft: 8,
    background: 'var(--bg-l1)',
    borderRadius: 6,
    padding: 2,
  },
  tabButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: 'var(--text-muted)',
    background: 'transparent',
    border: 'none',
    borderRadius: 4,
    padding: '5px 10px',
    cursor: 'pointer',
    transition: 'all 100ms ease-out',
  },
  tabButtonActive: {
    background: 'var(--bg-l3)',
    color: 'var(--accent)',
    fontWeight: 600,
  },
  tabCount: {
    fontSize: 10,
    padding: '1px 5px',
    borderRadius: 8,
    background: 'var(--bg-l2)',
    color: 'var(--text-muted)',
  },
  newButton: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '8px 16px',
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: '#fff',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 6,
    cursor: 'pointer',
    transition: 'background 100ms ease-out',
  },
  toolbar: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  searchContainer: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 12px',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 6,
  },
  searchInput: {
    flex: 1,
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'transparent',
    border: 'none',
    outline: 'none',
  },
  categoryFilters: {
    display: 'flex',
    gap: 6,
    flexWrap: 'wrap',
  },
  categoryPill: {
    fontSize: 11,
    fontWeight: 500,
    fontFamily: 'inherit',
    padding: '4px 12px',
    borderRadius: 12,
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    transition: 'all 100ms ease-out',
  },
  categoryPillActive: {
    background: 'var(--accent)',
    color: '#fff',
    borderColor: 'var(--accent)',
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
    gap: 12,
  },
  card: {
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    padding: 14,
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    transition: 'border-color 100ms ease-out',
  },
  cardHeader: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
    flex: 1,
  },
  cardActions: {
    display: 'flex',
    gap: 2,
    flexShrink: 0,
  },
  iconButton: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 24,
    height: 24,
    background: 'transparent',
    border: 'none',
    borderRadius: 4,
    color: 'var(--text-muted)',
    cursor: 'pointer',
    transition: 'color 100ms ease-out',
  },
  cardBody: {
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--text-muted)',
    whiteSpace: 'pre-wrap',
  },
  cardFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 'auto',
  },
  cardMeta: {
    display: 'flex',
    gap: 4,
    flexWrap: 'wrap',
  },
  categoryBadge: {
    fontSize: 10,
    fontWeight: 600,
    padding: '2px 8px',
    borderRadius: 4,
    background: 'color-mix(in srgb, var(--accent) 15%, transparent)',
    color: 'var(--accent)',
  },
  tagBadge: {
    fontSize: 10,
    fontWeight: 500,
    padding: '2px 6px',
    borderRadius: 3,
    background: 'var(--bg-l3)',
    color: 'var(--text-muted)',
  },
  usageCount: {
    fontSize: 10,
    color: 'var(--text-muted)',
    flexShrink: 0,
  },
  formCard: {
    background: 'var(--bg-l1)',
    border: '1px solid var(--accent)',
    borderRadius: 8,
    overflow: 'hidden',
  },
  formHeader: {
    padding: '10px 14px',
    borderBottom: '1px solid var(--border)',
  },
  formTitle: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  formBody: {
    padding: 14,
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
  },
  formField: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  },
  formLabel: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--text-secondary)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.5px',
  },
  formInput: {
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
  },
  formTextarea: {
    fontSize: 13,
    fontFamily: 'inherit',
    color: 'var(--text-primary)',
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 4,
    padding: '8px 10px',
    outline: 'none',
    resize: 'vertical' as const,
    minHeight: 100,
  },
  formRow: {
    display: 'flex',
    gap: 10,
  },
  formFooter: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: 8,
    padding: '10px 14px',
    borderTop: '1px solid var(--border)',
  },
  cancelButton: {
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: 'var(--text-secondary)',
    background: 'transparent',
    border: '1px solid var(--border)',
    borderRadius: 6,
    padding: '6px 14px',
    cursor: 'pointer',
  },
  saveButton: {
    fontSize: 12,
    fontWeight: 500,
    fontFamily: 'inherit',
    color: '#fff',
    background: 'var(--accent)',
    border: 'none',
    borderRadius: 6,
    padding: '6px 14px',
    cursor: 'pointer',
  },
  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '48px 16px',
  },
};

export default PromptCatalogView;
