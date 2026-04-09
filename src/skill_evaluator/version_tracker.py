"""Explicit version tagging for skill evaluation runs.

Stores version labels as MLflow run tags, enabling users to tag
specific evaluation runs (e.g., "v1.0", "production") and later
compare new evaluations against tagged baselines.
"""

from __future__ import annotations

import hashlib
import logging
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)

# MLflow tag keys used for version tracking
TAG_SKILL_NAME = "skill_name"
TAG_VERSION_LABEL = "skill_version_label"
TAG_VERSION_HASH = "skill_version_hash"


def compute_content_hash(skill_dir: Path) -> str:
    """Compute SHA-256 hash of SKILL.md + all reference files.

    Used to detect content changes between evaluation runs.
    Hashes files in sorted order for deterministic output.
    """
    hasher = hashlib.sha256()

    skill_md = skill_dir / "SKILL.md"
    if skill_md.exists():
        hasher.update(skill_md.read_bytes())

    # Hash all .md reference files (excluding eval/ directory)
    ref_files = sorted(
        f for f in skill_dir.rglob("*.md")
        if f.name != "SKILL.md"
        and "eval" not in f.relative_to(skill_dir).parts
    )
    for ref_file in ref_files:
        hasher.update(ref_file.read_bytes())

    return hasher.hexdigest()[:16]


def tag_version(
    skill_name: str,
    version_label: str,
    mlflow_run_id: str,
    content_hash: Optional[str] = None,
) -> dict[str, Any]:
    """Tag an MLflow evaluation run as a named version.

    Args:
        skill_name: Name of the skill being versioned.
        version_label: User-assigned label (e.g., "v1.0", "production").
        mlflow_run_id: MLflow run ID to tag.
        content_hash: Optional SHA-256 hash of skill content.

    Returns:
        Dict with tagging status and details.
    """
    try:
        from mlflow import MlflowClient

        client = MlflowClient()

        # Verify the run exists
        run = client.get_run(mlflow_run_id)
        if not run:
            return {"error": f"MLflow run {mlflow_run_id} not found"}

        # Check the run is for the correct skill
        existing_skill = run.data.tags.get(TAG_SKILL_NAME, "")
        if existing_skill and existing_skill != skill_name:
            return {
                "error": f"Run {mlflow_run_id} belongs to skill '{existing_skill}', "
                         f"not '{skill_name}'"
            }

        # Set version tags
        client.set_tag(mlflow_run_id, TAG_VERSION_LABEL, version_label)
        if content_hash:
            client.set_tag(mlflow_run_id, TAG_VERSION_HASH, content_hash)

        logger.info(
            f"Tagged run {mlflow_run_id} as '{version_label}' for skill '{skill_name}'"
        )

        return {
            "status": "tagged",
            "skill_name": skill_name,
            "version_label": version_label,
            "mlflow_run_id": mlflow_run_id,
            "content_hash": content_hash,
        }

    except ImportError:
        return {"error": "MLflow is not installed"}
    except Exception as e:
        return {"error": str(e), "error_type": type(e).__name__}


def get_tagged_version(
    skill_name: str,
    version_label: str,
    experiment_path: str = "/Shared/skill-evals",
    profile: str = "DEFAULT",
) -> Optional[str]:
    """Look up the MLflow run ID for a tagged version.

    Args:
        skill_name: Skill name to search for.
        version_label: Version label to find (e.g., "v1.0").
        experiment_path: MLflow experiment path.
        profile: Databricks config profile for MLflow tracking URI.

    Returns:
        MLflow run ID if found, None otherwise.
    """
    try:
        import mlflow

        mlflow.set_tracking_uri(f"databricks://{profile}")

        experiment = mlflow.get_experiment_by_name(experiment_path)
        if not experiment:
            logger.debug(f"Experiment '{experiment_path}' not found")
            return None

        # Search for runs with matching skill name and version label
        filter_str = (
            f"tags.{TAG_SKILL_NAME} = '{skill_name}' "
            f"AND tags.{TAG_VERSION_LABEL} = '{version_label}'"
        )
        runs = mlflow.search_runs(
            experiment_ids=[experiment.experiment_id],
            filter_string=filter_str,
            max_results=1,
            order_by=["start_time DESC"],
        )

        if runs.empty:
            logger.debug(
                f"No run found for skill '{skill_name}' version '{version_label}'"
            )
            return None

        run_id = runs.iloc[0]["run_id"]
        logger.info(
            f"Found version '{version_label}' for '{skill_name}': run {run_id}"
        )
        return run_id

    except ImportError:
        logger.warning("MLflow is not installed")
        return None
    except Exception as e:
        logger.warning(f"Version lookup failed: {e}")
        return None


def list_versions(
    skill_name: str,
    experiment_path: str = "/Shared/skill-evals",
    profile: str = "DEFAULT",
) -> list[dict[str, Any]]:
    """List all tagged versions for a skill.

    Args:
        skill_name: Skill name to search for.
        experiment_path: MLflow experiment path.
        profile: Databricks config profile for MLflow tracking URI.

    Returns:
        List of version records with label, run_id, scores, and timestamp.
    """
    try:
        import mlflow

        mlflow.set_tracking_uri(f"databricks://{profile}")

        experiment = mlflow.get_experiment_by_name(experiment_path)
        if not experiment:
            return []

        # Search for all runs with a version label for this skill
        filter_str = (
            f"tags.{TAG_SKILL_NAME} = '{skill_name}' "
            f"AND tags.{TAG_VERSION_LABEL} != ''"
        )
        runs = mlflow.search_runs(
            experiment_ids=[experiment.experiment_id],
            filter_string=filter_str,
            order_by=["start_time DESC"],
        )

        if runs.empty:
            return []

        versions = []
        for _, row in runs.iterrows():
            version = {
                "version_label": row.get(f"tags.{TAG_VERSION_LABEL}", ""),
                "mlflow_run_id": row["run_id"],
                "start_time": str(row.get("start_time", "")),
                "content_hash": row.get(f"tags.{TAG_VERSION_HASH}", ""),
            }

            # Extract level scores from metrics
            for col in row.index:
                if col.startswith("metrics.suite/") and col.endswith("_score"):
                    level_name = col.replace("metrics.suite/", "").replace("_score", "")
                    version[f"{level_name}_score"] = row[col]
                elif col == "metrics.suite/composite_score":
                    version["composite_score"] = row[col]

            versions.append(version)

        return versions

    except ImportError:
        logger.warning("MLflow is not installed")
        return []
    except Exception as e:
        logger.warning(f"Version listing failed: {e}")
        return []
