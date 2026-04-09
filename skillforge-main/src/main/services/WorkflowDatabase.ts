import Database from 'better-sqlite3';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import type {
  Workflow,
  WorkflowStep,
  DetectedAsset,
  WorkflowCheckpoint,
  WorkflowTemplate,
  WorkflowTemplateFilters,
  WorkflowComparison,
  WorkflowCostSummary,
  WorkflowAggregateStats,
  WorkflowStatus,
  WorkflowStepType,
  WorkflowStepStatus,
  AssetType,
  AssetConfidence,
  AssetRunStatus,
  WorkflowFilters,
  SkillVersion,
  GroundTruth,
  GroundTruthResult,
  JudgeVerdict,
} from '../../shared/types';

// -- Row shapes as stored in SQLite --

interface WorkflowRow {
  id: string;
  name: string;
  description: string;
  definition_json: string;
  skill_id: string | null;
  skill_name: string | null;
  skill_version_id: string | null;
  status: string;
  total_steps: number;
  completed_steps: number;
  variables_json: string;
  composite_score: number | null;
  score_breakdown_json: string | null;
  max_concurrent_steps: number;
  created_at: number;
  completed_at: number | null;
  resumed_at: number | null;
  run_id: string | null;
  run_dir: string | null;
  project_dir: string | null;
}

interface SkillVersionRow {
  id: string;
  skill_id: string;
  skill_name: string;
  version: string;
  body: string;
  source: string;
  created_at: number;
}

interface StepRow {
  id: string;
  workflow_id: string;
  step_def_id: string;
  name: string;
  type: string;
  depends_on_json: string;
  config_json: string;
  status: string;
  started_at: number | null;
  completed_at: number | null;
  duration_ms: number | null;
  output_text: string | null;
  output_json: string | null;
  error_message: string | null;
  score: number | null;
  score_details_json: string | null;
  eval_session_id: string | null;
  retry_count: number;
  max_retries: number;
  total_tokens: number | null;
  input_tokens: number | null;
  output_tokens: number | null;
  tool_events_json: string | null;
  session_id: string | null;
}

interface AssetRow {
  id: string;
  workflow_id: string;
  step_id: string;
  asset_type: string;
  asset_id: string;
  asset_name: string | null;
  asset_url: string | null;
  created_by_tool: string;
  detection_layer: number;
  confidence: string;
  created_at: number;
  run_status: string;
  validated_at: number | null;
  validation_passed: number | null;
  validation_details_json: string | null;
}

interface CheckpointRow {
  id: string;
  workflow_id: string;
  step_def_id: string | null;
  state_json: string;
  created_at: number;
}

interface TemplateRow {
  id: string;
  name: string;
  description: string;
  definition_json: string;
  category: string;
  tags: string;
  usage_count: number;
  created_at: number;
  updated_at: number;
}

interface ComparisonRow {
  id: string;
  name: string;
  definition_json: string;
  workflow_a_id: string;
  workflow_b_id: string;
  skill_a_id: string | null;
  skill_a_name: string | null;
  skill_b_id: string | null;
  skill_b_name: string | null;
  status: string;
  winner: string | null;
  score_a: number | null;
  score_b: number | null;
  comparison_json: string | null;
  created_at: number;
  completed_at: number | null;
}

interface JudgeVerdictRow {
  id: string;
  comparison_id: string;
  perspective_id: string;
  perspective_name: string;
  score_a: number;
  score_b: number;
  winner: string;
  reasoning: string;
  strengths_a: string;
  weaknesses_a: string;
  strengths_b: string;
  weaknesses_b: string;
  dimension_scores_json: string;
  created_at: number;
}

interface GroundTruthRow {
  id: string;
  workflow_definition_id: string;
  name: string;
  description: string;
  expected_files_json: string;
  expected_assets_json: string;
  expected_output_patterns: string;
  created_from_run_id: string | null;
  created_at: number;
  updated_at: number;
}

interface GroundTruthResultRow {
  id: string;
  ground_truth_id: string;
  workflow_id: string;
  passed: number;
  score: number;
  file_checks_json: string;
  asset_checks_json: string;
  output_checks_json: string;
  checked_at: number;
}

interface ComparisonMetricsRow {
  id: string;
  comparison_id: string;
  time_a_ms: number | null;
  time_b_ms: number | null;
  time_delta_ms: number | null;
  time_delta_pct: number | null;
  tokens_a: number | null;
  tokens_b: number | null;
  token_delta: number | null;
  token_delta_pct: number | null;
  tools_a: number | null;
  tools_b: number | null;
  tools_unique_a: string | null;
  tools_unique_b: string | null;
  tools_overlap: string | null;
  quality_a: number | null;
  quality_b: number | null;
  quality_delta: number | null;
  winner: string | null;
  computed_at: number;
}

interface ComparisonSummaryRow {
  id: string;
  comparison_id: string;
  executive_summary: string | null;
  key_issues: string | null;
  suggested_improvements: string | null;
  merged_draft: string | null;
  action_items: string | null;
  generated_at: number;
}

interface WorkflowBatchRow {
  id: string;
  name: string;
  definition_json: string | null;
  skill_a_id: string | null;
  skill_a_name: string | null;
  skill_b_id: string | null;
  skill_b_name: string | null;
  prompt_count: number;
  completed_count: number;
  comparison_ids: string | null;
  status: string;
  win_rate: number | null;
  avg_quality_delta: number | null;
  avg_token_delta_pct: number | null;
  avg_time_delta_pct: number | null;
  created_at: number;
  completed_at: number | null;
}

// -- Row-to-object converters --

function rowToJudgeVerdict(row: JudgeVerdictRow): JudgeVerdict {
  return {
    id: row.id,
    comparisonId: row.comparison_id,
    perspectiveId: row.perspective_id,
    perspectiveName: row.perspective_name,
    scoreA: row.score_a,
    scoreB: row.score_b,
    winner: row.winner as 'a' | 'b' | 'tie',
    reasoning: row.reasoning,
    strengthsA: JSON.parse(row.strengths_a || '[]'),
    weaknessesA: JSON.parse(row.weaknesses_a || '[]'),
    strengthsB: JSON.parse(row.strengths_b || '[]'),
    weaknessesB: JSON.parse(row.weaknesses_b || '[]'),
    dimensionScores: JSON.parse(row.dimension_scores_json || '{}'),
    createdAt: row.created_at,
  };
}

function rowToGroundTruth(row: GroundTruthRow): GroundTruth {
  return {
    id: row.id,
    workflowDefinitionId: row.workflow_definition_id,
    name: row.name,
    description: row.description,
    expectedFiles: JSON.parse(row.expected_files_json || '[]'),
    expectedAssets: JSON.parse(row.expected_assets_json || '[]'),
    expectedOutputPatterns: JSON.parse(row.expected_output_patterns || '[]'),
    createdFromRunId: row.created_from_run_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToGroundTruthResult(row: GroundTruthResultRow): GroundTruthResult {
  return {
    id: row.id,
    groundTruthId: row.ground_truth_id,
    workflowId: row.workflow_id,
    passed: row.passed === 1,
    score: row.score,
    fileChecks: JSON.parse(row.file_checks_json || '[]'),
    assetChecks: JSON.parse(row.asset_checks_json || '[]'),
    outputChecks: JSON.parse(row.output_checks_json || '[]'),
    checkedAt: row.checked_at,
  };
}

function rowToWorkflow(row: WorkflowRow): Workflow {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    definitionJson: row.definition_json,
    skillId: row.skill_id,
    skillName: row.skill_name,
    skillVersionId: row.skill_version_id ?? null,
    status: row.status as WorkflowStatus,
    totalSteps: row.total_steps,
    completedSteps: row.completed_steps,
    variablesJson: row.variables_json,
    compositeScore: row.composite_score,
    scoreBreakdownJson: row.score_breakdown_json,
    maxConcurrentSteps: row.max_concurrent_steps,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    resumedAt: row.resumed_at,
    runId: row.run_id ?? null,
    runDir: row.run_dir ?? null,
    projectDir: row.project_dir ?? null,
  };
}

function rowToSkillVersion(row: SkillVersionRow): SkillVersion {
  return {
    id: row.id,
    skillId: row.skill_id,
    skillName: row.skill_name,
    version: row.version,
    body: row.body,
    source: row.source,
    createdAt: row.created_at,
  };
}

function rowToStep(row: StepRow): WorkflowStep {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    stepDefId: row.step_def_id,
    name: row.name,
    type: row.type as WorkflowStepType,
    dependsOnJson: row.depends_on_json,
    configJson: row.config_json,
    status: row.status as WorkflowStepStatus,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationMs: row.duration_ms,
    outputText: row.output_text,
    outputJson: row.output_json,
    errorMessage: row.error_message,
    score: row.score,
    scoreDetailsJson: row.score_details_json,
    evalSessionId: row.eval_session_id,
    retryCount: row.retry_count,
    maxRetries: row.max_retries,
    totalTokens: row.total_tokens ?? null,
    inputTokens: row.input_tokens ?? null,
    outputTokens: row.output_tokens ?? null,
    toolEventsJson: row.tool_events_json ?? null,
    sessionId: row.session_id ?? null,
  };
}

