# SkillForge v2: Multi-Step Workflow Evaluation Engine

> Design document for evolving SkillForge from single-prompt A/B evaluation to multi-step workflow orchestration with Databricks asset validation.

**Status:** Draft  
**Author:** Malcoln Dandaro + Claude  
**Date:** 2026-04-07  
**Last Updated:** 2026-04-07

---

## Table of Contents

1. [Problem Statement](#1-problem-statement)
2. [Design Constraints](#2-design-constraints)
3. [Architecture Overview](#3-architecture-overview)
4. [Workflow Orchestration Engine](#4-workflow-orchestration-engine)
5. [Asset Interception (Tool Call Detection)](#5-asset-interception-tool-call-detection)
6. [Asset Validation Framework](#6-asset-validation-framework)
7. [Data Model](#7-data-model)
8. [Composite Scoring](#8-composite-scoring)
9. [IPC Channels & Preload API](#9-ipc-channels--preload-api)
10. [UI Design](#10-ui-design)
11. [Implementation Phases](#11-implementation-phases)
12. [Technical Risks & Mitigations](#12-technical-risks--mitigations)
13. [Appendix: Databricks REST API Reference](#13-appendix-databricks-rest-api-reference)
14. [Appendix: ai-dev-kit MCP Tool Inventory](#14-appendix-ai-dev-kit-mcp-tool-inventory)

---

## 1. Problem Statement

SkillForge today evaluates **single prompts with simple output**. A session spawns 2 parallel `claude -p` processes, compares text output, judges quality with Sonnet, and summarizes with Opus.

Real-world skill usage involves **complex multi-step workflows** that generate multiple Databricks assets. For example:

- Generate synthetic data → create bronze/silver/gold SDP pipelines → build AI/BI dashboards
- Scaffold a Databricks App → deploy it → verify it runs
- Build a RAG agent → deploy model serving endpoint → test with sample queries

These workflows produce **deployed, running assets** — not just text. Evaluating them requires:

1. **Orchestrating multiple prompts** (sequential and parallel)
2. **Detecting what assets were created** during each step
3. **Validating assets actually work** (pipelines ran, tables populated, dashboards render)
4. **Scoring the entire workflow outcome** across multiple dimensions

---

## 2. Design Constraints

### 2.1 Claude Sessions Handle All Deployment

The Claude session being evaluated handles ALL generation and deployment via:
- **ai-dev-kit skills** (`databricks-spark-declarative-pipelines`, `databricks-synthetic-data-gen`, `databricks-aibi-dashboards`, `databricks-jobs`, `databricks-bundles`, etc.)
- **ai-dev-kit MCP tools** (`create_pipeline`, `manage_jobs`, `create_or_update_dashboard`, `execute_sql`, `manage_uc_objects`, etc.)
- **Bash tool** running `databricks` CLI commands or Python scripts
- **Write/Edit tools** creating notebook files, bundle configs, etc.

SkillForge does NOT deploy anything. It **observes, validates, and scores**.

### 2.2 Workflows Are User-Defined

The workflow shape is NOT hardcoded. Users define their own steps, dependencies, prompts, and validation criteria. The system provides:
- A **workflow builder** for creating custom flows
- **Templates** for common patterns (lakehouse, agent deploy, etc.)
- A **quick mode** for single complex prompts (just observe + validate)

### 2.3 Additive Architecture

All changes are additive to the existing codebase. The existing `SkillEvalEngine`, database schema (6 tables), and UI components remain untouched. The workflow engine sits above the existing engine and delegates A/B comparison steps to it.

---

## 3. Architecture Overview

```
┌─────────────────────────────────────────────────────┐
│                    Renderer (React)                  │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────┐  │
│  │ Workflow      │  │ DAG          │  │ Asset     │  │
│  │ Builder       │  │ Visualization│  │ Registry  │  │
│  │ (new)         │  │ (new)        │  │ Panel     │  │
│  └──────────────┘  └──────────────┘  └───────────┘  │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────┐  │
│  │ Eval Panel   │  │ Analytics    │  │ Composite │  │
│  │ (existing)   │  │ (existing)   │  │ Score Card│  │
│  └──────────────┘  └──────────────┘  └───────────┘  │
└────────────────────────┬────────────────────────────┘
                         │ IPC (workflow:* channels)
┌────────────────────────▼────────────────────────────┐
│                  Main Process (Electron)             │
│                                                      │
│  ┌──────────────────────────────────────────────┐   │
│  │           WorkflowEngine (NEW)                │   │
│  │  - DAG execution (topological sort)           │   │
│  │  - Step orchestration (parallel + sequential) │   │
│  │  - Variable interpolation between steps       │   │
│  │  - Checkpoint/resume                          │   │
│  │  - Composite scoring                          │   │
│  └──────┬──────────────┬──────────────┬─────────┘   │
│         │              │              │              │
│         ▼              ▼              ▼              │
│  ┌────────────┐ ┌────────────┐ ┌──────────────┐    │
│  │SkillEval   │ │ Asset      │ │ Validators   │    │
│  │Engine      │ │ Interceptor│ │ (Databricks  │    │
│  │(EXISTING)  │ │ (NEW)      │ │  REST APIs)  │    │
│  │            │ │            │ │ (NEW)        │    │
│  │ Spawns     │ │ Watches    │ │              │    │
│  │ claude -p  │ │ tool calls │ │ Pipelines    │    │
│  │ processes  │ │ from stream│ │ Jobs         │    │
│  └────────────┘ │ events     │ │ Dashboards   │    │
│                 └────────────┘ │ UC Objects   │    │
│                                │ Workspace    │    │
│  ┌────────────┐                └──────────────┘    │
│  │ Workflow   │                                     │
│  │ Database   │  (4 new tables, same SQLite file)   │
│  │ (NEW)      │                                     │
│  └────────────┘                                     │
└─────────────────────────────────────────────────────┘
```

---

## 4. Workflow Orchestration Engine

### 4.1 Model: DAG with Topological Execution

Workflows are directed acyclic graphs (DAGs). Each step declares dependencies. The engine topologically sorts steps and runs independent steps concurrently.

**Why DAG, not state machine?** Workflows are fundamentally acyclic — generate data, then build pipelines, then validate. No looping. A DAG captures this naturally and supports parallelism.

**Why not pure sequential?** Some steps are independent (bronze/silver/gold pipelines) and should run in parallel for speed.

### 4.2 Workflow Definition

```typescript
interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  steps: WorkflowStepDef[];
  variables?: Record<string, string>;   // initial variables
  scoringWeights?: ScoringWeights;       // custom dimension weights
}

interface WorkflowStepDef {
  id: string;                             // e.g., 'data_gen', 'bronze_pipeline'
  name: string;                           // human-readable label
  type: WorkflowStepType;
  dependsOn: string[];                    // step IDs that must complete first
  config: PromptStepConfig | ValidationStepConfig | JudgeStepConfig | GateStepConfig | AggregateStepConfig;
  timeoutMs?: number;
  retryCount?: number;
}

type WorkflowStepType = 
  | 'claude_prompt'     // Run a claude -p process
  | 'validation'        // Check Databricks assets via REST API
  | 'judge'             // LLM quality comparison
  | 'gate'              // Conditional: proceed only if predicate passes
  | 'aggregate';        // Compute composite score
```

### 4.3 Step Configurations

```typescript
interface PromptStepConfig {
  prompt: string;                         // supports {{step.<id>.output}} interpolation
  skillId?: string;                       // optional skill to inject
  model?: string;                         // defaults to session model
  mode?: 'single' | 'ab_comparison';      // single = just run; ab = use SkillEvalEngine
  allowedTools?: string[];
}

interface ValidationStepConfig {
  validators: ValidatorConfig[];          // list of checks to run
  autoDetect?: boolean;                   // auto-validate all assets from asset registry
  failOnError?: boolean;                  // fail step if any check fails (default: false)
}

interface GateStepConfig {
  condition: 'all_passed' | 'any_passed' | 'score_above';
  threshold?: number;                     // for score_above
  sourceSteps: string[];                  // steps to evaluate
}

interface AggregateStepConfig {
  weights?: ScoringWeights;
  includeSteps?: string[];                // defaults to all completed steps
}
```

### 4.4 Example: Full Lakehouse Workflow

```json
{
  "name": "Full Lakehouse Build",
  "steps": [
    {
      "id": "data_gen",
      "name": "Generate Synthetic Data",
      "type": "claude_prompt",
      "dependsOn": [],
      "config": {
        "prompt": "Generate synthetic retail transaction data in catalog.schema using the synthetic data gen skill. Create at least 10,000 rows.",
        "mode": "single"
      }
    },
    {
      "id": "bronze",
      "name": "Create Bronze Pipeline",
      "type": "claude_prompt",
      "dependsOn": ["data_gen"],
      "config": {
        "prompt": "Create an SDP bronze pipeline that ingests the raw data from {{step.data_gen.output}}. Use Auto Loader.",
        "mode": "single"
      }
    },
    {
      "id": "silver",
      "name": "Create Silver Pipeline",
      "type": "claude_prompt",
      "dependsOn": ["data_gen"],
      "config": {
        "prompt": "Create an SDP silver pipeline with data quality rules on the bronze tables from {{step.data_gen.output}}.",
        "mode": "single"
      }
    },
    {
      "id": "gold",
      "name": "Create Gold Pipeline",
      "type": "claude_prompt",
      "dependsOn": ["data_gen"],
      "config": {
        "prompt": "Create gold aggregation tables for the silver layer from {{step.data_gen.output}}.",
        "mode": "single"
      }
    },
    {
      "id": "validate_pipelines",
      "name": "Validate All Pipelines",
      "type": "validation",
      "dependsOn": ["bronze", "silver", "gold"],
      "config": {
        "autoDetect": true,
        "validators": [
          { "type": "pipeline_ran", "expectState": "COMPLETED" },
          { "type": "table_populated", "minRows": 1 }
        ]
      }
    },
    {
      "id": "gate_pipelines",
      "name": "Check Pipelines Passed",
      "type": "gate",
      "dependsOn": ["validate_pipelines"],
      "config": {
        "condition": "all_passed",
        "sourceSteps": ["validate_pipelines"]
      }
    },
    {
      "id": "dashboard",
      "name": "Create AI/BI Dashboard",
      "type": "claude_prompt",
      "dependsOn": ["gate_pipelines"],
      "config": {
        "prompt": "Create an AI/BI dashboard visualizing the gold tables. Include KPI cards, trend charts, and a filter for date range.",
        "mode": "single"
      }
    },
    {
      "id": "validate_dashboard",
      "name": "Validate Dashboard",
      "type": "validation",
      "dependsOn": ["dashboard"],
      "config": {
        "autoDetect": true,
        "validators": [
          { "type": "dashboard_valid", "checkQueries": true }
        ]
      }
    },
    {
      "id": "score",
      "name": "Final Score",
      "type": "aggregate",
      "dependsOn": ["validate_pipelines", "validate_dashboard"],
      "config": {}
    }
  ]
}
```

### 4.5 DAG Execution Algorithm

```
1. Topological sort all steps by dependencies
2. Initialize "ready" queue with steps that have no dependencies
3. While ready queue is not empty AND workflow not cancelled:
   a. Take up to MAX_CONCURRENT_STEPS from ready queue
   b. Execute each in parallel (returns promise)
   c. On any step completion:
      - Save checkpoint (for resume)
      - Store output in variables map: variables[step.id] = output
      - Broadcast WORKFLOW_STEP_COMPLETE via IPC
      - Find downstream steps whose ALL dependencies are now met
      - Add newly-ready steps to the queue
   d. On step failure:
      - If retryCount > 0: re-queue with decremented retry
      - If gate step: mark all downstream as 'skipped'
      - If critical (no fallback): fail workflow
4. After all steps complete: compute composite score
5. Broadcast WORKFLOW_COMPLETE
```

**Concurrency control:** Configurable `maxConcurrentSteps` (default: 3). Uses a simple semaphore to prevent resource exhaustion.

### 4.6 Variable Interpolation

Prompt text can reference outputs of previous steps using `{{step.<step_id>.output}}`:

```typescript
function interpolatePrompt(template: string, variables: Record<string, string>): string {
  return template.replace(/\{\{step\.(\w+)\.output\}\}/g, (match, stepId) => {
    return variables[stepId] ?? match; // leave unresolved if step not yet complete
  });
}
```

Variables are stored in `eval_workflows.variables_json` and grow as steps complete. Outputs are truncated to 10K chars in the variables map (full output remains in `eval_workflow_steps.output_text`).

### 4.7 Checkpoint / Resume

After each step completes, serialize the full workflow state to `eval_workflow_checkpoints`:
- All step statuses
- The variables map
- The asset registry snapshot

**Resume algorithm:**
1. Load latest checkpoint
2. Restore variables map and asset registry
3. Reset any `running` steps to `pending` (process died)
4. Re-enter DAG execution — `getReadySteps()` naturally finds unfinished steps

Worst case: re-runs one step. Completed steps are never re-run (unless they're validation steps, which are fast and should be re-run to verify current state).

---

## 5. Asset Interception (Tool Call Detection)

### 5.1 Overview

The existing `spawnEvalProcess()` already parses every `tool_use_start`/`tool_use_end` event from stream-json. The `AssetInterceptor` hooks into this event stream to detect asset-creating operations across **4 detection layers**.

### 5.2 Detection Layers

#### Layer 1: MCP Tool Calls (High Confidence)

Direct match on tool name. Structured input/output makes ID extraction reliable.

```typescript
const MCP_ASSET_TOOLS: Record<string, AssetExtractor> = {
  // Pipelines
  'mcp__databricks__create_pipeline':            (inp, res) => ({ type: 'pipeline', id: res.pipeline_id, name: inp.name }),
  'mcp__databricks__create_or_update_pipeline':  (inp, res) => ({ type: 'pipeline', id: res.pipeline_id, name: inp.name }),
  'mcp__databricks__start_update':               (inp, res) => ({ type: 'pipeline_run', id: res.update_id, parentId: inp.pipeline_id }),
  'mcp__databricks__find_pipeline_by_name':      (inp, res) => ({ type: 'pipeline', id: res.pipeline_id, name: inp.name }),

  // Jobs
  'mcp__databricks__manage_jobs':                (inp, res) => extractJobAsset(inp, res),
  'mcp__databricks__manage_job_runs':            (inp, res) => extractJobRunAsset(inp, res),

  // Dashboards
  'mcp__databricks__create_or_update_dashboard': (inp, res) => ({ type: 'dashboard', id: res.dashboard_id, name: inp.display_name }),
  'mcp__databricks__publish_dashboard':          (inp, res) => ({ type: 'dashboard_published', id: inp.dashboard_id }),
  'mcp__databricks__get_dashboard':              (inp, res) => ({ type: 'dashboard', id: inp.dashboard_id }),

  // Unity Catalog
  'mcp__databricks__manage_uc_objects':          (inp, res) => extractUCAsset(inp, res),
  'mcp__databricks__manage_uc_grants':           (inp, res) => null, // grants don't create assets

  // SQL
  'mcp__databricks__execute_sql':                (inp, res) => extractFromSQL(inp.statement, res),
  'mcp__databricks__execute_sql_multi':          (inp, res) => extractFromSQLMulti(inp.statements, res),

  // Serving
  'mcp__databricks__manage_serving_endpoints':   (inp, res) => extractServingAsset(inp, res),

  // Apps
  'mcp__databricks__manage_apps':                (inp, res) => extractAppAsset(inp, res),
};
```

#### Layer 2: Bash Tool — CLI Command Parsing (Medium Confidence)

Parse the command string from Bash/execute_command tool calls.

```typescript
const CLI_PATTERNS: CliPattern[] = [
  // databricks CLI commands
  { pattern: /databricks\s+pipelines?\s+create/i,          type: 'pipeline',       action: 'create' },
  { pattern: /databricks\s+pipelines?\s+start-update/i,    type: 'pipeline_run',   action: 'run' },
  { pattern: /databricks\s+jobs?\s+create/i,               type: 'job',            action: 'create' },
  { pattern: /databricks\s+jobs?\s+run-now/i,              type: 'job_run',        action: 'run' },
  { pattern: /databricks\s+bundle\s+deploy/i,              type: 'bundle',         action: 'deploy' },
  { pattern: /databricks\s+bundle\s+run/i,                 type: 'bundle_run',     action: 'run' },
  { pattern: /databricks\s+workspace\s+import/i,           type: 'notebook',       action: 'create' },
  { pattern: /databricks\s+workspace\s+mkdirs/i,           type: 'directory',      action: 'create' },

  // curl to Databricks REST API
  { pattern: /curl\s+.*-X\s*POST.*\/api\/2\.0\/pipelines(?!\/)/i,        type: 'pipeline',  action: 'create' },
  { pattern: /curl\s+.*-X\s*POST.*\/api\/2\.1\/jobs\/create/i,           type: 'job',       action: 'create' },
  { pattern: /curl\s+.*-X\s*POST.*\/api\/2\.0\/lakeview\/dashboards/i,   type: 'dashboard', action: 'create' },

  // Python SDK via python -c or scripts
  { pattern: /w\.pipelines\.create\(/i,      type: 'pipeline',  action: 'create' },
  { pattern: /w\.jobs\.create\(/i,           type: 'job',       action: 'create' },
  { pattern: /w\.dashboards\.create\(/i,     type: 'dashboard', action: 'create' },
];

// ID extraction from stdout/stderr
const ID_EXTRACTORS: IdPattern[] = [
  { pattern: /pipeline_id["'\s:=]+["']?([a-f0-9-]{36})/i,   field: 'pipeline_id' },
  { pattern: /job_id["'\s:=]+(\d+)/i,                        field: 'job_id' },
  { pattern: /run_id["'\s:=]+(\d+)/i,                        field: 'run_id' },
  { pattern: /dashboard_id["'\s:=]+["']?([a-f0-9]+)/i,       field: 'dashboard_id' },
  { pattern: /Pipeline\s+(?:ID|created)[:\s]+([a-f0-9-]{36})/i, field: 'pipeline_id' },
  { pattern: /Job\s+(?:ID|created)[:\s]+(\d+)/i,             field: 'job_id' },
];
```

#### Layer 3: SQL DDL Detection (Medium Confidence)

Parse SQL strings from any tool that executes SQL.

```typescript
const DDL_PATTERNS: DdlPattern[] = [
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/i,            type: 'table' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/i, type: 'view' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?STREAMING\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/i, type: 'streaming_table' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?MATERIALIZED\s+VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/i, type: 'materialized_view' },
  { pattern: /CREATE\s+SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/i,     type: 'schema' },
  { pattern: /CREATE\s+CATALOG\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/i,    type: 'catalog' },
  { pattern: /CREATE\s+VOLUME\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/i,     type: 'volume' },
  { pattern: /CREATE\s+FUNCTION\s+(?:IF\s+NOT\s+EXISTS\s+)?(\S+)/i,   type: 'function' },
];
```

#### Layer 4: File Creation (Low Confidence)

Detect locally created files that may become Databricks assets.

```typescript
const FILE_PATTERNS: FilePattern[] = [
  { pattern: /\.py$/,             possibleType: 'notebook' },
  { pattern: /\.sql$/,            possibleType: 'sql_file' },
  { pattern: /databricks\.yml$/,  possibleType: 'bundle_config' },
  { pattern: /app\.yaml$/,        possibleType: 'app_config' },
  { pattern: /\.ipynb$/,          possibleType: 'notebook' },
];
```

### 5.3 Asset Registry

```typescript
interface DetectedAsset {
  id: string;                // UUID for the registry entry
  assetType: AssetType;      // pipeline, job, dashboard, table, etc.
  assetId: string;           // Databricks resource ID (pipeline_id, job_id, full_name)
  assetName?: string;        // human-readable name
  createdByTool: string;     // tool that created it (mcp__databricks__create_pipeline, Bash, etc.)
  createdAt: number;         // timestamp
  stepId: string;            // which workflow step created this
  detectionLayer: 1 | 2 | 3 | 4;  // confidence level
  confidence: 'high' | 'medium' | 'low';
  runStatus: 'unknown' | 'pending' | 'running' | 'succeeded' | 'failed';
  validatedAt?: number;
  validationPassed?: boolean;
  validationDetails?: Record<string, unknown>;
}

type AssetType = 
  | 'pipeline' | 'pipeline_run'
  | 'job' | 'job_run'
  | 'dashboard' | 'dashboard_published'
  | 'table' | 'view' | 'streaming_table' | 'materialized_view'
  | 'schema' | 'catalog' | 'volume' | 'function'
  | 'serving_endpoint' | 'app'
  | 'notebook' | 'bundle' | 'bundle_run'
  | 'unknown';
```

### 5.4 Fallback: Workspace Snapshot Diff

For anything the interceptor misses, optionally snapshot the workspace before/after:

```typescript
// Before step: snapshot workspace path
const before = await snapshotWorkspace(auth, rootPath);

// After step: diff
const after = await snapshotWorkspace(auth, rootPath);
const diff = diffSnapshots(before, after);
// diff.created, diff.deleted, diff.modified
```

Uses `GET /api/2.0/workspace/list` recursively. Slow but comprehensive.

---

## 6. Asset Validation Framework

### 6.1 Validator Interface

```typescript
interface AssetValidator {
  type: string;
  validate(asset: DetectedAsset, auth: DatabricksAuth, options?: ValidatorOptions): Promise<ValidationResult>;
}

interface ValidationResult {
  passed: boolean;
  score: number;           // 0-10
  checks: ValidationCheck[];
  durationMs: number;
}

interface ValidationCheck {
  name: string;            // e.g., 'asset_exists', 'pipeline_completed', 'table_has_rows'
  passed: boolean;
  expected: string;
  actual: string;
  details?: unknown;
}
```

### 6.2 Validators

#### PipelineValidator
- **Exists:** `GET /api/2.0/pipelines/<pipeline_id>` → 200
- **Config valid:** Check `spec.libraries`, `spec.catalog`, `spec.target`
- **Run completed:** `GET /api/2.0/pipelines/<id>/updates/<update_id>` → `state === 'COMPLETED'`
- **Tables created:** List tables in `spec.target` schema
- **No errors:** `GET /api/2.0/pipelines/<id>/events` → no ERROR-level events

#### JobValidator
- **Exists:** `GET /api/2.1/jobs/get?job_id=<id>` → 200
- **Config valid:** Check `settings.tasks`, cluster specs
- **Run succeeded:** `GET /api/2.1/jobs/runs/get?run_id=<id>` → `state.result_state === 'SUCCESS'`
- **Output available:** `GET /api/2.1/jobs/runs/get-output?run_id=<id>`

#### DashboardValidator
- **Exists:** `GET /api/2.0/lakeview/dashboards/<id>` → 200
- **Structure valid:** Parse `serialized_dashboard` → has datasets, pages, widgets
- **Queries valid:** Each dataset has a non-empty `query`
- **Published:** `lifecycle_state === 'ACTIVE'`

#### TableValidator
- **Exists:** `GET /api/2.1/unity-catalog/tables/<full_name>` → 200
- **Schema correct:** Compare `columns` against expected definition
- **Has data:** `POST /api/2.0/sql/statements` with `SELECT COUNT(*) FROM <table>` → rows > 0
- **Format correct:** `data_source_format === 'DELTA'`

#### WorkspaceValidator
- **File exists:** `GET /api/2.0/workspace/get-status?path=<path>` → 200
- **Type correct:** `object_type` matches expected (NOTEBOOK, FILE, DIRECTORY)
- **Content valid:** `GET /api/2.0/workspace/export` → verify content

#### BundleValidator
- **Config valid:** `databricks bundle validate --output json` → exit 0
- **Deployed:** Parse `.databricks/bundle/<target>/state/terraform.tfstate` for resource IDs
- **Resources exist:** Cross-reference tfstate resource IDs with REST API

### 6.3 Authentication

Read from `~/.databrickscfg` (same as Databricks CLI):

```typescript
interface DatabricksAuth {
  host: string;   // e.g., "https://adb-123.azuredatabricks.net"
  token: string;  // PAT (dapi...)
}

// Resolution priority:
// 1. ~/.databrickscfg [profile] section
// 2. DATABRICKS_HOST + DATABRICKS_TOKEN env vars
// 3. User-configured in ~/.skillforge/config.json
```

### 6.4 Auto-Detect Mode

When `ValidationStepConfig.autoDetect = true`, the validator automatically checks ALL assets from the Asset Registry created by predecessor steps. No manual configuration needed — just "validate everything that was created."

---

## 7. Data Model

### 7.1 New Tables (Additive — existing tables unchanged)

```sql
-- Top-level workflow instance
CREATE TABLE IF NOT EXISTS eval_workflows (
  id                   TEXT PRIMARY KEY,
  name                 TEXT NOT NULL,
  description          TEXT,
  definition_json      TEXT NOT NULL,       -- WorkflowDefinition snapshot
  skill_id             TEXT,
  skill_name           TEXT,
  status               TEXT NOT NULL DEFAULT 'pending',
  total_steps          INTEGER NOT NULL DEFAULT 0,
  completed_steps      INTEGER NOT NULL DEFAULT 0,
  variables_json       TEXT DEFAULT '{}',   -- runtime variable state
  composite_score      REAL,
  score_breakdown_json TEXT,                -- per-dimension scores
  max_concurrent_steps INTEGER DEFAULT 3,
  created_at           INTEGER NOT NULL,
  completed_at         INTEGER,
  resumed_at           INTEGER
);

-- Individual step execution
CREATE TABLE IF NOT EXISTS eval_workflow_steps (
  id                TEXT PRIMARY KEY,
  workflow_id       TEXT NOT NULL REFERENCES eval_workflows(id) ON DELETE CASCADE,
  step_def_id       TEXT NOT NULL,          -- from definition (e.g., 'data_gen')
  name              TEXT NOT NULL,
  type              TEXT NOT NULL,          -- claude_prompt, validation, judge, gate, aggregate
  depends_on_json   TEXT DEFAULT '[]',
  config_json       TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending',
  started_at        INTEGER,
  completed_at      INTEGER,
  duration_ms       INTEGER,
  output_text       TEXT,                   -- raw output / result
  output_json       TEXT,                   -- structured output
  error_message     TEXT,
  score             REAL,
  score_details_json TEXT,
  eval_session_id   TEXT,                   -- FK to skill_eval_sessions for A/B steps
  retry_count       INTEGER DEFAULT 0,
  max_retries       INTEGER DEFAULT 0
);

-- Detected assets from tool call interception
CREATE TABLE IF NOT EXISTS eval_workflow_assets (
  id                    TEXT PRIMARY KEY,
  workflow_id           TEXT NOT NULL REFERENCES eval_workflows(id) ON DELETE CASCADE,
  step_id               TEXT NOT NULL REFERENCES eval_workflow_steps(id) ON DELETE CASCADE,
  asset_type            TEXT NOT NULL,
  asset_id              TEXT NOT NULL,       -- Databricks resource ID
  asset_name            TEXT,
  created_by_tool       TEXT NOT NULL,
  detection_layer       INTEGER NOT NULL,    -- 1=MCP, 2=CLI, 3=SQL, 4=File
  confidence            TEXT NOT NULL,        -- high, medium, low
  created_at            INTEGER NOT NULL,
  run_status            TEXT DEFAULT 'unknown',
  validated_at          INTEGER,
  validation_passed     INTEGER,
  validation_details_json TEXT
);

-- Checkpoint for resume capability
CREATE TABLE IF NOT EXISTS eval_workflow_checkpoints (
  id            TEXT PRIMARY KEY,
  workflow_id   TEXT NOT NULL REFERENCES eval_workflows(id) ON DELETE CASCADE,
  step_def_id   TEXT,                        -- last completed step
  state_json    TEXT NOT NULL,               -- serialized runtime state
  created_at    INTEGER NOT NULL
);
```

### 7.2 Indexes

```sql
CREATE INDEX IF NOT EXISTS idx_workflows_status ON eval_workflows(status);
CREATE INDEX IF NOT EXISTS idx_workflows_skill ON eval_workflows(skill_id);
CREATE INDEX IF NOT EXISTS idx_workflows_created ON eval_workflows(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_workflow_steps_workflow ON eval_workflow_steps(workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_steps_status ON eval_workflow_steps(status);
CREATE INDEX IF NOT EXISTS idx_workflow_assets_workflow ON eval_workflow_assets(workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_assets_step ON eval_workflow_assets(step_id);
CREATE INDEX IF NOT EXISTS idx_workflow_assets_type ON eval_workflow_assets(asset_type);
CREATE INDEX IF NOT EXISTS idx_workflow_checkpoints_workflow ON eval_workflow_checkpoints(workflow_id);
```

### 7.3 Relationship Diagram

```
eval_workflows (1) ──── (N) eval_workflow_steps
       │                        │
       │                        ├── (N) eval_workflow_assets
       │                        │
       │                        └── (0..1) skill_eval_sessions (EXISTING, for A/B steps)
       │                                    │
       │                                    ├── (2) skill_eval_runs
       │                                    ├── (1) skill_eval_metrics
       │                                    └── (1) skill_eval_summaries
       │
       └──── (N) eval_workflow_checkpoints
```

---

## 8. Composite Scoring

### 8.1 Score Dimensions

```typescript
interface CompositeScore {
  overall: number;              // 0-10 weighted aggregate
  dimensions: {
    assetCompleteness: number;     // % of expected assets created (from asset registry)
    deploymentSuccess: number;     // % of assets with run_status = 'succeeded'
    runtimeCorrectness: number;    // % of validation checks passed
    codeQuality: number;           // LLM judge score (if judge step exists)
    promptAdherence: number;       // did the workflow produce what was asked?
    efficiency: number;            // time + token usage normalized
  };
  weights: ScoringWeights;
  stepScores: Record<string, number>;  // per-step scores
}

interface ScoringWeights {
  assetCompleteness: number;    // default: 0.25
  deploymentSuccess: number;    // default: 0.20
  runtimeCorrectness: number;   // default: 0.30
  codeQuality: number;          // default: 0.15
  promptAdherence: number;      // default: 0.00 (requires judge step)
  efficiency: number;           // default: 0.10
}
```

### 8.2 Calculation

Each dimension is scored 0-10, then combined:
```
overall = Σ (dimension_score × weight)
```

- **assetCompleteness:** `(detected_assets / expected_assets) * 10`. Expected assets inferred from prompt keywords or user-defined expectations.
- **deploymentSuccess:** `(assets_with_status_succeeded / total_runnable_assets) * 10`. Only applies to pipelines, jobs, apps.
- **runtimeCorrectness:** `(validation_checks_passed / total_checks) * 10`.
- **codeQuality:** From LLM judge step (reuses existing judge pattern). Default 5 if no judge step.
- **promptAdherence:** From LLM evaluation of output vs. prompt intent. Default 0 weight if not configured.
- **efficiency:** Normalized inverse of total time and tokens.

---

## 9. IPC Channels & Preload API

### 9.1 New IPC Channels

```typescript
// Add to IPC_CHANNELS in src/shared/types.ts:

// Workflow CRUD (invoke)
WORKFLOW_START:            'workflow:start',
WORKFLOW_RESUME:           'workflow:resume',
WORKFLOW_CANCEL:           'workflow:cancel',
WORKFLOW_GET:              'workflow:get',
WORKFLOW_LIST:             'workflow:list',
WORKFLOW_DELETE:           'workflow:delete',
WORKFLOW_GET_STEPS:        'workflow:get-steps',
WORKFLOW_GET_STEP:         'workflow:get-step',
WORKFLOW_GET_ASSETS:       'workflow:get-assets',
WORKFLOW_GET_SCORE:        'workflow:get-score',
WORKFLOW_SAVE_TEMPLATE:    'workflow:save-template',
WORKFLOW_LIST_TEMPLATES:   'workflow:list-templates',
WORKFLOW_DELETE_TEMPLATE:  'workflow:delete-template',

// Workflow events (main → renderer)
WORKFLOW_STEP_START:       'workflow:step-start',
WORKFLOW_STEP_PROGRESS:    'workflow:step-progress',
WORKFLOW_STEP_COMPLETE:    'workflow:step-complete',
WORKFLOW_STEP_STREAM:      'workflow:step-stream',
WORKFLOW_ASSET_DETECTED:   'workflow:asset-detected',
WORKFLOW_ASSET_VALIDATED:  'workflow:asset-validated',
WORKFLOW_COMPLETE:         'workflow:complete',
WORKFLOW_CHECKPOINT:       'workflow:checkpoint',
```

### 9.2 Preload API

```typescript
// New contextBridge: window.workflowAPI
interface WorkflowAPI {
  // CRUD
  startWorkflow(definition: WorkflowDefinition, options?: WorkflowOptions): Promise<Workflow>;
  resumeWorkflow(workflowId: string): Promise<Workflow>;
  cancelWorkflow(workflowId: string): Promise<void>;
  getWorkflow(workflowId: string): Promise<Workflow | null>;
  listWorkflows(filters?: WorkflowFilters): Promise<Workflow[]>;
  deleteWorkflow(workflowId: string): Promise<boolean>;
  getSteps(workflowId: string): Promise<WorkflowStep[]>;
  getStep(stepId: string): Promise<WorkflowStep | null>;
  getAssets(workflowId: string): Promise<DetectedAsset[]>;
  getScore(workflowId: string): Promise<CompositeScore | null>;

  // Templates
  saveTemplate(definition: WorkflowDefinition): Promise<string>;
  listTemplates(): Promise<WorkflowDefinition[]>;
  deleteTemplate(templateId: string): Promise<boolean>;

  // Events
  onStepStart(cb: (data: { workflowId: string; stepId: string; stepName: string }) => void): () => void;
  onStepProgress(cb: (data: { workflowId: string; stepId: string; message: string }) => void): () => void;
  onStepComplete(cb: (data: { workflowId: string; stepId: string; status: string; score?: number }) => void): () => void;
  onStepStream(cb: (data: { workflowId: string; stepId: string; chunk: string }) => void): () => void;
  onAssetDetected(cb: (data: { workflowId: string; asset: DetectedAsset }) => void): () => void;
  onAssetValidated(cb: (data: { workflowId: string; assetId: string; passed: boolean }) => void): () => void;
  onComplete(cb: (data: { workflowId: string; score: CompositeScore }) => void): () => void;
}
```

---

## 10. UI Design

### 10.1 New Views

**Sidebar navigation** adds "Workflows" between "Evals" and "Analytics".

#### Workflow List View
- Cards with: name, skill, step progress bar (5/8 steps), composite score badge, status, elapsed time
- Filter by status, skill, date
- "New Workflow" button → opens builder modal
- "Templates" button → opens template library

#### Workflow Builder Modal
- Step editor: add/remove/reorder steps
- Per-step: name, type, prompt text, dependencies (multi-select from other steps)
- Dependency visualization: mini DAG preview
- Validation config per step
- Save as template option
- Quick mode: single prompt field → auto-creates one claude_prompt step

#### Workflow Detail View — DAG Visualization
- Horizontal SVG DAG layout
- Each node = step card:
  - Color-coded by status (gray=pending, blue=running, green=completed, red=failed, yellow=skipped)
  - Shows: name, type icon, duration, score
  - Pulsing animation for running steps
- Edges = dependency arrows between nodes
- Click node → opens step detail pane on the right

#### Step Detail Pane
- For `claude_prompt`: streaming output view (reuses existing `EvalSessionPane` component)
- For `validation`: checklist of pass/fail checks with details
- For `aggregate`: score breakdown

#### Asset Registry Panel
- Sidebar or bottom panel showing live inventory
- Table: type icon | name | ID | created by | status badge | confidence
- Status updates in real-time as assets are created/validated
- Click asset → shows validation details

#### Composite Score Card
- Radar chart (6 axes for score dimensions)
- Overall score as large number with color coding
- Per-dimension breakdowns with mini bar charts

### 10.2 New Zustand Slice

```typescript
// src/renderer/store/slices/workflowSlice.ts
interface WorkflowSlice {
  workflows: Workflow[];
  activeWorkflowId: string | null;
  workflowSteps: Record<string, WorkflowStep[]>;       // workflowId → steps
  workflowStepStreams: Record<string, string>;           // stepId → streaming output
  workflowAssets: Record<string, DetectedAsset[]>;       // workflowId → assets
  workflowScores: Record<string, CompositeScore>;        // workflowId → score
  showNewWorkflowModal: boolean;

  // Actions
  setWorkflows(workflows: Workflow[]): void;
  setActiveWorkflow(workflowId: string | null): void;
  appendStepStream(stepId: string, chunk: string): void;
  addDetectedAsset(workflowId: string, asset: DetectedAsset): void;
  updateAssetStatus(workflowId: string, assetId: string, update: Partial<DetectedAsset>): void;
  setWorkflowScore(workflowId: string, score: CompositeScore): void;
}
```

---

## 11. Implementation Phases

### Phase 1: MVP — Sequential Chains + Asset Interception (2-3 weeks)

**Goal:** Run multi-step prompt chains, intercept tool calls, display detected assets.

**Delivers:**
- Sequential multi-prompt execution (no parallelism)
- Tool call interception → asset registry (all 4 detection layers)
- Basic workflow UI (list, detail, step output, asset panel)
- Variable interpolation between steps

**New files:**
```
src/shared/types.ts                          — Extended with workflow types
src/main/services/WorkflowEngine.ts          — Sequential-only execution
src/main/services/WorkflowDatabase.ts        — 4 new tables
src/main/services/AssetInterceptor.ts        — Tool call detection
src/main/preload.ts                          — Extended with workflowAPI
src/main/main.ts                             — New IPC handlers
src/renderer/components/workflow/WorkflowList.tsx
src/renderer/components/workflow/WorkflowDetailView.tsx
src/renderer/components/workflow/NewWorkflowModal.tsx
src/renderer/components/workflow/AssetRegistryPanel.tsx
src/renderer/store/slices/workflowSlice.ts
```

**Skips:** DAG parallelism, Databricks REST validation, checkpoint/resume, composite scoring, DAG visualization.

### Phase 2: DAG Execution + Checkpoint/Resume (2 weeks)

**Goal:** Parallel step execution, resumable workflows.

**Delivers:**
- Topological sort + parallel execution
- Semaphore concurrency control
- Checkpoint after each step
- Resume interrupted workflows
- SVG DAG visualization

**New files:**
```
src/renderer/components/workflow/WorkflowDAGView.tsx
```

### Phase 3: Databricks Validation Framework (2 weeks)

**Goal:** Validate assets via REST API calls.

**Delivers:**
- Auth resolver (reads ~/.databrickscfg)
- Pipeline, job, dashboard, table, workspace validators
- Auto-detect mode (validate everything in asset registry)
- Validation checklist UI

**New files:**
```
src/main/services/DatabricksAuthResolver.ts
src/main/services/validators/index.ts
src/main/services/validators/PipelineValidator.ts
src/main/services/validators/JobValidator.ts
src/main/services/validators/DashboardValidator.ts
src/main/services/validators/TableValidator.ts
src/main/services/validators/WorkspaceValidator.ts
src/main/services/validators/BundleValidator.ts
src/renderer/components/workflow/ValidationChecklist.tsx
```

### Phase 4: Composite Scoring + Templates (1-2 weeks)

**Goal:** Multi-dimensional scoring, workflow templates, polished UI.

**Delivers:**
- Composite score calculation (aggregate step)
- Radar chart component
- Template save/load/share
- Workflow builder with dependency editor

**New files:**
```
src/renderer/components/workflow/CompositeScoreCard.tsx
src/renderer/components/workflow/WorkflowBuilder.tsx
src/renderer/components/workflow/TemplateLibrary.tsx
```

### Phase 5: Advanced Features (Ongoing)

- Gate steps with conditional branching
- Workflow-level A/B (same workflow, two different skills)
- Workspace snapshot diff as validation fallback
- Cost tracking (aggregate token costs)
- Workflow analytics dashboard (aggregate scores across runs)
- System tables integration (audit log queries)

---

## 12. Technical Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| **Process resource exhaustion** — 5+ concurrent `claude -p` processes | High memory/CPU, API quota | Semaphore with `maxConcurrentSteps=3` default; show process count in UI |
| **Variable interpolation injection** — step output contains `{{step.other.output}}` | Prompt corruption | Single-pass interpolation from variables map only; never re-interpolate |
| **Checkpoint state staleness** — workspace changes between pause/resume | Validation results differ | Re-run validation steps on resume (they're fast); preserve claude_prompt outputs |
| **Long workflows + Electron lifecycle** — app quit during 30-min workflow | Orphaned processes, lost progress | Extend `app.on('before-quit')` to checkpoint + kill all processes |
| **Databricks CLI not installed** — validators fail | Validation unusable | Graceful fallback with clear error; prerequisite check in settings |
| **Auth token expiry** — PAT or OAuth token expires mid-workflow | API calls fail | Check token validity at workflow start; warn if expires within estimated duration |
| **Complexity creep** — DAG engine adds significant code | Maintenance burden | Strict separation: WorkflowEngine never touches SkillEvalEngine internals; each validator is standalone |
| **Tool name changes in ai-dev-kit** — MCP tool names change | Asset detection breaks | Configurable tool name mappings in settings; regex-based matching, not exact string |

---

## 13. Appendix: Databricks REST API Reference

### Authentication
```
All requests: Authorization: Bearer <token>
Token source: ~/.databrickscfg or DATABRICKS_TOKEN env var
```

### Key Endpoints

| Asset | List | Get | Trigger | Status |
|-------|------|-----|---------|--------|
| **Pipelines** | `GET /api/2.0/pipelines` | `GET /api/2.0/pipelines/<id>` | `POST /api/2.0/pipelines/<id>/updates` | `update.state` |
| **Jobs** | `GET /api/2.1/jobs/list` | `GET /api/2.1/jobs/get?job_id=<id>` | `POST /api/2.1/jobs/run-now` | `state.result_state` |
| **Job Runs** | `GET /api/2.1/jobs/runs/list` | `GET /api/2.1/jobs/runs/get?run_id=<id>` | — | `state.life_cycle_state` |
| **Dashboards** | `GET /api/2.0/lakeview/dashboards` | `GET /api/2.0/lakeview/dashboards/<id>` | parse `serialized_dashboard` | `lifecycle_state` |
| **Tables** | `GET /api/2.1/unity-catalog/tables` | `GET /api/2.1/unity-catalog/tables/<full_name>` | `POST /api/2.0/sql/statements` | `columns` |
| **Schemas** | `GET /api/2.1/unity-catalog/schemas` | `GET /api/2.1/unity-catalog/schemas/<name>` | — | exists |
| **Catalogs** | `GET /api/2.1/unity-catalog/catalogs` | `GET /api/2.1/unity-catalog/catalogs/<name>` | — | exists |
| **Volumes** | `GET /api/2.1/unity-catalog/volumes` | `GET /api/2.1/unity-catalog/volumes/<full_name>` | `GET /api/2.0/fs/directories/Volumes/...` | `volume_type` |
| **Workspace** | `GET /api/2.0/workspace/list` | `GET /api/2.0/workspace/get-status` | `GET /api/2.0/workspace/export` | `object_type` |
| **SQL Execute** | — | `GET /api/2.0/sql/statements/<id>` | `POST /api/2.0/sql/statements` | `status.state` |
| **Models** | `GET /api/2.1/unity-catalog/models` | `GET /api/2.1/unity-catalog/models/<name>` | — | `status` |

### Error Codes
| Code | HTTP | Meaning |
|------|------|---------|
| `RESOURCE_DOES_NOT_EXIST` | 404 | Asset not found |
| `PERMISSION_DENIED` | 403 | Token lacks access |
| `INVALID_PARAMETER_VALUE` | 400 | Bad request |
| `TEMPORARILY_UNAVAILABLE` | 503 | Retry |

### Polling Terminal States
- **Pipeline updates:** `COMPLETED`, `FAILED`, `CANCELED`
- **Job runs:** `TERMINATED` (then check `result_state`), `SKIPPED`, `INTERNAL_ERROR`
- **SQL statements:** `SUCCEEDED`, `FAILED`, `CANCELED`, `CLOSED`

---

## 14. Appendix: ai-dev-kit MCP Tool Inventory

Source: `databricks-solutions/ai-dev-kit` → `databricks-mcp-server/databricks_mcp_server/tools/`

### Asset-Creating Tools

| Module | MCP Tool | Asset Type |
|--------|----------|-----------|
| `pipelines.py` | `create_pipeline` | Pipeline |
| `pipelines.py` | `create_or_update_pipeline` | Pipeline |
| `pipelines.py` | `start_update` | Pipeline run |
| `pipelines.py` | `update_pipeline` | Pipeline (modify) |
| `jobs.py` | `manage_jobs` (action=create) | Job |
| `jobs.py` | `manage_job_runs` (action=submit) | Job run |
| `aibi_dashboards.py` | `create_or_update_dashboard` | Dashboard |
| `aibi_dashboards.py` | `publish_dashboard` | Dashboard (publish) |
| `unity_catalog.py` | `manage_uc_objects` (action=create) | Catalog/Schema/Table/Volume |
| `unity_catalog.py` | `manage_uc_grants` | Permissions (not asset) |
| `unity_catalog.py` | `manage_uc_storage` | Storage credential |
| `sql.py` | `execute_sql` | Tables (via DDL) |
| `sql.py` | `execute_sql_multi` | Tables (via DDL) |
| `serving.py` | Serving endpoint tools | Model endpoint |
| `apps.py` | App management tools | Databricks App |
| `workspace.py` | `manage_workspace` | Workspace files |
| `vector_search.py` | Vector search tools | Vector search index |

### Read-Only Tools (useful for validation, not asset creation)
| Module | MCP Tool | Purpose |
|--------|----------|---------|
| `pipelines.py` | `get_pipeline` | Check pipeline exists |
| `pipelines.py` | `get_update` | Check run status |
| `pipelines.py` | `get_pipeline_events` | Check for errors |
| `pipelines.py` | `find_pipeline_by_name` | Lookup by name |
| `aibi_dashboards.py` | `get_dashboard` | Check dashboard exists |
| `sql.py` | `get_table_stats_and_schema` | Verify table schema |
| `sql.py` | `list_warehouses` | Find warehouse for SQL execution |
| `sql.py` | `get_best_warehouse` | Auto-select warehouse |
| `compute.py` | Compute management | Cluster status |
| `user.py` | User info | Current user context |

### Skills (Pattern Guidance, No Direct MCP Tools)
| Skill Directory | Focus Area |
|-----------------|-----------|
| `databricks-spark-declarative-pipelines` | SDP pipeline patterns |
| `databricks-synthetic-data-gen` | Synthetic data generation |
| `databricks-aibi-dashboards` | Dashboard creation patterns |
| `databricks-jobs` | Job/workflow patterns |
| `databricks-bundles` | DABs configuration |
| `databricks-unity-catalog` | UC governance patterns |
| `databricks-app-python` | Python app patterns |
| `databricks-genie` | Genie Space patterns |
| `databricks-agent-bricks` | AI agent patterns |
| `databricks-mlflow-evaluation` | MLflow evaluation patterns |
| `databricks-model-serving` | Model serving patterns |
| `databricks-lakebase-autoscale` | Lakebase auto-scale |
| `databricks-lakebase-provisioned` | Lakebase provisioned |
| `databricks-dbsql` | Databricks SQL patterns |
| `databricks-config` | Workspace configuration |
| `databricks-docs` | Documentation patterns |
| `databricks-execution-compute` | Compute selection |
| `databricks-iceberg` | Iceberg integration |
| `databricks-metric-views` | Metric views |
| `databricks-python-sdk` | Python SDK patterns |
| `databricks-vector-search` | Vector search patterns |
| `databricks-unstructured-pdf-generation` | PDF generation |
| `databricks-zerobus-ingest` | ZeroBus ingestion |
