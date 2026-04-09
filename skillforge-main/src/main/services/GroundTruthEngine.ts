import * as fs from 'node:fs';
import type { WorkflowDatabase } from './WorkflowDatabase';
import type {
  GroundTruth,
  GroundTruthFile,
  GroundTruthAsset,
  GroundTruthResult,
  GroundTruthCreateInput,
} from '../../shared/types';

export class GroundTruthEngine {
  constructor(private readonly db: WorkflowDatabase) {}

  /** Create a ground truth manually from user-specified expectations */
  createManual(input: GroundTruthCreateInput): GroundTruth {
    return this.db.createGroundTruth({
      workflowDefinitionId: input.workflowDefinitionId,
      name: input.name,
      description: input.description ?? '',
      expectedFiles: input.expectedFiles,
      expectedAssets: input.expectedAssets,
      expectedOutputPatterns: input.expectedOutputPatterns,
      createdFromRunId: null,
    });
  }

  /** Record a ground truth from a completed workflow run */
  recordFromRun(workflowId: string, name: string, description?: string): GroundTruth {
    const workflow = this.db.getWorkflow(workflowId);
    if (!workflow) throw new Error('Workflow not found');

    const steps = this.db.getStepsForWorkflow(workflowId);
    const assets = this.db.getAssetsForWorkflow(workflowId);

    // Extract files from tool events (Write/Edit calls)
    const expectedFiles: GroundTruthFile[] = [];
    const seenPaths = new Set<string>();

    for (const step of steps) {
      if (!step.toolEventsJson) continue;
      let events: Array<{ toolName: string; toolInput: string }>;
      try {
        events = JSON.parse(step.toolEventsJson);
      } catch {
        continue;
      }
      for (const evt of events) {
        if (evt.toolName === 'Write' || evt.toolName === 'Edit') {
          try {
            const input = JSON.parse(evt.toolInput);
            if (input.file_path && workflow.runDir) {
              const relPath = input.file_path.startsWith(workflow.runDir + '/')
                ? input.file_path.slice(workflow.runDir.length + 1)
                : input.file_path;
              if (!seenPaths.has(relPath)) {
                seenPaths.add(relPath);
                expectedFiles.push({ path: relPath, mustExist: true });
              }
            }
          } catch { /* skip malformed input */ }
        }
      }
    }

    // Extract assets (skip unknowns)
    const expectedAssets: GroundTruthAsset[] = assets
      .filter(a => a.assetType !== 'unknown')
      .map(a => ({
        assetType: a.assetType,
        namePattern: a.assetName || a.assetId,
        mustExist: true,
        expectedStatus: a.runStatus !== 'unknown' ? a.runStatus : undefined,
      }));

    // Extract output patterns: empty by default (user can add manually)
    const outputPatterns: string[] = [];

    // Derive definition ID from the workflow's stored definition
    let definitionId = workflowId;
    if (workflow.definitionJson) {
      try {
        const def = JSON.parse(workflow.definitionJson);
        if (def.id) definitionId = def.id;
      } catch { /* use workflowId */ }
    }

    return this.db.createGroundTruth({
      workflowDefinitionId: definitionId,
      name,
      description: description ?? `Recorded from workflow run ${workflow.runId ?? workflowId}`,
      expectedFiles,
      expectedAssets,
      expectedOutputPatterns: outputPatterns,
      createdFromRunId: workflow.runId ?? workflowId,
    });
  }

  /** Validate a workflow run against a ground truth */
  validateRun(groundTruthId: string, workflowId: string): GroundTruthResult {
    const gt = this.db.getGroundTruth(groundTruthId);
    if (!gt) throw new Error('Ground truth not found');

    const workflow = this.db.getWorkflow(workflowId);
    if (!workflow) throw new Error('Workflow not found');

    const assets = this.db.getAssetsForWorkflow(workflowId);
    const steps = this.db.getStepsForWorkflow(workflowId);

    // Check files
    const fileChecks = gt.expectedFiles.map(ef => {
      const fullPath = workflow.runDir ? `${workflow.runDir}/${ef.path}` : ef.path;
      const exists = fs.existsSync(fullPath);

      let contentMatch = true;
      if (exists && ef.contentPatterns && ef.contentPatterns.length > 0) {
        try {
          const content = fs.readFileSync(fullPath, 'utf-8');
          contentMatch = ef.contentPatterns.every(p => new RegExp(p, 'i').test(content));
        } catch {
          contentMatch = false;
        }
      }

      const passed = ef.mustExist ? (exists && contentMatch) : true;
      return {
        path: ef.path,
        passed,
        expected: ef.mustExist ? 'File exists' : 'Optional',
        actual: exists
          ? (contentMatch ? 'Found, content matches' : 'Found, content mismatch')
          : 'Not found',
      };
    });

    // Check assets
    const assetChecks = gt.expectedAssets.map(ea => {
      const matching = assets.find(a =>
        a.assetType === ea.assetType &&
        (a.assetName?.includes(ea.namePattern) || a.assetId.includes(ea.namePattern))
      );

      let statusMatch = true;
      if (matching && ea.expectedStatus) {
        statusMatch = matching.runStatus === ea.expectedStatus;
      }

      const passed = ea.mustExist ? (!!matching && statusMatch) : true;
      return {
        type: ea.assetType,
        name: ea.namePattern,
        passed,
        expected: ea.mustExist
          ? `${ea.assetType} "${ea.namePattern}" exists${ea.expectedStatus ? ` (status: ${ea.expectedStatus})` : ''}`
          : 'Optional',
        actual: matching
          ? `Found: ${matching.assetName || matching.assetId} (status: ${matching.runStatus})`
          : 'Not found',
      };
    });

    // Check output patterns
    const allOutput = steps.map(s => s.outputText || '').join('\n');
    const outputChecks = gt.expectedOutputPatterns.map(pattern => {
      let passed = false;
      try {
        const regex = new RegExp(pattern, 'i');
        passed = regex.test(allOutput);
      } catch {
        // Invalid regex — treat as literal substring match
        passed = allOutput.toLowerCase().includes(pattern.toLowerCase());
      }
      return { pattern, passed };
    });

    // Compute score
    const totalChecks = fileChecks.length + assetChecks.length + outputChecks.length;
    const passedChecks = fileChecks.filter(c => c.passed).length
                       + assetChecks.filter(c => c.passed).length
                       + outputChecks.filter(c => c.passed).length;
    const score = totalChecks > 0 ? (passedChecks / totalChecks) * 10 : 10;

    return this.db.createGroundTruthResult({
      groundTruthId,
      workflowId,
      passed: passedChecks === totalChecks,
      score: Math.round(score * 100) / 100,
      fileChecks,
      assetChecks,
      outputChecks,
    });
  }
}
