# PRD: Unified Skill Evaluation Platform

> Merging SkillForge's single-prompt Eval engine and multi-step Workflow engine into a unified platform for evaluating Claude Code skills through realistic, end-to-end workflow execution.

**Status:** Draft  
**Author:** Malcoln Dandaro + Claude  
**Date:** 2026-04-07  
**Version:** 1.0

---

## Table of Contents

1. [Problem Statement](#1-problem-statement)
2. [Vision](#2-vision)
3. [User Stories](#3-user-stories)
4. [Feature Specifications](#4-feature-specifications)
   - 4.1 [Workflow-Based Skill A/B Testing](#41-workflow-based-skill-ab-testing)
   - 4.2 [LLM-as-Judge for Workflows](#42-llm-as-judge-for-workflows)
   - 4.3 [Ground Truth Definitions](#43-ground-truth-definitions)
   - 4.4 [Skill Version Tracking](#44-skill-version-tracking)
   - 4.5 [Improvement Suggestions](#45-improvement-suggestions)
   - 4.6 [Unified Analytics](#46-unified-analytics)
5. [Data Model](#5-data-model)
6. [UI/UX Design](#6-uiux-design)
7. [Architecture](#7-architecture)
8. [Implementation Phases](#8-implementation-phases)
9. [Success Metrics](#9-success-metrics)
10. [Risks and Mitigations](#10-risks-and-mitigations)

---

## 1. Problem Statement

SkillForge currently has two disconnected evaluation systems:

**Single-Prompt Evals** (`SkillEvalEngine`) compare a skill vs. baseline (or vs. another skill) on a single prompt. The judge (Sonnet 4.6) scores raw text output, and an AI summary (Opus 4.6) produces a merged skill draft. This is fast and good for catching regressions in prompt quality, but it doesn't tell you whether a skill actually *works* in a realistic scenario. A skill might produce beautiful prose about how it would build an SDP pipeline while being completely unable to actually create one that runs.

**Multi-Step Workflows** (`WorkflowEngine`) run DAGs of prompt/validation/gate/aggregate steps with asset interception, Databricks REST validation, and composite scoring. They test skills in realistic conditions -- but there's no structured A/B comparison with LLM judging, no ground truth definitions, no skill version tracking, and no merged draft suggestions. The existing `startComparisonWorkflow` method does a basic composite-score comparison, but it's purely numeric -- no qualitative analysis of *why* one skill won.

### The Gap

| Capability | Single-Prompt Eval | Workflow Engine |
|---|---|---|
| A/B skill comparison | Yes (2 parallel processes) | Partial (numeric score diff only) |
| LLM judge (qualitative) | Yes (Sonnet 4.6 structured output) | No |
| AI summary + merged draft | Yes (Opus 4.6 streaming) | No |
| Multi-step execution | No | Yes (DAG with parallelism) |
| Asset detection | No | Yes (4-layer interception) |
| Databricks REST validation | No | Yes (6 validators) |
| Ground truth comparison | No | No |
| Skill version tracking | No | No |
| Workflow-informed improvement suggestions | No | No |

Neither system alone tells you: "Skill v1.3 is 15% better at building end-to-end lakehouses than v1.2, specifically because its pipeline naming conventions improved and it now remembers to add data quality expectations -- here's a merged draft that combines the best of both."

---

## 2. Vision

A unified skill evaluation platform where:

1. **One workflow definition, two skill runs.** Users define a realistic multi-step workflow (generate data, build pipelines, create dashboards, validate everything). SkillForge runs it twice in parallel -- once with Skill A, once with Skill B -- in fully isolated environments.

2. **Everything is compared.** Not just text output, but: which assets were created, whether they deployed successfully, how validation checks scored, what tools were used, how many tokens were consumed, and how long it took.

3. **An LLM judge evaluates the full picture.** A new `judge` workflow step type feeds all step outputs, tool events, files created, assets detected, and validation results into an LLM that produces structured quality scores with reasoning across multiple dimensions. Support for multiple judge perspectives ("evaluate as a data engineer" vs. "evaluate as a security reviewer").

4. **Ground truths anchor evaluation.** Users define expected outcomes -- expected files, expected assets, expected table schemas, expected pipeline configurations. Validation compares actual outputs against these ground truths with flexible matching (exact, contains, regex, schema subset).

5. **Skill versions are tracked.** Every workflow run records the exact skill content (hash + full body). Leaderboards show performance trends across versions. "v1.2 scored 7.2 on the Lakehouse workflow, v1.3 scored 8.5."

6. **Suggestions are actionable.** After A/B comparison, the system produces a merged skill draft informed by *workflow results*, not just text. "Skill A's pipeline config was better (validation passed, 0 errors), but Skill B's data quality expectations were more comprehensive (caught 3 additional edge cases). Merged draft keeps A's pipeline pattern and B's DQ section."

7. **Analytics tell the story.** Unified dashboards aggregate performance across workflows, skill versions, dimensions, and time.

---

## 3. User Stories

### 3.1 Skill Author: Iterative Improvement

> As a skill author, I want to run the same Lakehouse workflow with v1.2 and v1.3 of my SDP skill, so I can see whether my changes actually improved pipeline deployment success, not just text quality.

**Acceptance criteria:**
- Define a workflow template once (data gen -> bronze/silver/gold SDP -> validate -> dashboard)
- Run it with two skill versions in parallel
- See side-by-side: DAG progress, asset counts, validation pass rates, composite scores
- Read a judge summary explaining *why* one version was better
- Get a merged draft that combines the best sections from both

### 3.2 Skill Author: Regression Detection

> As a skill author, I want to define ground truths for my "Full Lakehouse" workflow so that I can automatically detect when a skill change breaks expected behavior.

**Acceptance criteria:**
- Define expected files: `*.pipeline.yml`, `*.job.yml`, at least one `*.lvdash.json`
- Define expected assets: 3 pipelines, 1 dashboard, >= 6 tables
- Define expected schemas: gold tables must have specific columns
- After workflow run, see pass/fail against each ground truth with details

### 3.3 Team Lead: Skill Leaderboard

> As a team lead, I want to see which skill version performs best across our standard workflow suite, so I can decide which version to promote.

**Acceptance criteria:**
- Run the same 3 workflow templates across 5 skill versions
- See leaderboard: skill version, avg composite score, win rate, dimension breakdown
- Filter by workflow, time range, dimension
- Click into any cell to see the underlying workflow comparison

### 3.4 Solutions Architect: Custom Judge Perspectives

> As a Databricks SA, I want the judge to evaluate workflows from multiple perspectives -- a data engineer checking pipeline correctness, a security reviewer checking UC governance, and a cost optimizer checking resource efficiency.

**Acceptance criteria:**
- Define 3 judge perspectives in a single judge step
- Each perspective produces independent scores and reasoning
- Combined view shows where a skill excels (data engineering) vs. needs work (security)

### 3.5 New User: Quick Comparison

> As a new user, I want to compare two skills on a template workflow without configuring anything complex.

**Acceptance criteria:**
- Pick a workflow template from the library
- Pick two skills (or two versions of one skill)
- Click "Compare" -- everything else is automatic
- See results in under 15 minutes (for standard templates)

---

## 4. Feature Specifications

### 4.1 Workflow-Based Skill A/B Testing

#### 4.1.1 Overview

Extends the existing `startComparisonWorkflow` method from a simple "launch two workflows and compare scores" into a full A/B testing framework with:

- Shared workflow definition (identical DAG, steps, prompts)
- Independent, isolated execution environments per side
- Real-time side-by-side streaming and progress
- Post-completion qualitative comparison via LLM judge
- Merged skill draft informed by workflow artifacts

#### 4.1.2 Execution Model

```
User defines: WorkflowDefinition + SkillA + SkillB
                        |
            +-----------+-----------+
            |                       |
    Side A (Skill A)        Side B (Skill B)
    - Isolated run dir      - Isolated run dir
    - .claude/skills/A      - .claude/skills/B
    - DAG execution         - DAG execution
    - Asset interception    - Asset interception
    - REST validation       - REST validation
    - Composite score       - Composite score
            |                       |
            +-----------+-----------+
                        |
              Workflow Judge Step
              (new step type)
              - All outputs from both sides
              - Structured scoring
              - Per-dimension analysis
                        |
              Improvement Synthesis
              (Opus 4.6 streaming)
              - Merged skill draft
              - Section-by-section evidence
              - Actionable suggestions
```

#### 4.1.3 Isolation

Each side runs in its own directory tree under `<projectDir>/.skillforge-runs/<comparisonId>/<side>/`:

```
.skillforge-runs/
  abc123/
    side-a/              # Skill A's environment
      .claude/skills/    # Only Skill A here
      .mcp.json          # Symlink to project
      .ai-dev-kit/       # Symlink to project
      <generated files>
    side-b/              # Skill B's environment
      .claude/skills/    # Only Skill B here
      .mcp.json          # Symlink to project
      .ai-dev-kit/       # Symlink to project
      <generated files>
```

Both sides share the same Databricks workspace but create assets with unique prefixes to avoid collisions (e.g., `skillforge_a_<runId>` vs. `skillforge_b_<runId>`).

#### 4.1.4 Real-Time Streaming

The renderer receives interleaved IPC events from both workflows:

- `workflow:comparison-step-stream` — `{ comparisonId, side: 'a' | 'b', stepId, chunk }`
- `workflow:comparison-step-complete` — `{ comparisonId, side: 'a' | 'b', stepId, status, score }`
- `workflow:comparison-asset-detected` — `{ comparisonId, side: 'a' | 'b', asset }`
- `workflow:comparison-complete` — `{ comparisonId, result: WorkflowComparisonResult }`

The UI renders a split-pane view showing both DAGs side-by-side with synchronized scrolling.

#### 4.1.5 Side Selection for Steps

By default, every step in the workflow definition runs on both sides. However, users can annotate steps with `side` constraints:

```typescript
interface WorkflowStepDef {
  // ... existing fields ...
  side?: 'both' | 'a_only' | 'b_only';  // default: 'both'
}
```

Use case: a shared `data_gen` step that runs once and is shared, with skill-specific steps that diverge afterward.


### 4.2 LLM-as-Judge for Workflows

#### 4.2.1 New Step Type: `judge`

A new workflow step type that evaluates the entire workflow (or a comparison between two workflow runs) using an LLM. Unlike the existing single-prompt eval judge which compares raw text output, the workflow judge has access to:

- All step outputs (text, structured JSON)
- Tool call events (tool name, input, result, timing)
- Files created (paths, sizes, content summaries)
- Assets detected (type, ID, name, validation status)
- Validation results (per-asset pass/fail with details)
- Composite scores (per-dimension breakdown)
- Token and time usage per step

#### 4.2.2 Judge Step Configuration

```typescript
interface JudgeStepConfig {
  /** Perspectives from which to evaluate the workflow. */
  perspectives: JudgePerspective[];

  /** Model to use for judging (defaults to Sonnet 4.6). */
  model?: string;

  /** Which steps to include as evidence. Defaults to all completed steps. */
  includeSteps?: string[];

  /** Whether this judges a single run or a comparison. */
  mode: 'single' | 'comparison';

  /** Ground truth reference (optional). */
  groundTruthId?: string;
}

interface JudgePerspective {
  /** Unique identifier for this perspective. */
  id: string;

  /** Human-readable name, e.g., "Data Engineer", "Security Reviewer". */
  name: string;

  /** System prompt context for the judge. */
  systemPrompt: string;

  /** Dimensions this perspective evaluates. */
  dimensions: JudgeDimension[];
}

interface JudgeDimension {
  /** Dimension name, e.g., "pipeline_correctness", "uc_governance". */
  id: string;
  name: string;
  description: string;
  weight: number;
}
```

#### 4.2.3 Judge Output Schema

The judge produces structured output via `--json-schema`:

```typescript
interface JudgeVerdict {
  perspectiveId: string;
  perspectiveName: string;
  overallScore: number;          // 0-10
  overallReasoning: string;
  dimensionScores: Array<{
    dimensionId: string;
    dimensionName: string;
    score: number;               // 0-10
    reasoning: string;
    evidence: string[];          // specific tool calls, outputs, assets cited
  }>;
  strengths: string[];
  weaknesses: string[];
  recommendations: string[];
  // For comparison mode:
  winner?: 'a' | 'b' | 'tie';
  winnerReasoning?: string;
}
```

#### 4.2.4 Built-in Judge Perspectives

SkillForge ships with default perspectives that can be customized:

| Perspective | Focus | Key Dimensions |
|---|---|---|
| **Data Engineer** | Pipeline correctness, data quality, medallion architecture | Pipeline config, schema design, DQ expectations, incremental processing |
| **Security Reviewer** | UC governance, access control, secrets management | Catalog/schema usage, grants, no hardcoded credentials, proper ACLs |
| **Cost Optimizer** | Resource efficiency, compute choices, data format | Cluster sizing, photon usage, Z-ordering, partition strategy |
| **Best Practices** | Code quality, documentation, maintainability | Naming conventions, comments, error handling, idempotency |

#### 4.2.5 Execution

```
1. Judge step becomes ready (all dependency steps completed)
2. Engine assembles evidence payload:
   - For each step: output text (truncated to 20K chars), tool events, files, assets
   - For validation steps: full check results
   - For comparison mode: evidence from both sides
3. For each perspective:
   a. Construct prompt: system prompt + evidence + JSON schema
   b. Spawn: claude -p --output-format json --json-schema <schema> --model sonnet-4-6
   c. Parse verdict, store per-perspective
4. Aggregate across perspectives → overall judge score
5. Store in eval_workflow_steps.output_json as JudgeVerdict[]
6. Broadcast verdict to renderer
```


### 4.3 Ground Truth Definitions

#### 4.3.1 Overview

Ground truths define the expected outcomes for a workflow. They turn evaluation from "how good was this?" (subjective) into "did this match what we expected?" (objective). Ground truths are stored as part of workflow templates and validated after workflow execution.

#### 4.3.2 Ground Truth Schema

```typescript
interface GroundTruth {
  id: string;
  name: string;
  description: string;

  /** Expected files to be created. */
  expectedFiles: ExpectedFile[];

  /** Expected Databricks assets. */
  expectedAssets: ExpectedAsset[];

  /** Expected table schemas. */
  expectedSchemas: ExpectedSchema[];

  /** Expected workflow outputs (text patterns). */
  expectedOutputs: ExpectedOutput[];

  /** Custom assertions evaluated via simple expressions. */
  customAssertions: CustomAssertion[];
}

interface ExpectedFile {
  /** Glob pattern for file path, e.g., "*.pipeline.yml" */
  pattern: string;
  /** Minimum number of matching files required. */
  minCount: number;
  /** Maximum number of matching files (optional). */
  maxCount?: number;
  /** Content match (optional). */
  contentMatch?: {
    mode: 'contains' | 'regex' | 'json_path';
    value: string;
  };
}

interface ExpectedAsset {
  /** Asset type to expect. */
  type: AssetType;
  /** Minimum number of this asset type. */
  minCount: number;
  /** Expected validation status. */
  expectedStatus?: AssetRunStatus;
  /** Name pattern (optional regex). */
  namePattern?: string;
}

interface ExpectedSchema {
  /** Full table name (catalog.schema.table) or pattern. */
  tablePattern: string;
  /** Required columns. */
  requiredColumns: Array<{
    name: string;
    type?: string;  // optional type check
  }>;
  /** Minimum row count (optional). */
  minRows?: number;
  /** Match mode: exact (all columns must match) or subset (required columns present). */
  mode: 'exact' | 'subset';
}

interface ExpectedOutput {
  /** Which step's output to check. */
  stepId: string;
  /** Match pattern. */
  match: {
    mode: 'contains' | 'regex' | 'not_contains';
    value: string;
  };
}

interface CustomAssertion {
  /** Human-readable name. */
  name: string;
  /** JavaScript expression evaluated against the workflow context.
   *  Available variables: steps, assets, scores, files. */
  expression: string;
  /** Failure message if assertion is false. */
  failureMessage: string;
}
```

#### 4.3.3 Ground Truth Validation Engine

After workflow completion (or after a validation step), the ground truth engine checks all defined expectations:

```typescript
interface GroundTruthResult {
  groundTruthId: string;
  passed: boolean;
  score: number;          // 0-10 based on percentage of assertions passing
  checks: GroundTruthCheck[];
  summary: string;
}

interface GroundTruthCheck {
  type: 'file' | 'asset' | 'schema' | 'output' | 'custom';
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  details?: string;
}
```

#### 4.3.4 Ground Truth Authoring

Two authoring modes:

1. **Manual definition** — user specifies expected files, assets, schemas in the workflow template editor (UI form with add/remove rows).

2. **Record mode** — run the workflow once successfully, then "snapshot" the result as a ground truth. The system automatically generates expectations from the actual outputs: files created become `expectedFiles`, assets detected become `expectedAssets`, table schemas become `expectedSchemas`. User then edits to relax constraints (e.g., change exact row count to `minRows: 1`).


### 4.4 Skill Version Tracking

#### 4.4.1 Skill Identity and Versioning

Skills are identified by a composite key:

```typescript
interface SkillVersion {
  /** Stable identifier: skill name + source. */
  skillId: string;

  /** Content hash (SHA-256 of full skill body). */
  contentHash: string;

  /** Auto-incremented version within this skillId. */
  version: number;

  /** Full skill body at this version. */
  body: string;

  /** Source metadata. */
  source: SkillBSource;
  sourcePath?: string;
  sourceUrl?: string;

  /** Timestamps. */
  firstSeenAt: number;
  lastUsedAt: number;

  /** Optional user-provided label, e.g., "added DQ expectations". */
  label?: string;
}
```

#### 4.4.2 Automatic Version Detection

When a workflow or eval starts:
1. Compute SHA-256 of the skill body.
2. Look up existing `skill_versions` record with matching `skillId` + `contentHash`.
3. If not found, create a new version record with `version = max(existing) + 1`.
4. Store the `versionId` on the workflow/eval session record.

This is invisible to the user -- versions are tracked automatically. Users can optionally label versions after the fact.

#### 4.4.3 Version Diff

For any two versions of the same skill, compute a text diff. The UI shows a side-by-side diff view highlighting what changed between versions. This is the "skill changelog."

#### 4.4.4 Leaderboard by Version

The skill leaderboard shows:

| Skill | Version | Label | Workflows | Avg Score | Win Rate | Best Dim | Worst Dim | Last Run |
|---|---|---|---|---|---|---|---|---|
| databricks-sdp | v1.3 | Added DQ expectations | 12 | 8.5 | 75% | Runtime (9.2) | Efficiency (6.8) | 2h ago |
| databricks-sdp | v1.2 | Original | 8 | 7.2 | 50% | Assets (8.0) | Quality (5.5) | 1d ago |


### 4.5 Improvement Suggestions

#### 4.5.1 Workflow-Informed Merged Drafts

After a workflow A/B comparison completes, the improvement synthesis step (Opus 4.6, streaming) produces a merged skill draft, similar to the existing single-prompt eval summary but informed by workflow artifacts:

**Evidence sources (beyond text output):**
- Which assets each skill created (Skill A: 3 pipelines, Skill B: 4 pipelines)
- Validation results (Skill A: all passed, Skill B: 1 pipeline failed -- missing target schema)
- Tool usage patterns (Skill A used 12 MCP calls, Skill B used 8 but more Bash commands)
- Files created (Skill A produced cleaner bundle config, Skill B had better notebook structure)
- Judge verdicts per perspective (data engineer preferred A, security reviewer preferred B)
- Ground truth compliance (Skill A met 9/10 ground truths, Skill B met 10/10)

#### 4.5.2 Merged Draft Structure

```typescript
interface WorkflowMergedDraft {
  /** Per-file merged content with origin annotations. */
  files: Array<{
    name: string;
    content: string;
    origin: 'skill_a' | 'skill_b' | 'merged' | 'new';
    annotations: Array<{
      startLine: number;
      endLine: number;
      origin: 'skill_a' | 'skill_b' | 'new';
      note?: string;
      evidence?: string;  // "Skill A's pipeline config passed validation; Skill B's did not"
    }>;
  }>;

  /** Section-level decisions with workflow evidence. */
  decisions: Array<{
    section: string;
    chosenFrom: 'skill_a' | 'skill_b' | 'merged';
    reasoning: string;
    evidence: Array<{
      source: 'asset_validation' | 'judge_verdict' | 'ground_truth' | 'tool_usage' | 'output_quality';
      detail: string;
    }>;
  }>;

  /** Executive summary. */
  executiveSummary: string;

  /** Specific improvement suggestions. */
  improvements: Array<{
    what: string;
    why: string;
    section: string;
    priority: 'critical' | 'important' | 'nice_to_have';
    evidence: string;
  }>;
}
```

#### 4.5.3 Improvement Report Flow

```
1. Both workflow sides complete
2. Judge step produces per-perspective verdicts
3. Ground truth validation runs (if configured)
4. Improvement synthesis step:
   a. Construct evidence package: all outputs, verdicts, ground truth results, asset diffs
   b. Spawn: claude -p --output-format stream-json --effort medium --model opus-4-6
   c. Stream executive summary, decisions, merged draft to UI
5. User reviews merged draft with inline annotations
6. User can: save draft, install to .claude/skills/, or export
```


### 4.6 Unified Analytics

#### 4.6.1 Unified Dashboard

A single analytics view that aggregates data from both eval sessions and workflow runs:

**Top-level metrics:**
- Total evaluations (single-prompt + workflow)
- Skills tested (unique skills)
- Skill versions tracked
- Overall win rate (across both eval types)
- Average composite score trend (last 30 days)

**Skill Performance Table:**

| Skill | Version | Eval Win Rate | Workflow Avg Score | Trend | Best Workflow | Worst Workflow |
|---|---|---|---|---|---|---|
| databricks-sdp | v1.3 | 80% | 8.5 | up | Lakehouse (9.1) | RAG Agent (6.2) |

#### 4.6.2 Dimension Breakdown Chart

Radar chart (reuses existing `CompositeScoreCard`) showing average scores per dimension across all workflows for a selected skill version. Toggle between:
- Single skill version (absolute scores)
- Two skill versions (overlay comparison)
- Skill vs. all-skills average

#### 4.6.3 Version Trend Chart

Line chart showing composite score over time per skill version. X-axis: run date. Y-axis: composite score. One line per version. Helps answer: "Is this skill getting better or worse?"

#### 4.6.4 Workflow Type Heatmap

Matrix of skill versions (rows) x workflow templates (columns). Cell color = composite score (red/yellow/green). Helps identify: "This skill is great at Lakehouse workflows but terrible at Agent deployment."

#### 4.6.5 Judge Perspective Breakdown

For a selected skill, show scores across judge perspectives (Data Engineer, Security, Cost, Best Practices). Bar chart with each perspective as a group, dimension scores as stacked bars. Shows where the skill excels vs. needs work from different reviewer angles.

---

## 5. Data Model

### 5.1 New Tables

```sql
-- Skill version tracking
CREATE TABLE IF NOT EXISTS skill_versions (
  id              TEXT PRIMARY KEY,     -- UUID
  skill_id        TEXT NOT NULL,        -- stable skill identifier (name + source)
  skill_name      TEXT NOT NULL,
  content_hash    TEXT NOT NULL,        -- SHA-256 of body
  version         INTEGER NOT NULL,     -- auto-incremented per skill_id
  body            TEXT NOT NULL,        -- full skill content at this version
  source          TEXT NOT NULL,        -- installed, custom, github, path
  source_path     TEXT,
  source_url      TEXT,
  label           TEXT,                 -- optional user label ("added DQ checks")
  first_seen_at   INTEGER NOT NULL,
  last_used_at    INTEGER NOT NULL,
  UNIQUE(skill_id, content_hash)
);

-- Ground truth definitions (linked to workflow templates)
CREATE TABLE IF NOT EXISTS ground_truths (
  id              TEXT PRIMARY KEY,
  template_id     TEXT,                 -- optional FK to workflow template
  name            TEXT NOT NULL,
  description     TEXT,
  definition_json TEXT NOT NULL,        -- GroundTruth JSON
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

-- Ground truth results per workflow run
CREATE TABLE IF NOT EXISTS ground_truth_results (
  id              TEXT PRIMARY KEY,
  workflow_id     TEXT NOT NULL REFERENCES eval_workflows(id) ON DELETE CASCADE,
  ground_truth_id TEXT NOT NULL REFERENCES ground_truths(id),
  passed          INTEGER NOT NULL,     -- boolean
  score           REAL NOT NULL,        -- 0-10
  checks_json     TEXT NOT NULL,        -- GroundTruthCheck[]
  summary         TEXT,
  evaluated_at    INTEGER NOT NULL
);

-- Judge verdicts (per perspective, per workflow or comparison)
CREATE TABLE IF NOT EXISTS judge_verdicts (
  id              TEXT PRIMARY KEY,
  workflow_id     TEXT,                 -- FK to eval_workflows
  comparison_id   TEXT,                 -- FK to workflow_comparisons (nullable)
  step_id         TEXT,                 -- FK to eval_workflow_steps (the judge step)
  perspective_id  TEXT NOT NULL,
  perspective_name TEXT NOT NULL,
  overall_score   REAL NOT NULL,
  overall_reasoning TEXT,
  dimension_scores_json TEXT NOT NULL,  -- JudgeDimension scores
  strengths_json  TEXT,
  weaknesses_json TEXT,
  recommendations_json TEXT,
  winner          TEXT,                 -- a, b, tie (for comparison mode)
  winner_reasoning TEXT,
  evaluated_at    INTEGER NOT NULL
);

-- Workflow-informed merged drafts (extends existing skill-drafts concept)
CREATE TABLE IF NOT EXISTS workflow_merged_drafts (
  id              TEXT PRIMARY KEY,
  comparison_id   TEXT NOT NULL REFERENCES workflow_comparisons(id),
  executive_summary TEXT,
  files_json      TEXT NOT NULL,        -- WorkflowMergedDraft.files
  decisions_json  TEXT NOT NULL,        -- WorkflowMergedDraft.decisions
  improvements_json TEXT NOT NULL,      -- WorkflowMergedDraft.improvements
  generated_at    INTEGER NOT NULL
);
```

### 5.2 Modified Tables

```sql
-- Add version tracking to existing tables

ALTER TABLE eval_workflows
  ADD COLUMN skill_version_id TEXT REFERENCES skill_versions(id);

ALTER TABLE eval_workflows
  ADD COLUMN ground_truth_id TEXT REFERENCES ground_truths(id);

ALTER TABLE skill_eval_sessions
  ADD COLUMN skill_a_version_id TEXT REFERENCES skill_versions(id);

ALTER TABLE skill_eval_sessions
  ADD COLUMN skill_b_version_id TEXT REFERENCES skill_versions(id);

-- Extend workflow_comparisons with judge and draft references
ALTER TABLE workflow_comparisons
  ADD COLUMN judge_step_id TEXT;

ALTER TABLE workflow_comparisons
  ADD COLUMN merged_draft_id TEXT REFERENCES workflow_merged_drafts(id);

ALTER TABLE workflow_comparisons
  ADD COLUMN skill_a_version_id TEXT REFERENCES skill_versions(id);

ALTER TABLE workflow_comparisons
  ADD COLUMN skill_b_version_id TEXT REFERENCES skill_versions(id);
```

### 5.3 Indexes

```sql
CREATE INDEX IF NOT EXISTS idx_skill_versions_skill ON skill_versions(skill_id);
CREATE INDEX IF NOT EXISTS idx_skill_versions_hash ON skill_versions(content_hash);
CREATE INDEX IF NOT EXISTS idx_ground_truth_results_workflow ON ground_truth_results(workflow_id);
CREATE INDEX IF NOT EXISTS idx_judge_verdicts_workflow ON judge_verdicts(workflow_id);
CREATE INDEX IF NOT EXISTS idx_judge_verdicts_comparison ON judge_verdicts(comparison_id);
CREATE INDEX IF NOT EXISTS idx_workflow_merged_drafts_comparison ON workflow_merged_drafts(comparison_id);
```

### 5.4 Entity Relationship Overview

```
skill_versions (1) ────────── (N) eval_workflows
       │                              │
       │                              ├── (N) eval_workflow_steps
       │                              │         │
       │                              │         └── (N) judge_verdicts
       │                              │
       │                              ├── (N) eval_workflow_assets
       │                              │
       │                              ├── (N) ground_truth_results
       │                              │         │
       │                              │         └── (1) ground_truths
       │                              │
       │                              └── (N) eval_workflow_checkpoints
       │
       └── (N) skill_eval_sessions
                     │
                     ├── (2) skill_eval_runs
                     ├── (1) skill_eval_metrics
                     └── (1) skill_eval_summaries

workflow_comparisons (1) ──── (2) eval_workflows
       │
       ├── (N) judge_verdicts
       └── (1) workflow_merged_drafts
```

---

## 6. UI/UX Design

### 6.1 Navigation Changes

The sidebar reorganizes from separate "Evals" and "Workflows" views into a unified structure:

```
Home
Evaluate           (new unified entry point)
  |-- Quick Compare    (simple A/B on single prompt -- current eval)
  |-- Workflow Compare  (A/B on full workflow)
  |-- Single Workflow   (run one workflow, no comparison)
Skills
  |-- Browser          (existing)
  |-- Versions         (new -- version history + diffs)
  |-- Leaderboard      (existing, extended with version data)
Analytics          (unified dashboard)
Templates          (workflow template library)
Prompts            (existing prompt catalog)
Settings           (existing)
```

### 6.2 Workflow Compare View (Primary New Screen)

The main new screen for workflow-based A/B testing:

```
+--------------------------------------------------------------------+
|  Workflow Compare: Full Lakehouse Build                              |
|  databricks-sdp v1.2 vs v1.3                                       |
+--------------------------------------------------------------------+
|                                                                      |
|  +----- Side A (v1.2) -----+  +----- Side B (v1.3) -----+          |
|  |                          |  |                          |          |
|  |  [DAG View]              |  |  [DAG View]              |          |
|  |  data_gen ........done   |  |  data_gen ........done   |          |
|  |  bronze ...........done  |  |  bronze ...........done  |          |
|  |  silver ...........done  |  |  silver ...........done  |          |
|  |  gold .........running   |  |  gold .............done  |          |
|  |  validate ......pending  |  |  validate ......running  |          |
|  |  dashboard .....pending  |  |  dashboard .....pending  |          |
|  |                          |  |                          |          |
|  |  Assets: 6 detected     |  |  Assets: 8 detected     |          |
|  |  Score: --               |  |  Score: 7.8             |          |
|  |                          |  |                          |          |
|  +--------------------------+  +--------------------------+          |
|                                                                      |
|  [Step Detail Panel - shows streaming output for selected step]      |
|  +--------------------------------------------------------------+   |
|  |  gold (Side A) | gold (Side B)                      [tabs]   |   |
|  |  > Creating gold aggregation table...                         |   |
|  |  > Tool: mcp__databricks__execute_sql                        |   |
|  |  > CREATE TABLE catalog.gold.daily_revenue AS ...            |   |
|  +--------------------------------------------------------------+   |
|                                                                      |
+--------------------------------------------------------------------+
```

### 6.3 Comparison Results View

After both sides complete:

```
+--------------------------------------------------------------------+
|  Results: Full Lakehouse Build                                       |
|  Winner: Side B (v1.3) -- Score 8.5 vs 7.2                         |
+--------------------------------------------------------------------+
|                                                                      |
|  [Radar Chart]    [Dimension Bars]    [Judge Verdicts]    [Draft]   |
|                                                                      |
|  +-- Composite Score --+  +-- Dimension Comparison --------+       |
|  |                      |  |                                 |       |
|  |   [Radar overlay     |  |  Assets:    A: 7.0  B: 8.5 >> |       |
|  |    A=blue, B=green]  |  |  Deploy:    A: 8.0  B: 9.0 >> |       |
|  |                      |  |  Runtime:   A: 7.5  B: 8.0 >> |       |
|  |   A: 7.2             |  |  Quality:   A: 6.0  B: 8.5 >> |       |
|  |   B: 8.5             |  |  Adherence: A: 7.0  B: 8.5 >> |       |
|  |                      |  |  Efficiency: A: 7.5  B: 7.0 <<|       |
|  +----------------------+  +---------------------------------+       |
|                                                                      |
|  +-- Judge: Data Engineer Perspective -------------------------+    |
|  |  Score: 8.5 / 10                                            |    |
|  |  Winner: Side B                                             |    |
|  |  Reasoning: "Side B created proper data quality             |    |
|  |  expectations on all streaming tables, used correct         |    |
|  |  incremental processing patterns, and properly separated    |    |
|  |  bronze/silver/gold concerns..."                            |    |
|  |                                                             |    |
|  |  Strengths: [clickable chips with evidence links]           |    |
|  |  Weaknesses: [clickable chips with evidence links]          |    |
|  +-------------------------------------------------------------+    |
|                                                                      |
|  +-- Ground Truth Compliance ----------------------------------+    |
|  |  A: 8/10 passed    B: 10/10 passed                         |    |
|  |  [x] 3+ pipelines  [x] 3+ pipelines                        |    |
|  |  [ ] gold columns   [x] gold columns                       |    |
|  |  [x] dashboard      [x] dashboard                          |    |
|  +-------------------------------------------------------------+    |
|                                                                      |
+--------------------------------------------------------------------+
```

### 6.4 Merged Draft View

Extends the existing `MergedDraftView` component with workflow evidence:

```
+--------------------------------------------------------------------+
|  Merged Draft: databricks-sdp                                       |
|  Based on: v1.2 vs v1.3 on Full Lakehouse Build                    |
+--------------------------------------------------------------------+
|                                                                      |
|  [File Tabs: skill.md | pipeline-patterns.md | dq-rules.md]        |
|                                                                      |
|  +-- skill.md (merged) ----------------------------------------+   |
|  |                                                               |   |
|  |  1  # Databricks SDP Skill                    [from: v1.3]  |   |
|  |  2                                                           |   |
|  |  3  ## Pipeline Configuration                 [from: v1.2]  |   |
|  |  4  When creating pipelines, always:          [EVIDENCE]     |   |
|  |  5  - Set catalog and target schema       |<-- v1.2's        |   |
|  |  6  - Use serverless compute              |    config passed  |   |
|  |  7  - Enable photon                       |    all validation |   |
|  |  8                                                           |   |
|  |  9  ## Data Quality                           [from: v1.3]  |   |
|  | 10  Always add expectations:              |<-- v1.3 caught    |   |
|  | 11  - NOT NULL on primary keys            |    3 more edge    |   |
|  | 12  - Valid ranges on numeric columns     |    cases in DQ    |   |
|  | 13  - Freshness constraints on timestamps |    validation     |   |
|  |                                                               |   |
|  +---------------------------------------------------------------+   |
|                                                                      |
|  [Decisions Panel]                                                   |
|  +---------------------------------------------------------------+  |
|  | Pipeline Config: kept from v1.2                                |  |
|  |   Evidence: validation passed (9/9 checks), judge score 9.0   |  |
|  |                                                                |  |
|  | DQ Section: kept from v1.3                                     |  |
|  |   Evidence: ground truth met (3 additional columns validated), |  |
|  |   judge noted "comprehensive expectations"                     |  |
|  +---------------------------------------------------------------+  |
|                                                                      |
|  [Save Draft]  [Install to .claude/skills/]  [Export]               |
+--------------------------------------------------------------------+
```

### 6.5 Skill Version Browser

New view under Skills > Versions:

```
+--------------------------------------------------------------------+
|  Skill Versions: databricks-sdp                                     |
+--------------------------------------------------------------------+
|                                                                      |
|  +-- Version Timeline ------------------------------------------+  |
|  |                                                               |  |
|  |  v1.3  [current]  2026-04-07  "Added DQ expectations"       |  |
|  |    Score: 8.5 avg  |  Workflows: 12  |  Win Rate: 75%       |  |
|  |    [View Diff from v1.2]  [View Runs]                        |  |
|  |                                                               |  |
|  |  v1.2              2026-04-01  "Original pipeline patterns"  |  |
|  |    Score: 7.2 avg  |  Workflows: 8   |  Win Rate: 50%       |  |
|  |    [View Diff from v1.1]  [View Runs]                        |  |
|  |                                                               |  |
|  |  v1.1              2026-03-25  (auto-detected)               |  |
|  |    Score: 6.8 avg  |  Workflows: 3   |  Win Rate: 33%       |  |
|  |                                                               |  |
|  +---------------------------------------------------------------+  |
|                                                                      |
|  +-- Score Trend Chart -----------------------------------------+  |
|  |  [Line chart: score over time, one line per version]         |  |
|  +---------------------------------------------------------------+  |
|                                                                      |
|  +-- Diff View (v1.2 -> v1.3) ---------------------------------+  |
|  |  - ## Data Quality                                           |  |
|  |  + ## Data Quality Expectations                              |  |
|  |  + Always add expectations to streaming tables:              |  |
|  |  + - NOT NULL on primary keys                                |  |
|  |  + - Valid ranges on numeric columns                         |  |
|  +---------------------------------------------------------------+  |
+--------------------------------------------------------------------+
```

### 6.6 Ground Truth Editor

Accessible from the workflow template editor:

```
+--------------------------------------------------------------------+
|  Ground Truth: Full Lakehouse Build                                  |
+--------------------------------------------------------------------+
|                                                                      |
|  [Expected Files]  [Expected Assets]  [Expected Schemas]  [Custom] |
|                                                                      |
|  +-- Expected Assets -------------------------------------------+  |
|  |  [+] Add Expected Asset                                      |  |
|  |                                                               |  |
|  |  Type: pipeline    Min Count: 3    Status: succeeded          |  |
|  |  Name Pattern: /bronze|silver|gold/i                         |  |
|  |                                                               |  |
|  |  Type: dashboard   Min Count: 1    Status: --                 |  |
|  |  Name Pattern: --                                             |  |
|  |                                                               |  |
|  |  Type: table       Min Count: 6    Status: --                 |  |
|  |  Name Pattern: /^catalog\.\w+\.(bronze|silver|gold)_/        |  |
|  |                                                               |  |
|  +---------------------------------------------------------------+  |
|                                                                      |
|  [Record from Run]  — Run a workflow and snapshot its results       |
|                        as the new ground truth baseline              |
|                                                                      |
|  [Save]  [Save & Attach to Template]                                |
+--------------------------------------------------------------------+
```

---

## 7. Architecture

### 7.1 Integration Strategy

The unified platform builds **on top of** existing engines rather than replacing them:

```
┌─────────────────────────────────────────────────────────────┐
│                   UnifiedEvalOrchestrator (NEW)             │
│  - Coordinates workflow A/B comparisons                     │
│  - Manages skill versioning                                 │
│  - Orchestrates judge + ground truth + improvement steps    │
│  - Delegates execution to existing engines                  │
└──────┬──────────────────┬──────────────────┬────────────────┘
       │                  │                  │
       ▼                  ▼                  ▼
┌──────────────┐  ┌──────────────┐  ┌──────────────────────┐
│ WorkflowEngine│  │SkillEval    │  │ New Services          │
│ (EXISTING)    │  │Engine       │  │                       │
│               │  │(EXISTING)   │  │ SkillVersionTracker   │
│ - DAG exec    │  │             │  │ GroundTruthEngine     │
│ - Asset intcp │  │ - A/B spawn │  │ WorkflowJudge         │
│ - Validation  │  │ - Judge     │  │ ImprovementSynthesizer│
│ - Scoring     │  │ - Summary   │  │                       │
└──────────────┘  └──────────────┘  └──────────────────────┘
```

### 7.2 New Service Files

```
src/main/services/
  UnifiedEvalOrchestrator.ts    — Top-level coordinator
  SkillVersionTracker.ts        — Version detection, hashing, storage
  GroundTruthEngine.ts          — Ground truth validation logic
  WorkflowJudge.ts              — LLM judge for workflows (multi-perspective)
  ImprovementSynthesizer.ts     — Merged draft generation from workflow evidence
  UnifiedDatabase.ts            — New tables (skill_versions, ground_truths, etc.)
```

### 7.3 Key Integration Points

**WorkflowEngine modification (minimal):**
- Emit additional events for comparison streaming
- Accept `skillVersionId` in `WorkflowOptions`
- Support `judge` step type delegating to `WorkflowJudge`

**SkillEvalEngine modification (none):**
- Single-prompt evals continue to work as-is
- Version tracking is added at the orchestrator level, not inside the engine

**Preload API extension:**
- New `unifiedEvalAPI` contextBridge namespace
- Wraps workflow comparison + judge + ground truth + improvement synthesis
- Existing `skillEvalAPI` and `workflowAPI` remain for backward compatibility

**Zustand store:**
- New `unifiedEvalSlice` managing comparison state, judge verdicts, ground truths
- Existing `skillEvalSlice` and `workflowSlice` remain unchanged

### 7.4 IPC Channel Extensions

```typescript
// New channels in IPC_CHANNELS
UNIFIED_START_COMPARISON:     'unified:start-comparison',
UNIFIED_GET_COMPARISON:       'unified:get-comparison',
UNIFIED_LIST_COMPARISONS:     'unified:list-comparisons',
UNIFIED_CANCEL_COMPARISON:    'unified:cancel-comparison',

// Comparison streaming
UNIFIED_COMPARISON_STEP_STREAM:    'unified:comparison-step-stream',
UNIFIED_COMPARISON_STEP_COMPLETE:  'unified:comparison-step-complete',
UNIFIED_COMPARISON_ASSET_DETECTED: 'unified:comparison-asset-detected',
UNIFIED_COMPARISON_COMPLETE:       'unified:comparison-complete',

// Judge
UNIFIED_JUDGE_START:          'unified:judge-start',
UNIFIED_JUDGE_VERDICT:        'unified:judge-verdict',
UNIFIED_JUDGE_COMPLETE:       'unified:judge-complete',

// Ground truth
UNIFIED_GROUND_TRUTH_CREATE:  'unified:ground-truth-create',
UNIFIED_GROUND_TRUTH_GET:     'unified:ground-truth-get',
UNIFIED_GROUND_TRUTH_LIST:    'unified:ground-truth-list',
UNIFIED_GROUND_TRUTH_DELETE:  'unified:ground-truth-delete',
UNIFIED_GROUND_TRUTH_RESULT:  'unified:ground-truth-result',

// Skill versions
UNIFIED_SKILL_VERSIONS_LIST:  'unified:skill-versions-list',
UNIFIED_SKILL_VERSION_GET:    'unified:skill-version-get',
UNIFIED_SKILL_VERSION_LABEL:  'unified:skill-version-label',
UNIFIED_SKILL_VERSION_DIFF:   'unified:skill-version-diff',

// Improvement synthesis
UNIFIED_IMPROVEMENT_START:    'unified:improvement-start',
UNIFIED_IMPROVEMENT_STREAM:   'unified:improvement-stream',
UNIFIED_IMPROVEMENT_COMPLETE: 'unified:improvement-complete',
```

---

## 8. Implementation Phases

### Phase 1: Skill Version Tracking + Ground Truths (MVP Foundation)

**Goal:** Every eval and workflow run automatically tracks skill versions. Users can define and validate ground truths.

**Delivers:**
- `SkillVersionTracker` service (hash, detect, store, diff)
- `skill_versions` table + migration
- Automatic version detection on eval/workflow start
- Version label editing in UI
- `GroundTruthEngine` service (validate files, assets, schemas)
- `ground_truths` + `ground_truth_results` tables
- Ground truth editor UI (manual + record mode)
- Ground truth validation after workflow completion

**New files:**
```
src/main/services/SkillVersionTracker.ts
src/main/services/GroundTruthEngine.ts
src/main/services/UnifiedDatabase.ts
src/renderer/components/skills/SkillVersionBrowser.tsx
src/renderer/components/workflow/GroundTruthEditor.tsx
```

**Does not include:** Workflow judge, improvement synthesis, unified comparison view.

### Phase 2: Workflow LLM Judge (Multi-Perspective)

**Goal:** A new `judge` step type that evaluates workflow runs with structured, multi-perspective analysis.

**Delivers:**
- `WorkflowJudge` service (evidence assembly, multi-perspective spawning, verdict parsing)
- `judge_verdicts` table
- Judge step execution in `WorkflowEngine`
- Built-in perspectives (Data Engineer, Security, Cost, Best Practices)
- Custom perspective authoring in workflow builder
- Judge verdict display in workflow detail view

**New files:**
```
src/main/services/WorkflowJudge.ts
src/renderer/components/workflow/JudgeVerdictPanel.tsx
src/renderer/components/workflow/PerspectiveEditor.tsx
```

### Phase 3: Unified Workflow A/B Comparison

**Goal:** Full side-by-side workflow comparison with real-time streaming, judge integration, and ground truth validation.

**Delivers:**
- `UnifiedEvalOrchestrator` service (coordinate both sides + judge + ground truth)
- Enhanced `startComparisonWorkflow` with isolation, streaming, judge step
- Split-pane comparison view with synchronized DAGs
- Comparison results view (radar overlay, dimension bars, judge verdicts, ground truth)
- Comparison-aware IPC events

**New files:**
```
src/main/services/UnifiedEvalOrchestrator.ts
src/renderer/components/unified/WorkflowCompareView.tsx
src/renderer/components/unified/ComparisonResultsView.tsx
src/renderer/components/unified/SideBySideDAG.tsx
src/renderer/store/slices/unifiedEvalSlice.ts
```

### Phase 4: Improvement Synthesis + Merged Drafts

**Goal:** After A/B comparison, produce workflow-informed merged skill drafts with evidence annotations.

**Delivers:**
- `ImprovementSynthesizer` service (evidence packaging, Opus streaming, draft parsing)
- `workflow_merged_drafts` table
- Merged draft view with evidence-linked annotations
- Decision panel showing section-by-section choices with workflow evidence
- Save/install/export flow (extends existing draft management)

**New files:**
```
src/main/services/ImprovementSynthesizer.ts
src/renderer/components/unified/WorkflowMergedDraftView.tsx
src/renderer/components/unified/DecisionPanel.tsx
```

### Phase 5: Unified Analytics + Leaderboard

**Goal:** Single dashboard aggregating all evaluation data with version trends and workflow heatmaps.

**Delivers:**
- Unified analytics dashboard
- Skill version leaderboard (win rate, avg score, dimension breakdown)
- Version trend chart (line chart over time)
- Workflow type heatmap (skill versions x workflow templates)
- Judge perspective breakdown chart
- Navigation restructure (unified sidebar)

**New files:**
```
src/renderer/components/analytics/UnifiedDashboard.tsx
src/renderer/components/analytics/VersionTrendChart.tsx
src/renderer/components/analytics/WorkflowHeatmap.tsx
src/renderer/components/analytics/PerspectiveBreakdown.tsx
src/renderer/components/skills/SkillLeaderboardV2.tsx
```

### Phase 6: Polish + Batch Operations

**Goal:** Run comparison batches, export reports, polish UX.

**Delivers:**
- Batch comparisons: run N skill versions against M workflow templates
- Export comparison reports (JSON, HTML, PDF)
- Notification system for long-running comparisons
- Keyboard shortcuts for common operations
- Onboarding flow for new users

---

## 9. Success Metrics

### 9.1 Adoption

| Metric | Target (3 months post-launch) |
|---|---|
| Workflow comparisons run per week | >= 10 |
| Unique skills with version history | >= 15 |
| Ground truths defined | >= 5 |
| Custom judge perspectives created | >= 3 |

### 9.2 Quality

| Metric | Target |
|---|---|
| Judge verdict correlation with human preference | >= 0.7 (Spearman) |
| Ground truth false positive rate | < 5% |
| Merged draft acceptance rate (user installs draft) | >= 30% |

### 9.3 Efficiency

| Metric | Target |
|---|---|
| Time to first comparison result (standard Lakehouse template) | < 15 minutes |
| Skill version auto-detection accuracy | 100% (deterministic hash) |
| Judge step latency (4 perspectives) | < 60 seconds |

### 9.4 Leading Indicators

- Users re-running comparisons after skill edits (iterative improvement loop)
- Users creating custom judge perspectives (platform extensibility)
- Users recording ground truths from successful runs (ground truth adoption)
- Average skill score improving over versions (skills are actually getting better)

---

## 10. Risks and Mitigations

### 10.1 Technical Risks

| Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|
| **Resource exhaustion from dual workflow execution** — Two parallel workflow DAGs, each with 3 concurrent steps = 6 claude processes + judge + synthesis = 8+ processes | High memory/CPU, API quota exhaustion | High | Stagger workflow starts (Side B starts after Side A's first step completes). Global process semaphore (max 4 claude processes across both sides). Show resource usage in UI with warnings. |
| **Databricks asset collisions** — Both sides creating pipelines/tables with the same names in the same workspace | Assets overwrite each other, invalid comparison | Medium | Inject unique prefixes into prompts via variable interpolation: `{{comparison.prefix}}`. Document that workflows should use `{{prefix}}` in naming. |
| **Judge context window limits** — Feeding all step outputs + tool events + files to the judge may exceed context limits | Judge produces low-quality verdicts from truncated input | Medium | Summarize long outputs (keep first/last 5K chars + tool call summary). For very large workflows, split judge into per-step-group verdicts and aggregate. |
| **Ground truth brittleness** — Exact-match ground truths break on trivial changes (table name capitalization, extra column) | False failures erode trust in ground truths | Medium | Default to `subset` mode for schemas. Use regex for name patterns. Provide "relax" action on failed checks that auto-adjusts the ground truth. |
| **Skill version hash collisions** — Two meaningfully different skills with same SHA-256 | Wrong version tracked | Negligible | SHA-256 collision probability is astronomically low. No mitigation needed. |

### 10.2 Product Risks

| Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|
| **Complexity overwhelms users** — Too many concepts (versions, ground truths, perspectives, dimensions) | Low adoption | Medium | Progressive disclosure: Quick Compare is the default entry point (pick 2 skills, pick a template, go). Advanced features (custom perspectives, ground truths) are accessible but not required. Built-in defaults work well for 80% of cases. |
| **Long comparison times discourage use** — Full Lakehouse workflow takes 10+ minutes per side | Users give up waiting | Medium | Live streaming shows progress in real-time. Estimated time remaining displayed. Push notifications when complete. Quick Compare mode for fast feedback (single-prompt eval while workflow runs in background). |
| **Judge quality varies by perspective** — Some perspectives produce vague or unhelpful verdicts | Users lose trust in judge | Medium | Ship with well-tuned default perspectives. Include example verdicts in perspective definitions. Allow users to rate verdicts (thumbs up/down) for future tuning. |
| **Merged drafts are wrong** — Improvement synthesizer combines incompatible sections | Installed draft breaks the skill | Low | Always show diff before install. "Test draft" action runs a quick single-prompt eval with the merged draft before installing. Never auto-install. |

### 10.3 Organizational Risks

| Risk | Impact | Likelihood | Mitigation |
|---|---|---|---|
| **Scope creep** — Each phase adds more features than planned | Delayed delivery | Medium | Strict phase gates. Each phase must ship and be usable before starting the next. PRD explicitly lists what each phase does NOT include. |
| **Token costs** — Judge + synthesis + dual workflows = significant API usage | High operating cost | Medium | Default judge model is Sonnet 4.6 (cheaper than Opus). Synthesis uses `--effort medium`. Show estimated token cost before starting comparison. Allow users to skip judge/synthesis steps. |

---

*End of PRD. This document should be reviewed by product, engineering, and UX stakeholders before implementation begins.*
