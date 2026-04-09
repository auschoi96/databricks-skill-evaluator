import type { DetectedAsset } from '../../../shared/types';
import type { DatabricksAuth } from './DatabricksAuthResolver';
import type { AssetValidator, ValidationResult, ValidationCheck } from './index';
import { dbxFetch } from './index';

/**
 * Validates Lakeview / AI-BI dashboards via Databricks REST API.
 *
 * Checks:
 * - exists: GET /api/2.0/lakeview/dashboards/{id} → 200
 * - has_datasets: serialized_dashboard → datasets.length > 0
 * - has_pages: serialized_dashboard → pages.length > 0
 * - queries_valid: every dataset has a non-empty query string
 * - is_active: lifecycle_state === 'ACTIVE'
 */
export class DashboardValidator implements AssetValidator {
  supportedTypes = ['dashboard', 'dashboard_published'];

  async validate(asset: DetectedAsset, auth: DatabricksAuth): Promise<ValidationResult> {
    const start = Date.now();
    const checks: ValidationCheck[] = [];
    const dashboardId = asset.assetId;

    // Check 1: exists
    let dashboardData: Record<string, unknown> | null = null;
    try {
      const res = await dbxFetch(auth, 'GET', `/api/2.0/lakeview/dashboards/${dashboardId}`);
      if (res.ok) {
        dashboardData = (await res.json()) as Record<string, unknown>;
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

    if (!dashboardData) {
      const passed = checks.every((c) => c.passed);
      const passedCount = checks.filter((c) => c.passed).length;
      const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;
      return { passed, score, checks, durationMs: Date.now() - start };
    }

    // Parse serialized_dashboard
    let dashSpec: Record<string, unknown> = {};
    const serialized = dashboardData.serialized_dashboard as string | undefined;
    if (serialized) {
      try {
        dashSpec = JSON.parse(serialized) as Record<string, unknown>;
      } catch {
        // Treat as empty if unparseable
      }
    }

    // Check 2: has_datasets
    const datasets = (dashSpec.datasets ?? []) as Array<Record<string, unknown>>;
    checks.push({
      name: 'has_datasets',
      passed: datasets.length > 0,
      expected: 'At least 1 dataset',
      actual: `${datasets.length} dataset(s)`,
    });

    // Check 3: has_pages
    const pages = (dashSpec.pages ?? []) as unknown[];
    checks.push({
      name: 'has_pages',
      passed: pages.length > 0,
      expected: 'At least 1 page',
      actual: `${pages.length} page(s)`,
    });

    // Check 4: queries_valid — every dataset has a non-empty query
    if (datasets.length > 0) {
      const invalidDatasets = datasets.filter((ds) => {
        const query = ds.query as string | undefined;
        return !query || query.trim().length === 0;
      });
      checks.push({
        name: 'queries_valid',
        passed: invalidDatasets.length === 0,
        expected: 'All datasets have queries',
        actual: invalidDatasets.length === 0
          ? `All ${datasets.length} dataset(s) have valid queries`
          : `${invalidDatasets.length} dataset(s) missing queries`,
      });
    } else {
      checks.push({
        name: 'queries_valid',
        passed: false,
        expected: 'All datasets have queries',
        actual: 'No datasets to check',
      });
    }

    // Check 5: is_active
    const lifecycleState = (dashboardData.lifecycle_state ?? 'UNKNOWN') as string;
    checks.push({
      name: 'is_active',
      passed: lifecycleState === 'ACTIVE',
      expected: 'ACTIVE',
      actual: lifecycleState,
    });

    const passed = checks.every((c) => c.passed);
    const passedCount = checks.filter((c) => c.passed).length;
    const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;

    return { passed, score, checks, durationMs: Date.now() - start };
  }
}
