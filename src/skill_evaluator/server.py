"""FastMCP server exposing skill evaluation as MCP tools.

Each evaluation level is a tool that Claude can call interactively.
The SKILL.md teaches Claude how to orchestrate these tools.
"""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Optional

from fastmcp import FastMCP

logger = logging.getLogger(__name__)

mcp = FastMCP("Skill Evaluator")


# ---------------------------------------------------------------------------
# Shared helper
# ---------------------------------------------------------------------------

def _build_level_config(
    skill_dir: str,
    mcp_json_path: Optional[str] = None,
    agent_model: Optional[str] = None,
    agent_timeout: int = 0,
    judge_model: Optional[str] = None,
    experiment: Optional[str] = None,
):
    """Construct a LevelConfig from a skill directory and saved workspace config."""
    from .auth import load_config
    from .levels.base import LevelConfig
    from .mcp_resolver import MCPConfig
    from .skill_discovery import SkillDescriptor
    from .test_instructions import SkillTestInstructions

    skill_path = Path(skill_dir).resolve()
    skill = SkillDescriptor.from_directory(skill_path)
    test_instructions = SkillTestInstructions.from_skill_dir(skill_path)

    ws_config = load_config()
    if not ws_config:
        from .auth import WorkspaceConfig
        ws_config = WorkspaceConfig(
            profile="DEFAULT", host="", catalog="main", schema="default",
        )

    if experiment:
        ws_config.experiment_path = experiment

    mcp_config = None
    if mcp_json_path:
        mcp_config = MCPConfig.from_mcp_json(Path(mcp_json_path))
    else:
        mcp_config = MCPConfig.auto_discover(skill_path)

    if mcp_config:
        mcp_config.resolve_available_tools()

    return LevelConfig(
        workspace=ws_config,
        skill=skill,
        test_instructions=test_instructions,
        mcp_config=mcp_config,
        agent_model=agent_model,
        agent_timeout=agent_timeout,
        judge_model=judge_model,
    )


def _safe_json(data, **kwargs) -> str:
    """JSON serialize with fallback for non-serializable objects."""
    return json.dumps(data, indent=2, default=str, **kwargs)


# ---------------------------------------------------------------------------
# Tool 1: Authentication
# ---------------------------------------------------------------------------

@mcp.tool()
def authenticate_workspace(
    profile: str = "DEFAULT",
    catalog: Optional[str] = None,
    schema: Optional[str] = None,
    warehouse_id: Optional[str] = None,
    experiment: Optional[str] = None,
) -> str:
    """Authenticate with a Databricks workspace and save config for subsequent tool calls.

    Call this first before running any evaluation levels. Validates connectivity,
    discovers SQL warehouses, and saves config to ~/.dse/config.yaml.

    Args:
        profile: Databricks CLI profile name from ~/.databrickscfg
        catalog: Unity Catalog to use for test resources
        schema: Schema to use for test resources
        warehouse_id: SQL warehouse ID (auto-detected if omitted)
        experiment: MLflow experiment path for logging results
    """
    try:
        from .auth import authenticate
        config = authenticate(
            profile=profile, catalog=catalog, schema=schema,
            warehouse_id=warehouse_id, experiment_path=experiment,
        )
        return _safe_json({
            "status": "authenticated",
            "profile": config.profile,
            "host": config.host,
            "catalog": config.catalog,
            "schema": config.schema,
            "warehouse_id": config.warehouse_id,
            "experiment_path": config.experiment_path,
        })
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 2: Skill Discovery
# ---------------------------------------------------------------------------

@mcp.tool()
def discover_skill(skill_dir: str) -> str:
    """Discover and parse a Claude Code skill directory.

    Reads SKILL.md frontmatter, enumerates reference files, and detects
    MCP tool references. Use this to understand what a skill contains
    before running evaluation.

    Args:
        skill_dir: Absolute path to a directory containing SKILL.md
    """
    try:
        from .skill_discovery import SkillDescriptor
        skill = SkillDescriptor.from_directory(Path(skill_dir))
        return _safe_json({
            "name": skill.name,
            "description": skill.description,
            "path": str(skill.path),
            "reference_files": list(skill.reference_files.keys()),
            "mcp_tool_references": skill.mcp_tool_references,
            "has_eval_config": skill.has_eval_config,
            "frontmatter": skill.frontmatter,
        })
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 3: Initialize Eval Config
# ---------------------------------------------------------------------------

