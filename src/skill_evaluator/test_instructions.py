"""Per-skill evaluation configuration loader.

Loads the eval/ subdirectory inside a skill directory, which contains
ground truth test cases, manifest config, and custom evaluation instructions.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional

import yaml

from .core.dataset import EvalRecord, YAMLDatasetSource

logger = logging.getLogger(__name__)


@dataclass
class SkillTestInstructions:
    """Evaluation configuration for a specific skill."""

    ground_truth: list[EvalRecord] = field(default_factory=list)
    manifest: dict[str, Any] = field(default_factory=dict)
    thinking_instructions: Optional[str] = None
    output_instructions: Optional[str] = None
    source_of_truth_files: dict[str, str] = field(default_factory=dict)

    @classmethod
    def from_skill_dir(cls, skill_dir: Path) -> "SkillTestInstructions":
        """Load evaluation config from a skill's eval/ directory.

        Expected structure:
            skill_dir/
                eval/
                    ground_truth.yaml         # Test cases
                    manifest.yaml             # Scorer config
                    thinking_instructions.md  # L4 custom criteria
                    output_instructions.md    # L5 custom criteria
                    source_of_truth/          # Expected outputs for L5
                        expected_output.json
                        ...
        """
        skill_dir = Path(skill_dir).resolve()
        eval_dir = skill_dir / "eval"

        if not eval_dir.is_dir():
            logger.warning(f"No eval/ directory found in {skill_dir}. Using empty config.")
            return cls()

        # Load ground truth
        ground_truth = []
        gt_path = eval_dir / "ground_truth.yaml"
        if gt_path.exists():
            source = YAMLDatasetSource(gt_path)
            ground_truth = source.load()
            logger.info(f"Loaded {len(ground_truth)} test cases from {gt_path}")

        # Load manifest
        manifest = {}
        manifest_path = eval_dir / "manifest.yaml"
        if manifest_path.exists():
            with open(manifest_path) as f:
                manifest = yaml.safe_load(f) or {}

        # Load thinking instructions
        thinking_instructions = None
        thinking_path = eval_dir / "thinking_instructions.md"
        if thinking_path.exists():
            thinking_instructions = thinking_path.read_text()

        # Load output instructions
        output_instructions = None
        output_path = eval_dir / "output_instructions.md"
        if output_path.exists():
            output_instructions = output_path.read_text()

        # Load source of truth files
        source_of_truth_files = {}
        sot_dir = eval_dir / "source_of_truth"
        if sot_dir.is_dir():
            for f in sorted(sot_dir.iterdir()):
                if f.is_file() and not f.name.startswith("."):
                    source_of_truth_files[f.name] = f.read_text()

        return cls(
            ground_truth=ground_truth,
            manifest=manifest,
            thinking_instructions=thinking_instructions,
            output_instructions=output_instructions,
            source_of_truth_files=source_of_truth_files,
        )

    @property
    def has_ground_truth(self) -> bool:
        return len(self.ground_truth) > 0

    @property
    def has_thinking_eval(self) -> bool:
        return self.thinking_instructions is not None

    @property
    def has_output_eval(self) -> bool:
        return self.output_instructions is not None or len(self.source_of_truth_files) > 0

    def get_test_cases_by_category(self, category: str) -> list[EvalRecord]:
        """Filter test cases by metadata.category."""
        return [
            tc for tc in self.ground_truth
            if tc.metadata and tc.metadata.get("category") == category
        ]

    @property
    def mcp_e2e_probes(self) -> list[dict]:
        """MCP end-to-end probe definitions from manifest.yaml."""
        return self.manifest.get("mcp_e2e_probes", [])

    @property
    def test_dir_override(self) -> str | None:
        """Custom test directory path from manifest.yaml.

        Can be absolute or relative to the skill directory.
        If not set, defaults to eval/tests/ inside the skill dir.
        """
        return self.manifest.get("test_dir")


def init_eval_config(skill_dir: Path, skill_name: str) -> Path:
    """Initialize an eval/ directory with template files.

    Creates:
        skill_dir/eval/
            ground_truth.yaml
            manifest.yaml
            thinking_instructions.md
            output_instructions.md
            source_of_truth/

    Returns the eval/ directory path.
    """
    eval_dir = Path(skill_dir) / "eval"
    eval_dir.mkdir(exist_ok=True)

    # ground_truth.yaml template
    gt_path = eval_dir / "ground_truth.yaml"
    if not gt_path.exists():
        gt_content = f"""# ground_truth.yaml - Test cases for evaluating your skill
