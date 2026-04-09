# Open Questions — Decisions

Decisions made on 2026-04-07 by Malcoln Dandaro.

## OQ1: Databricks Workspace Dependency
**Decision**: Soft dependency with dry-run mode.
- Databricks is expected but not required
- Validation steps are optional — workflows work for code generation evals without a live workspace
- Add a "dry run" toggle that skips REST API validation

## OQ2: Shared vs Independent Data Generation
**Decision**: Independent per side.
- Each side generates its own data independently
- This tests the skill's full capability including data generation
- Variance between sides is acceptable — it reflects real-world usage

## OQ3: Asset Collision Strategy
**Decision**: Prompt injection with `{{comparison.prefix}}`.
- SkillForge appends unique prefixes to prompts so assets get unique names
- Existing skills work without modification
- Skills that hardcode names may still collide — document as a known limitation

## OQ4: Custom Assertions (JS eval vs Structured DSL)
**Decision**: Deferred — needs more context.
- The original question was whether to allow arbitrary JavaScript expressions for ground truth assertions (security risk) or use a structured DSL like `asset.count('pipeline') >= 3`
- Will revisit when ground truth feature is implemented in Phase 3

## OQ5: Run Artifact Retention
**Decision**: Retain forever, add cleanup UI.
- Run directories (`.skillforge-runs/<runId>/`) are kept permanently
- Users can manually delete via a "Clean up" button per run
- No automatic expiration

## OQ6: Single or Dual Workspace
**Decision**: Single workspace with prefix isolation.
- Both sides run in the same Databricks workspace
- Asset names are prefixed to avoid collisions
- Dual workspace support is a future option
