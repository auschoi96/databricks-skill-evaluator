import type { DetectedAsset } from '../../../shared/types';
import type { DatabricksAuth } from './DatabricksAuthResolver';
import type { AssetValidator, ValidationResult, ValidationCheck } from './index';
import { dbxFetch } from './index';

/**
 * Validates workspace files and notebooks via Databricks REST API.
 *
 * Checks:
 * - exists: GET /api/2.0/workspace/get-status?path={path} → 200
 * - correct_type: object_type matches expected (NOTEBOOK, FILE, DIRECTORY)
 * - not_empty: export the file and check content length > 0
 */
export class WorkspaceValidator implements AssetValidator {
  supportedTypes = ['notebook'];

  async validate(asset: DetectedAsset, auth: DatabricksAuth): Promise<ValidationResult> {
    const start = Date.now();
    const checks: ValidationCheck[] = [];
    const wsPath = asset.assetId;

    // Skip local filesystem paths — only validate actual Databricks workspace paths
    // Workspace paths: /Workspace/..., /Repos/..., /Users/user@email.com/...
    // Local paths: /Users/john/Documents/..., relative like bronze_orders.py, anything with .skillforge-runs
    const isWorkspacePath = (wsPath.startsWith('/Workspace/') || wsPath.startsWith('/Repos/'))
      || (wsPath.startsWith('/Users/') && wsPath.includes('@'));  // /Users/user@domain.com/...

    if (!isWorkspacePath) {
      return {
        passed: true,
        score: 10,
        checks: [{ name: 'local_file', passed: true, expected: 'Local file', actual: `Skipped: ${wsPath}` }],
        durationMs: Date.now() - start,
      };
    }

    // Check 1: exists
    let statusData: Record<string, unknown> | null = null;
    try {
      const res = await dbxFetch(auth, 'GET', `/api/2.0/workspace/get-status?path=${encodeURIComponent(wsPath)}`);
      if (res.ok) {
        statusData = (await res.json()) as Record<string, unknown>;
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

    if (!statusData) {
      const passed = checks.every((c) => c.passed);
      const passedCount = checks.filter((c) => c.passed).length;
      const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;
      return { passed, score, checks, durationMs: Date.now() - start };
    }

    // Check 2: correct_type
    const objectType = (statusData.object_type ?? 'UNKNOWN') as string;
    // Determine expected type from the asset type
    const expectedType = this.getExpectedType(asset.assetType);
    checks.push({
      name: 'correct_type',
      passed: expectedType === null || objectType === expectedType,
      expected: expectedType ?? 'Any workspace object',
      actual: objectType,
    });

    // Check 3: not_empty — export the file and check content length
    try {
      const exportRes = await dbxFetch(
        auth,
        'GET',
        `/api/2.0/workspace/export?path=${encodeURIComponent(wsPath)}&format=SOURCE`,
      );
      if (exportRes.ok) {
        const exportBody = (await exportRes.json()) as Record<string, unknown>;
        const content = exportBody.content as string | undefined;
        // content is base64-encoded
        const decodedLength = content ? Buffer.from(content, 'base64').length : 0;
        checks.push({
          name: 'not_empty',
          passed: decodedLength > 0,
          expected: 'Content length > 0',
          actual: `${decodedLength} byte(s)`,
        });
      } else {
        checks.push({
          name: 'not_empty',
          passed: false,
          expected: 'Content length > 0',
          actual: `Export failed: HTTP ${exportRes.status}`,
        });
      }
    } catch (err) {
      checks.push({ name: 'not_empty', passed: false, expected: 'Content length > 0', actual: `Error: ${err}` });
    }

    const passed = checks.every((c) => c.passed);
    const passedCount = checks.filter((c) => c.passed).length;
    const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;

    return { passed, score, checks, durationMs: Date.now() - start };
  }

  private getExpectedType(assetType: string): string | null {
    switch (assetType) {
      case 'notebook':
        return 'NOTEBOOK';
      default:
        return null;
    }
  }
}
