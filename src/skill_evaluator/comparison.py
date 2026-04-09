"""Version comparison — compares current evaluation against a tagged baseline.

Fetches baseline metrics from MLflow, computes per-level score deltas,
detects regressions and improvements, and classifies the overall result.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any, Optional

logger = logging.getLogger(__name__)

# Classification thresholds
_IMPROVED_THRESHOLD = 0.05
_REGRESSED_THRESHOLD = -0.05


@dataclass
class ComparisonResult:
    """Result of comparing current evaluation against a baseline version."""

    baseline_run_id: str
    baseline_version_label: str
    current_run_id: str
    per_level_deltas: dict[str, float] = field(default_factory=dict)
    regressions: list[dict[str, Any]] = field(default_factory=list)
    improvements: list[dict[str, Any]] = field(default_factory=list)
    classification: str = "UNCHANGED"  # IMPROVED | REGRESSED | UNCHANGED
    composite_delta: float = 0.0
    baseline_composite: float = 0.0
    current_composite: float = 0.0

    def to_dict(self) -> dict[str, Any]:
        return {
            "baseline_run_id": self.baseline_run_id,
            "baseline_version_label": self.baseline_version_label,
            "current_run_id": self.current_run_id,
            "per_level_deltas": self.per_level_deltas,
            "num_regressions": len(self.regressions),
            "num_improvements": len(self.improvements),
            "regressions": self.regressions,
            "improvements": self.improvements,
            "classification": self.classification,
            "composite_delta": self.composite_delta,
            "baseline_composite": self.baseline_composite,
            "current_composite": self.current_composite,
        }


def compare_with_baseline(
    current_run_id: str,
    baseline_run_id: str,
    baseline_version_label: str = "",
    profile: str = "DEFAULT",
) -> ComparisonResult:
    """Compare current evaluation run against a baseline.

    Fetches metrics from both MLflow runs, computes deltas per level,
    and classifies the overall result as IMPROVED, REGRESSED, or UNCHANGED.

    Args:
        current_run_id: MLflow run ID of the current evaluation.
        baseline_run_id: MLflow run ID of the baseline evaluation.
        baseline_version_label: Human-readable label for the baseline.
        profile: Databricks config profile for MLflow tracking URI.

    Returns:
        ComparisonResult with deltas, regressions, improvements, and classification.
    """
    import mlflow

    mlflow.set_tracking_uri(f"databricks://{profile}")
    client = mlflow.MlflowClient()

    # Fetch both runs
    current_run = client.get_run(current_run_id)
    baseline_run = client.get_run(baseline_run_id)

    current_metrics = current_run.data.metrics
    baseline_metrics = baseline_run.data.metrics

    result = ComparisonResult(
        baseline_run_id=baseline_run_id,
        baseline_version_label=baseline_version_label or baseline_run.data.tags.get(
            "skill_version_label", ""
        ),
        current_run_id=current_run_id,
    )

    # Compare per-level scores
    level_names = ["unit", "integration", "static", "thinking", "output"]
    for level_name in level_names:
        metric_key = f"suite/{level_name}_score"
        current_score = current_metrics.get(metric_key)
        baseline_score = baseline_metrics.get(metric_key)

        if current_score is not None and baseline_score is not None:
            delta = current_score - baseline_score
            result.per_level_deltas[level_name] = round(delta, 4)

            if delta < _REGRESSED_THRESHOLD:
                result.regressions.append({
                    "level": level_name,
                    "baseline_score": baseline_score,
                    "current_score": current_score,
                    "delta": round(delta, 4),
                    "detail": f"{level_name} dropped from {baseline_score:.0%} to {current_score:.0%}",
                })
            elif delta > _IMPROVED_THRESHOLD:
                result.improvements.append({
                    "level": level_name,
                    "baseline_score": baseline_score,
                    "current_score": current_score,
                    "delta": round(delta, 4),
                    "detail": f"{level_name} improved from {baseline_score:.0%} to {current_score:.0%}",
                })

    # Compare composite scores
    result.current_composite = current_metrics.get("suite/composite_score", 0.0)
    result.baseline_composite = baseline_metrics.get("suite/composite_score", 0.0)
    result.composite_delta = round(
        result.current_composite - result.baseline_composite, 4
    )

    # Classify overall result
    if result.composite_delta > _IMPROVED_THRESHOLD:
        result.classification = "IMPROVED"
    elif result.composite_delta < _REGRESSED_THRESHOLD:
        result.classification = "REGRESSED"
    else:
        result.classification = "UNCHANGED"

    # Also compare detailed metrics (L3 dimension scores, etc.)
    _compare_detailed_metrics(
        result, current_metrics, baseline_metrics
    )

    logger.info(
        f"Comparison: {result.classification} "
        f"(delta: {result.composite_delta:+.2%}, "
        f"regressions: {len(result.regressions)}, "
        f"improvements: {len(result.improvements)})"
    )

    return result


def _compare_detailed_metrics(
    result: ComparisonResult,
    current_metrics: dict[str, float],
    baseline_metrics: dict[str, float],
) -> None:
    """Compare detailed sub-level metrics (e.g., L3 dimension scores).

    Adds granular regressions/improvements for sub-metrics like
    L3/static/self_contained, L4/thinking/efficiency, etc.
    """
    # Find all matching metric keys in both runs
    shared_keys = set(current_metrics.keys()) & set(baseline_metrics.keys())

    for key in sorted(shared_keys):
        # Skip suite-level metrics (already handled above)
        if key.startswith("suite/"):
            continue

        current_val = current_metrics[key]
        baseline_val = baseline_metrics[key]
        delta = current_val - baseline_val

        # Only flag significant changes in sub-metrics
        if abs(delta) < 0.1:
            continue

        entry = {
            "metric": key,
            "baseline_value": baseline_val,
            "current_value": current_val,
            "delta": round(delta, 4),
            "detail": f"{key}: {baseline_val:.2f} → {current_val:.2f} ({delta:+.2f})",
        }

        if delta < -0.1:
            result.regressions.append(entry)
        elif delta > 0.1:
            result.improvements.append(entry)


def log_comparison_to_mlflow(
    comparison: ComparisonResult,
) -> None:
    """Log comparison results as MLflow metrics on the current run.

    Logs deltas, regression counts, and classification as metrics
    so they appear in the MLflow experiment UI for easy filtering.
    """
    try:
        import mlflow

        mlflow.log_metric("comparison/composite_delta", comparison.composite_delta)
        mlflow.log_metric("comparison/baseline_composite", comparison.baseline_composite)
        mlflow.log_metric("comparison/num_regressions", len(comparison.regressions))
        mlflow.log_metric("comparison/num_improvements", len(comparison.improvements))

        # Log per-level deltas
        for level_name, delta in comparison.per_level_deltas.items():
            mlflow.log_metric(f"comparison/{level_name}_delta", delta)

        # Log classification as a tag
        mlflow.set_tag("comparison/classification", comparison.classification)
        mlflow.set_tag("comparison/baseline_run_id", comparison.baseline_run_id)
        mlflow.set_tag("comparison/baseline_version", comparison.baseline_version_label)

    except Exception as e:
        logger.debug(f"Failed to log comparison to MLflow: {e}")
