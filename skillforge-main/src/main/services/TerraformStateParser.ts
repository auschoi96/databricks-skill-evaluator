import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AssetType } from '../../shared/types';

interface TfResource {
  type: string;
  name: string;
  instances: Array<{
    attributes: Record<string, unknown>;
  }>;
}

interface TfState {
  resources: TfResource[];
}

/** Maps Terraform resource types to our asset types */
const TF_TYPE_MAP: Record<string, AssetType> = {
  'databricks_pipeline': 'pipeline',
  'databricks_job': 'job',
  'databricks_sql_dashboard': 'dashboard',
  'databricks_notebook': 'notebook',
  'databricks_schema': 'schema',
  'databricks_catalog': 'catalog',
  'databricks_volume': 'volume',
  'databricks_model_serving': 'serving_endpoint',
  'databricks_app': 'app',
};

/** URL path templates for each resource type */
const URL_TEMPLATES: Record<string, (host: string, id: string) => string> = {
  'pipeline': (host, id) => `${host}/#joblist/pipelines/${id}`,
  'job': (host, id) => `${host}/#job/${id}`,
  'dashboard': (host, id) => `${host}/sql/dashboards/${id}`,
  'notebook': (host, id) => `${host}/#notebook/${id}`,
};

export interface TfParsedAsset {
  workflowId: string;
  stepId: string;
  assetType: AssetType;
  assetId: string;
  assetName: string | null;
  assetUrl: string | null;
  createdByTool: string;
  detectionLayer: 1;
  confidence: 'high';
}

export function parseTerraformState(
  runDir: string,
  workflowId: string,
  stepId: string,
  workspaceHost?: string | null,
): TfParsedAsset[] {
  const assets: TfParsedAsset[] = [];

  const statePaths = findTfStateFiles(runDir);

  for (const statePath of statePaths) {
    try {
      const content = fs.readFileSync(statePath, 'utf-8');
      const state: TfState = JSON.parse(content);

      if (!state.resources) continue;

      for (const resource of state.resources) {
        const assetType = TF_TYPE_MAP[resource.type];
        if (!assetType) continue;

        for (const instance of resource.instances) {
          const attrs = instance.attributes;
          const id = String(attrs.id ?? attrs.pipeline_id ?? attrs.job_id ?? '');
          if (!id) continue;

          const name = String(attrs.name ?? resource.name ?? id);

          // Construct workspace URL if we have the host
          let assetUrl: string | null = null;
          const host = workspaceHost || extractHostFromState(state);
          if (host) {
            const urlBuilder = URL_TEMPLATES[assetType];
            if (urlBuilder) assetUrl = urlBuilder(host.replace(/\/$/, ''), id);
          }

          assets.push({
            workflowId,
            stepId,
            assetType,
            assetId: id,
            assetName: name,
            createdByTool: 'terraform_state',
            detectionLayer: 1, // high confidence — terraform state is authoritative
            confidence: 'high',
            assetUrl,
          });
        }
      }
    } catch (err) {
      console.warn(`[TerraformStateParser] Failed to parse ${statePath}:`, err);
    }
  }

  return assets;
}

function findTfStateFiles(baseDir: string): string[] {
  const results: string[] = [];

  // Recursively search for .databricks/bundle/*/state/terraform.tfstate
  // Claude may create projects in subdirectories (e.g., runDir/retail_pipeline/.databricks/...)
  function searchDir(dir: string, depth: number): void {
    if (depth > 4) return; // don't go too deep
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('.') && entry.name !== '.databricks') continue;

        const fullPath = path.join(dir, entry.name);

        if (entry.name === '.databricks') {
          // Found a .databricks dir — look for bundle/*/state/terraform.tfstate
          const bundleDir = path.join(fullPath, 'bundle');
          if (fs.existsSync(bundleDir)) {
            try {
              const targets = fs.readdirSync(bundleDir);
              for (const target of targets) {
                const statePath = path.join(bundleDir, target, 'state', 'terraform.tfstate');
                if (fs.existsSync(statePath)) {
                  results.push(statePath);
                }
                // Also check terraform/ subdir (some CLI versions use this)
                const altPath = path.join(bundleDir, target, 'terraform', 'terraform.tfstate');
                if (fs.existsSync(altPath)) {
                  results.push(altPath);
                }
              }
            } catch { /* ignore */ }
          }
        } else {
          // Recurse into subdirectories
          searchDir(fullPath, depth + 1);
        }
      }
    } catch { /* ignore permission errors */ }
  }

  searchDir(baseDir, 0);
  return results;
}

function extractHostFromState(state: TfState): string | null {
  for (const resource of state.resources ?? []) {
    for (const instance of resource.instances ?? []) {
      const host = instance.attributes?.host as string;
      if (host && host.includes('databricks')) return host;
    }
  }
  return null;
}
