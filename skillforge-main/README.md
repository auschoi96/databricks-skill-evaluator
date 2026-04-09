# SkillForge

Visual evaluation GUI for [databricks-skill-evaluator](../README.md). Provides a desktop interface for the Python evaluation engine — A/B test skills, tag and compare versions, get multi-perspective LLM judge verdicts, and generate merged superior skills.

## How It Works

SkillForge is the **GUI frontend**. The Python evaluator (`src/skill_evaluator/`) is the **evaluation engine**. Claude Code drives all evaluations via MCP tools.

```
SkillForge GUI
  → spawns `claude -p` with evaluator MCP configured
    → Claude Code reads evaluator SKILL.md
    → Calls MCP tools: authenticate → run_unit_tests → run_static_eval → ...
    → Results returned as stream-json
  → Cached in SQLite for GUI display
  → MLflow is the source of truth for metrics
```

For non-evaluation workflows (general skill testing, custom DAG workflows), SkillForge spawns `claude -p` directly with skill injection and session chaining.

## Setup

```bash
# 1. Install the Python evaluator (from the repo root)
cd ..
pip install -e .

# 2. Install SkillForge
cd skillforge-main
npm install
npm start
```

Requires:
- [Claude Code](https://docs.anthropic.com/en/docs/claude-code) installed (`claude` CLI in PATH)
- Python evaluator installed (`dse` CLI working)
- Databricks authentication configured (`dse auth --profile <name>`)

## Pages

| Page | What it does |
|------|-------------|
| **Home** | Dashboard with unified stats, recent comparisons, top skills |
| **Workflows** | 5 tabs: Runs, Compare, Batches, Analytics, Versions |
| **Skills** | Browse installed Claude Code skills |
| **Prompts & Templates** | Prompt catalog + template library (includes evaluation templates) |
| **Settings** | Theme, model, timeout, project directory, permission profiles, Databricks auth |

## Quick Start

### Run a 5-level evaluation

1. Go to **Workflows** → **Runs** → **New Workflow**
2. Select the "Full Evaluation (L1-L5)" template
3. Enter your skill directory path
4. The workflow spawns Claude Code with the evaluator MCP server — Claude orchestrates L1 through L5
5. Results display in the **EvalPyramidView** with expandable per-level detail

### Tag and compare versions

1. After an evaluation completes, go to **Workflows** → **Versions**
2. Click **Tag Version** — enter a label (e.g., "v1.0") and the MLflow run ID
3. Edit your SKILL.md to improve it
4. Run a new evaluation (or use the "Version Comparison" template)
5. Results show per-level deltas with IMPROVED/REGRESSED/UNCHANGED classification

### A/B compare two skills

1. Go to **Workflows** → **Compare** → **New Comparison**
2. Pick Skill A and Skill B (installed, GitHub URL, custom, or local path)
3. Both sides execute in parallel with full skill isolation
4. **LLM Judges** run 4 perspectives: Data Engineer, Security, Cost, Best Practices
5. **AI Summary** generates a merged skill draft with 3-panel diff view

## Features

### Evaluation (via Python evaluator)

| Feature | Description |
|---------|-------------|
| **5-level pyramid** | L1 unit → L2 integration → L3 static (10 dims) → L4 thinking → L5 output (WITH/WITHOUT) |
| **Version comparison** | Tag baselines, compare per-level deltas, detect regressions |
| **Batch evaluation** | Run across multiple prompts with pass@k/pass^k metrics |
| **Auto ground truth** | Generate ground_truth.yaml from successful agent traces |
| **Asset detection** | 4-layer: MCP tools, CLI patterns, SQL DDL, file patterns |
| **MLflow tracking** | All results logged as experiments, runs, metrics, traces |

### Skillforge GUI additions (complementary)

| Feature | Description |
|---------|-------------|
| **4 judge perspectives** | Data Engineer, Security, Cost, Best Practices (output quality, not doc quality) |
| **AI merged drafts** | Opus synthesis with 3-panel diff (Skill A / Merged / Skill B) |
| **Real-time streaming** | Live output, asset detection, permission denial warnings |
| **Permission profiles** | 6 built-in + custom profiles with Bash command patterns |
| **Ground truth UI** | Record from runs, manual creation, visual validation |
| **Skill isolation** | Each side only sees its injected skill (competitor excluded via symlinks) |

### Evaluation templates (pre-loaded)

| Template | Levels | Use Case |
|----------|--------|----------|
| Full Evaluation (L1-L5) | All 5 | Complete quality assessment |
| Quick Check (L1+L3) | Unit + Static | Fast document quality check (seconds) |
| Behavioral Test (L4+L5) | Thinking + Output | Agent execution quality (minutes) |
| Version Comparison | Configurable | Evaluate + compare against tagged baseline |

## Data

All data stored locally:

| Path | Contents |
|------|----------|
| `~/.skillforge/eval.db` | Workflows, steps, assets, comparisons, judge verdicts, versions |
| `~/.skillforge/prompts.db` | Saved prompt catalog |
| `~/.skillforge/config.json` | App settings, permission profiles |
| `~/.skillforge/runs/<runId>/` | Isolated workflow run directories |
| `~/.dse/config.yaml` | Databricks workspace config (shared with CLI) |
| MLflow experiment | Source of truth for evaluation metrics (on Databricks workspace) |

## Architecture

Electron app with React renderer. See [CLAUDE.md](CLAUDE.md) for full architecture reference.

### Key services

| Service | Purpose |
|---------|---------|
| `EvaluatorMCPConfig` | Generate `.mcp.json` with Python evaluator MCP server for `claude -p` |
| `WorkflowEngine` | Unified engine: `claude_prompt` steps + `eval_suite` steps |
| `MLflowCache` | Cache eval results from MLflow → SQLite for GUI display |
| `WorkflowJudge` | 4-perspective LLM evaluation + Opus synthesis |
| `AssetInterceptor` | Real-time 4-layer Databricks asset detection |
| `SkillVersionTracker` | SHA-256 content change detection (baselines use MLflow tagging) |

### Renderer components

| Component | Purpose |
|-----------|---------|
| `EvalPyramidView` | 5-level score bars with expandable detail cards |
| `VersionComparisonView` | Baseline vs current with per-level delta indicators |
| `VersionsTab` | Tag, list, and compare versions |
| `CompositeScoreCard` | Radar chart for multi-dimension scores |
| `WorkflowComparisonView` | Full A/B comparison with metrics, timeline, tool evidence |
| `MergedDraftView` | 3-panel diff (Skill A / Merged / Skill B) |

## Builds

```bash
npm start           # Dev mode (Vite HMR)
npm run package     # Build distributable
npm run make        # Build DMG/ZIP installers
```