#
# Which expectation type should I use?
#
#   "Must contain this exact text"     -> expected_facts (free, deterministic)
#   "Must call this tool"              -> trace_expectations.required_tools (free, deterministic)
#   "Must match this regex N times"    -> expected_patterns (free, deterministic)
#   "Must do X correctly" (semantic)   -> assertions (LLM judge, ~$0.01/check)
#   "Should follow this practice"      -> guidelines (LLM judge, tagged for diagnostics)
#
# Start with free checks. Add LLM checks only for things that need semantic understanding.
# Don't express the same expectation in multiple ways - pick the cheapest one that works.

metadata:
  skill_name: {skill_name}
  version: 0.1.0

test_cases:
  - id: {skill_name}_001
    inputs:
      prompt: "TODO: Add a test prompt here"
    expectations:
      expected_facts:
        - "TODO: key value that must appear verbatim in the response"
      assertions:
        - "TODO: semantic check the LLM judge evaluates"
      trace_expectations:
        required_tools:
          - "TODO: mcp__server__tool_name"
    metadata:
      category: happy_path

  # ── Advanced Expectations Reference (uncomment what you need) ──────
  #
  # expected_patterns:               # Regex match (free, deterministic)
  #   - pattern: "CREATE TABLE"
  #     min_count: 1
  #     description: "Must contain a CREATE TABLE statement"
  #
  # guidelines:                      # Quality guidance (LLM judge, separate from assertions in diagnostics)
  #   - "The agent should prefer MCP tools over REST calls"
  #
  # trace_expectations:              # Additional trace fields beyond required_tools
  #   banned_tools: []
  #   tool_limits:
  #     Bash: 5
  #   token_budget:
  #     max_total: 100000
  #   tool_sequence: [tool_a, tool_b]
  #   expected_files: ["output.json"]
  #
  # asset_verification:              # L5 only - verify created resources
  #   expected_tool_params:
  #     mcp__server__create_tool:
  #       display_name: "My Resource"
  #   assertions:
  #     - "Created resource has correct schema"
  #   verify_live: []
  #
  # source_of_truth:                 # L5 only - compare against expected output
  #   file: expected_output.json     # Must exist in eval/source_of_truth/
  #   mandatory_facts:
  #     - "fact that must appear"
"""
        gt_path.write_text(gt_content)

    # manifest.yaml template
    manifest_path = eval_dir / "manifest.yaml"
    if not manifest_path.exists():
        manifest_content = f"""skill_name: {skill_name}
tool_modules: []
description: "Evaluation config for {skill_name}"

# Test directory — where L1/L2 look for pytest tests.
# Default: eval/tests/ (relative to skill dir).
# test_dir: /absolute/path/to/tests

scorers:
  default_guidelines:
    - "Response must address user's request completely"
    - "Code must follow documented best practices"

# MCP end-to-end probes — L3 invokes these tools against real Databricks.
# mcp_e2e_probes:
#   - tool: execute_sql
#     params: {{ sql_query: "SELECT 1" }}
#     expect_success: true
"""
        manifest_path.write_text(manifest_content)

    # thinking_instructions.md template
    thinking_path = eval_dir / "thinking_instructions.md"
    if not thinking_path.exists():
        thinking_content = f"""# Thinking Evaluation Criteria for {skill_name}

## Efficiency
- TODO: Define expected tool call count for common tasks
- TODO: Specify which MCP tools should be preferred over Bash/CLI

## Recovery
- TODO: Define expected error recovery behavior
- TODO: What should the agent do when a tool call fails?

## Completeness
- TODO: What steps must the agent complete?
- TODO: What MCP tools must be called?
"""
        thinking_path.write_text(thinking_content)

    # output_instructions.md template
    output_path = eval_dir / "output_instructions.md"
    if not output_path.exists():
        output_content = f"""# Output Evaluation Criteria for {skill_name}

