import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { X, Search, Trash2, LayoutGrid, Zap, Database, Bot, Palette, Tag, Plus, Edit2, Copy } from 'lucide-react';
import type { WorkflowTemplate, WorkflowTemplateFilters, WorkflowDefinition, WorkflowStepDef, PromptStepConfig, ValidationStepConfig, GateStepConfig, AggregateStepConfig } from '@shared/types';
import TemplateEditor from './TemplateEditor';

// -- Built-in templates (not stored in DB) --

function makeBuiltinTemplate(
  id: string,
  name: string,
  description: string,
  category: string,
  tags: string[],
  steps: WorkflowStepDef[],
): WorkflowTemplate {
  const def: WorkflowDefinition = { id, name, description, steps };
  return {
    id,
    name,
    description,
    definitionJson: JSON.stringify(def),
    category,
    tags,
    usageCount: 0,
    createdAt: 0,
    updatedAt: 0,
  };
}

const BUILTIN_TEMPLATES: WorkflowTemplate[] = [
  makeBuiltinTemplate(
    'builtin_hello_lakehouse',
    'Hello Lakehouse',
    'End-to-end lakehouse build: generate sample data, create bronze/silver/gold SDP pipelines, deploy via bundle, and validate the deployed assets.',
    'lakehouse',
    ['lakehouse', 'sdp', 'medallion', 'delta'],
    [
      { id: 'data_gen', name: 'Generate Sample Data', type: 'claude_prompt', dependsOn: [], config: { prompt: 'Generate a synthetic retail orders dataset with at least 10,000 rows. Create a catalog and schema for the data. Include columns: order_id, customer_id, product_id, quantity, price, order_date, status. Store as a Delta table.', timeoutMs: 900000, resumeFromPrevious: false } as PromptStepConfig },
      { id: 'bronze', name: 'Create Bronze Pipeline', type: 'claude_prompt', dependsOn: ['data_gen'], config: { prompt: 'Create an SDP (Spark Declarative Pipeline) bronze layer that ingests the raw orders data using Auto Loader. Include data quality expectations for required fields.', timeoutMs: 900000, resumeFromPrevious: true } as PromptStepConfig },
      { id: 'silver', name: 'Create Silver Pipeline', type: 'claude_prompt', dependsOn: ['bronze'], config: { prompt: 'Create an SDP silver layer that cleans and transforms the bronze data. Apply data quality rules, handle nulls, standardize formats, and add derived columns.', timeoutMs: 900000, resumeFromPrevious: true } as PromptStepConfig },
      { id: 'gold', name: 'Create Gold Pipeline', type: 'claude_prompt', dependsOn: ['silver'], config: { prompt: 'Create SDP gold layer materialized views for business analytics: daily revenue, customer lifetime value, product performance. Optimize for BI dashboard queries.', timeoutMs: 900000, resumeFromPrevious: true } as PromptStepConfig },
      { id: 'deploy', name: 'Deploy Bundle', type: 'claude_prompt', dependsOn: ['gold'], config: { prompt: 'Create a databricks.yml bundle configuration for all the pipelines created. Deploy the bundle to the dev target. Report the deployment status and any errors.', timeoutMs: 900000, resumeFromPrevious: true } as PromptStepConfig },
      { id: 'validate', name: 'Validate Deployment', type: 'validation', dependsOn: ['deploy'], config: { validators: [{ type: 'pipeline_ran', expectState: 'COMPLETED' }, { type: 'table_populated', minRows: 1 }], autoDetect: true } as ValidationStepConfig },
    ],
  ),
  makeBuiltinTemplate(
    'builtin_full_lakehouse',
    'Full Lakehouse',
    'Generate synthetic data, ingest into bronze/silver/gold medallion layers, validate tables, and build a dashboard.',
    'lakehouse',
    ['medallion', 'delta-lake', 'end-to-end'],
    [
      { id: 'gen_data', name: 'Generate Data', type: 'claude_prompt', dependsOn: [], config: { prompt: 'Generate realistic synthetic data for a retail transactions dataset. Create a CSV file with at least 1000 rows containing: transaction_id, customer_id, product_id, product_name, category, quantity, unit_price, total_amount, transaction_date, store_id, payment_method.' } as PromptStepConfig },
      { id: 'bronze', name: 'Bronze Layer', type: 'claude_prompt', dependsOn: ['gen_data'], config: { prompt: 'Create a Databricks notebook that ingests the generated CSV data into a Bronze Delta table. Use Auto Loader (cloudFiles) format. The table should be in the catalog.bronze schema.' } as PromptStepConfig },
      { id: 'silver', name: 'Silver Layer', type: 'claude_prompt', dependsOn: ['bronze'], config: { prompt: 'Create a Databricks notebook for the Silver layer. Read from the Bronze table, apply data quality rules (remove nulls, validate dates, standardize categories), and write to a Silver Delta table with proper partitioning.' } as PromptStepConfig },
      { id: 'gold', name: 'Gold Layer', type: 'claude_prompt', dependsOn: ['silver'], config: { prompt: 'Create a Databricks notebook for the Gold layer. Read from Silver, create aggregated business-level tables: daily_sales_summary, product_performance, customer_segments. Write as Delta tables.' } as PromptStepConfig },
      { id: 'validate', name: 'Validate Tables', type: 'validation', dependsOn: ['gold'], config: { validators: [{ type: 'table' }], autoDetect: true } as ValidationStepConfig },
      { id: 'dashboard', name: 'Build Dashboard', type: 'claude_prompt', dependsOn: ['validate'], config: { prompt: 'Create a Lakeview dashboard showing: total revenue trend, top products by revenue, sales by category, customer segment distribution. Use the Gold layer tables as data sources.' } as PromptStepConfig },
    ],
  ),
  makeBuiltinTemplate(
    'builtin_single_pipeline',
    'Single Pipeline (SDP/SQL)',
    'Create an SDP pipeline using SQL, deploy via bundle, run it, and validate. Uses comparison prefix for isolation.',
    'pipeline',
    ['sdp', 'pipeline', 'sql', 'validation', 'comparison'],
    [
      {
        id: 'create',
        name: 'Create SDP Pipeline',
        type: 'claude_prompt',
        dependsOn: [],
        config: {
          prompt: `Create an SDP (Spark Declarative Pipeline) using SQL that processes a retail orders dataset.

Requirements:
- Catalog: users, Schema: malcoln_dandaro
- Use SQL for all transformations
- Prefix all resource names (pipeline, tables, bundle name) with "{{run_prefix}}" to ensure unique naming

Data schema for the source table (generate sample data, at least 1000 rows):
  order_id BIGINT, customer_id STRING, product_name STRING,
  category STRING (Electronics/Clothing/Food/Home/Sports),
  quantity INT (1-10), unit_price DECIMAL(10,2) (5.00-500.00),
  order_date DATE (last 90 days),
  status STRING (completed/pending/cancelled/returned),
  region STRING (US-East/US-West/EU/APAC)

Pipeline layers:
1. Bronze: Raw ingestion with schema enforcement
2. Silver: Cleaned data with quality expectations (quantity > 0, valid status, etc.)
3. Gold: Materialized view — daily_revenue (date, total_revenue, order_count, avg_order_value)`,
          timeoutMs: 900000,
          resumeFromPrevious: false,
        } as PromptStepConfig,
      },
      {
        id: 'deploy',
        name: 'Deploy & Run',
        type: 'claude_prompt',
        dependsOn: ['create'],
        config: {
          prompt: `Deploy the pipeline that was just created and run it:
1. Deploy to the Databricks workspace
2. Start the pipeline and wait for it to complete
3. Report the deployment status, pipeline run status, and any errors`,
          timeoutMs: 900000,
          resumeFromPrevious: true,
        } as PromptStepConfig,
      },
      {
        id: 'validate',
        name: 'Validate Deployment',
        type: 'validation',
        dependsOn: ['deploy'],
        config: { validators: [{ type: 'pipeline_ran', expectState: 'COMPLETED' }, { type: 'table_populated', minRows: 1 }], autoDetect: true } as ValidationStepConfig,
      },
    ],
  ),
  makeBuiltinTemplate(
    'builtin_agent_deploy',
    'Agent Deploy',
    'Build an AI agent with tool access, deploy it to a serving endpoint, and test it with sample queries.',
    'agent',
    ['ai-agent', 'serving', 'rag'],
    [
      { id: 'build', name: 'Build Agent', type: 'claude_prompt', dependsOn: [], config: { prompt: 'Build a Databricks AI agent using Mosaic AI Agent Framework. The agent should have access to a vector search index for RAG and a SQL tool for querying tables. Include proper tool definitions and system prompt.' } as PromptStepConfig },
      { id: 'deploy', name: 'Deploy Endpoint', type: 'claude_prompt', dependsOn: ['build'], config: { prompt: 'Deploy the agent to a Databricks Model Serving endpoint. Configure auto-scaling, rate limits, and environment variables. Wait for the endpoint to become ready.' } as PromptStepConfig },
      { id: 'test', name: 'Test Agent', type: 'claude_prompt', dependsOn: ['deploy'], config: { prompt: 'Test the deployed agent endpoint with 3 different queries covering: a factual question (RAG), a data query (SQL tool), and a multi-step reasoning task. Report the results and response quality.' } as PromptStepConfig },
    ],
  ),
  makeBuiltinTemplate(
    'builtin_dashboard_build',
    'Dashboard Build',
    'Create three dashboards in parallel (operational, executive, real-time) and validate them all.',
    'lakehouse',
    ['dashboard', 'lakeview', 'parallel'],
    [
      { id: 'dash_ops', name: 'Operational Dashboard', type: 'claude_prompt', dependsOn: [], config: { prompt: 'Create an operational Lakeview dashboard showing: job run statuses, pipeline health, cluster utilization, and error rates over the last 24 hours. Use system tables as data sources.' } as PromptStepConfig },
      { id: 'dash_exec', name: 'Executive Dashboard', type: 'claude_prompt', dependsOn: [], config: { prompt: 'Create an executive Lakeview dashboard showing: monthly cost trends, data volume growth, active users, and key business KPIs. Include filters for date range and business unit.' } as PromptStepConfig },
      { id: 'dash_rt', name: 'Real-time Dashboard', type: 'claude_prompt', dependsOn: [], config: { prompt: 'Create a real-time monitoring Lakeview dashboard showing: streaming pipeline throughput, data freshness metrics, alert status, and SLA compliance. Auto-refresh every 5 minutes.' } as PromptStepConfig },
      { id: 'validate', name: 'Validate Dashboards', type: 'validation', dependsOn: ['dash_ops', 'dash_exec', 'dash_rt'], config: { validators: [{ type: 'dashboard' }], autoDetect: true } as ValidationStepConfig },
    ],
  ),
];

