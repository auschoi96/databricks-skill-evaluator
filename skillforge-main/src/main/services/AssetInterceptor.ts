import { randomUUID } from 'node:crypto';
import type { DetectedAsset, AssetType, AssetConfidence } from '../../shared/types';

// ---------------------------------------------------------------------------
// Public interface: the shape of a tool event fed into the interceptor
// ---------------------------------------------------------------------------

export interface ToolEvent {
  toolName: string;
  toolInput: string | null;   // JSON string of tool input
  toolResult: string | null;  // JSON string or raw text of tool result
}

// ---------------------------------------------------------------------------
// Internal helper types
// ---------------------------------------------------------------------------

interface AssetExtraction {
  type: AssetType;
  id: string;
  name?: string;
  parentId?: string;
}

interface CliPattern {
  pattern: RegExp;
  type: AssetType;
  action: string;
}

interface IdPattern {
  pattern: RegExp;
  field: string;
}

interface DdlPattern {
  pattern: RegExp;
  type: AssetType;
}

interface FilePattern {
  pattern: RegExp;
  possibleType: AssetType;
}

// ---------------------------------------------------------------------------
// Layer 1: MCP tool name → extractor mapping
// ---------------------------------------------------------------------------

type AssetExtractor = (
  inp: Record<string, unknown>,
  res: Record<string, unknown>,
) => AssetExtraction | null;

function extractJobAsset(inp: Record<string, unknown>, res: Record<string, unknown>): AssetExtraction | null {
  const action = String(inp.action ?? '').toLowerCase();
  if (action === 'create') {
    return { type: 'job', id: String(res.job_id ?? inp.job_id ?? 'unknown'), name: String(inp.name ?? '') };
  }
  if (action === 'submit' || action === 'run' || action === 'run_now') {
    return { type: 'job_run', id: String(res.run_id ?? inp.run_id ?? 'unknown'), parentId: String(inp.job_id ?? '') };
  }
  return null;
}

function extractJobRunAsset(inp: Record<string, unknown>, res: Record<string, unknown>): AssetExtraction | null {
  const action = String(inp.action ?? '').toLowerCase();
  if (action === 'submit' || action === 'run' || action === 'run_now') {
    return { type: 'job_run', id: String(res.run_id ?? inp.run_id ?? 'unknown'), parentId: String(inp.job_id ?? '') };
  }
  return null;
}

function extractUCAsset(inp: Record<string, unknown>, res: Record<string, unknown>): AssetExtraction | null {
  const action = String(inp.action ?? '').toLowerCase();
  if (action !== 'create') return null;

  const objectType = String(inp.object_type ?? inp.type ?? '').toLowerCase();
  const fullName = String(inp.full_name ?? res.full_name ?? inp.name ?? '');

  const typeMap: Record<string, AssetType> = {
    table: 'table',
    view: 'view',
    schema: 'schema',
    catalog: 'catalog',
    volume: 'volume',
    function: 'function',
    streaming_table: 'streaming_table',
    materialized_view: 'materialized_view',
  };

  const assetType = typeMap[objectType] ?? 'unknown';
  return { type: assetType, id: fullName || 'unknown', name: fullName };
}

function extractServingAsset(inp: Record<string, unknown>, res: Record<string, unknown>): AssetExtraction | null {
  const action = String(inp.action ?? '').toLowerCase();
  if (action === 'create' || action === 'create_or_update') {
    return {
      type: 'serving_endpoint',
      id: String(res.name ?? inp.name ?? 'unknown'),
      name: String(inp.name ?? ''),
    };
  }
  return null;
}

function extractAppAsset(inp: Record<string, unknown>, res: Record<string, unknown>): AssetExtraction | null {
  const action = String(inp.action ?? '').toLowerCase();
  if (action === 'create' || action === 'deploy') {
    return {
      type: 'app',
      id: String(res.name ?? inp.name ?? 'unknown'),
      name: String(inp.name ?? ''),
    };
  }
  return null;
}

