import type { DetectedAsset } from '../../../shared/types';
import type { DatabricksAuth } from './DatabricksAuthResolver';
import type { AssetValidator, ValidationResult, ValidationCheck } from './index';
import { dbxFetch } from './index';

/**
 * Validates Unity Catalog tables via Databricks REST API.
 *
 * Checks:
 * - exists: GET /api/2.1/unity-catalog/tables/{full_name} → 200
 * - is_delta: data_source_format === 'DELTA'
 * - has_columns: columns.length > 0
 * - has_data: SELECT COUNT(*) via SQL Statements API (optional — requires warehouse)
 */
export class TableValidator implements AssetValidator {
  supportedTypes = ['table', 'view', 'streaming_table', 'materialized_view'];

  private warehouseId: string | null = null;

  /** Optionally set a warehouse ID for SQL execution checks. */
  setWarehouseId(warehouseId: string): void {
    this.warehouseId = warehouseId;
  }

  async validate(asset: DetectedAsset, auth: DatabricksAuth): Promise<ValidationResult> {
    const start = Date.now();
    const checks: ValidationCheck[] = [];
    const fullName = asset.assetId;

    // Check 1: exists
    let tableData: Record<string, unknown> | null = null;
    try {
      const res = await dbxFetch(auth, 'GET', `/api/2.1/unity-catalog/tables/${fullName}`);
      if (res.ok) {
        tableData = (await res.json()) as Record<string, unknown>;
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

    if (!tableData) {
      const passed = checks.every((c) => c.passed);
      const passedCount = checks.filter((c) => c.passed).length;
      const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;
      return { passed, score, checks, durationMs: Date.now() - start };
    }

    // Check 2: is_delta
    const format = (tableData.data_source_format ?? 'UNKNOWN') as string;
    checks.push({
      name: 'is_delta',
      passed: format === 'DELTA',
      expected: 'DELTA',
      actual: format,
    });

    // Check 3: has_columns
    const columns = (tableData.columns ?? []) as unknown[];
    checks.push({
      name: 'has_columns',
      passed: columns.length > 0,
      expected: 'At least 1 column',
      actual: `${columns.length} column(s)`,
    });

    // Check 4: has_data (optional — requires warehouse)
    if (this.warehouseId) {
      try {
        const sqlRes = await dbxFetch(auth, 'POST', '/api/2.0/sql/statements', {
          statement: `SELECT COUNT(*) as cnt FROM ${fullName}`,
          warehouse_id: this.warehouseId,
          wait_timeout: '30s',
        });
        if (sqlRes.ok) {
          const sqlBody = (await sqlRes.json()) as Record<string, unknown>;
          const status = sqlBody.status as Record<string, unknown> | undefined;
          const state = (status?.state ?? 'UNKNOWN') as string;

          if (state === 'SUCCEEDED') {
            const result = sqlBody.result as Record<string, unknown> | undefined;
            const dataArray = (result?.data_array ?? []) as string[][];
            const count = dataArray.length > 0 && dataArray[0].length > 0 ? parseInt(dataArray[0][0], 10) : 0;
            checks.push({
              name: 'has_data',
              passed: count > 0,
              expected: 'Row count > 0',
              actual: `${count} row(s)`,
            });
          } else {
            checks.push({
              name: 'has_data',
              passed: false,
              expected: 'Row count > 0',
              actual: `SQL execution state: ${state}`,
              details: sqlBody.status,
            });
          }
        } else {
          checks.push({
            name: 'has_data',
            passed: false,
            expected: 'Row count > 0',
            actual: `SQL API error: HTTP ${sqlRes.status}`,
          });
        }
      } catch (err) {
        checks.push({ name: 'has_data', passed: false, expected: 'Row count > 0', actual: `Error: ${err}` });
      }
    }
    // If no warehouse configured, skip the row count check silently

    const passed = checks.every((c) => c.passed);
    const passedCount = checks.filter((c) => c.passed).length;
    const score = checks.length > 0 ? Math.round((passedCount / checks.length) * 10) : 0;

    return { passed, score, checks, durationMs: Date.now() - start };
  }
}
