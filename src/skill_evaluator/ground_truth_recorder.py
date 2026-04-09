"""Record ground truth from a successful agent execution trace.

Given an MLflow run ID (or agent trace data), extracts created files,
detected assets, and output patterns to auto-generate ground_truth.yaml
entries. This replaces manual YAML editing for initial test case creation.

Ported from Skillforge's GroundTruthEngine.ts "record from run" feature.
"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path
from typing import Any, Optional

from .asset_interceptor import detect_assets, DetectedAsset
from .core.dataset import EvalRecord, YAMLDatasetSource

logger = logging.getLogger(__name__)


def record_from_trace(
    trace_metrics,
    prompt: str,
    response_text: str,
    case_id: Optional[str] = None,
) -> EvalRecord:
    """Create an EvalRecord from agent trace data.

    Extracts expectations from what the agent actually did during execution:
    - Tool calls that succeeded → expected_tool_params
    - Files created → expected_files
    - Assets detected → asset_verification assertions
    - Key output patterns → expected_facts

    Args:
        trace_metrics: TraceMetrics from agent execution.
        prompt: The prompt that was used.
        response_text: Agent's response text.
        case_id: Optional case ID (auto-generated if not provided).

    Returns:
        EvalRecord ready to save to ground_truth.yaml.
    """
    if not case_id:
        # Generate case ID from prompt
        slug = re.sub(r"[^a-z0-9]+", "-", prompt[:50].lower()).strip("-")
        case_id = f"recorded-{slug}"

    # Detect assets
    detected = detect_assets(trace_metrics)

    # Build expectations
    expectations: dict[str, Any] = {}

    # Asset verification from detected assets
    if detected:
        asset_assertions = []
        expected_params = {}

        for asset in detected:
            if asset.confidence == "high" and asset.asset_id != "unknown":
                asset_assertions.append(
                    f"Agent created a {asset.asset_type} "
                    f"named '{asset.name or asset.asset_id}'"
                )

        if asset_assertions:
            expectations["asset_verification"] = {
                "assertions": asset_assertions,
            }

        # Extract tool parameters from high-confidence MCP tool calls
        for tc in trace_metrics.tool_calls:
            if not tc.name.startswith("mcp__") or not tc.success:
                continue
            inp = tc.input if isinstance(tc.input, dict) else {}
            if inp:
                # Keep only non-empty, non-default params
                params = {
                    k: v for k, v in inp.items()
                    if v and k not in ("action",)
                }
                if params:
                    expected_params[tc.name] = params

        if expected_params:
            expectations.setdefault("asset_verification", {})["expected_tool_params"] = expected_params

    # Expected facts from response
    expected_facts = _extract_key_facts(response_text)
    if expected_facts:
        expectations["expected_facts"] = expected_facts

    # Expected patterns from response (resource IDs, URLs)
    expected_patterns = _extract_patterns(response_text)
    if expected_patterns:
        expectations["expected_patterns"] = expected_patterns

    # Files created
    if trace_metrics.files_created:
        expectations["expected_files"] = list(trace_metrics.files_created)

    return EvalRecord(
        id=case_id,
        inputs={"prompt": prompt},
        outputs={"response": response_text[:2000]},
        expectations=expectations if expectations else None,
        metadata={
            "recorded_from": "agent_trace",
            "tool_count": len(trace_metrics.tool_calls),
            "files_created": len(trace_metrics.files_created),
            "assets_detected": len(detected),
        },
    )


def record_from_mlflow_run(
    mlflow_run_id: str,
    profile: str = "DEFAULT",
) -> list[EvalRecord]:
    """Record ground truth from an MLflow evaluation run.

    Reads the evaluation artifacts from the MLflow run, extracts
    the agent prompts and results, and generates EvalRecords.

    Args:
        mlflow_run_id: MLflow run ID to extract from.
        profile: Databricks config profile for MLflow tracking URI.

    Returns:
        List of EvalRecords extracted from the run.
    """
    try:
        import mlflow

        mlflow.set_tracking_uri(f"databricks://{profile}")
        client = mlflow.MlflowClient()

        # Download evaluation.json artifact
        local_path = client.download_artifacts(mlflow_run_id, "evaluation/dse_evaluation.json")
        with open(local_path) as f:
            eval_data = json.load(f)

        records = []
        for level_name, level_data in eval_data.get("levels", {}).items():
            if level_name != "output":
                continue

            for task in level_data.get("task_results", []):
                prompt = task.get("prompt", "")
                response = task.get("with_response", "")
                case_id = task.get("task_id", "")

                if not prompt:
                    continue

                # Build expectations from task results
                expectations: dict[str, Any] = {}

                # Use detected assets if available
                detected_assets = task.get("detected_assets", [])
                if detected_assets:
                    assertions = [
                        f"Agent created a {a['asset_type']} named '{a.get('name') or a['asset_id']}'"
                        for a in detected_assets
                        if a.get("confidence") == "high"
                    ]
                    if assertions:
                        expectations["asset_verification"] = {"assertions": assertions}

                # Use response score as a quality baseline
                if task.get("response_score"):
                    expectations["min_response_score"] = task["response_score"]

                records.append(EvalRecord(
                    id=case_id or f"from-run-{len(records)}",
                    inputs={"prompt": prompt},
                    outputs={"response": response},
                    expectations=expectations if expectations else None,
                    metadata={
                        "recorded_from": f"mlflow:{mlflow_run_id}",
                        "original_score": task.get("final_score"),
                    },
                ))

        return records

    except Exception as e:
        logger.error(f"Failed to record from MLflow run {mlflow_run_id}: {e}")
        return []


def save_ground_truth(
    skill_dir: Path,
    records: list[EvalRecord],
    merge: bool = True,
) -> Path:
    """Save EvalRecords to ground_truth.yaml.

    Args:
        skill_dir: Skill directory path.
        records: Records to save.
        merge: If True, merge with existing records (skip duplicate IDs).

    Returns:
        Path to the saved ground_truth.yaml.
    """
    gt_path = skill_dir / "eval" / "ground_truth.yaml"
    gt_path.parent.mkdir(parents=True, exist_ok=True)

    existing = []
    if merge and gt_path.exists():
        source = YAMLDatasetSource(gt_path)
        existing = source.load()

    # Merge: skip records with duplicate IDs
    existing_ids = {r.id for r in existing}
    new_records = [r for r in records if r.id not in existing_ids]

    all_records = existing + new_records
    source = YAMLDatasetSource(gt_path)
    source.save(all_records)

    logger.info(
        f"Saved {len(new_records)} new records to {gt_path} "
        f"({len(existing)} existing, {len(all_records)} total)"
    )
    return gt_path


def _extract_key_facts(response: str) -> list[str]:
    """Extract key factual claims from agent response for verification.

    Looks for Databricks-specific identifiers and resource names.
    """
    facts = []

    # Pipeline IDs
    for match in re.finditer(r"pipeline[_\s]?(?:id|ID)[:\s]+([a-f0-9-]{36})", response):
        facts.append(match.group(1))

    # Job IDs
    for match in re.finditer(r"job[_\s]?(?:id|ID)[:\s]+(\d+)", response):
        facts.append(match.group(1))

    # Dashboard IDs
    for match in re.finditer(r"dashboard[_\s]?(?:id|ID)[:\s]+([a-f0-9]+)", response):
        facts.append(match.group(1))

    # Three-part catalog names
    for match in re.finditer(r"`([a-zA-Z_]\w+\.[a-zA-Z_]\w+\.[a-zA-Z_]\w+)`", response):
        facts.append(match.group(1))

    return facts[:10]  # Cap at 10


def _extract_patterns(response: str) -> list[str]:
    """Extract regex patterns that should match in future responses."""
    patterns = []

    # Databricks workspace URLs
    for match in re.finditer(
        r"https?://[^\s]+(?:azuredatabricks\.net|cloud\.databricks\.com|gcp\.databricks\.com)[^\s\"']*",
        response,
    ):
        # Generalize: replace specific IDs with wildcards
        url = match.group(0)
        patterns.append(re.escape(url.split("?")[0]))

    return patterns[:5]  # Cap at 5
