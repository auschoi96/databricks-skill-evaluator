import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { DetectedAsset } from '../../../shared/types';
import type { DatabricksAuth } from './DatabricksAuthResolver';
import type { AssetValidator, ValidationResult, ValidationCheck } from './index';

/**
 * Validates Databricks Asset Bundles via CLI.
 *
 * Checks:
 * - config_valid: `databricks bundle validate --output json` → exit code 0
 * - deployed: .databricks/bundle/{target}/state/terraform.tfstate exists
 */
export class BundleValidator implements AssetValidator {
  supportedTypes = ['bundle', 'bundle_run'];

  async validate(asset: DetectedAsset, auth: DatabricksAuth): Promise<ValidationResult> {
    const start = Date.now();
    const checks: ValidationCheck[] = [];

    // The assetId may be:
    //   - Full path: /path/to/project/databricks.yml → use parent dir
    //   - Full dir:  /path/to/project/ → use as-is
    //   - Relative:  databricks.yml → skip (can't validate without absolute path)
    let bundlePath = asset.assetId;

    // Strip filename to get directory
    if (/\.(yml|yaml|json)$/i.test(bundlePath)) {
      bundlePath = path.dirname(bundlePath);
    }
    // path.dirname of just "databricks.yml" returns "." — not useful
    if (!bundlePath || bundlePath === '.' || !path.isAbsolute(bundlePath)) {
      return {
        passed: true,
        score: 5,
        checks: [{ name: 'skip', passed: true, expected: 'Absolute path', actual: `Relative path "${asset.assetId}" — skipped` }],
        durationMs: Date.now() - start,
      };
    }

    console.log(`[BundleValidator] Validating bundle at: ${bundlePath}`);
    const target = 'dev';

    // Check 1: config_valid — run `databricks bundle validate`
    try {
      const result = spawnSync('databricks', ['bundle', 'validate', '--output', 'json'], {
        cwd: bundlePath,
        timeout: 15_000,
        encoding: 'utf-8',
        env: {
          ...process.env,
          DATABRICKS_HOST: auth.host,
          DATABRICKS_TOKEN: auth.token,
        },
      });

      if (result.status === 0) {
        checks.push({
          name: 'config_valid',
          passed: true,
          expected: 'Exit code 0',
          actual: `Exit code ${result.status}`,
        });
      } else {
        let errorDetail = result.stderr || result.stdout || 'Unknown error';
        // Truncate long output
        if (errorDetail.length > 500) errorDetail = errorDetail.slice(0, 500) + '...';
        checks.push({
          name: 'config_valid',
          passed: false,
          expected: 'Exit code 0',
          actual: `Exit code ${result.status}`,
          details: errorDetail,
        });
      }
    } catch (err) {
      checks.push({
        name: 'config_valid',
        passed: false,
        expected: 'Exit code 0',
        actual: `Error: ${err}`,
      });
    }

    // Check 2: deployed — check for terraform.tfstate
    const tfstatePath = path.join(bundlePath, '.databricks', 'bundle', target, 'state', 'terraform.tfstate');
    try {
      const exists = fs.existsSync(tfstatePath);
      checks.push({
        name: 'deployed',
        passed: exists,
        expected: `${tfstatePath} exists`,
        actual: exists ? 'File found' : 'File not found',
      });
    } catch (err) {
      checks.push({
        name: 'deployed',
        passed: false,
        expected: `${tfstatePath} exists`,
        actual: `Error: ${err}`,
      });
    }

    const passed = checks.every((c) => c.passed);
    const passedCount = checks.filter((c) => c.passed).length;
    const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;

    return { passed, score, checks, durationMs: Date.now() - start };
  }
}