const MCP_ASSET_TOOLS: Record<string, AssetExtractor> = {
  // Pipelines
  'mcp__databricks__create_pipeline': (inp, res) => ({
    type: 'pipeline',
    id: String(res.pipeline_id ?? inp.pipeline_id ?? 'unknown'),
    name: String(inp.name ?? ''),
  }),
  'mcp__databricks__create_or_update_pipeline': (inp, res) => ({
    type: 'pipeline',
    id: String(res.pipeline_id ?? inp.pipeline_id ?? 'unknown'),
    name: String(inp.name ?? ''),
  }),
  'mcp__databricks__start_update': (inp, res) => ({
    type: 'pipeline_run',
    id: String(res.update_id ?? 'unknown'),
    parentId: String(inp.pipeline_id ?? ''),
  }),
  'mcp__databricks__find_pipeline_by_name': (inp, res) => ({
    type: 'pipeline',
    id: String(res.pipeline_id ?? 'unknown'),
    name: String(inp.name ?? ''),
  }),

  // Jobs
  'mcp__databricks__manage_jobs': extractJobAsset,
  'mcp__databricks__manage_job_runs': extractJobRunAsset,

  // Dashboards
  'mcp__databricks__create_or_update_dashboard': (inp, res) => ({
    type: 'dashboard',
    id: String(res.dashboard_id ?? inp.dashboard_id ?? 'unknown'),
    name: String(inp.display_name ?? ''),
  }),
  'mcp__databricks__publish_dashboard': (inp) => ({
    type: 'dashboard_published',
    id: String(inp.dashboard_id ?? 'unknown'),
  }),
  'mcp__databricks__get_dashboard': (inp) => ({
    type: 'dashboard',
    id: String(inp.dashboard_id ?? 'unknown'),
  }),

  // Unity Catalog
  'mcp__databricks__manage_uc_objects': extractUCAsset,

  // SQL — delegate to DDL detection
  'mcp__databricks__execute_sql': (inp, _res) => extractFromSQL(String(inp.statement ?? '')),
  'mcp__databricks__execute_sql_multi': (inp, _res) => {
    const statements = inp.statements;
    if (Array.isArray(statements)) {
      for (const stmt of statements) {
        const result = extractFromSQL(String(stmt ?? ''));
        if (result) return result;
      }
    }
    return null;
  },

  // Serving
  'mcp__databricks__manage_serving_endpoints': extractServingAsset,

  // Apps
  'mcp__databricks__manage_apps': extractAppAsset,
};

// ---------------------------------------------------------------------------
// Layer 2: CLI patterns
// ---------------------------------------------------------------------------