function rowToTemplate(row: TemplateRow): WorkflowTemplate {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    definitionJson: row.definition_json,
    category: row.category,
    tags: JSON.parse(row.tags || '[]'),
    usageCount: row.usage_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToComparison(row: ComparisonRow): WorkflowComparison {
  return {
    id: row.id,
    name: row.name,
    definitionJson: row.definition_json,
    workflowAId: row.workflow_a_id,
    workflowBId: row.workflow_b_id,
    skillAId: row.skill_a_id,
    skillAName: row.skill_a_name,
    skillBId: row.skill_b_id,
    skillBName: row.skill_b_name,
    status: row.status as WorkflowStatus,
    winner: row.winner as 'a' | 'b' | 'tie' | null,
    scoreA: row.score_a,
    scoreB: row.score_b,
    comparisonJson: row.comparison_json,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

function rowToAsset(row: AssetRow): DetectedAsset {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    stepId: row.step_id,
    assetType: row.asset_type as AssetType,
    assetId: row.asset_id,
    assetName: row.asset_name,
    assetUrl: row.asset_url ?? null,
    createdByTool: row.created_by_tool,
    detectionLayer: row.detection_layer as 1 | 2 | 3 | 4,
    confidence: row.confidence as AssetConfidence,
    createdAt: row.created_at,
    runStatus: row.run_status as AssetRunStatus,
    validatedAt: row.validated_at,
    validationPassed: row.validation_passed === null ? null : row.validation_passed === 1,
    validationDetailsJson: row.validation_details_json,
  };
}

function rowToCheckpoint(row: CheckpointRow): WorkflowCheckpoint {
  return {
    id: row.id,
    workflowId: row.workflow_id,
    stepDefId: row.step_def_id,
    stateJson: row.state_json,
    createdAt: row.created_at,
  };
}

function rowToComparisonMetrics(row: ComparisonMetricsRow) {
  return {
    id: row.id,
    comparisonId: row.comparison_id,
    timeAMs: row.time_a_ms,
    timeBMs: row.time_b_ms,
    timeDeltaMs: row.time_delta_ms,
    timeDeltaPct: row.time_delta_pct,
    tokensA: row.tokens_a,
    tokensB: row.tokens_b,
    tokenDelta: row.token_delta,
    tokenDeltaPct: row.token_delta_pct,
    toolsA: row.tools_a,
    toolsB: row.tools_b,
    toolsUniqueA: JSON.parse(row.tools_unique_a || '[]'),
    toolsUniqueB: JSON.parse(row.tools_unique_b || '[]'),
    toolsOverlap: JSON.parse(row.tools_overlap || '[]'),
    qualityA: row.quality_a,
    qualityB: row.quality_b,
    qualityDelta: row.quality_delta,
    winner: row.winner,
    computedAt: row.computed_at,
  };
}

function rowToComparisonSummary(row: ComparisonSummaryRow) {
  return {
    id: row.id,
    comparisonId: row.comparison_id,
    executiveSummary: row.executive_summary,
    keyIssues: JSON.parse(row.key_issues || '[]'),
    suggestedImprovements: JSON.parse(row.suggested_improvements || '[]'),
    mergedDraft: row.merged_draft ? JSON.parse(row.merged_draft) : null,
    actionItems: JSON.parse(row.action_items || '[]'),
    generatedAt: row.generated_at,
  };
}

function rowToBatch(row: WorkflowBatchRow) {
  return {
    id: row.id,
    name: row.name,
    definitionJson: row.definition_json,
    skillAId: row.skill_a_id,
    skillAName: row.skill_a_name,
    skillBId: row.skill_b_id,
    skillBName: row.skill_b_name,
    promptCount: row.prompt_count,
    completedCount: row.completed_count,
    comparisonIds: JSON.parse(row.comparison_ids || '[]'),
    status: row.status,
    winRate: row.win_rate,
    avgQualityDelta: row.avg_quality_delta,
    avgTokenDeltaPct: row.avg_token_delta_pct,
    avgTimeDeltaPct: row.avg_time_delta_pct,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

export class WorkflowDatabase {
  private db: Database.Database;

  constructor(dbPath?: string) {
    const dir = dbPath
      ? path.dirname(dbPath)
      : path.join(homedir(), '.skillforge');
    mkdirSync(dir, { recursive: true });

    const fullPath = dbPath ?? path.join(dir, 'eval.db');
    this.db = new Database(fullPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS eval_workflows (
        id                    TEXT PRIMARY KEY,
        name                  TEXT NOT NULL,
        description           TEXT NOT NULL DEFAULT '',
        definition_json       TEXT NOT NULL,
        skill_id              TEXT,
        skill_name            TEXT,
        status                TEXT NOT NULL DEFAULT 'pending',
        total_steps           INTEGER NOT NULL DEFAULT 0,
        completed_steps       INTEGER NOT NULL DEFAULT 0,
        variables_json        TEXT NOT NULL DEFAULT '{}',
        composite_score       REAL,
        score_breakdown_json  TEXT,
        max_concurrent_steps  INTEGER NOT NULL DEFAULT 3,
        created_at            INTEGER NOT NULL,
        completed_at          INTEGER,
        resumed_at            INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_workflows_status ON eval_workflows(status);
      CREATE INDEX IF NOT EXISTS idx_workflows_skill ON eval_workflows(skill_id);
      CREATE INDEX IF NOT EXISTS idx_workflows_created ON eval_workflows(created_at DESC);

      CREATE TABLE IF NOT EXISTS eval_workflow_steps (
        id                TEXT PRIMARY KEY,
        workflow_id       TEXT NOT NULL REFERENCES eval_workflows(id) ON DELETE CASCADE,
        step_def_id       TEXT NOT NULL,
        name              TEXT NOT NULL,
        type              TEXT NOT NULL,
        depends_on_json   TEXT NOT NULL DEFAULT '[]',
        config_json       TEXT NOT NULL,
        status            TEXT NOT NULL DEFAULT 'pending',
        started_at        INTEGER,
        completed_at      INTEGER,
        duration_ms       INTEGER,
        output_text       TEXT,
        output_json       TEXT,
        error_message     TEXT,
        score             REAL,
        score_details_json TEXT,
        eval_session_id   TEXT,
        retry_count       INTEGER NOT NULL DEFAULT 0,
        max_retries       INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_steps_workflow ON eval_workflow_steps(workflow_id);
      CREATE INDEX IF NOT EXISTS idx_workflow_steps_status ON eval_workflow_steps(status);

      CREATE TABLE IF NOT EXISTS eval_workflow_assets (
        id                      TEXT PRIMARY KEY,
        workflow_id              TEXT NOT NULL REFERENCES eval_workflows(id) ON DELETE CASCADE,
        step_id                  TEXT NOT NULL REFERENCES eval_workflow_steps(id) ON DELETE CASCADE,
        asset_type               TEXT NOT NULL,
        asset_id                 TEXT NOT NULL,
        asset_name               TEXT,
        created_by_tool          TEXT NOT NULL,
        detection_layer          INTEGER NOT NULL,
        confidence               TEXT NOT NULL DEFAULT 'medium',
        created_at               INTEGER NOT NULL,
        run_status               TEXT NOT NULL DEFAULT 'unknown',
        validated_at             INTEGER,
        validation_passed        INTEGER,
        validation_details_json  TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_assets_workflow ON eval_workflow_assets(workflow_id);
      CREATE INDEX IF NOT EXISTS idx_workflow_assets_step ON eval_workflow_assets(step_id);
      CREATE INDEX IF NOT EXISTS idx_workflow_assets_type ON eval_workflow_assets(asset_type);

      CREATE TABLE IF NOT EXISTS eval_workflow_checkpoints (
        id            TEXT PRIMARY KEY,
        workflow_id   TEXT NOT NULL REFERENCES eval_workflows(id) ON DELETE CASCADE,
        step_def_id   TEXT,
        state_json    TEXT NOT NULL,
        created_at    INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_workflow_checkpoints_workflow ON eval_workflow_checkpoints(workflow_id);

      CREATE TABLE IF NOT EXISTS eval_workflow_templates (
        id              TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        description     TEXT DEFAULT '',
        definition_json TEXT NOT NULL,
        category        TEXT DEFAULT 'custom',
        tags            TEXT DEFAULT '[]',
        usage_count     INTEGER DEFAULT 0,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_templates_category ON eval_workflow_templates(category);
      CREATE INDEX IF NOT EXISTS idx_templates_created ON eval_workflow_templates(created_at DESC);

      CREATE TABLE IF NOT EXISTS eval_workflow_comparisons (
        id              TEXT PRIMARY KEY,
        name            TEXT NOT NULL,
        definition_json TEXT NOT NULL,
        workflow_a_id   TEXT REFERENCES eval_workflows(id),
        workflow_b_id   TEXT REFERENCES eval_workflows(id),
        skill_a_id      TEXT,
        skill_a_name    TEXT,
        skill_b_id      TEXT,
        skill_b_name    TEXT,
        status          TEXT NOT NULL DEFAULT 'pending',
        winner          TEXT,
        score_a         REAL,
        score_b         REAL,
        comparison_json TEXT,
        created_at      INTEGER NOT NULL,
        completed_at    INTEGER
      );
    `);

    // Add token columns to steps table (safe for existing databases)
    try { this.db.exec('ALTER TABLE eval_workflow_steps ADD COLUMN total_tokens INTEGER'); } catch { /* column exists */ }
    try { this.db.exec('ALTER TABLE eval_workflow_steps ADD COLUMN input_tokens INTEGER'); } catch { /* column exists */ }
    try { this.db.exec('ALTER TABLE eval_workflow_steps ADD COLUMN output_tokens INTEGER'); } catch { /* column exists */ }
    try { this.db.exec('ALTER TABLE eval_workflow_steps ADD COLUMN tool_events_json TEXT'); } catch { /* column exists */ }
    try { this.db.exec('ALTER TABLE eval_workflow_steps ADD COLUMN session_id TEXT'); } catch { /* column exists */ }
    // Run isolation columns
    try { this.db.exec('ALTER TABLE eval_workflows ADD COLUMN run_id TEXT'); } catch { /* exists */ }
    try { this.db.exec('ALTER TABLE eval_workflows ADD COLUMN run_dir TEXT'); } catch { /* exists */ }
    try { this.db.exec('ALTER TABLE eval_workflows ADD COLUMN project_dir TEXT'); } catch { /* exists */ }

    // Add asset_url column to assets table (safe for existing databases)
    try { this.db.exec('ALTER TABLE eval_workflow_assets ADD COLUMN asset_url TEXT'); } catch { /* column exists */ }

    // Skill version tracking
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS skill_versions (
        id TEXT PRIMARY KEY,
        skill_id TEXT NOT NULL,
        skill_name TEXT NOT NULL,
        version TEXT NOT NULL,
        body TEXT NOT NULL,
        source TEXT DEFAULT 'unknown',
        created_at INTEGER NOT NULL,
        UNIQUE(skill_id, version)
      );
      CREATE INDEX IF NOT EXISTS idx_skill_versions_skill ON skill_versions(skill_id);
    `);
    try { this.db.exec('ALTER TABLE eval_workflows ADD COLUMN skill_version_id TEXT'); } catch { /* exists */ }

    // Ground truth tables
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS ground_truths (
        id                       TEXT PRIMARY KEY,
        workflow_definition_id   TEXT NOT NULL,
        name                     TEXT NOT NULL,
        description              TEXT DEFAULT '',
        expected_files_json      TEXT DEFAULT '[]',
        expected_assets_json     TEXT DEFAULT '[]',
        expected_output_patterns TEXT DEFAULT '[]',
        created_from_run_id      TEXT,
        created_at               INTEGER NOT NULL,
        updated_at               INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ground_truths_def ON ground_truths(workflow_definition_id);

      CREATE TABLE IF NOT EXISTS ground_truth_results (
        id                TEXT PRIMARY KEY,
        ground_truth_id   TEXT NOT NULL REFERENCES ground_truths(id) ON DELETE CASCADE,
        workflow_id       TEXT NOT NULL REFERENCES eval_workflows(id) ON DELETE CASCADE,
        passed            INTEGER NOT NULL,
        score             REAL NOT NULL,
        file_checks_json  TEXT DEFAULT '[]',
        asset_checks_json TEXT DEFAULT '[]',
        output_checks_json TEXT DEFAULT '[]',
        checked_at        INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_gt_results_gt ON ground_truth_results(ground_truth_id);
      CREATE INDEX IF NOT EXISTS idx_gt_results_workflow ON ground_truth_results(workflow_id);
    `);

    // Judge verdicts table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS judge_verdicts (
        id                    TEXT PRIMARY KEY,
        comparison_id         TEXT NOT NULL,
        perspective_id        TEXT NOT NULL,
        perspective_name      TEXT NOT NULL,
        score_a               REAL NOT NULL,
        score_b               REAL NOT NULL,
        winner                TEXT NOT NULL,
        reasoning             TEXT NOT NULL,
        strengths_a           TEXT DEFAULT '[]',
        weaknesses_a          TEXT DEFAULT '[]',
        strengths_b           TEXT DEFAULT '[]',
        weaknesses_b          TEXT DEFAULT '[]',
        dimension_scores_json TEXT DEFAULT '{}',
        created_at            INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_judge_verdicts_comparison ON judge_verdicts(comparison_id);

      CREATE TABLE IF NOT EXISTS judge_syntheses (
        id TEXT PRIMARY KEY,
        comparison_id TEXT NOT NULL,
        overall_winner TEXT NOT NULL,
        overall_score_a REAL NOT NULL,
        overall_score_b REAL NOT NULL,
        summary TEXT NOT NULL,
        key_strengths_a TEXT DEFAULT '[]',
        key_strengths_b TEXT DEFAULT '[]',
        key_weaknesses_a TEXT DEFAULT '[]',
        key_weaknesses_b TEXT DEFAULT '[]',
        recommendation TEXT DEFAULT '',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_judge_syntheses_comparison ON judge_syntheses(comparison_id);
    `);

    // Custom judge perspectives
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS custom_judge_perspectives (
        id                  TEXT PRIMARY KEY,
        name                TEXT NOT NULL,
        description         TEXT NOT NULL,
        evaluation_criteria TEXT NOT NULL,
        created_at          INTEGER NOT NULL,
        updated_at          INTEGER NOT NULL
      );
    `);

    // Add prompt_template and model columns to custom perspectives
    try { this.db.exec('ALTER TABLE custom_judge_perspectives ADD COLUMN prompt_template TEXT'); } catch { /* exists */ }
    try { this.db.exec('ALTER TABLE custom_judge_perspectives ADD COLUMN model TEXT'); } catch { /* exists */ }

    // Comparison metrics table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_comparison_metrics (
        id TEXT PRIMARY KEY,
        comparison_id TEXT NOT NULL,
        time_a_ms INTEGER,
        time_b_ms INTEGER,
        time_delta_ms INTEGER,
        time_delta_pct REAL,
        tokens_a INTEGER,
        tokens_b INTEGER,
        token_delta INTEGER,
        token_delta_pct REAL,
        tools_a INTEGER,
        tools_b INTEGER,
        tools_unique_a TEXT,
        tools_unique_b TEXT,
        tools_overlap TEXT,
        quality_a REAL,
        quality_b REAL,
        quality_delta REAL,
        winner TEXT,
        computed_at INTEGER,
        FOREIGN KEY (comparison_id) REFERENCES eval_workflow_comparisons(id)
      );
      CREATE INDEX IF NOT EXISTS idx_comparison_metrics_comparison ON workflow_comparison_metrics(comparison_id);
    `);

    // Comparison summaries table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_comparison_summaries (
        id TEXT PRIMARY KEY,
        comparison_id TEXT NOT NULL,
        executive_summary TEXT,
        key_issues TEXT,
        suggested_improvements TEXT,
        merged_draft TEXT,
        action_items TEXT,
        generated_at INTEGER,
        FOREIGN KEY (comparison_id) REFERENCES eval_workflow_comparisons(id)
      );
      CREATE INDEX IF NOT EXISTS idx_comparison_summaries_comparison ON workflow_comparison_summaries(comparison_id);
    `);

    // Workflow batches table
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workflow_batches (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        definition_json TEXT,
        skill_a_id TEXT,
        skill_a_name TEXT,
        skill_b_id TEXT,
        skill_b_name TEXT,
        prompt_count INTEGER DEFAULT 0,
        completed_count INTEGER DEFAULT 0,
        comparison_ids TEXT,
        status TEXT DEFAULT 'pending',
        win_rate REAL,
        avg_quality_delta REAL,
        avg_token_delta_pct REAL,
        avg_time_delta_pct REAL,
        created_at INTEGER,
        completed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_batches_status ON workflow_batches(status);
      CREATE INDEX IF NOT EXISTS idx_batches_created ON workflow_batches(created_at DESC);
    `);

    // MLflow integration columns for eval suite bridge
    try { this.db.exec('ALTER TABLE eval_workflows ADD COLUMN mlflow_run_id TEXT'); } catch { /* exists */ }
    try { this.db.exec('ALTER TABLE eval_workflow_steps ADD COLUMN eval_level TEXT'); } catch { /* exists */ }
    try { this.db.exec('ALTER TABLE skill_versions ADD COLUMN version_label TEXT'); } catch { /* exists */ }
    try { this.db.exec('ALTER TABLE skill_versions ADD COLUMN mlflow_run_id TEXT'); } catch { /* exists */ }

    // Index for MLflow run lookups
    try { this.db.exec('CREATE INDEX IF NOT EXISTS idx_workflows_mlflow ON eval_workflows(mlflow_run_id)'); } catch { /* exists */ }
  }

  // -- Workflow CRUD --

  createWorkflow(input: {
    id?: string;
    name: string;
    description?: string;
    definitionJson: string;
    skillId?: string | null;
    skillName?: string | null;
    skillVersionId?: string | null;
    status?: WorkflowStatus;
    totalSteps?: number;
    variablesJson?: string;
    maxConcurrentSteps?: number;
    runId?: string | null;
    runDir?: string | null;
    projectDir?: string | null;
  }): Workflow {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: WorkflowRow = {
      id,
      name: input.name,
      description: input.description ?? '',
      definition_json: input.definitionJson,
      skill_id: input.skillId ?? null,
      skill_name: input.skillName ?? null,
      skill_version_id: input.skillVersionId ?? null,
      status: input.status ?? 'pending',
      total_steps: input.totalSteps ?? 0,
      completed_steps: 0,
      variables_json: input.variablesJson ?? '{}',
      composite_score: null,
      score_breakdown_json: null,
      max_concurrent_steps: input.maxConcurrentSteps ?? 3,
      created_at: now,
      completed_at: null,
      resumed_at: null,
      run_id: input.runId ?? null,
      run_dir: input.runDir ?? null,
      project_dir: input.projectDir ?? null,
    };

    this.db.prepare(`
      INSERT INTO eval_workflows (id, name, description, definition_json, skill_id, skill_name,
                                  skill_version_id,
                                  status, total_steps, completed_steps, variables_json,
                                  composite_score, score_breakdown_json, max_concurrent_steps,
                                  created_at, completed_at, resumed_at,
                                  run_id, run_dir, project_dir)
      VALUES (@id, @name, @description, @definition_json, @skill_id, @skill_name,
              @skill_version_id,
              @status, @total_steps, @completed_steps, @variables_json,
              @composite_score, @score_breakdown_json, @max_concurrent_steps,
              @created_at, @completed_at, @resumed_at,
              @run_id, @run_dir, @project_dir)
    `).run(row);

    return rowToWorkflow(row);
  }

  getWorkflow(id: string): Workflow | null {
    const row = this.db.prepare('SELECT * FROM eval_workflows WHERE id = ?').get(id) as WorkflowRow | undefined;
    return row ? rowToWorkflow(row) : null;
  }

  listWorkflows(filters?: WorkflowFilters): Workflow[] {
    const conditions: string[] = [];
    const params: Record<string, unknown> = {};

    if (filters?.status) {
      conditions.push('status = @status');
      params.status = filters.status;
    }
    if (filters?.skillId) {
      conditions.push('skill_id = @skill_id');
      params.skill_id = filters.skillId;
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `SELECT * FROM eval_workflows ${where} ORDER BY created_at DESC`;

    const rows = this.db.prepare(sql).all(params) as WorkflowRow[];
    return rows.map(rowToWorkflow);
  }

  updateWorkflow(id: string, updates: Partial<Pick<Workflow, 'status' | 'completedSteps' | 'compositeScore' | 'scoreBreakdownJson' | 'completedAt' | 'resumedAt' | 'variablesJson'>>): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { id };

    if (updates.status !== undefined) {
      sets.push('status = @status');
      params.status = updates.status;
    }
    if (updates.completedSteps !== undefined) {
      sets.push('completed_steps = @completed_steps');
      params.completed_steps = updates.completedSteps;
    }
    if (updates.compositeScore !== undefined) {
      sets.push('composite_score = @composite_score');
      params.composite_score = updates.compositeScore;
    }
    if (updates.scoreBreakdownJson !== undefined) {
      sets.push('score_breakdown_json = @score_breakdown_json');
      params.score_breakdown_json = updates.scoreBreakdownJson;
    }
    if (updates.completedAt !== undefined) {
      sets.push('completed_at = @completed_at');
      params.completed_at = updates.completedAt;
    }
    if (updates.resumedAt !== undefined) {
      sets.push('resumed_at = @resumed_at');
      params.resumed_at = updates.resumedAt;
    }
    if (updates.variablesJson !== undefined) {
      sets.push('variables_json = @variables_json');
      params.variables_json = updates.variablesJson;
    }

    if (sets.length === 0) return;

    this.db.prepare(`UPDATE eval_workflows SET ${sets.join(', ')} WHERE id = @id`).run(params);
  }

  deleteWorkflow(id: string): boolean {
    const result = this.db.prepare('DELETE FROM eval_workflows WHERE id = ?').run(id);
    return result.changes > 0;
  }

  // -- Step CRUD --

  createStep(input: {
    id?: string;
    workflowId: string;
    stepDefId: string;
    name: string;
    type: WorkflowStepType;
    dependsOnJson?: string;
    configJson: string;
    status?: WorkflowStepStatus;
    maxRetries?: number;
  }): WorkflowStep {
    const id = input.id ?? randomUUID();
    const row: StepRow = {
      id,
      workflow_id: input.workflowId,
      step_def_id: input.stepDefId,
      name: input.name,
      type: input.type,
      depends_on_json: input.dependsOnJson ?? '[]',
      config_json: input.configJson,
      status: input.status ?? 'pending',
      started_at: null,
      completed_at: null,
      duration_ms: null,
      output_text: null,
      output_json: null,
      error_message: null,
      score: null,
      score_details_json: null,
      eval_session_id: null,
      retry_count: 0,
      max_retries: input.maxRetries ?? 0,
      total_tokens: null,
      input_tokens: null,
      output_tokens: null,
      tool_events_json: null,
      session_id: null,
    };

    this.db.prepare(`
      INSERT INTO eval_workflow_steps (id, workflow_id, step_def_id, name, type, depends_on_json,
                                       config_json, status, started_at, completed_at, duration_ms,
                                       output_text, output_json, error_message, score,
                                       score_details_json, eval_session_id, retry_count, max_retries,
                                       total_tokens, input_tokens, output_tokens, tool_events_json)
      VALUES (@id, @workflow_id, @step_def_id, @name, @type, @depends_on_json,
              @config_json, @status, @started_at, @completed_at, @duration_ms,
              @output_text, @output_json, @error_message, @score,
              @score_details_json, @eval_session_id, @retry_count, @max_retries,
              @total_tokens, @input_tokens, @output_tokens, @tool_events_json)
    `).run(row);

    return rowToStep(row);
  }

  getStep(id: string): WorkflowStep | null {
    const row = this.db.prepare('SELECT * FROM eval_workflow_steps WHERE id = ?').get(id) as StepRow | undefined;
    return row ? rowToStep(row) : null;
  }

  getStepsForWorkflow(workflowId: string): WorkflowStep[] {
    const rows = this.db.prepare(
      'SELECT * FROM eval_workflow_steps WHERE workflow_id = ? ORDER BY rowid ASC'
    ).all(workflowId) as StepRow[];
    return rows.map(rowToStep);
  }

  updateStep(id: string, updates: Partial<Pick<WorkflowStep, 'status' | 'startedAt' | 'completedAt' | 'durationMs' | 'outputText' | 'outputJson' | 'errorMessage' | 'score' | 'scoreDetailsJson' | 'evalSessionId' | 'retryCount' | 'totalTokens' | 'inputTokens' | 'outputTokens' | 'toolEventsJson' | 'sessionId'>>): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { id };

    if (updates.status !== undefined) {
      sets.push('status = @status');
      params.status = updates.status;
    }
    if (updates.startedAt !== undefined) {
      sets.push('started_at = @started_at');
      params.started_at = updates.startedAt;
    }
    if (updates.completedAt !== undefined) {
      sets.push('completed_at = @completed_at');
      params.completed_at = updates.completedAt;
    }
    if (updates.durationMs !== undefined) {
      sets.push('duration_ms = @duration_ms');
      params.duration_ms = updates.durationMs;
    }
    if (updates.outputText !== undefined) {
      sets.push('output_text = @output_text');
      params.output_text = updates.outputText;
    }
    if (updates.outputJson !== undefined) {
      sets.push('output_json = @output_json');
      params.output_json = updates.outputJson;
    }
    if (updates.errorMessage !== undefined) {
      sets.push('error_message = @error_message');
      params.error_message = updates.errorMessage;
    }
    if (updates.score !== undefined) {
      sets.push('score = @score');
      params.score = updates.score;
    }
    if (updates.scoreDetailsJson !== undefined) {
      sets.push('score_details_json = @score_details_json');
      params.score_details_json = updates.scoreDetailsJson;
    }
    if (updates.evalSessionId !== undefined) {
      sets.push('eval_session_id = @eval_session_id');
      params.eval_session_id = updates.evalSessionId;
    }
    if (updates.retryCount !== undefined) {
      sets.push('retry_count = @retry_count');
      params.retry_count = updates.retryCount;
    }
    if (updates.totalTokens !== undefined) {
      sets.push('total_tokens = @total_tokens');
      params.total_tokens = updates.totalTokens;
    }
    if (updates.inputTokens !== undefined) {
      sets.push('input_tokens = @input_tokens');
      params.input_tokens = updates.inputTokens;
    }
    if (updates.outputTokens !== undefined) {
      sets.push('output_tokens = @output_tokens');
      params.output_tokens = updates.outputTokens;
    }
    if (updates.toolEventsJson !== undefined) {
      sets.push('tool_events_json = @tool_events_json');
      params.tool_events_json = updates.toolEventsJson;
    }
    if (updates.sessionId !== undefined) {
      sets.push('session_id = @session_id');
      params.session_id = updates.sessionId;
    }

    if (sets.length === 0) return;

    this.db.prepare(`UPDATE eval_workflow_steps SET ${sets.join(', ')} WHERE id = @id`).run(params);
  }

  // -- Asset CRUD --

  createAsset(input: {
    id?: string;
    workflowId: string;
    stepId: string;
    assetType: AssetType;
    assetId: string;
    assetName?: string | null;
    assetUrl?: string | null;
    createdByTool: string;
    detectionLayer: 1 | 2 | 3 | 4;
    confidence?: AssetConfidence;
    runStatus?: AssetRunStatus;
  }): DetectedAsset {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: AssetRow = {
      id,
      workflow_id: input.workflowId,
      step_id: input.stepId,
      asset_type: input.assetType,
      asset_id: input.assetId,
      asset_name: input.assetName ?? null,
      asset_url: input.assetUrl ?? null,
      created_by_tool: input.createdByTool,
      detection_layer: input.detectionLayer,
      confidence: input.confidence ?? 'medium',
      created_at: now,
      run_status: input.runStatus ?? 'unknown',
      validated_at: null,
      validation_passed: null,
      validation_details_json: null,
    };

    this.db.prepare(`
      INSERT OR REPLACE INTO eval_workflow_assets (id, workflow_id, step_id, asset_type, asset_id, asset_name,
                                        asset_url, created_by_tool, detection_layer, confidence, created_at,
                                        run_status, validated_at, validation_passed, validation_details_json)
      VALUES (@id, @workflow_id, @step_id, @asset_type, @asset_id, @asset_name,
              @asset_url, @created_by_tool, @detection_layer, @confidence, @created_at,
              @run_status, @validated_at, @validation_passed, @validation_details_json)
    `).run(row);

    return rowToAsset(row);
  }

  getAssetsForWorkflow(workflowId: string): DetectedAsset[] {
    const rows = this.db.prepare(
      'SELECT * FROM eval_workflow_assets WHERE workflow_id = ? ORDER BY created_at ASC'
    ).all(workflowId) as AssetRow[];
    return rows.map(rowToAsset);
  }

  getAssetsForStep(stepId: string): DetectedAsset[] {
    const rows = this.db.prepare(
      'SELECT * FROM eval_workflow_assets WHERE step_id = ? ORDER BY created_at ASC'
    ).all(stepId) as AssetRow[];
    return rows.map(rowToAsset);
  }

  updateAsset(id: string, updates: Partial<Pick<DetectedAsset, 'assetUrl' | 'runStatus' | 'validatedAt' | 'validationPassed' | 'validationDetailsJson'>>): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { id };

    if (updates.assetUrl !== undefined) {
      sets.push('asset_url = @asset_url');
      params.asset_url = updates.assetUrl;
    }
    if (updates.runStatus !== undefined) {
      sets.push('run_status = @run_status');
      params.run_status = updates.runStatus;
    }
    if (updates.validatedAt !== undefined) {
      sets.push('validated_at = @validated_at');
      params.validated_at = updates.validatedAt;
    }
    if (updates.validationPassed !== undefined) {
      sets.push('validation_passed = @validation_passed');
      params.validation_passed = updates.validationPassed ? 1 : 0;
    }
    if (updates.validationDetailsJson !== undefined) {
      sets.push('validation_details_json = @validation_details_json');
      params.validation_details_json = updates.validationDetailsJson;
    }

    if (sets.length === 0) return;

    this.db.prepare(`UPDATE eval_workflow_assets SET ${sets.join(', ')} WHERE id = @id`).run(params);
  }

  // -- Checkpoint CRUD --

  saveCheckpoint(input: {
    id?: string;
    workflowId: string;
    stepDefId?: string | null;
    stateJson: string;
  }): WorkflowCheckpoint {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: CheckpointRow = {
      id,
      workflow_id: input.workflowId,
      step_def_id: input.stepDefId ?? null,
      state_json: input.stateJson,
      created_at: now,
    };

    this.db.prepare(`
      INSERT INTO eval_workflow_checkpoints (id, workflow_id, step_def_id, state_json, created_at)
      VALUES (@id, @workflow_id, @step_def_id, @state_json, @created_at)
    `).run(row);

    return rowToCheckpoint(row);
  }

  getLatestCheckpoint(workflowId: string): WorkflowCheckpoint | null {
    const row = this.db.prepare(
      'SELECT * FROM eval_workflow_checkpoints WHERE workflow_id = ? ORDER BY created_at DESC LIMIT 1'
    ).get(workflowId) as CheckpointRow | undefined;
    return row ? rowToCheckpoint(row) : null;
  }

  // -- Template CRUD --

  createTemplate(input: {
    id?: string;
    name: string;
    description?: string;
    definitionJson: string;
    category?: string;
    tags?: string[];
  }): WorkflowTemplate {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: TemplateRow = {
      id,
      name: input.name,
      description: input.description ?? '',
      definition_json: input.definitionJson,
      category: input.category ?? 'custom',
      tags: JSON.stringify(input.tags ?? []),
      usage_count: 0,
      created_at: now,
      updated_at: now,
    };

    this.db.prepare(`
      INSERT INTO eval_workflow_templates (id, name, description, definition_json, category, tags,
                                           usage_count, created_at, updated_at)
      VALUES (@id, @name, @description, @definition_json, @category, @tags,
              @usage_count, @created_at, @updated_at)
    `).run(row);

    return rowToTemplate(row);
  }

  getTemplate(id: string): WorkflowTemplate | null {
    const row = this.db.prepare('SELECT * FROM eval_workflow_templates WHERE id = ?').get(id) as TemplateRow | undefined;
    return row ? rowToTemplate(row) : null;
  }

  listTemplates(filters?: WorkflowTemplateFilters): WorkflowTemplate[] {
    const conditions: string[] = [];
    const params: Record<string, unknown> = {};

    if (filters?.category) {
      conditions.push('category = @category');
      params.category = filters.category;
    }
    if (filters?.search) {
      conditions.push('(name LIKE @search OR description LIKE @search)');
      params.search = `%${filters.search}%`;
    }
    if (filters?.tags && filters.tags.length > 0) {
      // Match any template that contains at least one of the requested tags
      const tagConditions = filters.tags.map((tag, i) => {
        const key = `tag_${i}`;
        params[key] = `%"${tag}"%`;
        return `tags LIKE @${key}`;
      });
      conditions.push(`(${tagConditions.join(' OR ')})`);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const sql = `SELECT * FROM eval_workflow_templates ${where} ORDER BY updated_at DESC`;

    const rows = this.db.prepare(sql).all(params) as TemplateRow[];
    return rows.map(rowToTemplate);
  }

  updateTemplate(id: string, updates: Partial<Pick<WorkflowTemplate, 'name' | 'description' | 'category' | 'tags' | 'definitionJson'>>): void {
    const sets: string[] = ['updated_at = @updated_at'];
    const params: Record<string, unknown> = { id, updated_at: Date.now() };

    if (updates.name !== undefined) {
      sets.push('name = @name');
      params.name = updates.name;
    }
    if (updates.description !== undefined) {
      sets.push('description = @description');
      params.description = updates.description;
    }
    if (updates.category !== undefined) {
      sets.push('category = @category');
      params.category = updates.category;
    }
    if (updates.tags !== undefined) {
      sets.push('tags = @tags');
      params.tags = JSON.stringify(updates.tags);
    }
    if (updates.definitionJson !== undefined) {
      sets.push('definition_json = @definition_json');
      params.definition_json = updates.definitionJson;
    }

    this.db.prepare(`UPDATE eval_workflow_templates SET ${sets.join(', ')} WHERE id = @id`).run(params);
  }

  deleteTemplate(id: string): boolean {
    const result = this.db.prepare('DELETE FROM eval_workflow_templates WHERE id = ?').run(id);
    return result.changes > 0;
  }

  incrementTemplateUsage(id: string): void {
    this.db.prepare(`
      UPDATE eval_workflow_templates SET usage_count = usage_count + 1, updated_at = @updated_at WHERE id = @id
    `).run({ id, updated_at: Date.now() });
  }

  // -- Comparison CRUD --

  createComparison(input: {
    id?: string;
    name: string;
    definitionJson: string;
    workflowAId: string;
    workflowBId: string;
    skillAId?: string | null;
    skillAName?: string | null;
    skillBId?: string | null;
    skillBName?: string | null;
  }): WorkflowComparison {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: ComparisonRow = {
      id,
      name: input.name,
      definition_json: input.definitionJson,
      workflow_a_id: input.workflowAId,
      workflow_b_id: input.workflowBId,
      skill_a_id: input.skillAId ?? null,
      skill_a_name: input.skillAName ?? null,
      skill_b_id: input.skillBId ?? null,
      skill_b_name: input.skillBName ?? null,
      status: 'pending',
      winner: null,
      score_a: null,
      score_b: null,
      comparison_json: null,
      created_at: now,
      completed_at: null,
    };

    this.db.prepare(`
      INSERT INTO eval_workflow_comparisons (id, name, definition_json, workflow_a_id, workflow_b_id,
                                              skill_a_id, skill_a_name, skill_b_id, skill_b_name,
                                              status, winner, score_a, score_b, comparison_json,
                                              created_at, completed_at)
      VALUES (@id, @name, @definition_json, @workflow_a_id, @workflow_b_id,
              @skill_a_id, @skill_a_name, @skill_b_id, @skill_b_name,
              @status, @winner, @score_a, @score_b, @comparison_json,
              @created_at, @completed_at)
    `).run(row);

    return rowToComparison(row);
  }

  getComparison(id: string): WorkflowComparison | null {
    const row = this.db.prepare('SELECT * FROM eval_workflow_comparisons WHERE id = ?').get(id) as ComparisonRow | undefined;
    return row ? rowToComparison(row) : null;
  }

  listComparisons(): WorkflowComparison[] {
    const rows = this.db.prepare(
      'SELECT * FROM eval_workflow_comparisons ORDER BY created_at DESC'
    ).all() as ComparisonRow[];
    return rows.map(rowToComparison);
  }

  updateComparison(id: string, updates: Partial<Pick<WorkflowComparison, 'status' | 'winner' | 'scoreA' | 'scoreB' | 'comparisonJson' | 'completedAt'>>): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { id };

    if (updates.status !== undefined) {
      sets.push('status = @status');
      params.status = updates.status;
    }
    if (updates.winner !== undefined) {
      sets.push('winner = @winner');
      params.winner = updates.winner;
    }
    if (updates.scoreA !== undefined) {
      sets.push('score_a = @score_a');
      params.score_a = updates.scoreA;
    }
    if (updates.scoreB !== undefined) {
      sets.push('score_b = @score_b');
      params.score_b = updates.scoreB;
    }
    if (updates.comparisonJson !== undefined) {
      sets.push('comparison_json = @comparison_json');
      params.comparison_json = updates.comparisonJson;
    }
    if (updates.completedAt !== undefined) {
      sets.push('completed_at = @completed_at');
      params.completed_at = updates.completedAt;
    }

    if (sets.length === 0) return;

    this.db.prepare(`UPDATE eval_workflow_comparisons SET ${sets.join(', ')} WHERE id = @id`).run(params);
  }

  // -- Analytics --

  getWorkflowAggregateStats(): WorkflowAggregateStats {
    const totals = this.db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
        AVG(CASE WHEN status = 'completed' THEN composite_score END) as avg_score
      FROM eval_workflows
    `).get() as { total: number; completed: number; failed: number; avg_score: number | null };

    const durationRow = this.db.prepare(`
      SELECT AVG(completed_at - created_at) as avg_duration
      FROM eval_workflows
      WHERE status = 'completed' AND completed_at IS NOT NULL
    `).get() as { avg_duration: number | null };

    const tokenRow = this.db.prepare(`
      SELECT COALESCE(SUM(s.total_tokens), 0) as total_tokens
      FROM eval_workflow_steps s
    `).get() as { total_tokens: number };

    // Average score by dimension from score_breakdown_json
    const breakdowns = this.db.prepare(`
      SELECT score_breakdown_json
      FROM eval_workflows
      WHERE status = 'completed' AND score_breakdown_json IS NOT NULL
    `).all() as Array<{ score_breakdown_json: string }>;

    const dimSums: Record<string, { sum: number; count: number }> = {};
    for (const row of breakdowns) {
      try {
        const breakdown = JSON.parse(row.score_breakdown_json);
        const dims = breakdown.dimensions ?? breakdown;
        for (const [key, val] of Object.entries(dims)) {
          if (typeof val === 'number') {
            if (!dimSums[key]) dimSums[key] = { sum: 0, count: 0 };
            dimSums[key].sum += val;
            dimSums[key].count += 1;
          }
        }
      } catch { /* skip malformed JSON */ }
    }
    const avgScoreByDimension: Record<string, number> = {};
    for (const [key, { sum, count }] of Object.entries(dimSums)) {
      avgScoreByDimension[key] = count > 0 ? sum / count : 0;
    }

    // Top skills by average composite score
    const topSkills = this.db.prepare(`
      SELECT skill_name, AVG(composite_score) as avg_score, COUNT(*) as workflow_count
      FROM eval_workflows
      WHERE skill_name IS NOT NULL AND status = 'completed' AND composite_score IS NOT NULL
      GROUP BY skill_name
      ORDER BY avg_score DESC
      LIMIT 10
    `).all() as Array<{ skill_name: string; avg_score: number; workflow_count: number }>;

    return {
      totalWorkflows: totals.total,
      completedWorkflows: totals.completed,
      failedWorkflows: totals.failed,
      avgCompositeScore: totals.avg_score,
      avgDurationMs: durationRow.avg_duration,
      totalTokensUsed: tokenRow.total_tokens,
      avgScoreByDimension,
      topSkills: topSkills.map(r => ({
        skillName: r.skill_name,
        avgScore: r.avg_score,
        workflowCount: r.workflow_count,
      })),
    };
  }

  getCostSummary(workflowId: string): WorkflowCostSummary | null {
    const workflow = this.getWorkflow(workflowId);
    if (!workflow) return null;

    const steps = this.db.prepare(`
      SELECT id, name, total_tokens, input_tokens, output_tokens, duration_ms
      FROM eval_workflow_steps
      WHERE workflow_id = ?
    `).all(workflowId) as Array<{
      id: string;
      name: string;
      total_tokens: number | null;
      input_tokens: number | null;
      output_tokens: number | null;
      duration_ms: number | null;
    }>;

    let totalTokens = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let totalDurationMs = 0;
    const costByStep: Record<string, { tokens: number; durationMs: number }> = {};

    for (const step of steps) {
      const stepTokens = step.total_tokens ?? 0;
      const stepDuration = step.duration_ms ?? 0;
      totalTokens += stepTokens;
      inputTokens += step.input_tokens ?? 0;
      outputTokens += step.output_tokens ?? 0;
      totalDurationMs += stepDuration;
      costByStep[step.name] = { tokens: stepTokens, durationMs: stepDuration };
    }

    return {
      totalTokens,
      inputTokens,
      outputTokens,
      totalSteps: steps.length,
      totalDurationMs,
      costByStep,
    };
  }

  // -- Skill Version CRUD --

  createSkillVersion(input: {
    id?: string;
    skillId: string;
    skillName: string;
    version: string;
    body: string;
    source?: string;
  }): SkillVersion {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: SkillVersionRow = {
      id,
      skill_id: input.skillId,
      skill_name: input.skillName,
      version: input.version,
      body: input.body,
      source: input.source ?? 'unknown',
      created_at: now,
    };

    this.db.prepare(`
      INSERT INTO skill_versions (id, skill_id, skill_name, version, body, source, created_at)
      VALUES (@id, @skill_id, @skill_name, @version, @body, @source, @created_at)
    `).run(row);

    return rowToSkillVersion(row);
  }

  getSkillVersion(skillId: string, versionHash: string): SkillVersion | null {
    const row = this.db.prepare(
      'SELECT * FROM skill_versions WHERE skill_id = ? AND version = ?'
    ).get(skillId, versionHash) as SkillVersionRow | undefined;
    return row ? rowToSkillVersion(row) : null;
  }

  getSkillVersionById(id: string): SkillVersion | null {
    const row = this.db.prepare(
      'SELECT * FROM skill_versions WHERE id = ?'
    ).get(id) as SkillVersionRow | undefined;
    return row ? rowToSkillVersion(row) : null;
  }

  listSkillVersions(skillId: string): SkillVersion[] {
    const rows = this.db.prepare(
      'SELECT * FROM skill_versions WHERE skill_id = ? ORDER BY created_at DESC'
    ).all(skillId) as SkillVersionRow[];
    return rows.map(rowToSkillVersion);
  }

  // -- Ground Truth CRUD --

  createGroundTruth(input: {
    id?: string;
    workflowDefinitionId: string;
    name: string;
    description?: string;
    expectedFiles: Array<{ path: string; mustExist: boolean; contentPatterns?: string[] }>;
    expectedAssets: Array<{ assetType: string; namePattern: string; mustExist: boolean; expectedStatus?: string }>;
    expectedOutputPatterns: string[];
    createdFromRunId?: string | null;
  }): GroundTruth {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: GroundTruthRow = {
      id,
      workflow_definition_id: input.workflowDefinitionId,
      name: input.name,
      description: input.description ?? '',
      expected_files_json: JSON.stringify(input.expectedFiles),
      expected_assets_json: JSON.stringify(input.expectedAssets),
      expected_output_patterns: JSON.stringify(input.expectedOutputPatterns),
      created_from_run_id: input.createdFromRunId ?? null,
      created_at: now,
      updated_at: now,
    };

    this.db.prepare(`
      INSERT INTO ground_truths (id, workflow_definition_id, name, description,
                                  expected_files_json, expected_assets_json, expected_output_patterns,
                                  created_from_run_id, created_at, updated_at)
      VALUES (@id, @workflow_definition_id, @name, @description,
              @expected_files_json, @expected_assets_json, @expected_output_patterns,
              @created_from_run_id, @created_at, @updated_at)
    `).run(row);

    return rowToGroundTruth(row);
  }

  getGroundTruth(id: string): GroundTruth | null {
    const row = this.db.prepare('SELECT * FROM ground_truths WHERE id = ?').get(id) as GroundTruthRow | undefined;
    return row ? rowToGroundTruth(row) : null;
  }

  listGroundTruths(workflowDefinitionId?: string): GroundTruth[] {
    if (workflowDefinitionId) {
      const rows = this.db.prepare(
        'SELECT * FROM ground_truths WHERE workflow_definition_id = ? ORDER BY created_at DESC'
      ).all(workflowDefinitionId) as GroundTruthRow[];
      return rows.map(rowToGroundTruth);
    }
    const rows = this.db.prepare(
      'SELECT * FROM ground_truths ORDER BY created_at DESC'
    ).all() as GroundTruthRow[];
    return rows.map(rowToGroundTruth);
  }

  deleteGroundTruth(id: string): boolean {
    const result = this.db.prepare('DELETE FROM ground_truths WHERE id = ?').run(id);
    return result.changes > 0;
  }

  // -- Ground Truth Result CRUD --

  createGroundTruthResult(input: {
    id?: string;
    groundTruthId: string;
    workflowId: string;
    passed: boolean;
    score: number;
    fileChecks: Array<{ path: string; passed: boolean; expected: string; actual: string }>;
    assetChecks: Array<{ type: string; name: string; passed: boolean; expected: string; actual: string }>;
    outputChecks: Array<{ pattern: string; passed: boolean }>;
  }): GroundTruthResult {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: GroundTruthResultRow = {
      id,
      ground_truth_id: input.groundTruthId,
      workflow_id: input.workflowId,
      passed: input.passed ? 1 : 0,
      score: input.score,
      file_checks_json: JSON.stringify(input.fileChecks),
      asset_checks_json: JSON.stringify(input.assetChecks),
      output_checks_json: JSON.stringify(input.outputChecks),
      checked_at: now,
    };

    this.db.prepare(`
      INSERT INTO ground_truth_results (id, ground_truth_id, workflow_id, passed, score,
                                         file_checks_json, asset_checks_json, output_checks_json, checked_at)
      VALUES (@id, @ground_truth_id, @workflow_id, @passed, @score,
              @file_checks_json, @asset_checks_json, @output_checks_json, @checked_at)
    `).run(row);

    return rowToGroundTruthResult(row);
  }

  getGroundTruthResultsForWorkflow(workflowId: string): GroundTruthResult[] {
    const rows = this.db.prepare(
      'SELECT * FROM ground_truth_results WHERE workflow_id = ? ORDER BY checked_at DESC'
    ).all(workflowId) as GroundTruthResultRow[];
    return rows.map(rowToGroundTruthResult);
  }

  // -- Judge Verdict CRUD --

  createJudgeVerdict(verdict: JudgeVerdict): JudgeVerdict {
    const row: JudgeVerdictRow = {
      id: verdict.id,
      comparison_id: verdict.comparisonId,
      perspective_id: verdict.perspectiveId,
      perspective_name: verdict.perspectiveName,
      score_a: verdict.scoreA,
      score_b: verdict.scoreB,
      winner: verdict.winner,
      reasoning: verdict.reasoning,
      strengths_a: JSON.stringify(verdict.strengthsA),
      weaknesses_a: JSON.stringify(verdict.weaknessesA),
      strengths_b: JSON.stringify(verdict.strengthsB),
      weaknesses_b: JSON.stringify(verdict.weaknessesB),
      dimension_scores_json: JSON.stringify(verdict.dimensionScores),
      created_at: verdict.createdAt,
    };

    this.db.prepare(`
      INSERT INTO judge_verdicts (id, comparison_id, perspective_id, perspective_name,
                                  score_a, score_b, winner, reasoning,
                                  strengths_a, weaknesses_a, strengths_b, weaknesses_b,
                                  dimension_scores_json, created_at)
      VALUES (@id, @comparison_id, @perspective_id, @perspective_name,
              @score_a, @score_b, @winner, @reasoning,
              @strengths_a, @weaknesses_a, @strengths_b, @weaknesses_b,
              @dimension_scores_json, @created_at)
    `).run(row);

    return verdict;
  }

  getVerdictsForComparison(comparisonId: string): JudgeVerdict[] {
    const rows = this.db.prepare(
      'SELECT * FROM judge_verdicts WHERE comparison_id = ? ORDER BY created_at ASC'
    ).all(comparisonId) as JudgeVerdictRow[];
    return rows.map(rowToJudgeVerdict);
  }

  createJudgeSynthesis(synthesis: import('../../shared/types').JudgeSynthesis): void {
    this.db.prepare(`
      INSERT OR REPLACE INTO judge_syntheses (id, comparison_id, overall_winner, overall_score_a, overall_score_b,
        summary, key_strengths_a, key_strengths_b, key_weaknesses_a, key_weaknesses_b, recommendation, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      synthesis.id, synthesis.comparisonId, synthesis.overallWinner,
      synthesis.overallScoreA, synthesis.overallScoreB,
      synthesis.summary,
      JSON.stringify(synthesis.keyStrengthsA), JSON.stringify(synthesis.keyStrengthsB),
      JSON.stringify(synthesis.keyWeaknessesA), JSON.stringify(synthesis.keyWeaknessesB),
      synthesis.recommendation, synthesis.createdAt,
    );
  }

  getSynthesisForComparison(comparisonId: string): import('../../shared/types').JudgeSynthesis | null {
    const row = this.db.prepare(
      'SELECT * FROM judge_syntheses WHERE comparison_id = ? ORDER BY created_at DESC LIMIT 1'
    ).get(comparisonId) as any;
    if (!row) return null;
    return {
      id: row.id,
      comparisonId: row.comparison_id,
      overallWinner: row.overall_winner,
      overallScoreA: row.overall_score_a,
      overallScoreB: row.overall_score_b,
      summary: row.summary,
      keyStrengthsA: JSON.parse(row.key_strengths_a || '[]'),
      keyStrengthsB: JSON.parse(row.key_strengths_b || '[]'),
      keyWeaknessesA: JSON.parse(row.key_weaknesses_a || '[]'),
      keyWeaknessesB: JSON.parse(row.key_weaknesses_b || '[]'),
      recommendation: row.recommendation,
      createdAt: row.created_at,
    };
  }

  // -- Custom Judge Perspectives CRUD --

  createCustomPerspective(input: {
    name: string;
    description: string;
    evaluationCriteria: string[];
    promptTemplate?: string;
    model?: string;
  }): import('../../shared/types').JudgePerspective {
    const now = Date.now();
    const id = randomUUID();
    this.db.prepare(`
      INSERT INTO custom_judge_perspectives (id, name, description, evaluation_criteria, prompt_template, model, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, input.name, input.description, JSON.stringify(input.evaluationCriteria), input.promptTemplate ?? null, input.model ?? null, now, now);

    return {
      id,
      name: input.name,
      description: input.description,
      evaluationCriteria: input.evaluationCriteria,
      isBuiltIn: false,
      promptTemplate: input.promptTemplate,
      model: input.model,
    };
  }

  getCustomPerspective(id: string): import('../../shared/types').JudgePerspective | null {
    const row = this.db.prepare(
      'SELECT * FROM custom_judge_perspectives WHERE id = ?'
    ).get(id) as any;
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      evaluationCriteria: JSON.parse(row.evaluation_criteria || '[]'),
      isBuiltIn: false,
      promptTemplate: row.prompt_template ?? undefined,
      model: row.model ?? undefined,
    };
  }

  listCustomPerspectives(): import('../../shared/types').JudgePerspective[] {
    const rows = this.db.prepare(
      'SELECT * FROM custom_judge_perspectives ORDER BY created_at DESC'
    ).all() as any[];
    return rows.map(row => ({
      id: row.id,
      name: row.name,
      description: row.description,
      evaluationCriteria: JSON.parse(row.evaluation_criteria || '[]'),
      isBuiltIn: false,
      promptTemplate: row.prompt_template ?? undefined,
      model: row.model ?? undefined,
    }));
  }

  updateCustomPerspective(id: string, updates: {
    name?: string;
    description?: string;
    evaluationCriteria?: string[];
    promptTemplate?: string;
    model?: string;
  }): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { id };

    if (updates.name !== undefined) { sets.push('name = @name'); params.name = updates.name; }
    if (updates.description !== undefined) { sets.push('description = @description'); params.description = updates.description; }
    if (updates.evaluationCriteria !== undefined) { sets.push('evaluation_criteria = @evaluation_criteria'); params.evaluation_criteria = JSON.stringify(updates.evaluationCriteria); }
    if (updates.promptTemplate !== undefined) { sets.push('prompt_template = @prompt_template'); params.prompt_template = updates.promptTemplate; }
    if (updates.model !== undefined) { sets.push('model = @model'); params.model = updates.model; }
    sets.push('updated_at = @updated_at');
    params.updated_at = Date.now();

    if (sets.length === 0) return;
    this.db.prepare(`UPDATE custom_judge_perspectives SET ${sets.join(', ')} WHERE id = @id`).run(params);
  }

  deleteCustomPerspective(id: string): boolean {
    const result = this.db.prepare('DELETE FROM custom_judge_perspectives WHERE id = ?').run(id);
    return result.changes > 0;
  }

  // -- Comparison Metrics CRUD --

  createComparisonMetrics(input: {
    id?: string;
    comparisonId: string;
    timeAMs?: number | null;
    timeBMs?: number | null;
    timeDeltaMs?: number | null;
    timeDeltaPct?: number | null;
    tokensA?: number | null;
    tokensB?: number | null;
    tokenDelta?: number | null;
    tokenDeltaPct?: number | null;
    toolsA?: number | null;
    toolsB?: number | null;
    toolsUniqueA?: string[];
    toolsUniqueB?: string[];
    toolsOverlap?: string[];
    qualityA?: number | null;
    qualityB?: number | null;
    qualityDelta?: number | null;
    winner?: string | null;
  }) {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: ComparisonMetricsRow = {
      id,
      comparison_id: input.comparisonId,
      time_a_ms: input.timeAMs ?? null,
      time_b_ms: input.timeBMs ?? null,
      time_delta_ms: input.timeDeltaMs ?? null,
      time_delta_pct: input.timeDeltaPct ?? null,
      tokens_a: input.tokensA ?? null,
      tokens_b: input.tokensB ?? null,
      token_delta: input.tokenDelta ?? null,
      token_delta_pct: input.tokenDeltaPct ?? null,
      tools_a: input.toolsA ?? null,
      tools_b: input.toolsB ?? null,
      tools_unique_a: JSON.stringify(input.toolsUniqueA ?? []),
      tools_unique_b: JSON.stringify(input.toolsUniqueB ?? []),
      tools_overlap: JSON.stringify(input.toolsOverlap ?? []),
      quality_a: input.qualityA ?? null,
      quality_b: input.qualityB ?? null,
      quality_delta: input.qualityDelta ?? null,
      winner: input.winner ?? null,
      computed_at: now,
    };

    this.db.prepare(`
      INSERT INTO workflow_comparison_metrics (id, comparison_id, time_a_ms, time_b_ms, time_delta_ms, time_delta_pct,
                                               tokens_a, tokens_b, token_delta, token_delta_pct,
                                               tools_a, tools_b, tools_unique_a, tools_unique_b, tools_overlap,
                                               quality_a, quality_b, quality_delta, winner, computed_at)
      VALUES (@id, @comparison_id, @time_a_ms, @time_b_ms, @time_delta_ms, @time_delta_pct,
              @tokens_a, @tokens_b, @token_delta, @token_delta_pct,
              @tools_a, @tools_b, @tools_unique_a, @tools_unique_b, @tools_overlap,
              @quality_a, @quality_b, @quality_delta, @winner, @computed_at)
    `).run(row);

    return rowToComparisonMetrics(row);
  }

  getComparisonMetrics(comparisonId: string) {
    const row = this.db.prepare(
      'SELECT * FROM workflow_comparison_metrics WHERE comparison_id = ? ORDER BY computed_at DESC LIMIT 1'
    ).get(comparisonId) as ComparisonMetricsRow | undefined;
    return row ? rowToComparisonMetrics(row) : null;
  }

  updateComparisonMetrics(comparisonId: string, updates: Partial<{
    timeAMs: number | null;
    timeBMs: number | null;
    timeDeltaMs: number | null;
    timeDeltaPct: number | null;
    tokensA: number | null;
    tokensB: number | null;
    tokenDelta: number | null;
    tokenDeltaPct: number | null;
    toolsA: number | null;
    toolsB: number | null;
    toolsUniqueA: string[];
    toolsUniqueB: string[];
    toolsOverlap: string[];
    qualityA: number | null;
    qualityB: number | null;
    qualityDelta: number | null;
    winner: string | null;
  }>): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { comparison_id: comparisonId };

    if (updates.timeAMs !== undefined) { sets.push('time_a_ms = @time_a_ms'); params.time_a_ms = updates.timeAMs; }
    if (updates.timeBMs !== undefined) { sets.push('time_b_ms = @time_b_ms'); params.time_b_ms = updates.timeBMs; }
    if (updates.timeDeltaMs !== undefined) { sets.push('time_delta_ms = @time_delta_ms'); params.time_delta_ms = updates.timeDeltaMs; }
    if (updates.timeDeltaPct !== undefined) { sets.push('time_delta_pct = @time_delta_pct'); params.time_delta_pct = updates.timeDeltaPct; }
    if (updates.tokensA !== undefined) { sets.push('tokens_a = @tokens_a'); params.tokens_a = updates.tokensA; }
    if (updates.tokensB !== undefined) { sets.push('tokens_b = @tokens_b'); params.tokens_b = updates.tokensB; }
    if (updates.tokenDelta !== undefined) { sets.push('token_delta = @token_delta'); params.token_delta = updates.tokenDelta; }
    if (updates.tokenDeltaPct !== undefined) { sets.push('token_delta_pct = @token_delta_pct'); params.token_delta_pct = updates.tokenDeltaPct; }
    if (updates.toolsA !== undefined) { sets.push('tools_a = @tools_a'); params.tools_a = updates.toolsA; }
    if (updates.toolsB !== undefined) { sets.push('tools_b = @tools_b'); params.tools_b = updates.toolsB; }
    if (updates.toolsUniqueA !== undefined) { sets.push('tools_unique_a = @tools_unique_a'); params.tools_unique_a = JSON.stringify(updates.toolsUniqueA); }
    if (updates.toolsUniqueB !== undefined) { sets.push('tools_unique_b = @tools_unique_b'); params.tools_unique_b = JSON.stringify(updates.toolsUniqueB); }
    if (updates.toolsOverlap !== undefined) { sets.push('tools_overlap = @tools_overlap'); params.tools_overlap = JSON.stringify(updates.toolsOverlap); }
    if (updates.qualityA !== undefined) { sets.push('quality_a = @quality_a'); params.quality_a = updates.qualityA; }
    if (updates.qualityB !== undefined) { sets.push('quality_b = @quality_b'); params.quality_b = updates.qualityB; }
    if (updates.qualityDelta !== undefined) { sets.push('quality_delta = @quality_delta'); params.quality_delta = updates.qualityDelta; }
    if (updates.winner !== undefined) { sets.push('winner = @winner'); params.winner = updates.winner; }

    if (sets.length === 0) return;

    sets.push('computed_at = @computed_at');
    params.computed_at = Date.now();

    this.db.prepare(`UPDATE workflow_comparison_metrics SET ${sets.join(', ')} WHERE comparison_id = @comparison_id`).run(params);
  }

  // -- Comparison Summary CRUD --

  createComparisonSummary(input: {
    id?: string;
    comparisonId: string;
    executiveSummary?: string | null;
    keyIssues?: string[] | null;
    suggestedImprovements?: string[] | null;
    mergedDraft?: unknown | null;
    actionItems?: string[] | null;
  }) {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: ComparisonSummaryRow = {
      id,
      comparison_id: input.comparisonId,
      executive_summary: input.executiveSummary ?? null,
      key_issues: JSON.stringify(input.keyIssues ?? []),
      suggested_improvements: JSON.stringify(input.suggestedImprovements ?? []),
      merged_draft: input.mergedDraft ? JSON.stringify(input.mergedDraft) : null,
      action_items: JSON.stringify(input.actionItems ?? []),
      generated_at: now,
    };

    this.db.prepare(`
      INSERT INTO workflow_comparison_summaries (id, comparison_id, executive_summary, key_issues,
                                                  suggested_improvements, merged_draft, action_items, generated_at)
      VALUES (@id, @comparison_id, @executive_summary, @key_issues,
              @suggested_improvements, @merged_draft, @action_items, @generated_at)
    `).run(row);

    return rowToComparisonSummary(row);
  }

  getComparisonSummary(comparisonId: string) {
    const row = this.db.prepare(
      'SELECT * FROM workflow_comparison_summaries WHERE comparison_id = ? ORDER BY generated_at DESC LIMIT 1'
    ).get(comparisonId) as ComparisonSummaryRow | undefined;
    return row ? rowToComparisonSummary(row) : null;
  }

  // -- Batch CRUD --

  createBatch(input: {
    id?: string;
    name: string;
    definitionJson?: string | null;
    skillAId?: string | null;
    skillAName?: string | null;
    skillBId?: string | null;
    skillBName?: string | null;
    promptCount?: number;
    status?: string;
  }) {
    const now = Date.now();
    const id = input.id ?? randomUUID();
    const row: WorkflowBatchRow = {
      id,
      name: input.name,
      definition_json: input.definitionJson ?? null,
      skill_a_id: input.skillAId ?? null,
      skill_a_name: input.skillAName ?? null,
      skill_b_id: input.skillBId ?? null,
      skill_b_name: input.skillBName ?? null,
      prompt_count: input.promptCount ?? 0,
      completed_count: 0,
      comparison_ids: '[]',
      status: input.status ?? 'pending',
      win_rate: null,
      avg_quality_delta: null,
      avg_token_delta_pct: null,
      avg_time_delta_pct: null,
      created_at: now,
      completed_at: null,
    };

    this.db.prepare(`
      INSERT INTO workflow_batches (id, name, definition_json, skill_a_id, skill_a_name, skill_b_id, skill_b_name,
                                     prompt_count, completed_count, comparison_ids, status,
                                     win_rate, avg_quality_delta, avg_token_delta_pct, avg_time_delta_pct,
                                     created_at, completed_at)
      VALUES (@id, @name, @definition_json, @skill_a_id, @skill_a_name, @skill_b_id, @skill_b_name,
              @prompt_count, @completed_count, @comparison_ids, @status,
              @win_rate, @avg_quality_delta, @avg_token_delta_pct, @avg_time_delta_pct,
              @created_at, @completed_at)
    `).run(row);

    return rowToBatch(row);
  }

  getBatch(id: string) {
    const row = this.db.prepare('SELECT * FROM workflow_batches WHERE id = ?').get(id) as WorkflowBatchRow | undefined;
    return row ? rowToBatch(row) : null;
  }

  listBatches() {
    const rows = this.db.prepare(
      'SELECT * FROM workflow_batches ORDER BY created_at DESC'
    ).all() as WorkflowBatchRow[];
    return rows.map(rowToBatch);
  }

  updateBatch(id: string, updates: Partial<{
    completedCount: number;
    comparisonIds: string[];
    status: string;
    winRate: number | null;
    avgQualityDelta: number | null;
    avgTokenDeltaPct: number | null;
    avgTimeDeltaPct: number | null;
    completedAt: number | null;
  }>): void {
    const sets: string[] = [];
    const params: Record<string, unknown> = { id };

    if (updates.completedCount !== undefined) { sets.push('completed_count = @completed_count'); params.completed_count = updates.completedCount; }
    if (updates.comparisonIds !== undefined) { sets.push('comparison_ids = @comparison_ids'); params.comparison_ids = JSON.stringify(updates.comparisonIds); }
    if (updates.status !== undefined) { sets.push('status = @status'); params.status = updates.status; }
    if (updates.winRate !== undefined) { sets.push('win_rate = @win_rate'); params.win_rate = updates.winRate; }
    if (updates.avgQualityDelta !== undefined) { sets.push('avg_quality_delta = @avg_quality_delta'); params.avg_quality_delta = updates.avgQualityDelta; }
    if (updates.avgTokenDeltaPct !== undefined) { sets.push('avg_token_delta_pct = @avg_token_delta_pct'); params.avg_token_delta_pct = updates.avgTokenDeltaPct; }
    if (updates.avgTimeDeltaPct !== undefined) { sets.push('avg_time_delta_pct = @avg_time_delta_pct'); params.avg_time_delta_pct = updates.avgTimeDeltaPct; }
    if (updates.completedAt !== undefined) { sets.push('completed_at = @completed_at'); params.completed_at = updates.completedAt; }

    if (sets.length === 0) return;

    this.db.prepare(`UPDATE workflow_batches SET ${sets.join(', ')} WHERE id = @id`).run(params);
  }

  deleteBatch(id: string): boolean {
    const result = this.db.prepare('DELETE FROM workflow_batches WHERE id = ?').run(id);
    return result.changes > 0;
  }

  // -- Unified Stats --

  getUnifiedStats() {
    const workflowStats = this.db.prepare(`
      SELECT
        COUNT(*) as total_workflows,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_workflows,
        AVG(CASE WHEN status = 'completed' THEN composite_score END) as avg_score
      FROM eval_workflows
    `).get() as { total_workflows: number; completed_workflows: number; avg_score: number | null };

    const comparisonStats = this.db.prepare(`
      SELECT
        COUNT(*) as total_comparisons,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_comparisons,
        SUM(CASE WHEN winner = 'a' THEN 1 ELSE 0 END) as wins_a,
        SUM(CASE WHEN winner = 'b' THEN 1 ELSE 0 END) as wins_b,
        SUM(CASE WHEN winner = 'tie' THEN 1 ELSE 0 END) as ties
      FROM eval_workflow_comparisons
    `).get() as { total_comparisons: number; completed_comparisons: number; wins_a: number; wins_b: number; ties: number };

    const tokenStats = this.db.prepare(`
      SELECT COALESCE(SUM(total_tokens), 0) as total_tokens
      FROM eval_workflow_steps
    `).get() as { total_tokens: number };

    const metricsStats = this.db.prepare(`
      SELECT
        AVG(quality_a) as avg_quality_a,
        AVG(quality_b) as avg_quality_b,
        AVG(quality_delta) as avg_quality_delta,
        AVG(token_delta_pct) as avg_token_delta_pct,
        AVG(time_delta_pct) as avg_time_delta_pct
      FROM workflow_comparison_metrics
    `).get() as { avg_quality_a: number | null; avg_quality_b: number | null; avg_quality_delta: number | null; avg_token_delta_pct: number | null; avg_time_delta_pct: number | null };

    const batchStats = this.db.prepare(`
      SELECT
        COUNT(*) as total_batches,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_batches
      FROM workflow_batches
    `).get() as { total_batches: number; completed_batches: number };

    const completedComps = comparisonStats.completed_comparisons || 0;
    const winsA = comparisonStats.wins_a || 0;
    const overallWinRate = completedComps > 0 ? (winsA / completedComps) * 100 : null;

    const skillRows = this.db.prepare(`
      SELECT skill_a_name as name, COUNT(*) as count,
        SUM(CASE WHEN winner = 'a' THEN 1 ELSE 0 END) as wins
      FROM eval_workflow_comparisons
      WHERE skill_a_name IS NOT NULL AND status = 'completed'
      GROUP BY skill_a_name
      ORDER BY COUNT(*) DESC
      LIMIT 10
    `).all() as Array<{ name: string; count: number; wins: number }>;

    const topSkills = skillRows.map(r => ({
      name: r.name,
      winRate: r.count > 0 ? (r.wins / r.count) * 100 : 0,
      count: r.count,
    }));

    const skillsTestedCount = this.db.prepare(`
      SELECT COUNT(DISTINCT skill_a_name) as cnt
      FROM eval_workflow_comparisons
      WHERE skill_a_name IS NOT NULL
    `).get() as { cnt: number };

    return {
      totalWorkflows: workflowStats.total_workflows,
      completedWorkflows: workflowStats.completed_workflows,
      totalComparisons: comparisonStats.total_comparisons,
      completedComparisons: comparisonStats.completed_comparisons,
      avgCompositeScore: workflowStats.avg_score,
      totalTokensUsed: tokenStats.total_tokens,
      overallWinRate,
      avgQualityDelta: metricsStats.avg_quality_delta,
      skillsTestedCount: skillsTestedCount.cnt,
      topSkills,
    };
  }

  // -- Lifecycle --

  close(): void {
    this.db.close();
  }
}