## Expected Artifacts
- TODO: Describe what artifacts the agent should produce

## Mandatory Facts
These are defined per test case in ground_truth.yaml under expectations.expected_facts.

## Comparison Approach
The semantic grader handles comparison. Place expected output files
in eval/source_of_truth/ for artifact-level comparison.
"""
        output_path.write_text(output_content)

    # source_of_truth directory
    sot_dir = eval_dir / "source_of_truth"
    sot_dir.mkdir(exist_ok=True)

    # Create eval/tests/ directory with template test files
    tests_dir = eval_dir / "tests"
    tests_dir.mkdir(exist_ok=True)

    # conftest.py — shared fixtures for unit and integration tests
    conftest_path = tests_dir / "conftest.py"
    if not conftest_path.exists():
        conftest_path.write_text(_CONFTEST_TEMPLATE.format(skill_name=skill_name))

    # test_unit.py — unit tests (no external dependencies)
    unit_test_path = tests_dir / "test_unit.py"
    if not unit_test_path.exists():
        unit_test_path.write_text(_UNIT_TEST_TEMPLATE.format(skill_name=skill_name))

    # test_integration.py — integration tests (require Databricks)
    integration_test_path = tests_dir / "test_integration.py"
    if not integration_test_path.exists():
        integration_test_path.write_text(_INTEGRATION_TEST_TEMPLATE.format(skill_name=skill_name))

    logger.info(f"Initialized eval config in {eval_dir}")
    return eval_dir


# ---------------------------------------------------------------------------
# Test file templates
# ---------------------------------------------------------------------------

_CONFTEST_TEMPLATE = '''"""Shared fixtures for {skill_name} evaluation tests.

Unit tests (no marker) run at L1. Integration tests (@pytest.mark.integration) run at L2.
Environment variables are injected by the evaluator for integration tests:
  DATABRICKS_HOST, DATABRICKS_PROFILE, TEST_CATALOG, TEST_SCHEMA, WAREHOUSE_ID
"""

import os
from pathlib import Path

import pytest


def pytest_configure(config):
    """Register custom markers."""
    config.addinivalue_line("markers", "integration: marks tests as integration tests (require Databricks)")


@pytest.fixture(scope="session")
def skill_dir():
    """Path to the skill directory (parent of eval/)."""
    return Path(__file__).resolve().parents[2]


@pytest.fixture(scope="session")
def skill_md(skill_dir):
    """Contents of SKILL.md."""
    skill_path = skill_dir / "SKILL.md"
    if skill_path.exists():
        return skill_path.read_text()
    return ""


@pytest.fixture(scope="session")
def databricks_configured():
    """Skip tests if Databricks is not configured."""
    if not os.environ.get("DATABRICKS_HOST"):
        pytest.skip("DATABRICKS_HOST not set — run dse auth first")
    return True


@pytest.fixture(scope="session")
def workspace_client(databricks_configured):
    """Create a Databricks WorkspaceClient from environment."""
    from databricks.sdk import WorkspaceClient
    client = WorkspaceClient(
        host=os.environ.get("DATABRICKS_HOST"),
        profile=os.environ.get("DATABRICKS_PROFILE"),
    )
    # Verify connectivity
    client.current_user.me()
    return client


@pytest.fixture(scope="session")
def test_catalog():
    """Test catalog from environment."""
    return os.environ.get("TEST_CATALOG", "main")


@pytest.fixture(scope="session")
def test_schema():
    """Test schema from environment."""
    return os.environ.get("TEST_SCHEMA", "default")


@pytest.fixture(scope="session")
def warehouse_id():
    """SQL warehouse ID from environment."""
    wid = os.environ.get("WAREHOUSE_ID")
    if not wid:
        pytest.skip("WAREHOUSE_ID not set")
    return wid
'''

_UNIT_TEST_TEMPLATE = '''"""Unit tests for {skill_name}.