const CLI_PATTERNS: CliPattern[] = [
  // databricks CLI commands
  { pattern: /databricks\s+pipelines?\s+create/i,          type: 'pipeline',     action: 'create' },
  { pattern: /databricks\s+pipelines?\s+start-update/i,    type: 'pipeline_run', action: 'run' },
  { pattern: /databricks\s+jobs?\s+create/i,               type: 'job',          action: 'create' },
  { pattern: /databricks\s+jobs?\s+run-now/i,              type: 'job_run',      action: 'run' },
  { pattern: /databricks\s+bundle\s+deploy/i,              type: 'bundle',       action: 'deploy' },
  { pattern: /databricks\s+bundle\s+run/i,                 type: 'bundle_run',   action: 'run' },
  { pattern: /databricks\s+workspace\s+import/i,           type: 'notebook',     action: 'create' },
  { pattern: /databricks\s+workspace\s+export/i,           type: 'notebook',     action: 'read' },
  { pattern: /databricks\s+workspace\s+ls/i,               type: 'notebook',     action: 'read' },
  { pattern: /databricks\s+workspace\s+mkdirs/i,           type: 'unknown',      action: 'create' },

  // Unity Catalog CLI operations
  { pattern: /databricks\s+catalogs?\s+create/i,           type: 'catalog',            action: 'create' },
  { pattern: /databricks\s+schemas?\s+create/i,            type: 'schema',             action: 'create' },
  { pattern: /databricks\s+tables?\s+create/i,             type: 'table',              action: 'create' },
  { pattern: /databricks\s+volumes?\s+create/i,            type: 'volume',             action: 'create' },

  // Serving endpoints
  { pattern: /databricks\s+serving-endpoints?\s+create/i,  type: 'serving_endpoint',   action: 'create' },

  // Apps
  { pattern: /databricks\s+apps?\s+create/i,               type: 'app',                action: 'create' },
  { pattern: /databricks\s+apps?\s+deploy/i,               type: 'app',                action: 'create' },

  // curl to Databricks REST API
  { pattern: /curl\s+.*-X\s*POST.*\/api\/2\.0\/pipelines(?!\/)/i,        type: 'pipeline',  action: 'create' },
  { pattern: /curl\s+.*-X\s*POST.*\/api\/2\.1\/jobs\/create/i,           type: 'job',       action: 'create' },
  { pattern: /curl\s+.*-X\s*POST.*\/api\/2\.0\/lakeview\/dashboards/i,   type: 'dashboard', action: 'create' },

  // Python SDK via python -c or scripts
  { pattern: /w\.pipelines\.create\(/i,      type: 'pipeline',  action: 'create' },
  { pattern: /w\.jobs\.create\(/i,           type: 'job',       action: 'create' },
  { pattern: /w\.dashboards\.create\(/i,     type: 'dashboard', action: 'create' },
];

const ID_EXTRACTORS: IdPattern[] = [
  { pattern: /pipeline_id["'\s:=]+["']?([a-f0-9-]{36})/i,                field: 'pipeline_id' },
  { pattern: /job_id["'\s:=]+(\d+)/i,                                     field: 'job_id' },
  { pattern: /run_id["'\s:=]+(\d+)/i,                                     field: 'run_id' },
  { pattern: /dashboard_id["'\s:=]+["']?([a-f0-9]+)/i,                   field: 'dashboard_id' },
  { pattern: /Pipeline\s+(?:ID|created)[:\s]+([a-f0-9-]{36})/i,          field: 'pipeline_id' },
  { pattern: /Job\s+(?:ID|created)[:\s]+(\d+)/i,                          field: 'job_id' },
  // URL-based extraction (most reliable for non-JSON output)
  { pattern: /(?:https?:\/\/[^\s]+(?:azuredatabricks\.net|cloud\.databricks\.com)[^\s"']+)/i, field: 'url' },
  // Path-based extraction for workspace items
  { pattern: /(?:path|notebook)[:\s]+"?([/\w.-]+)"?/i,                   field: 'path' },
  // Name-based extraction
  { pattern: /(?:name|display_name)[:\s]+"?([^"'\n]+)"?/i,               field: 'name' },
  // Bundle deploy summary patterns
  { pattern: /Deployed\s+(?:to|as)\s+"?([^"'\n]+)"?/i,                   field: 'deploy_target' },
  { pattern: /Resource\s+(?:URL|url)[:\s]+"?(https?:\/\/[^\s"]+)"?/i,    field: 'resource_url' },
];

// ---------------------------------------------------------------------------
// Layer 3: SQL DDL patterns
// ---------------------------------------------------------------------------

const DDL_PATTERNS: DdlPattern[] = [
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?STREAMING\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)/i,         type: 'streaming_table' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?MATERIALIZED\s+VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)/i,       type: 'materialized_view' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMPORARY\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)/i,     type: 'view' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?(?:EXTERNAL\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)/i,     type: 'table' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?SCHEMA\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)/i,                     type: 'schema' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?CATALOG\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)/i,                    type: 'catalog' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?VOLUME\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)/i,                     type: 'volume' },
  { pattern: /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:IF\s+NOT\s+EXISTS\s+)?(`[^`]+`|[^\s(;]+)/i,                   type: 'function' },
];

// ---------------------------------------------------------------------------
// Layer 4: File creation patterns
// ---------------------------------------------------------------------------

// File patterns based on Databricks Asset Bundles conventions
// See: https://github.com/databricks/bundle-examples
// Order matters: more specific patterns checked first
const FILE_PATTERNS: FilePattern[] = [
  // Source code
  { pattern: /\.py$/,                        possibleType: 'notebook' },
  { pattern: /\.sql$/,                       possibleType: 'notebook' },
  { pattern: /\.ipynb$/,                     possibleType: 'notebook' },
  // Bundle root config
  { pattern: /databricks\.yml$/,             possibleType: 'bundle' },
  // DABs resource files (convention: name.type.yml)
  { pattern: /\.pipeline\.ya?ml$/,           possibleType: 'pipeline' },
  { pattern: /\.job\.ya?ml$/,               possibleType: 'job' },
  { pattern: /\.schema\.ya?ml$/,            possibleType: 'schema' },
  { pattern: /\.volume\.ya?ml$/,            possibleType: 'volume' },
  { pattern: /\.database\.ya?ml$/,          possibleType: 'catalog' },
  { pattern: /\.dashboard\.ya?ml$/,         possibleType: 'dashboard' },
  { pattern: /\.alert\.ya?ml$/,             possibleType: 'dashboard' },
  { pattern: /\.app\.ya?ml$/,              possibleType: 'app' },
  // Lakeview dashboard JSON exports
  { pattern: /\.lvdash\.json$/,             possibleType: 'dashboard' },
  { pattern: /\.dbalert\.json$/,            possibleType: 'dashboard' },
  // Bundle resource directories (catch-all for resources/*.yml)
  { pattern: /resources\/.*\.ya?ml$/,       possibleType: 'bundle' },
  // Bundle variable/config files
  { pattern: /\.vars\.ya?ml$/,             possibleType: 'bundle' },
  // App configs
  { pattern: /app\.ya?ml$/,                possibleType: 'app' },
  // Generic catch-alls (lowest priority)
  { pattern: /\.ya?ml$/,                    possibleType: 'unknown' },
  { pattern: /\.json$/,                      possibleType: 'unknown' },
  { pattern: /\.toml$/,                      possibleType: 'unknown' },
];

// ---------------------------------------------------------------------------
// Shared SQL DDL extraction helper
// ---------------------------------------------------------------------------

function extractFromSQL(sql: string): AssetExtraction | null {
  if (!sql) return null;
  for (const { pattern, type } of DDL_PATTERNS) {
    const match = sql.match(pattern);
    if (match) {
      const rawName = (match[1] ?? '').replace(/`/g, '');
      return { type, id: rawName, name: rawName };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// AssetInterceptor — main class
// ---------------------------------------------------------------------------

export class AssetInterceptor {
  private assets: Map<string, DetectedAsset> = new Map(); // assetId → DetectedAsset
  private currentStepId: string;

  constructor(
    private readonly workflowId: string,
    stepId: string,
  ) {
    this.currentStepId = stepId;
  }

  /**
   * Process a tool event and return a detected asset, or null if the event
   * does not correspond to an asset-creating operation.
   */
  processToolEvent(event: ToolEvent): DetectedAsset | null {
    try {
      // Try layers in order of confidence (highest first)
      const asset =
        this.detectMCPAsset(event) ??
        this.detectCLIAsset(event) ??
        this.detectDDLAsset(event) ??
        this.detectFileAsset(event);

      if (!asset) return null;

      // Filter out assets with no meaningful ID
      if (asset.assetId === 'unknown' || asset.assetId === '' || asset.assetId === 'null') return null;

      // Try to extract a Databricks workspace URL from the tool result
      const url = this.buildAssetUrl(asset.assetType, asset.assetId, event.toolResult);
      if (url) asset.assetUrl = url;

      return asset;
    } catch (err) {
      console.error('[AssetInterceptor] Error processing tool event:', err);
      return null;
    }
  }

  /** Get all detected assets. */
  getAssets(): DetectedAsset[] {
    return [...this.assets.values()];
  }

  /** Reset the interceptor for a new workflow step. */
  setStep(stepId: string): void {
    this.currentStepId = stepId;
    // Don't clear assets — accumulate across the workflow
  }

  /** Clear all assets (e.g., when restarting a workflow). */
  reset(): void {
    this.assets.clear();
  }

  // -----------------------------------------------------------------------
  // Layer 1: MCP Tool Calls (High Confidence)
  // -----------------------------------------------------------------------

  private detectMCPAsset(event: ToolEvent): DetectedAsset | null {
    const { toolName } = event;
    if (!toolName.startsWith('mcp__databricks__')) return null;

    const extractor = MCP_ASSET_TOOLS[toolName];
    if (!extractor) return null;

    const inp = this.tryParseJson(event.toolInput);
    const res = this.tryParseJson(event.toolResult);
    if (!inp && !res) return null;

    try {
      const extraction = extractor(inp ?? {}, res ?? {});
      if (!extraction || extraction.id === 'unknown') return null;

      return this.createAsset(extraction.type, extraction.id, {
        assetName: extraction.name,
        createdByTool: toolName,
        detectionLayer: 1,
        confidence: 'high',
      });
    } catch {
      return null;
    }
  }

  // -----------------------------------------------------------------------
  // Layer 2: Bash/CLI Command Parsing (Medium Confidence)
  // -----------------------------------------------------------------------

  private detectCLIAsset(event: ToolEvent): DetectedAsset | null {
    const { toolName } = event;
    if (toolName !== 'Bash' && toolName !== 'execute_command' && toolName !== 'shell') return null;

    const inp = this.tryParseJson(event.toolInput);
    const command = String(inp?.command ?? inp?.cmd ?? event.toolInput ?? '');
    if (!command) return null;

    // Match CLI patterns against the command string
    let matchedType: AssetType | null = null;
    for (const { pattern, type } of CLI_PATTERNS) {
      if (pattern.test(command)) {
        matchedType = type;
        break;
      }
    }

    if (!matchedType) return null;

    const resultText = event.toolResult ?? '';
    let extractedId = 'unknown';
    let extractedName: string | undefined;
    let extractedUrl: string | undefined;

    // --- JSON output parsing (databricks CLI with --output json) ---
    // Try parsing tool result as JSON first — most reliable for structured CLI output
    const jsonResult = this.tryParseJson(resultText);
    if (jsonResult) {
      // Extract IDs from common Databricks CLI JSON output fields
      const id = jsonResult.pipeline_id ?? jsonResult.job_id ?? jsonResult.run_id ??
                 jsonResult.dashboard_id ?? jsonResult.id ?? jsonResult.notebook_id;
      if (id) extractedId = String(id);

      // Extract name
      const name = jsonResult.name ?? jsonResult.display_name ?? jsonResult.path;
      if (name) extractedName = String(name);

      // Extract URL if present
      const url = jsonResult.url ?? jsonResult.run_page_url ?? jsonResult.dashboard_url;
      if (url) extractedUrl = String(url);
    }

    // --- Regex ID extraction from non-JSON output ---
    if (extractedId === 'unknown') {
      for (const { pattern } of ID_EXTRACTORS) {
        const match = resultText.match(pattern);
        if (match?.[1]) {
          extractedId = match[1];
          break;
        }
        // Also try matching against the command itself (inline IDs)
        const cmdMatch = command.match(pattern);
        if (cmdMatch?.[1]) {
          extractedId = cmdMatch[1];
          break;
        }
      }
    }

    // --- Special handling for `databricks bundle deploy` ---
    // Bundle deploy prints a summary with multiple resource URLs
    if (/databricks\s+bundle\s+deploy/i.test(command) && resultText) {
      const dbUrls = resultText.match(
        /https?:\/\/[^\s"']+(?:azuredatabricks\.net|cloud\.databricks\.com)[^\s"')]+/gi,
      );
      if (dbUrls && dbUrls.length > 0) {
        // Create an asset for each Databricks URL found in deploy output
        let firstAsset: DetectedAsset | null = null;
        for (const url of dbUrls) {
          const urlType = this.inferTypeFromUrl(url);
          const asset = this.createAsset(urlType, url, {
            createdByTool: toolName,
            detectionLayer: 2,
            confidence: 'medium',
          });
          asset.assetUrl = url;
          if (!firstAsset) firstAsset = asset;
        }
        if (firstAsset) return firstAsset;
      }
    }

    const asset = this.createAsset(matchedType, extractedId, {
      assetName: extractedName,
      createdByTool: toolName,
      detectionLayer: 2,
      confidence: 'medium',
    });

    // Pass extracted URL through to the asset
    if (extractedUrl) {
      asset.assetUrl = extractedUrl;
    }

    return asset;
  }

  // -----------------------------------------------------------------------
  // Layer 3: SQL DDL Detection (Medium Confidence)
  // -----------------------------------------------------------------------

  private detectDDLAsset(event: ToolEvent): DetectedAsset | null {
    // Check any tool that might contain SQL
    const sqlSources = this.extractSQLStrings(event);
    for (const sql of sqlSources) {
      const extraction = extractFromSQL(sql);
      if (extraction) {
        return this.createAsset(extraction.type, extraction.id, {
          assetName: extraction.name,
          createdByTool: event.toolName,
          detectionLayer: 3,
          confidence: 'medium',
        });
      }
    }
    return null;
  }

  /**
   * Extract SQL strings from various tool event shapes.
   * SQL can appear in MCP execute_sql, Bash commands with SQL, etc.
   */
  private extractSQLStrings(event: ToolEvent): string[] {
    const results: string[] = [];
    const { toolName } = event;

    // Skip tools already handled by Layer 1 MCP detection
    if (toolName.startsWith('mcp__databricks__execute_sql')) return results;

    const inp = this.tryParseJson(event.toolInput);

    // Bash commands containing SQL (e.g., databricks sql execute, spark-sql, etc.)
    if (toolName === 'Bash' || toolName === 'execute_command' || toolName === 'shell') {
      const cmd = String(inp?.command ?? inp?.cmd ?? event.toolInput ?? '');
      // Look for SQL in the command string (often inline or heredoc)
      if (/\b(?:CREATE|ALTER|DROP)\b/i.test(cmd)) {
        results.push(cmd);
      }
    }

    // Generic: check if toolInput has a statement/query/sql field
    if (inp) {
      for (const key of ['statement', 'query', 'sql', 'statements']) {
        const val = inp[key];
        if (typeof val === 'string') {
          results.push(val);
        } else if (Array.isArray(val)) {
          for (const s of val) {
            if (typeof s === 'string') results.push(s);
          }
        }
      }
    }

    return results;
  }

  // -----------------------------------------------------------------------
  // Layer 4: File Creation (Low Confidence)
  // -----------------------------------------------------------------------

  private detectFileAsset(event: ToolEvent): DetectedAsset | null {
    const { toolName } = event;
    if (toolName !== 'Write' && toolName !== 'Edit' && toolName !== 'create_file' && toolName !== 'write_file') {
      return null;
    }

    const inp = this.tryParseJson(event.toolInput);
    const filePath = String(inp?.file_path ?? inp?.path ?? inp?.filename ?? '');
    if (!filePath) return null;

    for (const { pattern, possibleType } of FILE_PATTERNS) {
      if (pattern.test(filePath)) {
        return this.createAsset(possibleType, filePath, {
          assetName: filePath.split('/').pop() ?? filePath,
          createdByTool: toolName,
          detectionLayer: 4,
          confidence: 'low',
        });
      }
    }

    return null;
  }

  // -----------------------------------------------------------------------
  // Helpers
  // -----------------------------------------------------------------------

  /**
   * Create a DetectedAsset and register it. If an asset with the same
   * Databricks resource ID already exists, update it rather than duplicating.
   */
  private createAsset(
    type: AssetType,
    assetId: string,
    opts: {
      assetName?: string;
      createdByTool: string;
      detectionLayer: 1 | 2 | 3 | 4;
      confidence: AssetConfidence;
    },
  ): DetectedAsset {
    // Deduplicate: use assetType:assetId as the dedup key
    const dedupKey = `${type}:${assetId}`;
    const existing = this.assets.get(dedupKey);

    if (existing) {
      // Update if the new detection has higher confidence
      if (opts.detectionLayer < existing.detectionLayer) {
        existing.detectionLayer = opts.detectionLayer;
        existing.confidence = opts.confidence;
        existing.createdByTool = opts.createdByTool;
      }
      if (opts.assetName && !existing.assetName) {
        existing.assetName = opts.assetName;
      }
      return existing;
    }

    const asset: DetectedAsset = {
      id: randomUUID(),
      workflowId: this.workflowId,
      stepId: this.currentStepId,
      assetType: type,
      assetId,
      assetName: opts.assetName ?? null,
      assetUrl: null,
      createdByTool: opts.createdByTool,
      detectionLayer: opts.detectionLayer,
      confidence: opts.confidence,
      createdAt: Date.now(),
      runStatus: 'unknown',
      validatedAt: null,
      validationPassed: null,
      validationDetailsJson: null,
    };

    this.assets.set(dedupKey, asset);
    return asset;
  }

  /**
   * Infer asset type from a Databricks workspace URL path.
   */
  private inferTypeFromUrl(url: string): AssetType {
    if (/\/pipelines?\//i.test(url))      return 'pipeline';
    if (/\/jobs?\//i.test(url))            return 'job';
    if (/\/sql\/dashboards?\//i.test(url)) return 'dashboard';
    if (/\/notebook/i.test(url))           return 'notebook';
    if (/\/serving-endpoints?\//i.test(url)) return 'serving_endpoint';
    if (/\/apps?\//i.test(url))            return 'app';
    return 'unknown';
  }

  /**
   * Try to extract a Databricks workspace URL from the tool result text.
   * Falls back to null if no URL is found (validation can fill it in later).
   */
  private buildAssetUrl(_type: AssetType, _assetId: string, toolResult: string | null): string | null {
    if (!toolResult) return null;

    // Look for Databricks workspace URLs in the result
    const urlMatch = toolResult.match(
      /https:\/\/[^\s"']+(?:azuredatabricks\.net|cloud\.databricks\.com|gcp\.databricks\.com)[^\s"')}\]]+/,
    );
    if (urlMatch) return urlMatch[0];

    return null;
  }

  /** Safely parse a JSON string, returning null on failure. */
  private tryParseJson(str: string | null): Record<string, unknown> | null {
    if (!str) return null;
    try {
      const parsed = JSON.parse(str);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
      return null;
    } catch {
      return null;
    }
  }
}