@mcp.tool()
def init_eval_config(skill_dir: str) -> str:
    """Initialize evaluation config templates for a skill.

    Creates an eval/ directory with ground_truth.yaml, manifest.yaml,
    thinking_instructions.md, and output_instructions.md templates.
    The user must fill in the TODOs with their own test cases and criteria.

    Args:
        skill_dir: Absolute path to the skill directory
    """
    try:
        from .skill_discovery import SkillDescriptor
        from .test_instructions import init_eval_config as _init

        skill = SkillDescriptor.from_directory(Path(skill_dir))
        eval_dir = _init(Path(skill_dir), skill.name)

        files = [str(f.relative_to(eval_dir)) for f in sorted(eval_dir.rglob("*")) if f.is_file()]
        return _safe_json({
            "status": "initialized",
            "eval_dir": str(eval_dir),
            "files_created": files,
            "next_step": "Edit the TODO placeholders in ground_truth.yaml, "
                        "test files in tests/ (test_unit.py, test_integration.py), "
                        "thinking_instructions.md, and output_instructions.md "
                        "with your own test cases and evaluation criteria.",
        })
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 4: Level 1 — Unit Tests
# ---------------------------------------------------------------------------

@mcp.tool()
def run_unit_tests(
    skill_dir: str,
    mcp_json_path: Optional[str] = None,
) -> str:
    """Run Level 1 unit tests on a skill — validate syntax, tool availability, and user tests.

    Extracts all fenced code blocks from SKILL.md and reference files,
    validates Python/SQL/YAML syntax, checks that referenced MCP tools
    actually exist in the MCP server, checks for broken markdown links,
    and runs any user-provided pytest unit tests from eval/tests/ (excluding
    tests marked with @pytest.mark.integration).

    Args:
        skill_dir: Absolute path to the skill directory
        mcp_json_path: Path to .mcp.json for tool verification (auto-discovers if omitted)
    """
    try:
        config = _build_level_config(skill_dir, mcp_json_path=mcp_json_path)
        from .levels.unit_tests import UnitTestLevel
        result = UnitTestLevel().run(config)
        return _safe_json(result.to_dict())
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 5: Level 3 — Static Eval
# ---------------------------------------------------------------------------

@mcp.tool()
def run_static_eval(
    skill_dir: str,
    mcp_json_path: Optional[str] = None,
    judge_model: Optional[str] = None,
) -> str:
    """Run Level 3 static evaluation — LLM judge scores the SKILL.md quality.

    Evaluates the skill document itself across 10+ dimensions on a 1-10 scale:
    self-contained, no conflicts, security, LLM-navigable structure, actionable
    instructions, scoped clearly, tool accuracy, examples valid, error handling
    guidance, no hallucination triggers.

    If MCP tools are configured, also performs end-to-end MCP tool invocation
    to verify they work against the real Databricks workspace. Configure probes
    in manifest.yaml under mcp_e2e_probes, or let it auto-detect safe tools.

    Returns per-criteria scores, an overall score, and specific recommendations.
    Deterministic checks (tool accuracy, examples, secrets, MCP e2e) run first
    at zero cost.

    Args:
        skill_dir: Absolute path to the skill directory
        mcp_json_path: Path to .mcp.json for tool accuracy verification (auto-discovers if omitted)
        judge_model: LLM model for semantic evaluation (default: databricks-claude-opus-4-6)
    """
    try:
        config = _build_level_config(skill_dir, mcp_json_path=mcp_json_path, judge_model=judge_model)
        from .levels.static_eval import StaticEvalLevel
        result = StaticEvalLevel().run(config)
        return _safe_json(result.to_dict())
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 6: Level 2 — Integration Tests
# ---------------------------------------------------------------------------

