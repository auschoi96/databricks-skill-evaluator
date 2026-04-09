# SkillForge

Claude Code skill evaluation framework. Unified workflow-based system for A/B testing skills via multi-step orchestration with Databricks asset validation, LLM-as-judge comparison, permission profiles, and skill improvement synthesis.

## Merged Architecture: Skillforge + Python Evaluator

Skillforge is the **GUI frontend**. The Python skill-evaluator (`src/skill_evaluator/`) is the **evaluation engine**. Claude Code drives all evaluations via MCP tools.

```
User → Skillforge GUI → spawns `claude -p` with evaluator MCP configured
                              ↓
                         Claude Code reads evaluator SKILL.md
                              ↓
                         Calls MCP tools: authenticate → run_unit_tests → ... → generate_report
                              ↓
                         Results returned as stream-json → cached in SQLite for GUI display
                              ↓
                         MLflow is the source of truth for all evaluation metrics
```

### Evaluation Engine (Python — 15 MCP tools)
| Tool | Level | Purpose |
|------|-------|---------|
| `authenticate_workspace` | — | Validate Databricks connectivity |
| `discover_skill` | — | Parse SKILL.md |
| `init_eval_config` | — | Scaffold eval/ templates |
| `run_unit_tests` | L1 | Syntax, tool availability, pytest |
| `run_integration_tests` | L2 | Workspace connectivity, user tests |
| `run_static_eval` | L3 | 10-dimension document quality audit |
| `run_thinking_eval` | L4 | Agent reasoning quality |
| `run_output_eval` | L5 | WITH vs WITHOUT comparison |
| `generate_report` | — | HTML report |
| `run_optimization` | — | GEPA (stub) |
| `compare_versions` | — | Evaluate + compare against tagged baseline |
| `tag_version` | — | Tag an MLflow run as named version |
| `list_versions` | — | List tagged versions for a skill |
| `run_batch_evaluation` | — | Batch eval with pass@k/pass^k metrics |
| `record_ground_truth` | — | Auto-generate ground_truth.yaml from trace |

### Version Comparison Flow
1. Run evaluation: `dse evaluate my-skill` → MLflow run created
2. Tag version: `dse tag my-skill --label v1.0 --run-id <id>`
3. Modify SKILL.md
4. Compare: `dse compare my-skill --baseline v1.0` → per-level deltas, regressions, IMPROVED/REGRESSED/UNCHANGED
5. No tagged baseline? → L5 WITH/WITHOUT comparison used automatically

### Skillforge Bridge (eval_suite step type)
- `EvaluatorMCPConfig.ts` generates `.mcp.json` with skill-evaluator MCP server
- `WorkflowEngine.ts` handles `eval_suite` step type → spawns `claude -p` with evaluator MCP
- `MLflowCache.ts` translates eval results from MLflow → SQLite for GUI display
- `preload.ts` exposes `evalSuiteAPI` (startEval, tagVersion, listVersions)

### What Skillforge Keeps (complementary to evaluator)
- **WorkflowJudge** — 4 domain perspectives (Data Eng, Security, Cost, Best Practices) for output quality
- **AssetInterceptor** — real-time 4-layer detection for GUI display during workflows
- **Draft generation** — Opus synthesis of A vs B with 3-panel diff
- **Batch comparison UX** — visual batch progress + aggregate stats
- **General workflows** — `claude_prompt` steps for non-evaluation workflows

### What Evaluator Handles (replaces Skillforge logic for eval)
- **5-level testing pyramid** — L1-L5 with hybrid deterministic+LLM grading
- **Composite scoring** — evaluator's score preferred over Skillforge's heuristic when available
- **Version tracking** — explicit MLflow tagging (replaces auto SHA-256 versioning for baselines)
- **Asset detection** — Python `asset_interceptor.py` mirrors Skillforge's 4-layer detection

## Commands

