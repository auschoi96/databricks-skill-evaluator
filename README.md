# databricks-skill-evaluator

Evaluate and optimize [Claude Code skills](https://docs.anthropic.com/en/docs/agents-and-tools/agent-skills) against real Databricks workspaces. Tests whether a skill actually improves agent behavior using a 5-level testing pyramid, with results logged to Databricks MLflow.

Use the **SkillForge desktop app** for a visual experience, or the **`dse` CLI** for terminal-based evaluation.

## Two Ways to Use

### Option A: SkillForge App (GUI)

Desktop app with visual evaluation pyramid, version management, A/B comparison, and LLM judge perspectives.

```bash
# 1. Install the Python evaluator (required backend)
pip install -e .

# 2. Authenticate with Databricks
dse auth --profile <your-profile> --catalog main --schema skill_test

# 3. Install and launch the app
cd skillforge-main
npm install
npm start
```

Then see [Using SkillForge](#using-skillforge-app) below.

### Option B: CLI / MCP Backend

Run evaluations from the terminal or let Claude Code orchestrate via MCP tools.

```bash
# 1. Install
pip install -e .

# 2. Authenticate
dse auth --profile <your-profile> --catalog main --schema skill_test

# 3. Add your skill
cp -r /path/to/my-skill skills/my-skill

# 4. Initialize eval config
dse init my-skill

# 5. Run evaluation
dse evaluate my-skill --levels unit,static        # Quick (seconds)
dse evaluate my-skill --levels all                 # Full (minutes)
```

Then see [CLI Setup (Step by Step)](#cli-setup-step-by-step) below.

---

## Using SkillForge (App)

### Prerequisites

Before launching the app, ensure:
1. Python evaluator is installed: `pip install -e .` (from repo root)
2. Databricks is authenticated: `dse auth --profile <name> --catalog <cat> --schema <schema>`
3. Node dependencies are installed: `cd skillforge-main && npm install`

### Launch

```bash
cd skillforge-main
npm start
```

### Run a 5-level evaluation

1. Go to **Workflows** tab
2. Click **New Workflow**
3. Select a template:
   - **Full Evaluation (L1-L5)** — complete quality assessment (minutes)
   - **Quick Check (L1+L3)** — syntax + document quality only (seconds)
   - **Behavioral Test (L4+L5)** — agent execution quality (minutes)
4. Enter your skill directory path (e.g., `/path/to/skills/my-skill`)
5. Click **Start** — Claude Code orchestrates the evaluation via MCP tools
6. Watch progress in real-time: each level lights up in the pyramid as it completes
7. Expand any level bar to see detailed feedbacks, dimension scores, and check results

### Tag and compare versions

1. After an evaluation completes, go to the **Versions** tab
2. Click **Tag Version** — enter a label (e.g., "v1.0") and the MLflow run ID from the completed eval
3. Edit your SKILL.md to improve it
4. Run a new evaluation using the **Version Comparison** template (enter baseline label)
5. View results: per-level delta bars (green = improved, red = regressed), overall classification (IMPROVED/REGRESSED/UNCHANGED)

### A/B compare two skills

1. Go to **Compare** tab → **New Comparison**
2. Pick **Skill A** and **Skill B** (installed, GitHub URL, custom text, or local path)
3. Both sides execute in parallel with full skill isolation
4. After completion, click **Run All Judges** — 4 perspectives evaluate both sides:
   - Data Engineer, Security Reviewer, Cost Optimizer, Best Practices
5. Click **Generate Summary** — Opus creates a merged skill draft with 3-panel diff view
6. Click **Save Draft** to install the merged skill

### Batch evaluation

1. Go to **Batches** tab → **New Batch**
2. Enter multiple prompts to test the same skill comparison across
3. View aggregate win rates, quality deltas, and pass@k consistency metrics

---

## CLI Setup (Step by Step)

### Step 1: Clone and install

```bash
git clone <this-repo-url>
cd databricks-skill-evaluator
pip install -e .
```

Verify: `dse --help`

### Step 2: Set up MCP servers (if your skill uses MCP tools)

If your skill references MCP tools (e.g., `mcp__databricks__create_or_update_genie`):

```bash
git clone <databricks-mcp-server-url> mcps/databricks-mcp-server
git clone <databricks-tools-core-url> mcps/databricks-tools-core
./setup.sh --with-mcp
```

If your skill does NOT use MCP tools, skip this step.

### Step 3: Authenticate with Databricks

```bash
dse auth --profile <your-databricks-profile> --catalog main --schema skill_test
```

Saves config to `~/.dse/config.yaml`. If you don't have a profile:

```bash
databricks auth login --host https://your-workspace.cloud.databricks.com
```

### Step 4: Add your skill

```bash
cp -r /path/to/my-skill skills/my-skill
```

Your skill folder must contain a `SKILL.md` with YAML frontmatter:

```yaml
---
name: my-skill
description: "What this skill does and when to use it"
---

# My Skill

Instructions for the agent...
```

Verify: `dse list`

### Step 5: Initialize evaluation config

```bash
dse init my-skill
```

Creates `skills/my-skill/eval/` with template files:

```
eval/
  tests/                      # User-provided pytest tests
    conftest.py               # Shared fixtures (Databricks client, env vars)
    test_unit.py              # Unit tests (L1) — no external deps
    test_integration.py       # Integration tests (L2) — require Databricks
  ground_truth.yaml           # Test cases — prompts + expected outputs (L4/L5)
  manifest.yaml               # Scorer config
  thinking_instructions.md    # What good reasoning looks like
  output_instructions.md      # What correct output looks like
```

### Step 6: Write your tests

**Unit tests** (`eval/tests/test_unit.py`): L1. Standard pytest, no external services.

**Integration tests** (`eval/tests/test_integration.py`): L2. Mark with `@pytest.mark.integration`. Databricks credentials injected as env vars.

**Ground truth** (`eval/ground_truth.yaml`): L4/L5. Replace TODOs with real test cases:

```yaml
test_cases:
  - id: basic_usage
    inputs:
      prompt: "Create a dashboard showing sales by region"
    expectations:
      expected_facts:
        - "sales"
        - "region"
      assertions:
        - "The agent creates a dashboard with regional sales data"
```

See [skill-example/](skill-example/) for a complete annotated template.

### Step 7: Run evaluation

**Preferred: Let Claude Code run it.** Ask Claude Code to evaluate your skill — it has access to the skill-evaluator MCP tools and will orchestrate automatically:

> "Evaluate my-skill using @SKILL.md at all levels"

**CLI (manual):**

```bash
# Quick eval (seconds, no agent)
dse evaluate my-skill --levels unit,static

# Full eval (minutes, runs real Claude agents)
dse evaluate my-skill --levels all
```

### Step 8: Review results

Every evaluation generates:
- `skills/my-skill/eval/report.html` — visual report with per-check details
- `skills/my-skill/eval/evaluation_results.json` — machine-readable results
- An MLflow run in your configured experiment

---

## Evaluation Levels

Levels run in cost order. L1-L3 are fast gates; L4-L5 are agent-based.

| Level | Name | What It Tests | Needs Agent? | Time |
|-------|------|---------------|-------------|------|
| L1 | [**Unit Tests**](TECHNICAL.md#level-1-unit-tests) | Syntax validation, MCP tool checks, user pytest tests | No | Seconds |
| L2 | [**Integration**](TECHNICAL.md#level-2-integration-tests) | Workspace connectivity, user integration tests | No | Seconds |
| L3 | [**Static Eval**](TECHNICAL.md#level-3-static-eval) | LLM judge scores SKILL.md on 10+ quality dimensions | No | ~30s |
| L4 | [**Thinking**](TECHNICAL.md#level-4-thinking-eval) | Agent reasoning quality — efficiency, clarity, recovery | Yes | Minutes |
| L5 | [**Output**](TECHNICAL.md#level-5-output-eval) | WITH vs WITHOUT skill comparison, asset verification | Yes | Minutes |

---

## Version Comparison

Track skill improvement over time by tagging evaluation runs and comparing against baselines.

### Tag a version after evaluation

```bash
dse evaluate my-skill --levels all
# Note the MLflow run ID from the output

dse tag my-skill --label v1.0 --run-id <mlflow_run_id>
```

### Compare against a tagged baseline

```bash
# Edit your SKILL.md, then:
dse compare my-skill --baseline v1.0
```

Output:

```
COMPARISON vs 'v1.0': IMPROVED
  Composite: 62% -> 78% (+16.0%)

  Per-level deltas:
    unit             +0.0%
    static           +8.2%
    output           +23.8%

  Regressions: 0
  Improvements: 3
```

### List tagged versions

```bash
dse versions my-skill
```

### No tagged baseline?

L5 uses its built-in WITH vs WITHOUT comparison — runs the agent with and without the skill. No tagging required for this to work.

---

## Iterative Improvement

1. **Run eval** — `dse evaluate my-skill --levels all`
2. **Tag baseline** — `dse tag my-skill --label v1.0 --run-id <id>`
3. **Read failure rationales** — each feedback explains WHY it failed
4. **Fix the SKILL.md** — use rationales to make targeted edits
5. **Compare** — `dse compare my-skill --baseline v1.0` to verify improvements
6. **Tag new version** — `dse tag my-skill --label v2.0 --run-id <new_id>`
7. **Repeat**

---

## CLI Reference

```bash
dse list                                           # Show available skills
dse auth --profile <name>                          # Authenticate with Databricks
dse init <skill>                                   # Create eval config templates
dse evaluate <skill> --levels <levels>             # Run evaluation
dse tag <skill> --label <name> --run-id <id>       # Tag a version
dse versions <skill>                               # List tagged versions
dse compare <skill> --baseline <label>             # Evaluate + compare vs baseline
dse optimize <skill> --preset <preset>             # Optimize SKILL.md (GEPA)
dse setup --profile <name>                         # Register MCP server in Claude Code
```

`<skill>` can be a name (looked up in `skills/`) or a path.

### Key flags for `dse evaluate`

| Flag | Purpose | Default |
|------|---------|---------|
| `--levels` | Comma-separated: unit, static, integration, thinking, output, all | `unit,static` |
| `--mcp-json` | Path to `.mcp.json` | Repo root |
| `--profile` | Databricks config profile | Saved config |
| `--experiment` | MLflow experiment path | `/Shared/skill-evals` |
| `--agent-model` | Claude model override | Default |
| `--agent-timeout` | Agent timeout in seconds | No timeout |
| `--baseline-version` | Tagged version label to compare against | None |

---

## MCP Tools (15)

The evaluator exposes 15 tools as an MCP server. Claude Code calls these to orchestrate evaluations.

| # | Tool | Purpose |
|---|------|---------|
| 1 | `authenticate_workspace` | Validate Databricks connectivity |
| 2 | `discover_skill` | Parse SKILL.md frontmatter and references |
| 3 | `init_eval_config` | Scaffold eval/ directory with templates |
| 4 | `run_unit_tests` | L1: syntax, tool checks, pytest unit tests |
| 5 | `run_static_eval` | L3: 10-dimension document quality audit |
| 6 | `run_integration_tests` | L2: connectivity + pytest integration tests |
| 7 | `run_thinking_eval` | L4: agent reasoning quality |
| 8 | `run_output_eval` | L5: WITH vs WITHOUT comparison |
| 9 | `generate_report` | HTML report from level results |
| 10 | `run_optimization` | GEPA optimization (stub) |
| 11 | `compare_versions` | Evaluate + compare against tagged baseline |
| 12 | `tag_version` | Tag an MLflow run as a named version |
| 13 | `list_versions` | List all tagged versions for a skill |
| 14 | `run_batch_evaluation` | Batch eval with pass@k/pass^k metrics |
| 15 | `record_ground_truth` | Auto-generate ground_truth.yaml from a trace |

---

## Scoring

| Level | Pass Threshold | Formula |
|-------|---------------|---------|
| L1: Unit Tests | >= 50% | passed_checks / total_checks |
| L2: Integration | >= 50% | passed_checks / total_checks |
| L3: Static | >= 50% | (mean_dimension / 10) * coverage_factor |
| L4: Thinking | >= 50% | mean(dimension_scores) / 5 |
| L5: Output | >= 50% | 50% response + 30% assets + 20% source_of_truth |
| Composite | -- | mean(all level scores) |

---

## Troubleshooting

| Error | Fix |
|-------|-----|
| `dse: command not found` | Run `pip install -e .` from the repo root |
| "No ~/.databrickscfg found" | Run `databricks auth login --host <URL>` |
| "Profile not found" | Check `~/.databrickscfg` for available profile names |
| "No SKILL.md found" | Skill folder must contain a `SKILL.md` at the top level |
| "No test cases in ground_truth.yaml" | Run `dse init <skill>`, then fill in the TODOs |
| "No such tool available: mcp__*" | MCP server not installed. Run `./setup.sh --with-mcp` |
| `dse list` shows nothing | Copy your skill folder into `skills/` |
| Agent timeout | Increase `--agent-timeout` or simplify test cases |
| SkillForge shows "Evaluator not available" | Run `pip install -e .` so `skill_evaluator` is importable |

---

## Project Structure

```
databricks-skill-evaluator/
  src/skill_evaluator/           # Python evaluation engine (15 MCP tools)
    cli.py                       # Click CLI (dse command)
    server.py                    # FastMCP server (15 tools)
    orchestrator.py              # Suite runner + batch evaluation
    version_tracker.py           # Explicit version tagging via MLflow
    comparison.py                # Version comparison with delta detection
    asset_interceptor.py         # 4-layer Databricks asset detection
    ground_truth_recorder.py     # Auto-generate ground_truth.yaml
    levels/                      # L1-L5 evaluation implementations
    grading/                     # Semantic grader, LLM backend
  skillforge-main/               # Electron GUI app
    src/main/services/           # WorkflowEngine, EvaluatorMCPConfig, MLflowCache
    src/renderer/components/     # EvalPyramidView, VersionsTab, VersionComparisonView
  skills/                        # Your skills go here
  mcps/                          # MCP server repos go here
  skill-example/                 # Reference template
```

## Documentation

- [skill-example/](skill-example/) -- Ready-to-copy template with annotated files
- [example.md](example.md) -- End-to-end walkthrough with the databricks-genie skill
- [TECHNICAL.md](TECHNICAL.md) -- Scoring formulas, grading pipeline, MLflow integration
- [skillforge-main/README.md](skillforge-main/README.md) -- SkillForge app documentation
- [skillforge-main/CLAUDE.md](skillforge-main/CLAUDE.md) -- Full architecture reference

## License

MIT