@mcp.tool()
def run_integration_tests(
    skill_dir: str,
    mcp_json_path: Optional[str] = None,
    agent_model: Optional[str] = None,
    agent_timeout: int = 0,
    experiment: Optional[str] = None,
) -> str:
    """Run Level 2 integration tests — user-provided pytest tests against real Databricks.

    Discovers pytest files in eval/tests/ marked with @pytest.mark.integration,
    injects Databricks credentials as environment variables, and runs them.
    Also performs built-in connectivity checks (workspace reachable, MCP tools
    resolvable).

    Falls back to legacy agent-based execution if no user integration tests
    are found but ground_truth.yaml has test cases.

    Args:
        skill_dir: Absolute path to the skill directory
        mcp_json_path: Path to .mcp.json with Databricks MCP server config (auto-discovered if omitted)
        agent_model: Claude model override for legacy agent fallback
        agent_timeout: Timeout in seconds for legacy agent fallback (default: 300)
        experiment: MLflow experiment path for trace logging (uses saved config if omitted)
    """
    try:
        config = _build_level_config(skill_dir, mcp_json_path, agent_model, agent_timeout, experiment=experiment)
        from .levels.integration_tests import IntegrationTestLevel
        result = IntegrationTestLevel().run(config)
        return _safe_json(result.to_dict())
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 7: Level 4 — Thinking Eval
# ---------------------------------------------------------------------------

@mcp.tool()
async def run_thinking_eval(
    skill_dir: str,
    mcp_json_path: Optional[str] = None,
    agent_model: Optional[str] = None,
    agent_timeout: int = 0,
    experiment: Optional[str] = None,
) -> str:
    """Run Level 4 thinking evaluation — assess agent reasoning quality.

    Evaluates HOW the agent reasons during execution: efficiency (tool call count),
    clarity (no confusion/backtracking), recovery (error handling), and completeness
    (all steps finished). Uses custom thinking_instructions.md from the skill's eval/ dir.

    Runs the real Claude Code agent. Takes several minutes per test case.

    Args:
        skill_dir: Absolute path to the skill directory
        mcp_json_path: Path to .mcp.json with Databricks MCP server config
        agent_model: Claude model override for agent execution
        agent_timeout: Timeout in seconds per agent run (default: 300)
        experiment: MLflow experiment path for trace logging (uses saved config if omitted)
    """
    try:
        config = _build_level_config(skill_dir, mcp_json_path, agent_model, agent_timeout, experiment=experiment)
        from .levels.thinking_eval import ThinkingEvalLevel
        result = await asyncio.to_thread(ThinkingEvalLevel().run, config)
        return _safe_json(result.to_dict())
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 8: Level 5 — Output Eval
# ---------------------------------------------------------------------------

@mcp.tool()
async def run_output_eval(
    skill_dir: str,
    mcp_json_path: Optional[str] = None,
    agent_model: Optional[str] = None,
    agent_timeout: int = 0,
    experiment: Optional[str] = None,
) -> str:
    """Run Level 5 output evaluation — WITH vs WITHOUT skill comparison.

    The core controlled experiment. For each test case, runs the agent WITH
    the skill and WITHOUT, then compares using the semantic grader. Classifies
    each assertion as POSITIVE (skill helps), REGRESSION (skill hurts),
    NEEDS_SKILL (both fail), or NEUTRAL (both pass).

    WITHOUT-skill baselines are cached across calls. Takes several minutes per test case.

    Args:
        skill_dir: Absolute path to the skill directory
        mcp_json_path: Path to .mcp.json with Databricks MCP server config
        agent_model: Claude model override for agent execution
        agent_timeout: Timeout in seconds per agent run (default: 300)
        experiment: MLflow experiment path for trace logging (uses saved config if omitted)
    """
    try:
        config = _build_level_config(skill_dir, mcp_json_path, agent_model, agent_timeout, experiment=experiment)
        from .levels.output_eval import OutputEvalLevel
        result = await asyncio.to_thread(OutputEvalLevel().run, config)
        return _safe_json(result.to_dict())
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 9: Generate Report
# ---------------------------------------------------------------------------