These tests run at L1 (no Databricks or external services needed).
They validate the skill structure, content, and code examples.
"""

from pathlib import Path

import yaml


class TestSkillStructure:
    """Validate the skill directory has required files and structure."""

    def test_skill_md_exists(self, skill_dir):
        """SKILL.md must exist in the skill directory."""
        assert (skill_dir / "SKILL.md").exists(), "SKILL.md not found"

    def test_skill_md_not_empty(self, skill_md):
        """SKILL.md must have meaningful content."""
        assert len(skill_md.strip()) > 100, "SKILL.md is too short or empty"

    def test_skill_md_has_frontmatter(self, skill_md):
        """SKILL.md should have YAML frontmatter with name and description."""
        assert skill_md.startswith("---"), "SKILL.md missing YAML frontmatter (---)"
        # Extract frontmatter
        parts = skill_md.split("---", 2)
        assert len(parts) >= 3, "SKILL.md frontmatter not properly closed"
        frontmatter = yaml.safe_load(parts[1])
        assert frontmatter is not None, "Frontmatter is empty"
        # TODO: Add checks for required frontmatter fields, e.g.:
        # assert "name" in frontmatter, "Frontmatter missing 'name'"
        # assert "description" in frontmatter, "Frontmatter missing 'description'"


class TestSkillContent:
    """Validate skill content quality."""

    def test_no_todo_placeholders(self, skill_md):
        """SKILL.md should not contain unresolved TODO placeholders."""
        # TODO: Uncomment when skill is fully authored
        # assert "TODO" not in skill_md, "SKILL.md contains unresolved TODOs"
        pass

    # TODO: Add more content validation tests specific to your skill:
    # def test_has_usage_examples(self, skill_md):
    #     """Skill should include usage examples."""
    #     assert "## Example" in skill_md or "```" in skill_md
    #
    # def test_references_correct_tools(self, skill_md):
    #     """Skill should reference the correct MCP tools."""
    #     assert "mcp__databricks__" in skill_md
'''

_INTEGRATION_TEST_TEMPLATE = '''"""Integration tests for {skill_name}.

These tests run at L2 and require a real Databricks workspace.
Environment variables are injected by the evaluator:
  DATABRICKS_HOST, DATABRICKS_PROFILE, TEST_CATALOG, TEST_SCHEMA, WAREHOUSE_ID
"""

import pytest


@pytest.mark.integration
class TestDatabricksConnectivity:
    """Verify basic Databricks workspace connectivity."""

    def test_workspace_reachable(self, workspace_client):
        """Can authenticate and reach the workspace."""
        user = workspace_client.current_user.me()
        assert user.user_name is not None

    def test_catalog_exists(self, workspace_client, test_catalog):
        """The configured test catalog exists."""
        catalogs = [c.name for c in workspace_client.catalogs.list()]
        assert test_catalog in catalogs, f"Catalog '{{test_catalog}}' not found"

    def test_schema_exists(self, workspace_client, test_catalog, test_schema):
        """The configured test schema exists."""
        schemas = [s.name for s in workspace_client.schemas.list(catalog_name=test_catalog)]
        assert test_schema in schemas, f"Schema '{{test_schema}}' not found in {{test_catalog}}"


@pytest.mark.integration
class TestWarehouse:
    """Verify SQL warehouse accessibility."""

    def test_warehouse_accessible(self, workspace_client, warehouse_id):
        """The configured SQL warehouse is accessible."""
        warehouse = workspace_client.warehouses.get(warehouse_id)
        assert warehouse is not None
        assert warehouse.state is not None


# TODO: Add skill-specific integration tests:
#
# @pytest.mark.integration
# class TestSkillResources:
#     """Verify resources required by the skill exist."""
#
#     def test_required_table_exists(self, workspace_client, test_catalog, test_schema):
#         """A table the skill depends on must exist."""
#         tables = [t.name for t in workspace_client.tables.list(
#             catalog_name=test_catalog, schema_name=test_schema
#         )]
#         assert "my_required_table" in tables
#
#     def test_mcp_tool_works(self, workspace_client, warehouse_id):
#         """Verify the MCP tool the skill uses actually works."""
#         # Execute a simple SQL query to verify the warehouse works
#         from databricks.sdk.service.sql import StatementState
#         response = workspace_client.statement_execution.execute_statement(
#             warehouse_id=warehouse_id,
#             statement="SELECT 1 AS test_col",
#         )
#         assert response.status.state == StatementState.SUCCEEDED
'''
