import Database from 'better-sqlite3';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import type { Prompt, PromptFilters } from '../../shared/types';

/** Row shape as stored in SQLite */
interface PromptRow {
  id: string;
  title: string;
  body: string;
  category: string;
  tags: string;
  pinned: number;
  created_at: number;
  updated_at: number;
  usage_count: number;
}

function rowToPrompt(row: PromptRow): Prompt {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    category: row.category,
    tags: JSON.parse(row.tags),
    pinned: row.pinned === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    usageCount: row.usage_count,
  };
}

export class PromptDatabase {
  private db: Database.Database;

  constructor(dbPath?: string) {
    const dir = dbPath
      ? path.dirname(dbPath)
      : path.join(homedir(), '.skillforge');
    mkdirSync(dir, { recursive: true });

    const fullPath = dbPath ?? path.join(dir, 'prompts.db');
    this.db = new Database(fullPath);
    this.db.pragma('journal_mode = WAL');
    this.migrate();
    this.seedEvalPromptsIfNeeded();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS prompts (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        category TEXT DEFAULT '',
        tags TEXT DEFAULT '[]',
        pinned INTEGER DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        usage_count INTEGER DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_prompts_category ON prompts(category);
      CREATE INDEX IF NOT EXISTS idx_prompts_pinned ON prompts(pinned);
    `);
  }

  /**
   * Seed the Prompt Catalog with eval-specific prompt templates.
   * Uses title matching to avoid duplicates on subsequent startups.
   */
  private seedEvalPromptsIfNeeded(): void {
    const EVAL_PROMPTS: Array<{ title: string; body: string; category: string; tags: string[] }> = [
      {
        title: 'Create a Databricks Job',
        body: [
          'Create a Databricks job that runs a Python notebook on a schedule.',
          '',
          'The job should:',
          '- Use a job cluster with the latest LTS Databricks Runtime',
          '- Run the notebook /Workspace/Users/me/etl_pipeline',
          '- Execute on a cron schedule: every day at 8 AM UTC',
          '- Include email notifications on failure',
          '- Set a timeout of 30 minutes',
        ].join('\n'),
        category: 'Jobs',
        tags: ['jobs', 'scheduling'],
      },
      {
        title: 'Build a DLT Pipeline',
        body: [
          'Build a Delta Live Tables pipeline using Python declarative syntax.',
          '',
          'The pipeline should:',
          '- Read raw CSV data from a cloud storage volume',
          '- Create a bronze streaming table with raw data',
          '- Create a silver table with cleaned and validated data (apply expectations for data quality)',
          '- Create a gold materialized view with business-level aggregations',
          '- Follow the medallion architecture pattern',
        ].join('\n'),
        category: 'Pipelines',
        tags: ['dlt', 'streaming'],
      },
      {
        title: 'Query Unity Catalog',
        body: [
          'Write SQL to explore and query objects in Unity Catalog.',
          '',
          'Perform the following:',
          '- List all catalogs the current user has access to',
          '- List schemas within the main catalog',
          '- Show table details including column types and comments',
          '- Query the INFORMATION_SCHEMA to find tables with specific tags',
          '- Grant SELECT permission on a table to a group',
        ].join('\n'),
        category: 'Catalog',
        tags: ['unity-catalog', 'governance'],
      },
      {
        title: 'Deploy with Asset Bundles',
        body: [
          'Set up a Databricks Asset Bundle (DABs) project for CI/CD deployment.',
          '',
          'The bundle should:',
          '- Define a databricks.yml with dev and prod targets',
          '- Include a job resource with a Python task',
          '- Configure workspace paths and artifact locations per environment',
          '- Include variable substitution for environment-specific settings',
          '- Add a pipeline resource alongside the job',
        ].join('\n'),
        category: 'Deployment',
        tags: ['dabs', 'terraform'],
      },
      {
        title: 'Create a RAG Application',
        body: [
          'Build a Retrieval-Augmented Generation (RAG) application on Databricks.',
          '',
          'The application should:',
          '- Create a Vector Search index from a Delta table with documentation',
          '- Use a Foundation Model API endpoint for embeddings',
          '- Implement a retrieval function that queries the vector index',
          '- Build a chain that combines retrieved context with a user question',
          '- Deploy as a Model Serving endpoint with MLflow',
        ].join('\n'),
        category: 'AI/ML',
        tags: ['rag', 'agents'],
      },
      // -- Evaluation Workflow Templates --
      // These match the workflow in SKILL.md so Claude follows the evaluation pipeline.
      {
        title: 'Full Evaluation (L1-L5)',
        body: [
          'Evaluate the skill following this workflow:',
          '',
          '1. Authenticate: call authenticate_workspace if ~/.dse/config.yaml does not exist',
          '2. Discover: call discover_skill on the skill directory to confirm it has a valid SKILL.md',
          '3. Run L1 Unit Tests: call run_unit_tests — validates syntax, MCP tool references, user pytest tests',
          '4. Run L2 Integration Tests: call run_integration_tests — workspace connectivity, user integration tests',
          '5. Run L3 Static Eval: call run_static_eval — LLM judge scores the SKILL.md across 10 quality dimensions',
          '6. Run L4 Thinking Eval: call run_thinking_eval — evaluates agent reasoning (efficiency, clarity, recovery, completeness)',
          '7. Run L5 Output Eval: call run_output_eval — controlled WITH vs WITHOUT experiment, asset verification',
          '8. Generate Report: call generate_report with all level results to produce an HTML report',
          '',
          'Present a summary table of all level scores, highlight failures, and suggest improvements.',
          'If any level fails, explain WHY and what to fix in the SKILL.md.',
        ].join('\n'),
        category: 'Evaluation',
        tags: ['eval', 'full', 'all-levels'],
      },
      {
        title: 'Quick Check (L1 + L3)',
        body: [
          'Run a quick skill quality check (no agent execution needed):',
          '',
          '1. Authenticate if needed: call authenticate_workspace',
          '2. Discover: call discover_skill on the skill directory',
          '3. Run L1: call run_unit_tests — syntax validation, tool checks, user unit tests',
          '4. Run L3: call run_static_eval — LLM judge scores document quality on 10 dimensions',
          '5. Generate Report: call generate_report with L1 and L3 results',
          '',
          'Present scores and highlight any dimensions scoring below 6/10.',
        ].join('\n'),
        category: 'Evaluation',
        tags: ['eval', 'quick', 'static'],
      },
      {
        title: 'Behavioral Test (L4 + L5)',
        body: [
          'Run behavioral evaluation with real agent execution:',
          '',
          '1. Authenticate if needed: call authenticate_workspace',
          '2. Discover: call discover_skill on the skill directory',
          '3. Run L4: call run_thinking_eval — assess agent reasoning quality and efficiency',
          '4. Run L5: call run_output_eval — WITH vs WITHOUT controlled experiment',
          '5. Generate Report: call generate_report with L4 and L5 results',
          '',
          'Requires ground_truth.yaml test cases. Takes several minutes per test case.',
          'Present WITH vs WITHOUT classifications: POSITIVE, REGRESSION, NEEDS_SKILL, NEUTRAL.',
        ].join('\n'),
        category: 'Evaluation',
        tags: ['eval', 'behavioral', 'agent'],
      },
      {
        title: 'Version Comparison',
        body: [
          'Evaluate the current skill and compare against a tagged baseline:',
          '',
          '1. Authenticate if needed: call authenticate_workspace',
          '2. Call compare_versions with the skill directory and baseline_version_label',
          '   This runs the full evaluation suite and compares against the tagged baseline.',
          '3. Present per-level score deltas, list regressions and improvements.',
          '4. Classify overall result: IMPROVED, REGRESSED, or UNCHANGED.',
          '',
          'If no baseline is tagged yet, suggest running a full eval first then tagging with tag_version.',
        ].join('\n'),
        category: 'Evaluation',
        tags: ['eval', 'comparison', 'version'],
      },
    ];

    for (const seed of EVAL_PROMPTS) {
      const existing = this.db.prepare(
        'SELECT id FROM prompts WHERE title = ? AND category = ?'
      ).get(seed.title, seed.category) as { id: string } | undefined;

      if (!existing) {
        this.createPrompt(seed);
      }
    }
  }

  createPrompt(input: Partial<Prompt> & { title: string; body: string }): Prompt {
    const now = Date.now();
    const id = randomUUID();
    const row: PromptRow = {
      id,
      title: input.title,
      body: input.body,
      category: input.category ?? '',
      tags: JSON.stringify(input.tags ?? []),
      pinned: input.pinned ? 1 : 0,
      created_at: now,
      updated_at: now,
      usage_count: 0,
    };

    this.db.prepare(`
      INSERT INTO prompts (id, title, body, category, tags, pinned, created_at, updated_at, usage_count)
      VALUES (@id, @title, @body, @category, @tags, @pinned, @created_at, @updated_at, @usage_count)
    `).run(row);

    return rowToPrompt(row);
  }

  getPrompt(id: string): Prompt | null {
    const row = this.db.prepare('SELECT * FROM prompts WHERE id = ?').get(id) as PromptRow | undefined;
    return row ? rowToPrompt(row) : null;
  }

  listPrompts(filters?: PromptFilters): Prompt[] {
    const conditions: string[] = [];
    const params: Record<string, unknown> = {};

    if (filters?.category) {
      params.category = filters.category;
      conditions.push('category = @category');
    }

    if (filters?.search) {
      params.search = `%${filters.search}%`;
      conditions.push('(title LIKE @search OR body LIKE @search OR category LIKE @search)');
    }

    if (filters?.tags && filters.tags.length > 0) {
      const tagConditions = filters.tags.map((tag, i) => {
        params[`tag_${i}`] = `%"${tag}"%`;
        return `tags LIKE @tag_${i}`;
      });
      conditions.push(`(${tagConditions.join(' OR ')})`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `SELECT * FROM prompts ${where} ORDER BY pinned DESC, usage_count DESC, updated_at DESC`;

    const rows = this.db.prepare(sql).all(params) as PromptRow[];
    return rows.map(rowToPrompt);
  }

  updatePrompt(id: string, updates: Partial<Prompt>): Prompt | null {
    const existing = this.getPrompt(id);
    if (!existing) return null;

    const now = Date.now();
    const sets: string[] = ['updated_at = @updated_at'];
    const params: Record<string, unknown> = { id, updated_at: now };

    if (updates.title !== undefined) {
      sets.push('title = @title');
      params.title = updates.title;
    }
    if (updates.body !== undefined) {
      sets.push('body = @body');
      params.body = updates.body;
    }
    if (updates.category !== undefined) {
      sets.push('category = @category');
      params.category = updates.category;
    }
    if (updates.tags !== undefined) {
      sets.push('tags = @tags');
      params.tags = JSON.stringify(updates.tags);
    }
    if (updates.pinned !== undefined) {
      sets.push('pinned = @pinned');
      params.pinned = updates.pinned ? 1 : 0;
    }

    this.db.prepare(`UPDATE prompts SET ${sets.join(', ')} WHERE id = @id`).run(params);
    return this.getPrompt(id);
  }

  deletePrompt(id: string): boolean {
    const result = this.db.prepare('DELETE FROM prompts WHERE id = ?').run(id);
    return result.changes > 0;
  }

  incrementUsage(id: string): Prompt | null {
    const now = Date.now();
    this.db.prepare(
      'UPDATE prompts SET usage_count = usage_count + 1, updated_at = @now WHERE id = @id'
    ).run({ id, now });
    return this.getPrompt(id);
  }

  getCategories(): string[] {
    const rows = this.db.prepare(
      "SELECT DISTINCT category FROM prompts WHERE category != '' ORDER BY category"
    ).all() as { category: string }[];
    return rows.map((r) => r.category);
  }

  close(): void {
    this.db.close();
  }
}
