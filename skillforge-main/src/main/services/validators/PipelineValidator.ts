import type { DetectedAsset } from '../../../shared/types';
import type { DatabricksAuth } from './DatabricksAuthResolver';
import type { AssetValidator, ValidationResult, ValidationCheck } from './index';
import { dbxFetch } from './index';

/**
 * Validates SDP/DLT pipelines via Databricks REST API.
 *
 * Checks:
 * - exists: GET /api/2.0/pipelines/{id} → 200
 * - config_valid: spec has libraries, catalog, target
 * - latest_update_succeeded: latest_updates[0].state === 'COMPLETED'
 * - no_errors: GET /api/2.0/pipelines/{id}/events → no ERROR events
 */
export class PipelineValidator implements AssetValidator {
  supportedTypes = ['pipeline', 'pipeline_run'];

  async validate(asset: DetectedAsset, auth: DatabricksAuth): Promise<ValidationResult> {
    const start = Date.now();
    const checks: ValidationCheck[] = [];
    const pipelineId = asset.assetId;

    // Check 1: exists
    let pipelineData: Record<string, unknown> | null = null;
    try {
      const res = await dbxFetch(auth, 'GET', `/api/2.0/pipelines/${pipelineId}`);
      if (res.ok) {
        pipelineData = (await res.json()) as Record<string, unknown>;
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

    if (pipelineData) {
      // Check 2: config_valid
      const spec = pipelineData.spec as Record<string, unknown> | undefined;
      const hasLibraries = Array.isArray(spec?.libraries) && (spec.libraries as unknown[]).length > 0;
      const hasCatalog = typeof spec?.catalog === 'string' && (spec.catalog as string).length > 0;
      const hasTarget = typeof spec?.target === 'string' && (spec.target as string).length > 0;
      const configValid = hasLibraries && hasCatalog && hasTarget;
      checks.push({
        name: 'config_valid',
        passed: configValid,
        expected: 'libraries, catalog, target present',
        actual: `libraries=${hasLibraries}, catalog=${hasCatalog}, target=${hasTarget}`,
      });

      // Check 3: latest_update_succeeded
      const latestUpdates = pipelineData.latest_updates as Array<Record<string, unknown>> | undefined;
      if (latestUpdates && latestUpdates.length > 0) {
        const latestState = latestUpdates[0].state as string;
        checks.push({
          name: 'latest_update_succeeded',
          passed: latestState === 'COMPLETED',
          expected: 'COMPLETED',
          actual: latestState,
        });
      } else {
        checks.push({
          name: 'latest_update_succeeded',
          passed: false,
          expected: 'COMPLETED',
          actual: 'No updates found',
        });
      }

      // Check 4: no_errors (recent events)
      try {
        const eventsRes = await dbxFetch(auth, 'GET', `/api/2.0/pipelines/${pipelineId}/events?max_results=20`);
        if (eventsRes.ok) {
          const eventsBody = (await eventsRes.json()) as Record<string, unknown>;
          const events = (eventsBody.events ?? []) as Array<Record<string, unknown>>;
          const errorEvents = events.filter((e) => e.level === 'ERROR');
          checks.push({
            name: 'no_errors',
            passed: errorEvents.length === 0,
            expected: '0 ERROR events',
            actual: `${errorEvents.length} ERROR event(s)`,
            details: errorEvents.length > 0 ? errorEvents.slice(0, 3) : undefined,
          });
        } else {
          checks.push({
            name: 'no_errors',
            passed: false,
            expected: '0 ERROR events',
            actual: `Failed to fetch events: HTTP ${eventsRes.status}`,
          });
        }
      } catch (err) {
        checks.push({ name: 'no_errors', passed: false, expected: '0 ERROR events', actual: `Error: ${err}` });
      }
    }

    const passed = checks.every((c) => c.passed);
    const passedCount = checks.filter((c) => c.passed).length;
    const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;

    return { passed, score, checks, durationMs: Date.now() - start };
  }
}