// -- Category config --

const CATEGORIES = [
  { key: 'all', label: 'All' },
  { key: 'lakehouse', label: 'Lakehouse' },
  { key: 'agent', label: 'Agent' },
  { key: 'pipeline', label: 'Pipeline' },
  { key: 'custom', label: 'Custom' },
] as const;

const categoryIcons: Record<string, React.ReactNode> = {
  lakehouse: <Database size={12} />,
  agent: <Bot size={12} />,
  pipeline: <Zap size={12} />,
  custom: <Palette size={12} />,
};

// -- Props --

interface TemplateLibraryProps {
  onSelect: (template: WorkflowTemplate) => void;
  onClose?: () => void;
  standalone?: boolean;
}

const TemplateLibrary: React.FC<TemplateLibraryProps> = ({ onSelect, onClose, standalone }) => {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [dbTemplates, setDbTemplates] = useState<WorkflowTemplate[]>([]);
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [editorTemplate, setEditorTemplate] = useState<WorkflowTemplate | null | undefined>(undefined);
  const [refreshKey, setRefreshKey] = useState(0);

  const showEditor = editorTemplate !== undefined;

  const refreshTemplates = useCallback(() => {
    setRefreshKey((k) => k + 1);
  }, []);

  // Load user-saved templates from DB
  useEffect(() => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    const filters: WorkflowTemplateFilters = {};
    if (category !== 'all') filters.category = category;
    if (search.trim()) filters.search = search.trim();
    api.listTemplates(filters).then((templates: WorkflowTemplate[]) => {
      setDbTemplates(templates);
    }).catch(() => { /* ignore */ });
  }, [category, search, refreshKey]);

  const allTemplates = useMemo(() => {
    let combined = [...BUILTIN_TEMPLATES, ...dbTemplates];
    if (category !== 'all') {
      combined = combined.filter((t) => t.category === category);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      combined = combined.filter((t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q))
      );
    }
    return combined;
  }, [dbTemplates, category, search]);

  const handleDelete = useCallback(async (id: string) => {
    const api = (window as any).workflowAPI;
    if (!api) return;
    await api.deleteTemplate(id);
    setDbTemplates((prev) => prev.filter((t) => t.id !== id));
    setDeleteConfirm(null);
  }, []);

  const isBuiltin = (id: string) => id.startsWith('builtin_');

  const content = (
    <>
        {/* Header */}
        <div style={styles.header}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LayoutGrid size={14} style={{ color: 'var(--accent)' }} />
            <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>Template Library</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              style={styles.createBtn}
              onClick={() => setEditorTemplate(null)}
            >
              <Plus size={12} />
              Create Template
            </button>
            {!standalone && onClose && (
              <button style={styles.closeButton} onClick={onClose}>
                <X size={14} />
              </button>
            )}
          </div>
        </div>

        {/* Search */}
        <div style={styles.searchBar}>
          <Search size={13} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
          <input
            style={styles.searchInput}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search templates..."
            autoFocus
          />
        </div>

        {/* Category tabs */}
        <div style={styles.tabs}>
          {CATEGORIES.map((cat) => (
            <button
              key={cat.key}
              style={{
                ...styles.tab,
                background: category === cat.key ? 'var(--accent)' : 'transparent',
                color: category === cat.key ? '#FFFFFF' : 'var(--text-secondary)',
                borderColor: category === cat.key ? 'var(--accent)' : 'var(--border)',
              }}
              onClick={() => setCategory(cat.key)}
            >
              {cat.key !== 'all' && categoryIcons[cat.key]}
              {cat.label}
            </button>
          ))}
        </div>

        {/* Grid */}
        <div style={styles.grid}>
          {allTemplates.length === 0 && (
            <div style={styles.empty}>No templates found.</div>
          )}
          {allTemplates.map((template) => (
            <div
              key={template.id}
              style={styles.card}
              onClick={() => standalone ? setEditorTemplate(template) : onSelect(template)}
            >
              <div style={styles.cardHeader}>
                <span style={styles.cardName}>{template.name}</span>
                <span style={styles.categoryBadge}>
                  {categoryIcons[template.category] || <Tag size={10} />}
                  {template.category}
                </span>
              </div>
              <p style={styles.cardDesc}>
                {template.description.length > 120
                  ? template.description.slice(0, 120) + '...'
                  : template.description}
              </p>
              <div style={styles.cardFooter}>
                <div style={styles.tagRow}>
                  {template.tags.slice(0, 3).map((tag) => (
                    <span key={tag} style={styles.tagChip}>{tag}</span>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  {template.usageCount > 0 && (
                    <span style={styles.usageCount}>{template.usageCount} uses</span>
                  )}
                  {isBuiltin(template.id) ? (
                    <button
                      style={styles.actionBtn}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditorTemplate({ ...template, id: '', name: `${template.name} (Copy)` });
                      }}
                      title="Duplicate as custom template"
                    >
                      <Copy size={11} />
                    </button>
                  ) : (
                    <>
                      <button
                        style={styles.actionBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditorTemplate(template);
                        }}
                        title="Edit template"
                      >
                        <Edit2 size={11} />
                      </button>
                      <button
                        style={styles.actionBtn}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditorTemplate({ ...template, id: '', name: `${template.name} (Copy)` });
                        }}
                        title="Duplicate template"
                      >
                        <Copy size={11} />
                      </button>
                      {deleteConfirm === template.id ? (
                        <div style={{ display: 'flex', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                          <button
                            style={styles.confirmDeleteBtn}
                            onClick={() => handleDelete(template.id)}
                          >
                            Confirm
                          </button>
                          <button
                            style={styles.cancelDeleteBtn}
                            onClick={() => setDeleteConfirm(null)}
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          style={styles.deleteBtn}
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteConfirm(template.id);
                          }}
                          title="Delete template"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>

    {showEditor && (
      <TemplateEditor
        template={editorTemplate}
        onSave={refreshTemplates}
        onClose={() => setEditorTemplate(undefined)}
      />
    )}
    </>
  );

  if (standalone) {
    return <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{content}</div>;
  }

  return (
    <div style={styles.overlay} onClick={onClose}>
      <div style={styles.modal} onClick={(e) => e.stopPropagation()}>
        {content}
      </div>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  overlay: {
    position: 'fixed',
    inset: 0,
    background: 'rgba(0, 0, 0, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1100,
  },
  modal: {
    width: 600,
    maxHeight: '80vh',
    background: 'var(--bg-l1)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 16px',
    borderBottom: '1px solid var(--border)',
  },
  closeButton: {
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
  },
  searchBar: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '8px 16px',
    borderBottom: '1px solid var(--border)',
  },
  searchInput: {
    flex: 1,
    background: 'transparent',
    border: 'none',
    outline: 'none',
    fontSize: 13,
    color: 'var(--text-primary)',
    fontFamily: 'inherit',
  },
  tabs: {
    display: 'flex',
    gap: 4,
    padding: '8px 16px',
    borderBottom: '1px solid var(--border)',
    flexWrap: 'wrap' as const,
  },
  tab: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '4px 10px',
    fontSize: 11,
    fontWeight: 500,
    border: '1px solid var(--border)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'all 0.15s ease',
  },
  grid: {
    flex: 1,
    overflowY: 'auto',
    padding: 16,
    display: 'grid',
    gridTemplateColumns: '1fr 1fr',
    gap: 10,
    alignContent: 'start',
  },
  empty: {
    gridColumn: '1 / -1',
    textAlign: 'center' as const,
    color: 'var(--text-muted)',
    fontSize: 12,
    padding: 24,
  },
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    padding: 12,
    background: 'var(--bg-l0)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    cursor: 'pointer',
    transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
  },
  cardHeader: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  cardName: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--text-primary)',
  },
  categoryBadge: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    fontSize: 10,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    padding: '2px 6px',
    borderRadius: 3,
    textTransform: 'capitalize' as const,
  },
  cardDesc: {
    fontSize: 11,
    color: 'var(--text-secondary)',
    lineHeight: 1.4,
    margin: 0,
  },
  cardFooter: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  tagRow: {
    display: 'flex',
    gap: 4,
    flexWrap: 'wrap' as const,
  },
  tagChip: {
    fontSize: 9,
    padding: '1px 5px',
    borderRadius: 3,
    background: 'var(--bg-l2)',
    color: 'var(--text-muted)',
    border: '1px solid var(--border)',
  },
  usageCount: {
    fontSize: 10,
    color: 'var(--text-muted)',
  },
  createBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '4px 10px',
    fontSize: 11,
    fontWeight: 500,
    color: 'var(--accent)',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    border: '1px solid color-mix(in srgb, var(--accent) 30%, transparent)',
    borderRadius: 4,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  actionBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 20,
    height: 20,
    background: 'transparent',
    border: 'none',
    borderRadius: 3,
    color: 'var(--text-muted)',
    cursor: 'pointer',
  },
  deleteBtn: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 20,
    height: 20,
    background: 'transparent',
    border: 'none',
    borderRadius: 3,
    color: 'var(--text-muted)',
    cursor: 'pointer',
  },
  confirmDeleteBtn: {
    fontSize: 10,
    padding: '2px 6px',
    background: 'var(--error)',
    color: '#FFFFFF',
    border: 'none',
    borderRadius: 3,
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontWeight: 600,
  },
  cancelDeleteBtn: {
    fontSize: 10,
    padding: '2px 6px',
    background: 'transparent',
    color: 'var(--text-muted)',
    border: '1px solid var(--border)',
    borderRadius: 3,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
};

export default TemplateLibrary;
