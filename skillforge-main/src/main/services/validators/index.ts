import type { DetectedAsset, ValidatorConfig } from '../../../shared/types';
import type { DatabricksAuth } from './DatabricksAuthResolver';

// ---------------------------------------------------------------------------
// Interfaces
// ---------------------------------------------------------------------------

export interface ValidationResult {
  passed: boolean;
  score: number; // 0-10
  checks: ValidationCheck[];
  durationMs: number;
}

export interface ValidationCheck {
  name: string;
  passed: boolean;
  expected: string;
  actual: string;
  details?: unknown;
}

export interface AssetValidator {
  /** Asset types this validator handles */
  supportedTypes: string[];
  /** Validate a single detected asset */
  validate(asset: DetectedAsset, auth: DatabricksAuth): Promise<ValidationResult>;
}

// ---------------------------------------------------------------------------
// HTTP Helper
// ---------------------------------------------------------------------------

const API_TIMEOUT_MS = 15_000;

/**
 * Shared fetch helper for Databricks REST API calls.
 * Adds auth headers, strips trailing slash from host, and enforces a 15s timeout.
 */
export async function dbxFetch(
  auth: DatabricksAuth,
  method: string,
  apiPath: string,
  body?: unknown,
): Promise<Response> {
  const url = `${auth.host.replace(/\/$/, '')}${apiPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    return await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${auth.token}`,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Validator Registry
// ---------------------------------------------------------------------------

export class ValidatorRegistry {
  private validators: AssetValidator[] = [];
  private auth: DatabricksAuth | null = null;

  registerValidator(validator: AssetValidator): void {
    this.validators.push(validator);
  }

  setAuth(auth: DatabricksAuth): void {
    this.auth = auth;
  }

  getAuth(): DatabricksAuth | null {
    return this.auth;
  }

  /** Validate a single asset by finding the right validator. */
  async validateAsset(asset: DetectedAsset): Promise<ValidationResult> {
    // Skip local file assets (Layer 4) — they don't need REST API validation
    if (asset.detectionLayer === 4) {
      return {
        passed: true,
        score: 10,
        checks: [{ name: 'local_file', passed: true, expected: 'File exists', actual: `Local file: ${asset.assetName || asset.assetId}` }],
        durationMs: 0,
      };
    }

    // Skip URL-detected assets that are just URLs without real IDs
    if (asset.createdByTool === 'url_detected' && asset.assetId.startsWith('http')) {
      // Use the URL as a reference but validate via the appropriate validator using the extracted ID
    }

    if (!this.auth) {
      return {
        passed: false,
        score: 0,
        checks: [{ name: 'auth', passed: false, expected: 'Auth configured', actual: 'No Databricks auth available' }],
        durationMs: 0,
      };
    }

    const validator = this.validators.find((v) => v.supportedTypes.includes(asset.assetType));
    if (!validator) {
      // For unknown types, just mark as passed — we can't validate them
      if (asset.assetType === 'unknown') {
        return { passed: true, score: 5, checks: [], durationMs: 0 };
      }
      return {
        passed: false,
        score: 0,
        checks: [{ name: 'validator', passed: false, expected: `Validator for ${asset.assetType}`, actual: 'No matching validator found' }],
        durationMs: 0,
      };
    }

    try {
      return await validator.validate(asset, this.auth);
    } catch (err) {
      return {
        passed: false,
        score: 0,
        checks: [{ name: 'execution', passed: false, expected: 'Validation succeeded', actual: `Error: ${err}` }],
        durationMs: 0,
      };
    }
  }

  /** Run a specific validator config against matching assets. */
  async runValidator(config: ValidatorConfig, assets: DetectedAsset[]): Promise<ValidationResult> {
    const start = Date.now();
    const allChecks: ValidationCheck[] = [];
    let allPassed = true;

    // Match by validator type name convention:
    // 'pipeline_ran' → matches 'pipeline'/'pipeline_run'
    // 'table_populated' → matches 'table'/'view'/etc.
    // 'dashboard_valid' → matches 'dashboard'/'dashboard_published'
    const matchingAssets = assets.filter((a) => {
      const typePrefix = config.type.split('_')[0];
      return a.assetType.startsWith(typePrefix);
    });

    if (matchingAssets.length === 0) {
      return {
        passed: true,
        score: 10,
        checks: [{ name: 'match', passed: true, expected: 'Matching assets', actual: 'No assets matched this validator config' }],
        durationMs: Date.now() - start,
      };
    }

    for (const asset of matchingAssets) {
      const result = await this.validateAsset(asset);
      allChecks.push(
        ...result.checks.map((c) => ({
          ...c,
          name: `[${asset.assetName ?? asset.assetId}] ${c.name}`,
        })),
      );
      if (!result.passed) allPassed = false;
    }

    const passedCount = allChecks.filter((c) => c.passed).length;
    const score = allChecks.length > 0 ? Math.round((passedCount / allChecks.length) * 10) : 0;

    return { passed: allPassed, score, checks: allChecks, durationMs: Date.now() - start };
  }
}

// ---------------------------------------------------------------------------
// Re-exports
// ---------------------------------------------------------------------------

export { DatabricksAuthResolver } from './DatabricksAuthResolver';
export type { DatabricksAuth } from './DatabricksAuthResolver';
export { PipelineValidator } from './PipelineValidator';
export { JobValidator } from './JobValidator';
export { DashboardValidator } from './DashboardValidator';
export { TableValidator } from './TableValidator';
export { WorkspaceValidator } from './WorkspaceValidator';
export { BundleValidator } from './BundleValidator';
