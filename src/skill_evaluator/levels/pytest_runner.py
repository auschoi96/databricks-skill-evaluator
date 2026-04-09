"""Shared pytest runner utility for L1 (unit) and L2 (integration) test levels.

Discovers and executes user-provided pytest files with marker filtering,
environment variable injection, and per-test structured results via JUnit XML.
"""

from __future__ import annotations

import logging
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)


def resolve_test_dir(skill_path: Path, test_instructions) -> Path | None:
    """Resolve the test directory from manifest.yaml config or default location.

    Checks manifest.yaml 'test_dir' first (absolute or relative to skill dir),
    then falls back to eval/tests/ inside the skill directory.
    Returns None if no test directory exists.
    """
    override = test_instructions.test_dir_override if test_instructions else None
    if override:
        override_path = Path(override)
        if not override_path.is_absolute():
            override_path = (skill_path / override_path).resolve()
        if override_path.is_dir():
            return override_path
        logger.warning(f"Configured test_dir '{override}' not found, falling back to eval/tests/")

    default = skill_path / "eval" / "tests"
    return default if default.is_dir() else None


def run_pytest_with_markers(
    test_dir: Path,
    marker: str | None = None,
    timeout: int = 120,
    env_vars: dict[str, str] | None = None,
    feedback_prefix: str = "pytest",
) -> list[dict[str, Any]]:
    """Run pytest on a test directory with marker filtering and structured results.

    Args:
        test_dir: Directory containing test_*.py files.
        marker: Pytest marker expression (e.g., "not integration", "integration").
        timeout: Maximum seconds before the test run is killed.
        env_vars: Extra environment variables to inject (e.g., Databricks credentials).
        feedback_prefix: Prefix for feedback names (e.g., "unit/pytest", "integration/pytest").

    Returns:
        List of feedback dicts, one per test function. Empty list if no tests collected.
    """
    if not test_dir.is_dir():
        return []

    # Check if there are any test files at all
    test_files = list(test_dir.rglob("test_*.py")) + list(test_dir.rglob("*_test.py"))
    if not test_files:
        return []

    with tempfile.NamedTemporaryFile(suffix=".xml", delete=False) as tmp:
        junit_path = Path(tmp.name)

    cmd = [
        sys.executable, "-m", "pytest",
        str(test_dir),
        "--tb=short",
        "-q",
        "--no-header",
        f"--junit-xml={junit_path}",
    ]
    if marker:
        cmd.extend(["-m", marker])

    # Build environment
    import os
    env = os.environ.copy()
    if env_vars:
        for k, v in env_vars.items():
            if v:  # Only inject non-empty values
                env[k] = v

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=timeout,
            env=env,
        )

        # Parse JUnit XML for per-test results
        feedbacks = _parse_junit_xml(junit_path, feedback_prefix)

        # If JUnit parsing found nothing but pytest ran, fall back to aggregate
        if not feedbacks and proc.returncode != 5:  # 5 = no tests collected
            feedbacks = _aggregate_fallback(proc, feedback_prefix)

        return feedbacks

    except subprocess.TimeoutExpired:
        return [{
            "name": f"{feedback_prefix}/timeout",
            "value": "fail",
            "rationale": f"pytest timed out after {timeout} seconds",
            "source": "CODE",
        }]
    except Exception as e:
        return [{
            "name": f"{feedback_prefix}/error",
            "value": "fail",
            "rationale": f"Failed to run pytest: {e}",
            "source": "CODE",
        }]
    finally:
        try:
            junit_path.unlink(missing_ok=True)
        except Exception:
            pass


def _parse_junit_xml(junit_path: Path, feedback_prefix: str) -> list[dict[str, Any]]:
    """Parse JUnit XML output into per-test feedback dicts."""
    feedbacks = []

    if not junit_path.exists():
        return feedbacks

    try:
        tree = ET.parse(junit_path)
        root = tree.getroot()

        for testcase in root.iter("testcase"):
            classname = testcase.get("classname", "")
            name = testcase.get("name", "unknown")
            time_s = testcase.get("time", "0")

            # Build a readable test identifier
            test_id = f"{classname}::{name}" if classname else name

            # Determine result
            failure = testcase.find("failure")
            error = testcase.find("error")
            skipped = testcase.find("skipped")

            if failure is not None:
                message = failure.get("message", "")
                text = (failure.text or "")[:500]
                feedbacks.append({
                    "name": f"{feedback_prefix}/{test_id}",
                    "value": "fail",
                    "rationale": f"FAILED: {message}\n{text}".strip(),
                    "source": "CODE",
                })
            elif error is not None:
                message = error.get("message", "")
                text = (error.text or "")[:500]
                feedbacks.append({
                    "name": f"{feedback_prefix}/{test_id}",
                    "value": "fail",
                    "rationale": f"ERROR: {message}\n{text}".strip(),
                    "source": "CODE",
                })
            elif skipped is not None:
                message = skipped.get("message", "")
                feedbacks.append({
                    "name": f"{feedback_prefix}/{test_id}",
                    "value": "skip",
                    "rationale": f"SKIPPED: {message}",
                    "source": "CODE",
                })
            else:
                feedbacks.append({
                    "name": f"{feedback_prefix}/{test_id}",
                    "value": "pass",
                    "rationale": f"Passed in {time_s}s",
                    "source": "CODE",
                })

    except ET.ParseError as e:
        logger.warning(f"Failed to parse JUnit XML: {e}")
    except Exception as e:
        logger.warning(f"Error reading JUnit XML: {e}")

    return feedbacks


def _aggregate_fallback(
    proc: subprocess.CompletedProcess, feedback_prefix: str
) -> list[dict[str, Any]]:
    """Fall back to a single aggregate pass/fail if JUnit XML is empty."""
    passed = proc.returncode == 0
    output = proc.stdout[-500:] if proc.stdout else proc.stderr[-500:]
    return [{
        "name": f"{feedback_prefix}/suite",
        "value": "pass" if passed else "fail",
        "rationale": output or "(no output)",
        "source": "CODE",
    }]