@mcp.tool()
def generate_report(
    skill_dir: str,
    level_results_json: str,
) -> str:
    """Generate an HTML evaluation report from collected level results.

    Call this after running one or more evaluation levels. Pass the JSON
    results from each level as a combined dict. Generates a self-contained
    HTML report with per-level cards, scores, and a feedback export button.

    Args:
        skill_dir: Absolute path to the skill directory
        level_results_json: JSON string of {"level_name": level_result_dict, ...}
    """
    try:
        from .skill_discovery import SkillDescriptor
        from .levels.base import LevelResult
        from .orchestrator import _build_html_report, EvaluationSuiteConfig, EvaluationSuiteResult
        from .auth import load_config, WorkspaceConfig

        skill = SkillDescriptor.from_directory(Path(skill_dir))
        ws_config = load_config() or WorkspaceConfig(
            profile="DEFAULT", host="", catalog="", schema="",
        )

        level_data = json.loads(level_results_json)
        level_results = {}
        for name, data in level_data.items():
            data.setdefault("level", name)
            level_results[name] = LevelResult.from_dict(data)

        suite_result = EvaluationSuiteResult(
            skill_name=skill.name,
            level_results=level_results,
            composite_score=sum(r.score for r in level_results.values()) / len(level_results) if level_results else 0.0,
        )

        from .test_instructions import SkillTestInstructions
        suite_config = EvaluationSuiteConfig(
            workspace=ws_config,
            skill=skill,
            test_instructions=SkillTestInstructions.from_skill_dir(Path(skill_dir)),
        )

        html = _build_html_report(suite_config, suite_result)
        report_path = Path(skill_dir) / "eval" / "report.html"
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(html)

        return _safe_json({
            "status": "report_generated",
            "report_path": str(report_path),
            "composite_score": suite_result.composite_score,
            "levels_included": list(level_results.keys()),
        })
    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 10: Optimization
# ---------------------------------------------------------------------------

@mcp.tool()
def run_optimization(
    skill_dir: str,
    preset: str = "quick",
    feedback_path: Optional[str] = None,
    apply: bool = False,
) -> str:
    """Run GEPA optimization to improve a SKILL.md based on evaluation results.

    Uses evolutionary optimization to iteratively mutate and test the skill content.
    Reads human feedback from feedback.json (exported from the HTML report) to guide
    the optimization direction.

    Args:
        skill_dir: Absolute path to the skill directory
        preset: Optimization intensity — minimal, quick, standard, or thorough
        feedback_path: Path to feedback.json from the HTML report review
        apply: If true, write the optimized SKILL.md back to disk immediately
    """
    return _safe_json({
        "status": "not_yet_implemented",
        "message": f"GEPA optimization with preset '{preset}' will be wired in a future update. "
                   "The optimize/ modules are extracted and ready — they need to be connected to this tool.",
        "preset": preset,
        "feedback_path": feedback_path,
        "apply": apply,
    })


# ---------------------------------------------------------------------------
# Tool 11: Compare Versions
# ---------------------------------------------------------------------------