```bash
npm install         # Install dependencies (rebuilds native modules)
npm start           # Launch dev mode (Vite HMR for renderer, restart for main process changes)
npm run package     # Build distributable
npm run make        # Build DMG/ZIP installers
```

## Architecture

Electron app with React renderer. Main process spawns `claude -p` headless sessions for all evaluations (single-prompt and multi-step).

### Main Process (`src/main/`)

| File | Purpose |
|------|---------|
| `main.ts` | App lifecycle, IPC handlers (~70 channels) |
| `preload.ts` | contextBridge: skillsAPI, configAPI, promptAPI, workflowAPI, fileAPI, groundTruthAPI, judgeAPI, evalSuiteAPI |
| `services/WorkflowEngine.ts` | Unified engine: parallel DAG execution, session chaining (--resume), variable interpolation, asset interception, step re-run, comparison management, skill isolation, quick eval, batch comparisons, merged draft generation, permission profiles |
| `services/WorkflowDatabase.ts` | SQLite (14 tables): workflows, steps, assets, checkpoints, templates, comparisons, comparison_metrics, comparison_summaries, workflow_batches, ground_truths, ground_truth_results, skill_versions, judge_verdicts, judge_syntheses, custom_judge_perspectives |
| `services/WorkflowJudge.ts` | LLM judge: multi-perspective evaluation (Sonnet 4.6), synthesis agent (Opus 4.6 with file reading), 4 built-in perspectives, progress broadcasting |
| `services/AssetInterceptor.ts` | 4-layer Databricks asset detection: MCP tools, CLI parsing, SQL DDL, file creation |
| `services/TerraformStateParser.ts` | Recursive search for .databricks/bundle/*/terraform.tfstate |
| `services/GroundTruthEngine.ts` | Record ground truths from runs + manual creation, validate runs |
| `services/SkillVersionTracker.ts` | SHA-256 content hashing for change detection (evaluation baselines use MLflow tagging instead) |
| `services/EvaluatorMCPConfig.ts` | Generate .mcp.json with Python skill-evaluator MCP server for claude -p |
| `services/MLflowCache.ts` | Cache eval results from MLflow → SQLite for GUI display |
| `services/validators/` | Databricks REST API validators: Pipeline, Job, Dashboard, Table, Workspace, Bundle + DatabricksAuthResolver |
| `services/SkillScanner.ts` | Discovers skills from .claude/skills/ directories |
| `services/PromptDatabase.ts` | SQLite prompt catalog |
| `services/ConfigManager.ts` | App config (~/.skillforge/config.json), native directory picker dialog, permission profiles |
| `services/ShellEnv.ts` | Shell environment detection for child processes |
| `services/TempDirManager.ts` | Temp directory management (~/.skillforge/) |

### Renderer (`src/renderer/`)

| Directory | Components |
|-----------|-----------|
| `components/workflow/` | 35+ components: WorkflowPanel (5 tabs: Runs/Compare/Batches/Analytics/Versions), List, DetailView, StepDetail, DAGView, Builder, NewWorkflowModal, NewComparisonModal (Quick Eval + Full), NewBatchModal, AssetRegistryPanel, ValidationChecklist, CompositeScoreCard (radar), TemplateLibrary, TemplateEditor, FileBrowser, ComparisonView (with efficiency metrics, timeline, tool evidence, output comparison, AI summary, merged draft), ComparisonList, JudgeVerdictPanel, GroundTruthPanel, PerspectiveEditor, WorkflowAnalytics (unified), MetricsCards, TimelineComparison, ToolCallEvidence, OutputComparison, AISummaryCard, MergedDraftView (3-panel diff), BatchProgressView, WinnerBadge, SkillInput, DirectoryPicker, PromptPicker, EvalPyramidView, VersionComparisonView, VersionsTab |
| `components/skills/` | Skill browser with search/filter |
| `components/prompts/` | Prompts & Templates (tabbed: prompts CRUD + template library) |
| `components/home/` | Home dashboard with unified stats |
| `components/settings/` | Theme, model, timeout, default project directory, permission profiles CRUD, Databricks auth |
| `components/layout/` | AppShell (6 views), Sidebar |
| `store/slices/` | 4 Zustand slices: workflow (with comparisons, batches, metrics, summaries, permission denials), theme, notification, settings |

## Unified Workflow Flow

A single-prompt eval IS a 1-step workflow. Everything uses the same engine.

### Quick Eval (1-step comparison)
1. User picks skill(s) + prompt → `workflowAPI.quickEval(options)`
2. Engine creates 1-step workflow definition, calls `startComparisonWorkflow()`
3. GitHub skills: full directory fetched (SKILL.md + references/)
4. Both sides get isolated run dirs with skill injection + competitor exclusion

### Multi-Step Workflow
1. User defines workflow: steps (prompt, validation, gate, aggregate), dependencies, timeout per step
2. Engine creates isolated run directory: `~/.skillforge/runs/<runId>/`
   - Copies `.mcp.json` (with `defer_loading` removed for `-p` mode)
   - Replaces `.claude` symlink with real dir, injects skill files, excludes competing skills
   - Other skills symlinked (inject > project > user priority)
3. Spawns `claude -p` with permission-profile-based `--allowedTools` (Bash patterns like `Bash(git *)`, `Bash(databricks *)`, etc.)
4. Session chaining: `--resume <session_id>` from previous step (configurable)
5. AssetInterceptor hooks into stream events to detect assets
6. Permission denial detection: monitors stream for blocked tool patterns, broadcasts warnings
7. Auto-computes composite score on workflow completion

### Skill Comparison Flow
1. User picks template + two skills (from installed, custom, GitHub, or path)
2. GitHub skills: full directory fetched recursively (SKILL.md + all references/)
3. Each side gets isolated run dir with ONLY its skill injected + competing skill excluded
4. Both workflows run in parallel
5. After completion: auto-score, efficiency metrics computed (time/token/tool deltas)
6. Judge perspectives run in parallel (Sonnet 4.6) with live progress animation
7. Synthesis agent (Opus 4.6) reads both full skill directories from disk, combines judge reports
8. AI Summary generates executive summary + merged draft with line-level annotations
9. 3-panel diff view: Skill A original | Merged Draft | Skill B original

## Permission Profiles

Configurable tool access for Claude processes. 6 built-in profiles:

| Profile | Tools | Use Case |
|---------|-------|----------|
| **Full Access** | All Bash patterns + Read/Write/Edit + MCP | Default for prompt steps |
| **Databricks Full** | Full Access + terraform/docker/kubectl | DevOps workflows |
| **Code Only** | Bash + file tools, no web/MCP | Offline code generation |
| **Read Only** | Read/Glob/Grep + web search | Analysis without modification |
| **Judge (Locked)** | No tools (disallowed mode) | Unbiased judge evaluation |
| **Synthesis (Read)** | Bash(*) + Read/Glob/Grep | Skill file analysis |

Bash patterns use Claude Code's permission rule syntax: `Bash(git *)`, `Bash(databricks *)`, `Bash(pip *)`, etc. This pre-approves common CLIs so `acceptEdits` mode doesn't hang in `-p` mode.

Custom profiles can be created in Settings. Per-step overrides available in WorkflowBuilder.

Permission denials are detected in real-time and shown as amber warnings in the step detail.

## Key Design Decisions

- **Unified engine**: Single-prompt evals are 1-step workflows — no separate eval engine
- **MCP in -p mode**: `--strict-mcp-config --mcp-config <path>` required
- **Run isolation**: `~/.skillforge/runs/<runId>/` with symlink breakout for skill exclusion
- **Skill isolation**: Even without a skill body to inject, exclusion runs if `excludeSkills` is set
- **GitHub skill fetching**: Full directory tree fetched (SKILL.md + references/*), images skipped
- **Permission profiles**: `--allowedTools` built from profiles with Bash command patterns, not bare `Bash`
- **Session chaining**: `--resume <session_id>` between steps (default on)
- **OAuth auth**: `databricks auth token --profile` via CLI, profile auto-detected from `.mcp.json`
- **Asset detection**: 4 layers + URL scanning + terraform state parsing
- **Judge progress**: Real-time broadcast of perspective completion + synthesis stage
- **Summary inputs**: Both sides' step outputs, assets, judge verdicts, and full skill directories (SKILL.md + all references/)
- **Score scale**: 0-10 (not percentage), auto-computed on workflow completion
- **Judge model**: Sonnet 4.6 for perspectives, Opus 4.6 for synthesis (with Read/Glob/Grep tools)

## Data

SQLite databases at `~/.skillforge/`:
- `eval.db` — all tables (workflows, steps, assets, comparisons, metrics, summaries, batches, judge verdicts, syntheses, ground truths, skill versions, templates, perspectives)
- `prompts.db` — prompt catalog
- `config.json` — app settings (theme, model, timeout, defaultProjectDir, permissionProfiles, databricks auth)

Run directories at `~/.skillforge/runs/<runId>/`:
- Copied `.mcp.json` (defer_loading removed)
- `.claude/skills/` with injected skill (real dir) + symlinked others (competing skill excluded)
- All workflow-generated files

## Navigation (Sidebar)

| Page | What it does |
|------|-------------|
| **Home** | Dashboard with unified stats, recent comparisons, top skills |
| **Workflows** | 5 tabs: Runs (all workflows), Compare (A/B comparisons), Batches, Analytics, Versions (tagged versions + comparison) |
| **Skills** | Browse installed Claude Code skills |
| **Prompts & Templates** | Prompt catalog + template library (tabbed) |
| **Terminal** | (placeholder) |
| **Settings** | Theme, model, timeout, project directory, permission profiles, Databricks auth |

## PRD Phase Status

| Phase | Status | Description |
|-------|--------|-------------|
| **P1** Skill Isolation + Versioning | **Done** | Skill injection, SHA-256 version tracking, excludeSkills, full GitHub dir fetch |
| **P2** Template + Comparison UI | **Done** | Templates CRUD, split-pane comparison with overlaid radar |
| **P3** Ground Truths | **Done** | Record from run, manual create, validate |
| **P4** LLM Judge | **Done** | 4 built-in perspectives, parallel execution, synthesis, custom perspectives, progress animation |
| **P5** Unified System | **Done** | Merged eval + workflow into single engine, ported all eval UI features into workflow views |
| **P6** Permission Profiles | **Done** | 6 built-in profiles with Bash patterns, custom profiles, per-step overrides, Settings CRUD, real-time denial detection |
| **P7** Merged Drafts | **Done** | AI summary with Opus, 3-panel diff view (Skill A | Merged | Skill B), save/install drafts |
| **P8** Efficiency Metrics | **Done** | Time/token/tool deltas, timeline visualization, tool call evidence |
| **P9** Batch Comparisons | **Done** | Run same comparison across multiple prompts, aggregate stats |
| **P10** Version Leaderboard | **Done** | Versions tab with explicit MLflow tagging, compare against baseline, per-level score pills |
| **P11** Evaluator Bridge | **Done** | eval_suite step type, EvaluatorMCPConfig, MLflowCache, evalSuiteAPI, 5-level pyramid view |

## Next Steps

1. **Live streaming in comparison view** — show both sides' output in real-time during execution
2. **Per-criterion scores in verdict cards** — show dimension_scores as comparison bars
3. **Cleanup old runs** — button to delete old run directories
4. **EvalPyramidView integration** — wire EvalPyramidView into WorkflowDetailView when eval_suite step detected
5. **VersionComparisonView integration** — show in WorkflowDetailView when comparison results present
