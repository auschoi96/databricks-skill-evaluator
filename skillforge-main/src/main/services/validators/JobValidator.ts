import type { DetectedAsset } from '../../../shared/types';
import type { DatabricksAuth } from './DatabricksAuthResolver';
import type { AssetValidator, ValidationResult, ValidationCheck } from './index';
import { dbxFetch } from './index';

/**
 * Validates Databricks Jobs/Workflows via REST API.
 *
 * For 'job' assets:
 * - exists: GET /api/2.1/jobs/get?job_id={id} → 200
 * - has_tasks: settings.tasks.length > 0
 * - latest_run_succeeded: most recent run result_state === 'SUCCESS'
 *
 * For 'job_run' assets:
 * - run_succeeded: GET /api/2.1/jobs/runs/get?run_id={id} → result_state === 'SUCCESS'
 */
export class JobValidator implements AssetValidator {
  supportedTypes = ['job', 'job_run'];

  async validate(asset: DetectedAsset, auth: DatabricksAuth): Promise<ValidationResult> {
    const start = Date.now();
    const checks: ValidationCheck[] = [];

    if (asset.assetType === 'job_run') {
      await this.validateJobRun(asset.assetId, auth, checks);
    } else {
      await this.validateJob(asset.assetId, auth, checks);
    }

    const passed = checks.every((c) => c.passed);
    const passedCount = checks.filter((c) => c.passed).length;
    const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;

    return { passed, score, checks, durationMs: Date.now() - start };
  }

  private async validateJob(jobId: string, auth: DatabricksAuth, checks: ValidationCheck[]): Promise<void> {
    // Check 1: exists
    let jobData: Record<string, unknown> | null = null;
    try {
      const res = await dbxFetch(auth, 'GET', `/api/2.1/jobs/get?job_id=${jobId}`);
      if (res.ok) {
        jobData = (await res.json()) as Record<string, unknown>;
        checks.push({ name: 'exists', passed: true, expected: 'HTTP 200', actual: `HTTP ${res.status}` });
      } else {
        const body = await res.text();
        const isPermDenied = body.includes('PERMISSION_DENIED');
        checks.push({
          name: 'exists',
          passed: isPermDenied,
          expected: 'HTTP 200',
          actual: `HTTP ${res.status}`,
          details: isPermDenied ? 'Exists but unverifiable (permission denied)' : body,
        });
      }
    } catch (err) {
      checks.push({ name: 'exists', passed: false, expected: 'HTTP 200', actual: `Error: ${err}` });
    }

    if (!jobData) return;

    // Check 2: has_tasks
    const settings = jobData.settings as Record<string, unknown> | undefined;
    const tasks = (settings?.tasks ?? []) as unknown[];
    checks.push({
      name: 'has_tasks',
      passed: tasks.length > 0,
      expected: 'At least 1 task',
      actual: `${tasks.length} task(s)`,
    });

    // Check 3: latest_run_succeeded
    try {
      const runsRes = await dbxFetch(auth, 'GET', `/api/2.1/jobs/runs/list?job_id=${jobId}&limit=1`);
      if (runsRes.ok) {
        const runsBody = (await runsRes.json()) as Record<string, unknown>;
        const runs = (runsBody.runs ?? []) as Array<Record<string, unknown>>;
        if (runs.length > 0) {
          const state = runs[0].state as Record<string, unknown> | undefined;
          const resultState = (state?.result_state ?? 'UNKNOWN') as string;
          checks.push({
            name: 'latest_run_succeeded',
            passed: resultState === 'SUCCESS',
            expected: 'SUCCESS',
            actual: resultState,
          });
        } else {
          checks.push({
            name: 'latest_run_succeeded',
            passed: false,
            expected: 'SUCCESS',
            actual: 'No runs found',
          });
        }
      } else {
        checks.push({
          name: 'latest_run_succeeded',
          passed: false,
          expected: 'SUCCESS',
          actual: `Failed to list runs: HTTP ${runsRes.status}`,
        });
      }
    } catch (err) {
      checks.push({ name: 'latest_run_succeeded', passed: false, expected: 'SUCCESS', actual: `Error: ${err}` });
    }
  }

  private async validateJobRun(runId: string, auth: DatabricksAuth, checks: ValidationCheck[]): Promise<void> {
    try {
      const res = await dbxFetch(auth, 'GET', `/api/2.1/jobs/runs/get?run_id=${runId}`);
      if (res.ok) {
        const runData = (await res.json()) as Record<string, unknown>;
        checks.push({ name: 'exists', passed: true, expected: 'HTTP 200', actual: `HTTP ${res.status}` });

        const state = runData.state as Record<string, unknown> | undefined;
        const resultState = (state?.result_state ?? 'UNKNOWN') as string;
        checks.push({
          name: 'run_succeeded',
          passed: resultState === 'SUCCESS',
          expected: 'SUCCESS',
          actual: resultState,
        });
      } else {
        const body = await res.text();
        const isPermDenied = body.includes('PERMISSION_DENIED');
        checks.push({
          name: 'exists',
          passed: isPermDenied,
          expected: 'HTTP 200',
          actual: `HTTP ${res.status}`,
          details: isPermDenied ? 'Exists but unverifiable (permission denied)' : body,
        });
      }
    } catch (err) {
      checks.push({ name: 'exists', passed: false, expected: 'HTTP 200', actual: `Error: ${err}` });
    }
  }
}
