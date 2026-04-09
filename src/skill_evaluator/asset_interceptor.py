"""Four-layer Databricks asset detection from agent execution traces.

Ported from Skillforge's AssetInterceptor.ts with the same detection
hierarchy: MCP tool calls > CLI patterns > SQL DDL > file patterns.

Each layer has a confidence level (high/medium/low). Higher-confidence
detections take priority when deduplicating by asset type:id.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field
from typing import Any, Optional

logger = logging.getLogger(__name__)


@dataclass
class DetectedAsset:
    """A Databricks asset detected from an agent execution trace."""

    asset_type: str        # pipeline, job, dashboard, table, schema, etc.
    asset_id: str          # Resource ID or name
    name: str = ""         # Human-readable name
    confidence: str = "high"  # high, medium, low
    detection_layer: int = 1  # 1=MCP, 2=CLI, 3=SQL, 4=file
    source_tool: str = ""  # Tool call name that produced this detection
    parent_id: str = ""    # Parent resource ID (e.g., job_id for a job_run)

    @property
    def dedup_key(self) -> str:
        return f"{self.asset_type}:{self.asset_id}"

    def to_dict(self) -> dict[str, Any]:
        return {
            "asset_type": self.asset_type,
            "asset_id": self.asset_id,
            "name": self.name,
            "confidence": self.confidence,
            "detection_layer": self.detection_layer,
            "source_tool": self.source_tool,
            "parent_id": self.parent_id,
        }


# ---------------------------------------------------------------------------
# Layer 1: MCP Tool Name → Asset Type Mapping
# ---------------------------------------------------------------------------

def _parse_json(raw: Optional[str]) -> dict:
    """Safely parse JSON string to dict."""
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, TypeError):
        return {}


def _str(val: Any) -> str:
    return str(val) if val else ""


def _extract_pipeline(inp: dict, res: dict) -> Optional[dict]:
    return {
        "asset_type": "pipeline",
        "asset_id": _str(res.get("pipeline_id") or inp.get("pipeline_id") or "unknown"),
        "name": _str(inp.get("name")),
    }


def _extract_pipeline_run(inp: dict, res: dict) -> Optional[dict]:
    return {
        "asset_type": "pipeline_run",
        "asset_id": _str(res.get("update_id") or "unknown"),
        "parent_id": _str(inp.get("pipeline_id")),
    }


def _extract_dashboard(inp: dict, res: dict) -> Optional[dict]:
    return {
        "asset_type": "dashboard",
        "asset_id": _str(res.get("dashboard_id") or inp.get("dashboard_id") or "unknown"),
        "name": _str(inp.get("display_name")),
    }


def _extract_dashboard_published(inp: dict, res: dict) -> Optional[dict]:
    return {
        "asset_type": "dashboard_published",
        "asset_id": _str(inp.get("dashboard_id") or "unknown"),
    }


def _extract_job(inp: dict, res: dict) -> Optional[dict]:
    """Extract job or job_run based on action field."""
    action = _str(inp.get("action")).lower()
    if action == "create":
        return {
            "asset_type": "job",
            "asset_id": _str(res.get("job_id") or inp.get("job_id") or "unknown"),
            "name": _str(inp.get("name")),
        }
    if action in ("submit", "run", "run_now"):
        return {
            "asset_type": "job_run",
            "asset_id": _str(res.get("run_id") or inp.get("run_id") or "unknown"),
            "parent_id": _str(inp.get("job_id")),
        }
    return None


def _extract_job_run(inp: dict, res: dict) -> Optional[dict]:
    action = _str(inp.get("action")).lower()
    if action in ("submit", "run", "run_now"):
        return {
            "asset_type": "job_run",
            "asset_id": _str(res.get("run_id") or inp.get("run_id") or "unknown"),
            "parent_id": _str(inp.get("job_id")),
        }
    return None


def _extract_uc_object(inp: dict, res: dict) -> Optional[dict]:
    """Extract Unity Catalog objects based on action and object_type."""
    action = _str(inp.get("action")).lower()
    if action != "create":
        return None

    object_type = _str(inp.get("object_type") or inp.get("type")).lower()
    full_name = _str(inp.get("full_name") or res.get("full_name") or inp.get("name"))

    type_map = {
        "table": "table",
        "view": "view",
        "schema": "schema",
        "catalog": "catalog",
        "volume": "volume",
        "function": "function",
        "streaming_table": "streaming_table",
        "materialized_view": "materialized_view",
    }

    asset_type = type_map.get(object_type, "uc_object")
    return {
        "asset_type": asset_type,
        "asset_id": full_name or "unknown",
        "name": full_name,
    }


def _extract_serving(inp: dict, res: dict) -> Optional[dict]:
    action = _str(inp.get("action")).lower()
    if action in ("create", "create_or_update"):
        return {
            "asset_type": "serving_endpoint",
            "asset_id": _str(res.get("name") or inp.get("name") or "unknown"),
            "name": _str(inp.get("name")),
        }
    return None


def _extract_app(inp: dict, res: dict) -> Optional[dict]:
    action = _str(inp.get("action")).lower()
    if action in ("create", "deploy"):
        return {
            "asset_type": "app",
            "asset_id": _str(res.get("name") or inp.get("name") or "unknown"),
            "name": _str(inp.get("name")),
        }
    return None


# Tool name → extraction function mapping
_MCP_TOOL_EXTRACTORS: dict[str, Any] = {
    "mcp__databricks__create_pipeline": _extract_pipeline,
    "mcp__databricks__create_or_update_pipeline": _extract_pipeline,
    "mcp__databricks__find_pipeline_by_name": _extract_pipeline,
    "mcp__databricks__start_update": _extract_pipeline_run,
    "mcp__databricks__manage_jobs": _extract_job,
    "mcp__databricks__manage_job_runs": _extract_job_run,
    "mcp__databricks__create_or_update_dashboard": _extract_dashboard,
    "mcp__databricks__publish_dashboard": _extract_dashboard_published,
    "mcp__databricks__get_dashboard": _extract_dashboard,
    "mcp__databricks__manage_uc_objects": _extract_uc_object,
    "mcp__databricks__manage_serving_endpoints": _extract_serving,
    "mcp__databricks__manage_apps": _extract_app,
}

# SQL-executing tools — check their statement/input for DDL
_SQL_TOOLS = {
    "mcp__databricks__execute_sql": "statement",
    "mcp__databricks__execute_sql_multi": "statements",
}


def _detect_from_mcp_tools(tool_calls: list) -> list[DetectedAsset]:
    """Layer 1: Detect assets from MCP tool call names and inputs/results."""
    assets = []

    for tc in tool_calls:
        if not tc.name.startswith("mcp__"):
            continue

        inp = tc.input if isinstance(tc.input, dict) else _parse_json(str(tc.input)) if tc.input else {}
        res = _parse_json(tc.result) if tc.result else {}

        # Check direct tool mapping
        extractor = _MCP_TOOL_EXTRACTORS.get(tc.name)
        if extractor:
            extracted = extractor(inp, res)
            if extracted:
                assets.append(DetectedAsset(
                    asset_type=extracted.get("asset_type", "unknown"),
                    asset_id=extracted.get("asset_id", "unknown"),
                    name=extracted.get("name", ""),
                    confidence="high",
                    detection_layer=1,
                    source_tool=tc.name,
                    parent_id=extracted.get("parent_id", ""),
                ))

        # Check SQL-executing tools for DDL statements
        sql_field = _SQL_TOOLS.get(tc.name)
        if sql_field:
            if sql_field == "statements":
                stmts = inp.get(sql_field, [])
                if isinstance(stmts, list):
                    for stmt in stmts:
                        ddl_assets = _detect_from_sql(str(stmt), tc.name)
                        assets.extend(ddl_assets)
            else:
                stmt = _str(inp.get(sql_field))
                if stmt:
                    ddl_assets = _detect_from_sql(stmt, tc.name)
                    assets.extend(ddl_assets)

    return assets


# ---------------------------------------------------------------------------
# Layer 2: CLI Pattern Detection
# ---------------------------------------------------------------------------

_CLI_PATTERNS = [
    # Databricks CLI
    (r"databricks\s+pipelines?\s+create", "pipeline"),
    (r"databricks\s+pipelines?\s+start-update", "pipeline_run"),
    (r"databricks\s+jobs?\s+create", "job"),
    (r"databricks\s+jobs?\s+run-now", "job_run"),
    (r"databricks\s+bundle\s+deploy", "bundle"),
    (r"databricks\s+bundle\s+run", "bundle_run"),
    (r"databricks\s+workspace\s+import", "notebook"),
    (r"databricks\s+catalogs?\s+create", "catalog"),
    (r"databricks\s+schemas?\s+create", "schema"),
    (r"databricks\s+tables?\s+create", "table"),
    (r"databricks\s+volumes?\s+create", "volume"),
    (r"databricks\s+serving-endpoints?\s+create", "serving_endpoint"),
    (r"databricks\s+apps?\s+create", "app"),
    (r"databricks\s+apps?\s+deploy", "app"),
    # curl to Databricks REST API
    (r"curl\s+.*-X\s*POST.*\/api\/2\.0\/pipelines(?!\/)", "pipeline"),
    (r"curl\s+.*-X\s*POST.*\/api\/2\.1\/jobs\/create", "job"),
    (r"curl\s+.*-X\s*POST.*\/api\/2\.0\/lakeview\/dashboards", "dashboard"),
    # Python SDK calls
    (r"w\.pipelines\.create\(", "pipeline"),
    (r"w\.jobs\.create\(", "job"),
    (r"w\.dashboards\.create\(", "dashboard"),
]

# ID extraction patterns from CLI output
_ID_EXTRACTORS = [
    (r'pipeline_id["\'\s:=]+["\']?([a-f0-9-]{36})', "pipeline_id"),
    (r'job_id["\'\s:=]+(\d+)', "job_id"),
    (r'run_id["\'\s:=]+(\d+)', "run_id"),
    (r'dashboard_id["\'\s:=]+["\']?([a-f0-9]+)', "dashboard_id"),
    (r'Pipeline\s+(?:ID|created)[:\s]+([a-f0-9-]{36})', "pipeline_id"),
    (r'Job\s+(?:ID|created)[:\s]+(\d+)', "job_id"),
]


def _detect_from_cli(tool_calls: list) -> list[DetectedAsset]:
    """Layer 2: Detect assets from Bash tool calls containing CLI commands."""
    assets = []

    for tc in tool_calls:
        if tc.name != "Bash":
            continue

        # Get the command from input
        inp = tc.input if isinstance(tc.input, dict) else {}
        command = _str(inp.get("command") or inp.get("input") or "")
        if not command:
            continue

        for pattern, asset_type in _CLI_PATTERNS:
            if re.search(pattern, command, re.IGNORECASE):
                # Try to extract an ID from the result
                asset_id = "unknown"
                result_text = _str(tc.result)
                for id_pattern, id_field in _ID_EXTRACTORS:
                    match = re.search(id_pattern, result_text, re.IGNORECASE)
                    if match:
                        asset_id = match.group(1)
                        break

                assets.append(DetectedAsset(
                    asset_type=asset_type,
                    asset_id=asset_id,
                    confidence="medium",
                    detection_layer=2,
                    source_tool=f"Bash({command[:60]})",
                ))
                break  # One match per tool call

    return assets


# ---------------------------------------------------------------------------
# Layer 3: SQL DDL Detection
# ---------------------------------------------------------------------------

_DDL_PATTERNS = [
    (r"CREATE\s+(?:OR\s+REPLACE\s+)?STREAMING\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)", "streaming_table"),
    (r"CREATE\s+(?:OR\s+REPLACE\s+)?MATERIALIZED\s+VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)", "materialized_view"),
    (r"CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)", "view"),
    (r"CREATE\s+(?:OR\s+REPLACE\s+)?(?:EXTERNAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)", "table"),
    (r"CREATE\s+(?:OR\s+REPLACE\s+)?SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)", "schema"),
    (r"CREATE\s+(?:OR\s+REPLACE\s+)?CATALOG\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)", "catalog"),
    (r"CREATE\s+(?:OR\s+REPLACE\s+)?VOLUME\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)", "volume"),
    (r"CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)", "function"),
]


def _detect_from_sql(sql_text: str, source_tool: str = "") -> list[DetectedAsset]:
    """Layer 3: Detect assets from SQL DDL statements."""
    assets = []

    for pattern, asset_type in _DDL_PATTERNS:
        match = re.search(pattern, sql_text, re.IGNORECASE)
        if match:
            raw_name = (match.group(1) or "").replace("`", "").strip()
            assets.append(DetectedAsset(
                asset_type=asset_type,
                asset_id=raw_name or "unknown",
                name=raw_name,
                confidence="medium",
                detection_layer=3,
                source_tool=source_tool or "sql",
            ))

    return assets


# ---------------------------------------------------------------------------
# Layer 4: File Pattern Detection
# ---------------------------------------------------------------------------

_FILE_PATTERNS = [
    (r"\.pipeline\.ya?ml$", "pipeline"),
    (r"\.job\.ya?ml$", "job"),
    (r"\.schema\.ya?ml$", "schema"),
    (r"\.volume\.ya?ml$", "volume"),
    (r"\.dashboard\.ya?ml$", "dashboard"),
    (r"\.app\.ya?ml$", "app"),
    (r"\.lvdash\.json$", "dashboard"),
    (r"databricks\.yml$", "bundle"),
    (r"app\.ya?ml$", "app"),
]


def _detect_from_files(trace_metrics) -> list[DetectedAsset]:
    """Layer 4: Detect assets from files created during execution."""
    assets = []

    files = list(trace_metrics.files_created) + list(trace_metrics.files_modified)

    for filepath in files:
        for pattern, asset_type in _FILE_PATTERNS:
            if re.search(pattern, filepath, re.IGNORECASE):
                assets.append(DetectedAsset(
                    asset_type=asset_type,
                    asset_id=filepath,
                    name=filepath.split("/")[-1] if "/" in filepath else filepath,
                    confidence="low",
                    detection_layer=4,
                    source_tool=f"file({filepath})",
                ))
                break  # One match per file

    return assets


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------

def detect_assets(trace_metrics) -> list[DetectedAsset]:
    """Detect all Databricks assets from an agent execution trace.

    Runs all 4 detection layers and deduplicates by type:id,
    with higher-confidence layers taking priority.

    Args:
        trace_metrics: TraceMetrics from agent execution containing
            tool_calls, files_created, files_modified.

    Returns:
        Deduplicated list of DetectedAsset objects.
    """
    all_assets: list[DetectedAsset] = []

    # Layer 1: MCP tool calls (highest confidence)
    all_assets.extend(_detect_from_mcp_tools(trace_metrics.tool_calls))

    # Layer 2: CLI commands in Bash calls
    all_assets.extend(_detect_from_cli(trace_metrics.tool_calls))

    # Layer 3: SQL DDL in Bash results (for non-MCP SQL execution)
    for tc in trace_metrics.tool_calls:
        if tc.name == "Bash" and tc.result:
            # Check if bash command contains SQL
            inp = tc.input if isinstance(tc.input, dict) else {}
            command = _str(inp.get("command") or inp.get("input") or "")
            if "sql" in command.lower() or "CREATE" in _str(tc.result):
                all_assets.extend(_detect_from_sql(_str(tc.result), f"Bash({command[:40]})"))

    # Layer 4: File patterns
    all_assets.extend(_detect_from_files(trace_metrics))

    # Deduplicate: higher confidence (lower layer number) wins
    seen: dict[str, DetectedAsset] = {}
    for asset in all_assets:
        key = asset.dedup_key
        if key not in seen or asset.detection_layer < seen[key].detection_layer:
            seen[key] = asset

    result = list(seen.values())
    logger.debug(f"Detected {len(result)} unique assets from {len(all_assets)} raw detections")
    return result


def assets_to_feedbacks(
    detected: list[DetectedAsset],
    case_id: str = "",
) -> list[dict[str, Any]]:
    """Convert detected assets to feedback format for L5 scoring.

    Each detected asset generates a "pass" feedback indicating the agent
    created a Databricks resource. This supplements (not replaces) the
    existing trace-based verification in output_eval.py.

    Args:
        detected: List of DetectedAsset objects from detect_assets().
        case_id: Test case ID for feedback naming.

    Returns:
        List of feedback dicts in the standard {name, value, rationale, source} format.
    """
    feedbacks = []
    for asset in detected:
        prefix = f"output/{case_id}/auto_asset" if case_id else "auto_asset"
        feedbacks.append({
            "name": f"{prefix}/{asset.asset_type}/{asset.asset_id}",
            "value": "pass",
            "rationale": (
                f"Detected {asset.asset_type} '{asset.name or asset.asset_id}' "
                f"(layer {asset.detection_layer}, confidence: {asset.confidence}, "
                f"source: {asset.source_tool})"
            ),
            "source": "CODE",
        })
    return feedbacks
