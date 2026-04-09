import type { WorkflowDatabase } from './WorkflowDatabase';
import type { EvalPyramidResult } from '../../shared/types';

/**
 * MLflowCache translates evaluation results from the Python evaluator's
 * stream-json output into Skillforge's SQLite schema.
 *
 * MLflow remains the source of truth for all evaluation metrics.
 * SQLite is a fast cache for GUI display.
 */

/**
 * Cache evaluation results from a completed eval_suite step into SQLite.
 *
 * Called after the eval_suite step completes with parsed EvalPyramidResult.
 * Creates/updates workflow and step records so the Skillforge GUI can
 * display 5-level results without querying MLflow directly.
 */
export function cacheEvalResults(
  db: WorkflowDatabase,
  workflowId: string,
  stepId: string,
  evalResult: EvalPyramidResult,
): void {
  try {
    // Update workflow with MLflow run ID and composite score
    db.updateWorkflow(workflowId, {
      compositeScore: evalResult.composite_score,
      mlflowRunId: evalResult.mlflow_run_id,
    } as any);

    // Update the step with the eval result JSON
    db.updateStep(stepId, {
      outputJson: JSON.stringify(evalResult),
      score: evalResult.composite_score,
    });

    console.log(
      `[MLflowCache] Cached eval results for workflow ${workflowId}: ` +
      `composite=${evalResult.composite_score.toFixed(2)}, ` +
      `levels=${Object.keys(evalResult.levels).join(',')}, ` +
      `mlflow=${evalResult.mlflow_run_id?.slice(0, 12) || 'N/A'}`
    );
  } catch (err) {
    console.warn('[MLflowCache] Failed to cache eval results:', err);
  }
}

/**
 * Read cached evaluation results from SQLite for a workflow.
 *
 * Returns the EvalPyramidResult if it was previously cached via
 * cacheEvalResults, or null if no cached data exists.
 */
export function getCachedEvalResult(
  db: WorkflowDatabase,
  workflowId: string,
): EvalPyramidResult | null {
  try {
    const steps = db.getStepsForWorkflow(workflowId);
    const evalStep = steps.find((s: any) => s.type === 'eval_suite' && s.outputJson);

    if (!evalStep?.outputJson) return null;

    const parsed = JSON.parse(evalStep.outputJson);
    if (parsed.composite_score !== undefined && parsed.levels) {
      return parsed as EvalPyramidResult;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Cache a version tag in SQLite so the Versions tab can display it
 * without querying MLflow.
 */
export function cacheVersionTag(
  db: WorkflowDatabase,
  skillName: string,
  versionLabel: string,
  mlflowRunId: string,
  compositeScore?: number,
): void {
  try {
    // The skill_versions table has version_label and mlflow_run_id columns
    // (added in migration). We update the matching version record.
    const raw = (db as any).db;
    if (!raw) return;

    // Try to find an existing version record for this skill + mlflow run
    const existing = raw.prepare(
      'SELECT id FROM skill_versions WHERE skill_name = ? AND mlflow_run_id = ?'
    ).get(skillName, mlflowRunId);

    if (existing) {
      raw.prepare(
        'UPDATE skill_versions SET version_label = ? WHERE id = ?'
      ).run(versionLabel, existing.id);
    } else {
      // Insert a new version record
      const crypto = require('node:crypto');
      raw.prepare(`
        INSERT INTO skill_versions (id, skill_id, skill_name, version, body, source, created_at, version_label, mlflow_run_id)
        VALUES (?, ?, ?, ?, '', 'mlflow', ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        skillName,
        skillName,
        `tagged:${versionLabel}`,
        Date.now(),
        versionLabel,
        mlflowRunId,
      );
    }

    console.log(`[MLflowCache] Cached version tag: ${skillName} ${versionLabel} → ${mlflowRunId.slice(0, 12)}`);
  } catch (err) {
    console.warn('[MLflowCache] Failed to cache version tag:', err);
  }
}