@mcp.tool()
async def compare_versions(
    skill_dir: str,
    baseline_version_label: Optional[str] = None,
    baseline_run_id: Optional[str] = None,
    levels: str = "unit,static,output",
    mcp_json_path: Optional[str] = None,
    agent_model: Optional[str] = None,
    agent_timeout: int = 0,
    judge_model: Optional[str] = None,
    experiment: Optional[str] = None,
) -> str:
    """Run evaluation suite on current skill and compare against a tagged baseline.

    Executes the full evaluation pipeline, then compares results against a
    previously tagged version. If no baseline is specified and none exists,
    Level 5 still runs its built-in WITH vs WITHOUT skill comparison.

    Use `tag_version` to tag an evaluation run first, then reference it here.

    Args:
        skill_dir: Absolute path to the skill directory
        baseline_version_label: Version label to compare against (e.g., "v1.0", "production")
        baseline_run_id: Explicit MLflow run ID to compare against (overrides label)
        levels: Comma-separated levels to run: unit,integration,static,thinking,output,all
        mcp_json_path: Path to .mcp.json for MCP tools
        agent_model: Claude model override for agent execution
        agent_timeout: Timeout in seconds per agent run (default: 300)
        judge_model: LLM model for judge evaluations
        experiment: MLflow experiment path override
    """
    try:
        from .auth import load_config, WorkspaceConfig
        from .mcp_resolver import MCPConfig
        from .orchestrator import EvaluationSuiteConfig, run_evaluation_suite
        from .skill_discovery import SkillDescriptor
        from .test_instructions import SkillTestInstructions

        skill_path = Path(skill_dir).resolve()
        skill = SkillDescriptor.from_directory(skill_path)
        test_instructions = SkillTestInstructions.from_skill_dir(skill_path)

        ws_config = load_config()
        if not ws_config:
            ws_config = WorkspaceConfig(
                profile="DEFAULT", host="", catalog="main", schema="default",
            )
        if experiment:
            ws_config.experiment_path = experiment

        mcp_config = None
        if mcp_json_path:
            mcp_config = MCPConfig.from_mcp_json(Path(mcp_json_path))
        else:
            mcp_config = MCPConfig.auto_discover(skill_path)
        if mcp_config:
            mcp_config.resolve_available_tools()

        level_list = [l.strip() for l in levels.split(",")]

        suite_config = EvaluationSuiteConfig(
            workspace=ws_config,
            skill=skill,
            test_instructions=test_instructions,
            mcp_config=mcp_config,
            levels=level_list,
            agent_model=agent_model,
            agent_timeout=agent_timeout,
            judge_model=judge_model,
            compare_baseline_run_id=baseline_run_id,
            baseline_version_label=baseline_version_label,
        )

        import asyncio
        result = await asyncio.to_thread(run_evaluation_suite, suite_config)

        response = result.to_dict()
        response["comparison_summary"] = (
            result.comparison.to_dict() if result.comparison else
            {"note": "No baseline found — L5 WITH/WITHOUT comparison used instead"}
        )
        return _safe_json(response)

    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 12: Tag Version
# ---------------------------------------------------------------------------

@mcp.tool()
def tag_version(
    skill_dir: str,
    version_label: str,
    mlflow_run_id: str,
) -> str:
    """Tag an MLflow evaluation run as a named version for future comparison.

    After running an evaluation, use this to mark the run as a baseline
    (e.g., "v1.0", "production", "before-refactor"). Then use
    `compare_versions` with `baseline_version_label` to compare future
    evaluations against this tagged version.

    Args:
        skill_dir: Absolute path to the skill directory
        version_label: Human-readable version label (e.g., "v1.0", "production")
        mlflow_run_id: MLflow run ID from a previous evaluation
    """
    try:
        from .skill_discovery import SkillDescriptor
        from .version_tracker import tag_version as _tag, compute_content_hash

        skill = SkillDescriptor.from_directory(Path(skill_dir))
        content_hash = compute_content_hash(Path(skill_dir))

        result = _tag(
            skill_name=skill.name,
            version_label=version_label,
            mlflow_run_id=mlflow_run_id,
            content_hash=content_hash,
        )
        return _safe_json(result)

    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 13: List Versions
# ---------------------------------------------------------------------------

@mcp.tool()
def list_versions(skill_dir: str) -> str:
    """List all tagged versions for a skill with their scores and run IDs.

    Shows all versions that have been explicitly tagged via `tag_version`,
    ordered by most recent first. Use this to find a baseline version label
    for `compare_versions`.

    Args:
        skill_dir: Absolute path to the skill directory
    """
    try:
        from .auth import load_config
        from .skill_discovery import SkillDescriptor
        from .version_tracker import list_versions as _list

        skill = SkillDescriptor.from_directory(Path(skill_dir))

        ws_config = load_config()
        profile = ws_config.profile if ws_config else "DEFAULT"
        experiment_path = ws_config.experiment_path if ws_config else "/Shared/skill-evals"

        versions = _list(
            skill_name=skill.name,
            experiment_path=experiment_path,
            profile=profile,
        )

        return _safe_json({
            "skill_name": skill.name,
            "versions": versions,
            "total": len(versions),
        })

    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 14: Batch Evaluation
# ---------------------------------------------------------------------------

@mcp.tool()
async def run_batch_evaluation(
    skill_dir: str,
    prompts: str,
    levels: str = "unit,static,output",
    mcp_json_path: Optional[str] = None,
    agent_model: Optional[str] = None,
    agent_timeout: int = 0,
    judge_model: Optional[str] = None,
    experiment: Optional[str] = None,
) -> str:
    """Run evaluation suite across multiple prompts for statistical significance.

    Executes the full evaluation pipeline for each prompt independently,
    then computes aggregate metrics:
    - pass@k: fraction of runs where the skill passes (composite >= 0.5)
    - pass^k: 1.0 only if ALL runs pass (measures consistency)
    - Per-level mean, min, max, stddev

    Research recommends 40-50+ inputs for statistical significance, but
    even 5-10 inputs give useful signal about reliability.

    Args:
        skill_dir: Absolute path to the skill directory
        prompts: JSON array of prompt strings, e.g., '["Create a pipeline", "Query the catalog"]'
        levels: Comma-separated levels to run per prompt
        mcp_json_path: Path to .mcp.json for MCP tools
        agent_model: Claude model override for agent execution
        agent_timeout: Timeout in seconds per agent run
        judge_model: LLM model for judge evaluations
        experiment: MLflow experiment path override
    """
    try:
        from .auth import load_config, WorkspaceConfig
        from .mcp_resolver import MCPConfig
        from .orchestrator import EvaluationSuiteConfig, run_batch_evaluation as _run_batch
        from .skill_discovery import SkillDescriptor
        from .test_instructions import SkillTestInstructions

        prompt_list = json.loads(prompts)
        if not isinstance(prompt_list, list):
            return _safe_json({"error": "prompts must be a JSON array of strings"})

        skill_path = Path(skill_dir).resolve()
        skill = SkillDescriptor.from_directory(skill_path)
        test_instructions = SkillTestInstructions.from_skill_dir(skill_path)

        ws_config = load_config()
        if not ws_config:
            ws_config = WorkspaceConfig(
                profile="DEFAULT", host="", catalog="main", schema="default",
            )
        if experiment:
            ws_config.experiment_path = experiment

        mcp_config = None
        if mcp_json_path:
            mcp_config = MCPConfig.from_mcp_json(Path(mcp_json_path))
        else:
            mcp_config = MCPConfig.auto_discover(skill_path)
        if mcp_config:
            mcp_config.resolve_available_tools()

        level_list = [l.strip() for l in levels.split(",")]

        suite_config = EvaluationSuiteConfig(
            workspace=ws_config,
            skill=skill,
            test_instructions=test_instructions,
            mcp_config=mcp_config,
            levels=level_list,
            agent_model=agent_model,
            agent_timeout=agent_timeout,
            judge_model=judge_model,
        )

        import asyncio
        result = await asyncio.to_thread(_run_batch, suite_config, prompt_list)
        return _safe_json(result.to_dict())

    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Tool 15: Record Ground Truth
# ---------------------------------------------------------------------------

@mcp.tool()
def record_ground_truth(
    skill_dir: str,
    mlflow_run_id: str,
) -> str:
    """Auto-generate ground_truth.yaml entries from a previous evaluation run.

    Reads an MLflow evaluation run's artifacts, extracts the agent prompts,
    detected assets, and output patterns, and generates test cases that can
    be used for future evaluations. Merges with existing ground_truth.yaml
    (skipping duplicate IDs).

    Use this after a successful evaluation to bootstrap your test suite
    instead of writing ground_truth.yaml by hand.

    Args:
        skill_dir: Absolute path to the skill directory
        mlflow_run_id: MLflow run ID from a previous evaluation to record from
    """
    try:
        from .auth import load_config
        from .ground_truth_recorder import record_from_mlflow_run, save_ground_truth

        ws_config = load_config()
        profile = ws_config.profile if ws_config else "DEFAULT"

        records = record_from_mlflow_run(mlflow_run_id, profile=profile)
        if not records:
            return _safe_json({
                "status": "no_records",
                "message": f"No extractable test cases found in run {mlflow_run_id}. "
                           "Ensure the run includes Level 5 (output eval) results.",
            })

        gt_path = save_ground_truth(Path(skill_dir), records, merge=True)

        return _safe_json({
            "status": "recorded",
            "records_added": len(records),
            "ground_truth_path": str(gt_path),
            "record_ids": [r.id for r in records],
        })

    except Exception as e:
        return _safe_json({"error": str(e), "error_type": type(e).__name__})


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def main():
    """Run the MCP server."""
    mcp.run(transport="stdio")
