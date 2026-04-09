import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import readline from 'node:readline';
import { BrowserWindow } from 'electron';
import { IPC_CHANNELS, BUILTIN_PERMISSION_PROFILES } from '../../shared/types';
import type {
  WorkflowDefinition,
  WorkflowOptions,
  Workflow,
  WorkflowStep,
  WorkflowStepDef,
  WorkflowStepStatus,
  DetectedAsset,
  AssetType,
  CompositeScore,
  ScoringWeights,
  PromptStepConfig,
  GateStepConfig,
  AggregateStepConfig,
  ValidationStepConfig,
  WorkflowComparison,
  WorkflowComparisonResult,
  QuickEvalOptions,
  WorkflowBatchOptions,
  WorkflowComparisonSummary,
  WorkflowComparisonMetrics,
  WorkflowBatch,
} from '../../shared/types';
import { homedir } from 'node:os';
import type { WorkflowDatabase } from './WorkflowDatabase';
import type { ValidatorRegistry } from './validators';
import type { SkillVersionTracker } from './SkillVersionTracker';
import type { WorkflowJudge } from './WorkflowJudge';
import type { ConfigManager } from './ConfigManager';
import { AssetInterceptor, type ToolEvent } from './AssetInterceptor';
import { parseTerraformState } from './TerraformStateParser';
import { getShellEnv } from './ShellEnv';
import { getTempDir } from './TempDirManager';
import { mergeEvaluatorIntoMcpJson, getEvaluatorSkillMd } from './EvaluatorMCPConfig';

/** Maximum chars of step output stored in the variables map for interpolation. */
const MAX_VARIABLE_OUTPUT_CHARS = 10_000;

/** Default scoring weights when none provided. */
const DEFAULT_WEIGHTS: ScoringWeights = {
  assetCompleteness: 0.25,
  deploymentSuccess: 0.20,
  runtimeCorrectness: 0.30,
  codeQuality: 0.15,
  promptAdherence: 0.00,
  efficiency: 0.10,
};

/**
 * Simple counting semaphore for limiting concurrency.
 * Callers acquire() before starting work and release() when done.
 */
class Semaphore {
  private current = 0;
  private queue: Array<() => void> = [];

  constructor(private readonly max: number) {}

  async acquire(): Promise<void> {
    if (this.current < this.max) {
      this.current++;
      return;
    }
    return new Promise<void>((resolve) => this.queue.push(resolve));
  }

  release(): void {
    this.current--;
    const next = this.queue.shift();
    if (next) {
      this.current++;
      next();
    }
  }
}

/**
 * WorkflowEngine orchestrates multi-step workflow execution.
 *
 * Steps are executed as a DAG with parallel execution controlled by a
 * semaphore (maxConcurrentSteps). Independent steps run concurrently;
 * dependent steps wait until their prerequisites complete.
 *
 * For `claude_prompt` steps, the engine spawns `claude -p --output-format
 * stream-json` processes — the same pattern as SkillEvalEngine.spawnEvalProcess().
 * An AssetInterceptor hooks into the stream event processing to detect
 * created Databricks assets from tool calls.
 */
export class WorkflowEngine {
  /** Active child processes keyed by stepId. */
  private activeProcesses = new Map<string, ChildProcess>();
  /** Track which workflows are currently running. */
  private activeWorkflows = new Set<string>();
  /** Runtime variables map per workflow: workflowId -> { stepDefId -> output }. */
  private workflowVariables = new Map<string, Record<string, string>>();
  /** Asset interceptors per workflow. */
  private assetInterceptors = new Map<string, AssetInterceptor>();
  /** Map workflowId -> comparison side ('a' | 'b') for A/B comparison event tagging. */
  private comparisonSides = new Map<string, 'a' | 'b'>();
  /** Optional WorkflowJudge for auto-judging comparisons. */
  private workflowJudge?: WorkflowJudge;
  /** Optional ConfigManager for reading permission profiles. */
  private configManager?: ConfigManager;
  /** Active batch IDs. */
  private activeBatches = new Set<string>();
  /** Pending comparison completion resolvers: comparisonId -> resolve(). */
  private pendingComparisonCompletions = new Map<string, () => void>();

  private static readonly SUMMARY_MODEL = 'claude-opus-4-6';
  private static readonly SUMMARY_TIMEOUT_MS = 600_000;
  private static readonly SUMMARY_MAX_OUTPUT = 10_000;

  constructor(
    private readonly db: WorkflowDatabase,
    private validatorRegistry?: ValidatorRegistry,
    private readonly versionTracker?: SkillVersionTracker,
  ) {}

  setValidatorRegistry(registry: ValidatorRegistry): void {
    this.validatorRegistry = registry;
  }

  setWorkflowJudge(judge: WorkflowJudge): void {
    this.workflowJudge = judge;
  }

  setConfigManager(cm: ConfigManager): void {
    this.configManager = cm;
  }

  /**
   * Resolve permission flags for a prompt step.
   * Priority: step override > step profile > config default > hardcoded full-access.
   */
  private static PERMISSION_PROMPT_PATTERNS = [
    /allow\s+.+\?\s*[\(\[]?y[\/\|]n[\)\]]?/i,
    /do you want to (allow|permit|approve)/i,
    /approve .+\?/i,
    /grant permission for/i,
  ];

  private static PERMISSION_DENY_PATTERNS = [
    /permission[s]?\s+(denied|rejected|blocked)/i,
    /tool[s]?\s+(is\s+)?not\s+(allowed|available|permitted)/i,
    /not\s+in\s+allowed\s*tools/i,
    /disallowed\s+tool/i,
    /cannot\s+use\s+tool/i,
    /tool\s+use\s+was\s+(denied|rejected|blocked)/i,
    /user\s+rejected\s+tool/i,
    /tool\s+call\s+was\s+not\s+approved/i,
    /denied\s+by\s+policy/i,
  ];

  private checkPermissionDenial(
    text: string,
    workflowId: string,
    stepId: string,
    perms: { profileId: string; profileName: string },
    denials: Array<{ toolName: string; message: string; timestamp: number }>,
    currentToolName: string,
  ): void {
    for (const pattern of WorkflowEngine.PERMISSION_DENY_PATTERNS) {
      if (pattern.test(text)) {
        const toolName = currentToolName || this.extractToolName(text) || 'Unknown';
        // Deduplicate — don't report the same tool twice
        if (denials.some(d => d.toolName === toolName)) return;
        const denial = { toolName, message: text.slice(0, 200), timestamp: Date.now() };
        denials.push(denial);
        this.broadcast(IPC_CHANNELS.WORKFLOW_PERMISSION_DENIED, {
          workflowId,
          stepId,
          toolName,
          profileId: perms.profileId,
          profileName: perms.profileName,
          message: text.slice(0, 200),
          timestamp: Date.now(),
        });
        this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
          workflowId,
          stepId,
          chunk: `\n[Permission Denied] Tool "${toolName}" blocked by "${perms.profileName}" profile\n`,
        });
        return;
      }
    }
  }

  private extractToolName(text: string): string | null {
    // Try to extract tool name from common patterns like "tool X is not allowed" or "cannot use tool X"
    const patterns = [
      /tool\s+["']?(\w+)["']?\s+(is\s+)?not/i,
      /cannot\s+use\s+tool\s+["']?(\w+)["']?/i,
      /["'](\w+)["']\s+.*?(denied|rejected|blocked|not\s+allowed)/i,
      /disallowed.*?["'](\w+)["']/i,
    ];
    for (const p of patterns) {
      const m = text.match(p);
      if (m?.[1]) return m[1];
    }
    return null;
  }

  private resolvePermissions(stepConfig: PromptStepConfig): { flag: string; value: string; profileId: string; profileName: string } {
    if (stepConfig?.allowedToolsOverride?.length) {
      return { flag: '--allowedTools', value: stepConfig.allowedToolsOverride.join(','), profileId: 'custom', profileName: 'Custom' };
    }

    const profileId = stepConfig?.permissionProfileId
      ?? this.configManager?.getConfig()?.defaultPermissionProfileId
      ?? 'full-access';

    const customProfiles = this.configManager?.getConfig()?.permissionProfiles ?? [];
    const allProfiles = [...BUILTIN_PERMISSION_PROFILES, ...customProfiles];
    const profile = allProfiles.find(p => p.id === profileId) ?? BUILTIN_PERMISSION_PROFILES[0];

    const tools = [...profile.allowedTools, ...(profile.mcpPatterns ?? [])];

    if (profile.useDisallowedMode && profile.disallowedTools?.length) {
      return { flag: '--disallowedTools', value: profile.disallowedTools.join(','), profileId: profile.id, profileName: profile.name };
    }
    return { flag: '--allowedTools', value: tools.join(','), profileId: profile.id, profileName: profile.name };
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  /** Start a new workflow from a definition. Returns the workflow record immediately. */
  async startWorkflow(
    definition: WorkflowDefinition,
    options?: WorkflowOptions,
  ): Promise<Workflow> {
    // Generate run ID and create isolated run directory
    const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const projectDir = options?.projectDir || process.env.HOME || getTempDir();
    // Run dirs OUTSIDE the project dir to prevent Claude from discovering
    // parent directory .claude/skills/ (which contains ALL installed skills)
    const homeDir = process.env.HOME || '/tmp';
    const runDir = path.join(homeDir, '.skillforge', 'runs', runId);

    // Create run directory and symlink project config files
    this.setupRunDirectory(runDir, projectDir);

    // Inject skill into the run directory if provided, or isolate skills if excludeSkills is set
    if (options?.skillBody && options?.skillDirName) {
      this.injectSkillIntoRunDir(runDir, projectDir, options.skillDirName, options.skillBody, options.excludeSkills, options.skillFiles);
    } else if (options?.excludeSkills?.length) {
      // Even without injecting a skill, we need to isolate the run dir to exclude competing skills
      this.injectSkillIntoRunDir(runDir, projectDir, '__none__', '', options.excludeSkills);
    }

    // Track skill version if we have body content
    let skillVersionId: string | null = null;
    if (options?.skillId && options?.skillName && options?.skillBody && this.versionTracker) {
      skillVersionId = this.versionTracker.trackSkill(
        options.skillId,
        options.skillName,
        options.skillBody,
        options.skillSource,
      );
    }

    const workflow = this.db.createWorkflow({
      name: definition.name,
      description: definition.description,
      definitionJson: JSON.stringify(definition),
      skillId: options?.skillId ?? null,
      skillName: options?.skillName ?? null,
      skillVersionId,
      status: 'running',
      totalSteps: definition.steps.length,
      variablesJson: JSON.stringify(definition.variables ?? {}),
      maxConcurrentSteps: options?.maxConcurrentSteps ?? 3,
      runId,
      runDir,
      projectDir,
    });

    console.log(`[WorkflowEngine] Run ${runId} — dir: ${runDir}`);

    this.activeWorkflows.add(workflow.id);
    this.workflowVariables.set(workflow.id, { ...(definition.variables ?? {}) });

    // Create step records in the database
    for (const stepDef of definition.steps) {
      this.db.createStep({
        workflowId: workflow.id,
        stepDefId: stepDef.id,
        name: stepDef.name,
        type: stepDef.type,
        dependsOnJson: JSON.stringify(stepDef.dependsOn),
        configJson: JSON.stringify(stepDef.config),
        maxRetries: stepDef.retryCount ?? 0,
      });
    }

    // Create asset interceptor for this workflow
    const interceptor = new AssetInterceptor(workflow.id, '');
    this.assetInterceptors.set(workflow.id, interceptor);

    // Execute in background — don't await so caller gets the workflow immediately
    this.executeWorkflow(workflow, definition, options).catch((err) => {
      console.error(`[WorkflowEngine] Fatal error in workflow ${workflow.id}:`, err);
      this.db.updateWorkflow(workflow.id, { status: 'failed', completedAt: Date.now() });
      this.activeWorkflows.delete(workflow.id);
      this.broadcast(IPC_CHANNELS.WORKFLOW_COMPLETE, {
        workflowId: workflow.id,
        score: null,
      });
    });

    return workflow;
  }

  /** Resume a paused or interrupted workflow from its latest checkpoint. */
  async resumeWorkflow(workflowId: string): Promise<Workflow> {
    const workflow = this.db.getWorkflow(workflowId);
    if (!workflow) throw new Error(`Workflow ${workflowId} not found`);

    const checkpoint = this.db.getLatestCheckpoint(workflowId);
    const definition: WorkflowDefinition = JSON.parse(workflow.definitionJson);

    // Restore variables from checkpoint or workflow record
    let variables: Record<string, string> = {};
    if (checkpoint) {
      try {
        const state = JSON.parse(checkpoint.stateJson);
        variables = state.variables ?? {};
      } catch { /* use empty */ }
    } else {
      try {
        variables = JSON.parse(workflow.variablesJson);
      } catch { /* use empty */ }
    }

    this.workflowVariables.set(workflowId, variables);
    this.activeWorkflows.add(workflowId);

    // Reset any 'running' steps back to 'pending' (their process died)
    const steps = this.db.getStepsForWorkflow(workflowId);
    for (const step of steps) {
      if (step.status === 'running') {
        this.db.updateStep(step.id, { status: 'pending' });
      }
    }

    this.db.updateWorkflow(workflowId, { status: 'running', resumedAt: Date.now() });

    // Re-create asset interceptor
    const interceptor = new AssetInterceptor(workflowId, '');
    this.assetInterceptors.set(workflowId, interceptor);

    const updated = this.db.getWorkflow(workflowId)!;

    // Execute remaining steps in background
    this.executeWorkflow(updated, definition).catch((err) => {
      console.error(`[WorkflowEngine] Fatal error resuming workflow ${workflowId}:`, err);
      this.db.updateWorkflow(workflowId, { status: 'failed', completedAt: Date.now() });
      this.activeWorkflows.delete(workflowId);
      this.broadcast(IPC_CHANNELS.WORKFLOW_COMPLETE, {
        workflowId,
        score: null,
      });
    });

    return updated;
  }

  /** Cancel a running workflow. Kills active processes, marks as cancelled. */
  cancelWorkflow(workflowId: string): void {
    this.activeWorkflows.delete(workflowId);

    // Kill all active processes for this workflow
    for (const [stepId, child] of this.activeProcesses) {
      // Only kill processes belonging to this workflow's steps
      const step = this.db.getStep(stepId);
      if (step && step.workflowId === workflowId) {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* ignore */ }
        this.activeProcesses.delete(stepId);
      }
    }

    // Update step statuses
    const steps = this.db.getStepsForWorkflow(workflowId);
    for (const step of steps) {
      if (step.status === 'running' || step.status === 'pending' || step.status === 'waiting') {
        this.db.updateStep(step.id, { status: 'skipped', completedAt: Date.now() });
      }
    }

    this.db.updateWorkflow(workflowId, { status: 'cancelled', completedAt: Date.now() });
    this.cleanup(workflowId);

    this.broadcast(IPC_CHANNELS.WORKFLOW_COMPLETE, {
      workflowId,
      score: null,
    });
  }

  /** Send text input to a running step's stdin. */
  sendInput(workflowId: string, stepId: string, text: string): { success: boolean; error?: string } {
    const child = this.activeProcesses.get(stepId);
    if (!child) {
      return { success: false, error: 'No active process for this step' };
    }
    if (!child.stdin || child.stdin.destroyed) {
      return { success: false, error: 'Process stdin is not available' };
    }
    try {
      child.stdin.write(text + '\n');
      // Echo input to the step stream so the user sees what they typed
      this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
        workflowId,
        stepId,
        chunk: `\n> ${text}\n`,
      });
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  }

  /** Re-run a single step of a completed/failed workflow. */
  async rerunStep(workflowId: string, stepDefId: string): Promise<void> {
    const workflow = this.db.getWorkflow(workflowId);
    if (!workflow) throw new Error(`Workflow ${workflowId} not found`);

    const definition: WorkflowDefinition = JSON.parse(workflow.definitionJson);
    const stepDef = definition.steps.find((s) => s.id === stepDefId);
    if (!stepDef) throw new Error(`Step ${stepDefId} not found in definition`);

    const steps = this.db.getStepsForWorkflow(workflowId);
    const step = steps.find((s) => s.stepDefId === stepDefId);
    if (!step) throw new Error(`Step record for ${stepDefId} not found`);

    console.log(`[WorkflowEngine] Re-running step "${step.name}" in workflow ${workflowId}`);

    // Reset step status
    this.db.updateStep(step.id, {
      status: 'pending',
      startedAt: null,
      completedAt: null,
      durationMs: null,
      outputText: null,
      outputJson: null,
      errorMessage: null,
      score: null,
      toolEventsJson: null,
    });

    // Mark workflow as running
    this.activeWorkflows.add(workflowId);
    this.db.updateWorkflow(workflowId, { status: 'running' });

    // Restore variables from other completed steps
    const vars: Record<string, string> = {};
    for (const s of steps) {
      if (s.stepDefId !== stepDefId && s.status === 'completed' && s.outputText) {
        vars[s.stepDefId] = s.outputText.slice(0, 10_000);
      }
    }
    this.workflowVariables.set(workflowId, vars);

    // Create asset interceptor
    const interceptor = new AssetInterceptor(workflowId, step.id);
    this.assetInterceptors.set(workflowId, interceptor);

    // Broadcast step start
    this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_START, {
      workflowId, stepId: step.id, stepName: step.name,
    });

    // Execute the step
    const options: WorkflowOptions = { projectDir: workflow.projectDir ?? undefined };
    try {
      await this.executeStep(workflow, step, stepDef, options);

      // Re-read step to check result
      const updated = this.db.getStep(step.id);
      console.log(`[WorkflowEngine] Re-run result for "${step.name}": status=${updated?.status}, score=${updated?.score}, output=${updated?.outputText?.slice(0, 100)}`);
      if (updated?.status === 'completed') {
        // Update variables with new output
        if (updated.outputText) {
          vars[stepDefId] = updated.outputText.slice(0, 10_000);
          this.workflowVariables.set(workflowId, vars);
          this.db.updateWorkflow(workflowId, { variablesJson: JSON.stringify(vars) });
        }
      }
    } catch (err) {
      console.error(`[WorkflowEngine] Re-run failed for step "${step.name}":`, err);
    }

    // Mark workflow as completed again
    this.db.updateWorkflow(workflowId, { status: 'completed' });
    this.activeWorkflows.delete(workflowId);

    this.broadcast(IPC_CHANNELS.WORKFLOW_COMPLETE, { workflowId, score: null });
    this.cleanup(workflowId);
  }

  /** Clean shutdown — kill all active processes across all workflows. */
  shutdown(): void {
    for (const [stepId, child] of this.activeProcesses) {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* ignore */ }
      this.activeProcesses.delete(stepId);
    }
    this.activeWorkflows.clear();
    this.workflowVariables.clear();
    this.assetInterceptors.clear();
    this.comparisonSides.clear();
  }

  /**
   * Start an A/B comparison: run the same workflow with two different skills
   * and compare results once both complete.
   */
  async startComparisonWorkflow(
    definition: WorkflowDefinition,
    skillA: { id: string; name: string; body?: string; dirName?: string; source?: string; files?: Array<{ name: string; content: string }> },
    skillB: { id: string; name: string; body?: string; dirName?: string; source?: string; files?: Array<{ name: string; content: string }> },
    options?: { projectDir?: string },
  ): Promise<WorkflowComparison> {
    // Track versions before launching workflows
    if (skillA.body && this.versionTracker) {
      this.versionTracker.trackSkill(skillA.id, skillA.name, skillA.body, skillA.source);
    }
    if (skillB.body && this.versionTracker) {
      this.versionTracker.trackSkill(skillB.id, skillB.name, skillB.body, skillB.source);
    }

    // Generate short prefixes for resource naming (valid for Databricks identifiers)
    const shortA = `a_${Math.random().toString(36).slice(2, 6)}`;
    const shortB = `b_${Math.random().toString(36).slice(2, 6)}`;

    // Launch workflow A with skill A
    const defA: WorkflowDefinition = {
      ...definition,
      name: `${definition.name} [${skillA.name}]`,
      variables: { ...definition.variables, run_prefix: shortA },
    };
    const workflowA = await this.startWorkflow(defA, {
      skillId: skillA.id,
      skillName: skillA.name,
      skillBody: skillA.body,
      skillFiles: skillA.files,
      skillDirName: skillA.dirName,
      skillSource: skillA.source,
      excludeSkills: skillB.dirName ? [skillB.dirName] : [],
      projectDir: options?.projectDir,
    });

    // Launch workflow B with skill B (or baseline if no skill body)
    const defB: WorkflowDefinition = {
      ...definition,
      name: `${definition.name} [${skillB.name}]`,
      variables: { ...definition.variables, run_prefix: shortB },
    };
    const bOptions: WorkflowOptions = {
      skillId: skillB.id,
      skillName: skillB.name,
      excludeSkills: skillA.dirName ? [skillA.dirName] : [],
      projectDir: options?.projectDir,
    };
    // Only inject skill on B side if it has actual content
    if (skillB.body) {
      bOptions.skillBody = skillB.body;
      bOptions.skillFiles = skillB.files;
      bOptions.skillDirName = skillB.dirName;
      bOptions.skillSource = skillB.source;
    }
    const workflowB = await this.startWorkflow(defB, bOptions);

    // Store side mapping so IPC events can be tagged with their comparison side
    this.comparisonSides.set(workflowA.id, 'a');
    this.comparisonSides.set(workflowB.id, 'b');

    // Create comparison record with both workflow IDs
    const comparison = this.db.createComparison({
      name: `${definition.name}: ${skillA.name} vs ${skillB.name}`,
      definitionJson: JSON.stringify(definition),
      workflowAId: workflowA.id,
      workflowBId: workflowB.id,
      skillAId: skillA.id,
      skillAName: skillA.name,
      skillBId: skillB.id,
      skillBName: skillB.name,
    });

    // Update comparison status to running
    this.db.updateComparison(comparison.id, { status: 'running' });

    // Monitor both workflows in background
    this.monitorComparison(comparison.id, workflowA.id, workflowB.id);

    return { ...comparison, status: 'running' };
  }

  private monitorComparison(comparisonId: string, workflowAId: string, workflowBId: string): void {
    const poll = (): void => {
      const a = this.db.getWorkflow(workflowAId);
      const b = this.db.getWorkflow(workflowBId);

      if (!a || !b) return;

      const terminalStatuses = ['completed', 'failed', 'cancelled'];
      const aTerminal = terminalStatuses.includes(a.status);
      const bTerminal = terminalStatuses.includes(b.status);

      if (aTerminal && bTerminal) {
        // If neither side has a compositeScore (no aggregate step), compute one.
        // Prefers Python evaluator's 5-level pyramid score when an eval_suite step exists;
        // falls back to Skillforge's asset-based heuristic for non-eval workflows.
        const computeQuickScore = (w: Workflow): number => {
          if (w.compositeScore !== null) return w.compositeScore;
          const steps = this.db.getStepsForWorkflow(w.id);

          // Check for eval_suite step with Python evaluator results
          const evalStep = steps.find((s: any) => s.type === 'eval_suite' && s.outputJson);
          if (evalStep?.outputJson) {
            try {
              const evalResult = JSON.parse(evalStep.outputJson);
              if (evalResult.composite_score !== undefined) {
                // Python evaluator scores are 0-1; Skillforge uses 0-10 scale
                const score = Math.round(evalResult.composite_score * 100) / 10;
                this.db.updateWorkflow(w.id, { compositeScore: score });
                return score;
              }
            } catch { /* fall through to heuristic */ }
          }

          // Fallback: Skillforge's asset-based heuristic for non-eval workflows
          const assets = this.db.getAssetsForWorkflow(w.id);
          const completedSteps = steps.filter(s => s.status === 'completed').length;
          const totalSteps = steps.length;
          const validatedAssets = assets.filter(a => a.validationPassed);
          const runtimeScore = totalSteps > 0 ? (completedSteps / totalSteps) * 10 : 0;
          const assetScore = Math.min(assets.length * 2, 10); // 0-10 based on asset count
          const validationScore = assets.length > 0 ? (validatedAssets.length / assets.length) * 10 : 5;
          const score = (runtimeScore * 0.3 + assetScore * 0.3 + validationScore * 0.3 + 5 * 0.1);
          this.db.updateWorkflow(w.id, { compositeScore: Math.round(score * 10) / 10 });
          return Math.round(score * 10) / 10;
        };

        const finalScoreA = computeQuickScore(a);
        const finalScoreB = computeQuickScore(b);

        const result = this.computeComparisonWinner(
          { ...a, compositeScore: finalScoreA } as Workflow,
          { ...b, compositeScore: finalScoreB } as Workflow,
        );
        this.db.updateComparison(comparisonId, {
          status: 'completed',
          completedAt: Date.now(),
          winner: result.winner,
          scoreA: finalScoreA,
          scoreB: finalScoreB,
          comparisonJson: JSON.stringify(result),
        });

        // Compute comparison metrics now that both sides are done
        try {
          this.computeComparisonMetrics(comparisonId);
        } catch (err) {
          console.warn(`[WorkflowEngine] Failed to compute comparison metrics:`, err);
        }

        // Resolve any pending completion promise (used by batch execution)
        const resolver = this.pendingComparisonCompletions.get(comparisonId);
        if (resolver) {
          this.pendingComparisonCompletions.delete(comparisonId);
          resolver();
        }

        return;
      }

      // Check again in 2 seconds
      setTimeout(poll, 2000);
    };

    poll();
  }

  private computeComparisonWinner(
    a: Workflow,
    b: Workflow,
  ): WorkflowComparisonResult {
    const scoreA = a.compositeScore ?? 0;
    const scoreB = b.compositeScore ?? 0;
    const diff = Math.abs(scoreA - scoreB);

    // Parse dimension scores for per-dimension comparison
    let dimsA: Record<string, number> = {};
    let dimsB: Record<string, number> = {};
    try {
      const breakdownA: CompositeScore = a.scoreBreakdownJson ? JSON.parse(a.scoreBreakdownJson) : null;
      const breakdownB: CompositeScore = b.scoreBreakdownJson ? JSON.parse(b.scoreBreakdownJson) : null;
      if (breakdownA?.dimensions) dimsA = breakdownA.dimensions as unknown as Record<string, number>;
      if (breakdownB?.dimensions) dimsB = breakdownB.dimensions as unknown as Record<string, number>;
    } catch { /* ignore parse errors */ }

    const dimensionWinners: Record<string, 'a' | 'b' | 'tie'> = {};
    const allDimKeys = new Set([...Object.keys(dimsA), ...Object.keys(dimsB)]);
    for (const key of allDimKeys) {
      const va = dimsA[key] ?? 0;
      const vb = dimsB[key] ?? 0;
      if (Math.abs(va - vb) < 0.5) dimensionWinners[key] = 'tie';
      else if (va > vb) dimensionWinners[key] = 'a';
      else dimensionWinners[key] = 'b';
    }

    let winner: 'a' | 'b' | 'tie';
    let summary: string;
    if (diff < 0.5) {
      winner = 'tie';
      summary = `Tie: ${scoreA.toFixed(1)} vs ${scoreB.toFixed(1)}`;
    } else if (scoreA > scoreB) {
      winner = 'a';
      summary = `A wins: ${scoreA.toFixed(1)} vs ${scoreB.toFixed(1)}`;
    } else {
      winner = 'b';
      summary = `B wins: ${scoreB.toFixed(1)} vs ${scoreA.toFixed(1)}`;
    }

    const compositeA: CompositeScore = a.scoreBreakdownJson
      ? JSON.parse(a.scoreBreakdownJson)
      : { overall: scoreA, dimensions: dimsA, weights: DEFAULT_WEIGHTS, stepScores: {} };
    const compositeB: CompositeScore = b.scoreBreakdownJson
      ? JSON.parse(b.scoreBreakdownJson)
      : { overall: scoreB, dimensions: dimsB, weights: DEFAULT_WEIGHTS, stepScores: {} };

    return { winner, scoreA: compositeA, scoreB: compositeB, dimensionWinners, summary };
  }

  // -------------------------------------------------------------------------
  // Quick Eval, Summary, Metrics, Batch
  // -------------------------------------------------------------------------

  async startQuickEval(options: QuickEvalOptions): Promise<WorkflowComparison> {
    const definition: WorkflowDefinition = {
      id: randomUUID(),
      name: 'Quick Eval',
      description: `Quick eval: ${options.prompt.slice(0, 80)}`,
      steps: [
        {
          id: 'eval_step',
          name: 'Eval',
          type: 'claude_prompt',
          dependsOn: [],
          config: {
            prompt: options.prompt,
            model: options.model,
            timeoutMs: options.timeoutMs,
          },
        },
      ],
    };

    const skillA = {
      id: options.skillA.skillId ?? randomUUID(),
      name: options.skillA.skillName ?? 'Skill A',
      body: options.skillA.skillBody,
      dirName: options.skillA.skillDirName,
      source: options.skillA.source,
    };

    const isBaseline = !options.skillB || options.skillB.skillId === '__baseline__';
    const skillB = isBaseline
      ? { id: '__baseline__', name: 'Baseline (no skill)', body: undefined, dirName: undefined, source: 'custom' as const }
      : {
          id: options.skillB!.skillId ?? randomUUID(),
          name: options.skillB!.skillName ?? 'Skill B',
          body: options.skillB!.skillBody,
          dirName: options.skillB!.skillDirName,
          source: options.skillB!.source,
        };

    return this.startComparisonWorkflow(definition, skillA, skillB, {
      projectDir: options.projectDir,
    });
  }

  async generateComparisonSummary(comparisonId: string): Promise<WorkflowComparisonSummary | null> {
    const comparison = this.db.getComparison(comparisonId);
    if (!comparison) return null;

    const workflowA = this.db.getWorkflow(comparison.workflowAId);
    const workflowB = this.db.getWorkflow(comparison.workflowBId);
    if (!workflowA || !workflowB) return null;

    const stepsA = this.db.getStepsForWorkflow(workflowA.id);
    const stepsB = this.db.getStepsForWorkflow(workflowB.id);

    const outputA = stepsA
      .filter(s => s.outputText)
      .map(s => s.outputText!)
      .join('\n---\n')
      .slice(0, WorkflowEngine.SUMMARY_MAX_OUTPUT);
    const outputB = stepsB
      .filter(s => s.outputText)
      .map(s => s.outputText!)
      .join('\n---\n')
      .slice(0, WorkflowEngine.SUMMARY_MAX_OUTPUT);

    const assetsA = this.db.getAssetsForWorkflow(workflowA.id);
    const assetsB = this.db.getAssetsForWorkflow(workflowB.id);

    // Gather judge verdicts if available
    const verdicts = this.db.getVerdictsForComparison(comparisonId);
    const verdictSummary = verdicts.length > 0
      ? verdicts.map(v => `${v.perspectiveName}: A=${v.scoreA}/10, B=${v.scoreB}/10, winner=${v.winner}\n  ${v.reasoning}`).join('\n\n')
      : 'No judge verdicts available.';

    // Read skill files from run directories if available
    const readSkillDir = (runDir: string | null, skillName: string | null): string => {
      if (!runDir || !skillName) return '';
      const skillsDir = path.join(runDir, '.claude', 'skills');
      if (!fs.existsSync(skillsDir)) return '';

      // Find the injected skill directory (not symlinked ones)
      const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
      let targetDir: string | null = null;
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const fullPath = path.join(skillsDir, entry.name);
        // Prefer non-symlinked dir (the injected skill), or match by name
        const isSymlink = fs.lstatSync(fullPath).isSymbolicLink();
        if (!isSymlink || entry.name.toLowerCase().includes(skillName.toLowerCase().replace(/\s+/g, '-'))) {
          const skillMd = path.join(fullPath, 'SKILL.md');
          if (fs.existsSync(skillMd)) {
            targetDir = fullPath;
            if (!isSymlink) break; // prefer injected (non-symlink)
          }
        }
      }
      if (!targetDir) return '';

      // Recursively read ALL files in the skill directory
      const MAX_FILE_SIZE = 5000;
      const parts: string[] = [];
      const readRecursive = (dir: string, prefix: string): void => {
        const items = fs.readdirSync(dir, { withFileTypes: true });
        for (const item of items) {
          const itemPath = path.join(dir, item.name);
          const relativePath = prefix ? `${prefix}/${item.name}` : item.name;
          if (item.isDirectory()) {
            readRecursive(itemPath, relativePath);
          } else if (item.isFile() && !item.name.match(/\.(png|svg|jpg|jpeg|gif|ico)$/i)) {
            try {
              const content = fs.readFileSync(itemPath, 'utf-8');
              const truncated = content.length > MAX_FILE_SIZE
                ? content.slice(0, MAX_FILE_SIZE) + `\n... (truncated, ${content.length} total chars)`
                : content;
              parts.push(`--- ${relativePath} ---\n${truncated}\n--- END ---`);
            } catch { /* skip unreadable */ }
          }
        }
      };

      const dirName = path.basename(targetDir);
      readRecursive(targetDir, dirName);
      return parts.join('\n\n');
    };

    const skillFilesA = readSkillDir(workflowA.runDir, comparison.skillAName);
    const skillFilesB = readSkillDir(workflowB.runDir, comparison.skillBName);

    console.log(`[WorkflowEngine] Summary generation inputs for comparison ${comparisonId}:`);
    console.log(`  Skill A: ${comparison.skillAName} (score: ${comparison.scoreA ?? 'N/A'}, output: ${outputA.length} chars)`);
    console.log(`  Skill B: ${comparison.skillBName} (score: ${comparison.scoreB ?? 'N/A'}, output: ${outputB.length} chars)`);
    console.log(`  Assets A: ${assetsA.length} (${assetsA.map(a => a.assetType).join(', ') || 'none'})`);
    console.log(`  Assets B: ${assetsB.length} (${assetsB.map(a => a.assetType).join(', ') || 'none'})`);
    console.log(`  Judge verdicts: ${verdicts.length} perspectives`);
    console.log(`  Skill files A: ${skillFilesA.length} chars`);
    console.log(`  Skill files B: ${skillFilesB.length} chars`);
    console.log(`  Model: ${WorkflowEngine.SUMMARY_MODEL}, Timeout: ${WorkflowEngine.SUMMARY_TIMEOUT_MS}ms`);

    const summaryPrompt = `You are a senior Databricks Solutions Architect reviewing the results of an A/B skill comparison.

COMPARISON: ${comparison.skillAName ?? 'Skill A'} vs ${comparison.skillBName ?? 'Skill B'}

SKILL A OUTPUT (score: ${comparison.scoreA ?? 'N/A'}/10):
${outputA}

SKILL B OUTPUT (score: ${comparison.scoreB ?? 'N/A'}/10):
${outputB}

ASSETS CREATED — A: ${assetsA.map(a => `${a.assetType}:${a.assetName ?? a.assetId}`).join(', ') || 'none'}
ASSETS CREATED — B: ${assetsB.map(a => `${a.assetType}:${a.assetName ?? a.assetId}`).join(', ') || 'none'}

JUDGE VERDICTS:
${verdictSummary}

${skillFilesA ? `SKILL A FILES:\n${skillFilesA}` : ''}
${skillFilesB ? `SKILL B FILES:\n${skillFilesB}` : ''}

Analyze these results and provide actionable recommendations.
Create a merged skill that combines the best parts of both skills.

For the merged_draft: include ALL files needed for the skill (SKILL.md + any reference files).

RESPOND WITH ONLY THIS JSON:
{
  "executive_summary": "<2-3 sentences: what happened, who won, and the key takeaway>",
  "key_issues": [{"issue": "<specific issue>", "severity": "high|medium|low", "found": true}],
  "suggested_improvements": [
    {"what": "<specific change>", "why": "<reason>", "section": "<which part of SKILL.md>"}
  ],
  "merged_draft": {
    "files": [
      {
        "name": "SKILL.md",
        "content": "<full file content>",
        "annotations": [
          {"line": 1, "origin": "skill_a", "note": "Core instructions from winner"},
          {"line": 20, "origin": "skill_b", "note": "Error handling patterns"}
        ]
      }
    ],
    "metadata": {
      "skillAName": "${comparison.skillAName ?? 'Skill A'}",
      "skillBName": "${comparison.skillBName ?? 'Skill B'}",
      "mergeStrategy": "<e.g. Based on A with error handling from B>"
    }
  },
  "action_items": ["<next step>", ...]
}`;

    return new Promise((resolve) => {
      const env: Record<string, string | undefined> = { ...getShellEnv() };
      delete env.CLAUDECODE;

      const args = [
        '-p', summaryPrompt,
        '--output-format', 'stream-json',
        '--verbose',
        '--model', WorkflowEngine.SUMMARY_MODEL,
        '--effort', 'medium',
        '--max-turns', '1',
      ];

      console.log(`[WorkflowEngine] Spawning summary: claude ${args.slice(0, 2).join(' ')} [prompt: ${summaryPrompt.length} chars] ${args.slice(2).join(' ')}`);

      const child = spawn('claude', args, {
        cwd: process.env.HOME ?? '/tmp',
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      console.log(`[WorkflowEngine] Summary process spawned, PID: ${child.pid}`);
      let fullText = '';

      const timeout = setTimeout(() => {
        console.warn('[WorkflowEngine] Summary process timed out');
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* ignore */ }
        resolve(null);
      }, WorkflowEngine.SUMMARY_TIMEOUT_MS);

      let stderrBuf = '';
      child.stderr?.on('data', (data: Buffer) => {
        stderrBuf += data.toString();
        console.log(`[WorkflowEngine] Summary stderr: ${data.toString().trim()}`);
      });

      child.on('error', (err) => {
        clearTimeout(timeout);
        console.error('[WorkflowEngine] Summary process spawn error:', err);
        resolve(null);
      });

      const rl = readline.createInterface({ input: child.stdout!, crlfDelay: Infinity });
      rl.on('line', (line: string) => {
        if (!line.trim()) return;
        try {
          const raw = JSON.parse(line);
          const event = raw.type === 'stream_event' ? (raw.event ?? raw) : raw;
          const type = event.type as string | undefined;

          if (type === 'content_block_delta') {
            const delta = event.delta as Record<string, unknown> | undefined;
            if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
              fullText += delta.text;
              this.broadcast(IPC_CHANNELS.WORKFLOW_SUMMARY_STREAM, {
                comparisonId, stage: 'streaming', message: delta.text,
              });
            } else if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string') {
              this.broadcast(IPC_CHANNELS.WORKFLOW_SUMMARY_STREAM, {
                comparisonId, stage: 'streaming', message: `[thinking] ${delta.thinking}`,
              });
            }
          } else if (type === 'content_block_start') {
            const block = event.content_block as Record<string, unknown> | undefined;
            if (block?.type === 'thinking') {
              this.broadcast(IPC_CHANNELS.WORKFLOW_SUMMARY_STREAM, {
                comparisonId, stage: 'streaming', message: '[Starting analysis...]\n',
              });
            }
          } else if (type === 'result') {
            const text = (event.result as string) || (event.text as string) || '';
            if (text) fullText = text;
          }
        } catch { /* ignore parse errors */ }
      });

      child.on('close', (code) => {
        clearTimeout(timeout);
        console.log(`[WorkflowEngine] Summary process closed, code: ${code}, output: ${fullText.length} chars, stderr: ${stderrBuf.length} chars`);

        if (!fullText.trim()) {
          console.warn(`[WorkflowEngine] Summary returned empty output. Exit code: ${code}. stderr: ${stderrBuf.slice(0, 1000)}`);
          resolve(null);
          return;
        }

        try {
          let resultText = fullText.trim();
          try {
            const wrapper = JSON.parse(resultText);
            if (wrapper.result) resultText = wrapper.result;
          } catch { /* not wrapped, use as-is */ }

          resultText = resultText.replace(/^```json?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim();
          const parsed = JSON.parse(resultText);

          // Parse merged_draft
          let mergedDraft: WorkflowComparisonSummary['mergedDraft'] = null;
          if (parsed.merged_draft && typeof parsed.merged_draft === 'object') {
            const md = parsed.merged_draft;
            mergedDraft = {
              files: Array.isArray(md.files) ? md.files.map((f: Record<string, unknown>) => ({
                name: String(f.name ?? 'SKILL.md'),
                content: String(f.content ?? ''),
                annotations: Array.isArray(f.annotations)
                  ? (f.annotations as Array<Record<string, unknown>>).map(a => ({
                      line: Number(a.line ?? 0),
                      origin: (['skill_a', 'skill_b', 'merged', 'new'].includes(String(a.origin))
                        ? String(a.origin) : 'merged') as 'skill_a' | 'skill_b' | 'merged' | 'new',
                      ...(a.note ? { note: String(a.note) } : {}),
                    }))
                  : [],
              })) : [],
              metadata: md.metadata ? {
                skillAName: String(md.metadata.skillAName ?? ''),
                skillBName: String(md.metadata.skillBName ?? ''),
                mergeStrategy: String(md.metadata.mergeStrategy ?? ''),
              } : undefined,
            };
          }

          const summary = this.db.createComparisonSummary({
            comparisonId,
            executiveSummary: String(parsed.executive_summary ?? ''),
            keyIssues: Array.isArray(parsed.key_issues) ? parsed.key_issues : [],
            suggestedImprovements: Array.isArray(parsed.suggested_improvements) ? parsed.suggested_improvements : [],
            mergedDraft,
            actionItems: Array.isArray(parsed.action_items) ? parsed.action_items.map(String) : [],
          });

          this.broadcast(IPC_CHANNELS.WORKFLOW_SUMMARY_READY, { comparisonId, summary });
          console.log(`[WorkflowEngine] Summary generated for comparison ${comparisonId}`);
          resolve(summary as WorkflowComparisonSummary);
        } catch (err) {
          console.warn('[WorkflowEngine] Failed to parse summary output:', fullText.slice(0, 200), err);
          resolve(null);
        }
      });

      child.on('error', (err) => {
        clearTimeout(timeout);
        console.warn('[WorkflowEngine] Summary process error:', err);
        resolve(null);
      });
    });
  }

  computeComparisonMetrics(comparisonId: string): void {
    const comparison = this.db.getComparison(comparisonId);
    if (!comparison) return;

    const stepsA = this.db.getStepsForWorkflow(comparison.workflowAId);
    const stepsB = this.db.getStepsForWorkflow(comparison.workflowBId);

    const timeA = stepsA.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
    const timeB = stepsB.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
    const tokensA = stepsA.reduce((sum, s) => sum + (s.totalTokens ?? 0), 0);
    const tokensB = stepsB.reduce((sum, s) => sum + (s.totalTokens ?? 0), 0);

    // Extract tool names from toolEventsJson
    const extractToolNames = (steps: WorkflowStep[]): Set<string> => {
      const tools = new Set<string>();
      for (const step of steps) {
        if (step.toolEventsJson) {
          try {
            const events = JSON.parse(step.toolEventsJson) as Array<{ tool?: string; name?: string }>;
            for (const e of events) {
              const name = e.tool ?? e.name;
              if (name) tools.add(name);
            }
          } catch { /* ignore */ }
        }
      }
      return tools;
    };

    const toolSetA = extractToolNames(stepsA);
    const toolSetB = extractToolNames(stepsB);
    const toolsOverlap = [...toolSetA].filter(t => toolSetB.has(t));
    const toolsUniqueA = [...toolSetA].filter(t => !toolSetB.has(t));
    const toolsUniqueB = [...toolSetB].filter(t => !toolSetA.has(t));

    // Use judge verdict scores if available
    const verdicts = this.db.getVerdictsForComparison(comparisonId);
    let qualityA = comparison.scoreA ?? 0;
    let qualityB = comparison.scoreB ?? 0;
    if (verdicts.length > 0) {
      qualityA = verdicts.reduce((sum, v) => sum + v.scoreA, 0) / verdicts.length;
      qualityB = verdicts.reduce((sum, v) => sum + v.scoreB, 0) / verdicts.length;
    }

    const timeDelta = timeA - timeB;
    const timeDeltaPct = timeB > 0 ? ((timeA - timeB) / timeB) * 100 : 0;
    const tokenDelta = tokensA - tokensB;
    const tokenDeltaPct = tokensB > 0 ? ((tokensA - tokensB) / tokensB) * 100 : 0;
    const qualityDelta = qualityA - qualityB;

    let winner: string = 'tie';
    if (Math.abs(qualityDelta) >= 0.5) {
      winner = qualityDelta > 0 ? 'a' : 'b';
    }

    this.db.createComparisonMetrics({
      comparisonId,
      timeAMs: timeA,
      timeBMs: timeB,
      timeDeltaMs: timeDelta,
      timeDeltaPct: Math.round(timeDeltaPct * 10) / 10,
      tokensA,
      tokensB,
      tokenDelta,
      tokenDeltaPct: Math.round(tokenDeltaPct * 10) / 10,
      toolsA: toolSetA.size,
      toolsB: toolSetB.size,
      toolsUniqueA,
      toolsUniqueB,
      toolsOverlap,
      qualityA: Math.round(qualityA * 10) / 10,
      qualityB: Math.round(qualityB * 10) / 10,
      qualityDelta: Math.round(qualityDelta * 10) / 10,
      winner,
    });
  }

  saveMergedDraft(comparisonId: string, targetPath?: string): { success: boolean; path: string; fileCount: number } {
    const summary = this.db.getComparisonSummary(comparisonId);
    if (!summary?.mergedDraft?.files?.length) return { success: false, path: '', fileCount: 0 };

    const comparison = this.db.getComparison(comparisonId);
    const draftDir = targetPath ?? (() => {
      const now = new Date();
      const stamp = now.toISOString().replace(/[-:T]/g, '').slice(0, 15).replace(/^(\d{8})(\d{6})/, '$1-$2');
      const name = comparison?.skillAName ?? 'skill';
      const dirName = `${name}-merged-${stamp}`;
      return path.join(homedir(), '.skillforge', 'skill-drafts', dirName);
    })();

    try {
      fs.mkdirSync(draftDir, { recursive: true });

      let fileCount = 0;
      for (const file of summary.mergedDraft.files) {
        const filePath = path.join(draftDir, file.name);
        fs.mkdirSync(path.dirname(filePath), { recursive: true });
        fs.writeFileSync(filePath, file.content, 'utf-8');
        fileCount++;
      }

      console.log(`[WorkflowEngine] Saved ${fileCount} draft files to ${draftDir}`);
      return { success: true, path: draftDir, fileCount };
    } catch (err) {
      console.error(`[WorkflowEngine] Failed to save draft to ${draftDir}:`, err);
      return { success: false, path: draftDir, fileCount: 0 };
    }
  }

  installDraft(sourcePath: string, targetDir: string): { success: boolean; path: string } {
    if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isDirectory()) {
      console.warn(`[WorkflowEngine] installDraft: source not found: ${sourcePath}`);
      return { success: false, path: targetDir };
    }

    try {
      fs.mkdirSync(targetDir, { recursive: true });

      const copyDir = (src: string, dest: string): void => {
        for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
          const srcPath = path.join(src, entry.name);
          const destPath = path.join(dest, entry.name);
          if (entry.isDirectory()) {
            fs.mkdirSync(destPath, { recursive: true });
            copyDir(srcPath, destPath);
          } else {
            fs.copyFileSync(srcPath, destPath);
          }
        }
      };

      copyDir(sourcePath, targetDir);
      console.log(`[WorkflowEngine] Installed draft from ${sourcePath} to ${targetDir}`);
      return { success: true, path: targetDir };
    } catch (err) {
      console.error(`[WorkflowEngine] Failed to install draft to ${targetDir}:`, err);
      return { success: false, path: targetDir };
    }
  }

  async startBatchComparison(options: WorkflowBatchOptions): Promise<WorkflowBatch> {
    const batch = this.db.createBatch({
      name: options.name,
      definitionJson: options.definition ? JSON.stringify(options.definition) : null,
      skillAId: options.skillA.skillId,
      skillAName: options.skillA.skillName,
      skillBId: options.skillB.skillId,
      skillBName: options.skillB.skillName,
      promptCount: options.prompts.length,
      status: 'running',
    });

    this.activeBatches.add(batch.id);

    this.runBatchSequentially(batch, options).catch((err) => {
      console.error(`[WorkflowEngine] Batch ${batch.id} unexpected error:`, err);
      this.db.updateBatch(batch.id, { status: 'failed', completedAt: Date.now() });
      this.activeBatches.delete(batch.id);
    });

    return batch as WorkflowBatch;
  }

  private async runBatchSequentially(batch: ReturnType<WorkflowDatabase['createBatch']>, options: WorkflowBatchOptions): Promise<void> {
    let completedCount = 0;
    const comparisonIds: string[] = [];

    for (const prompt of options.prompts) {
      if (!this.activeBatches.has(batch.id)) return;

      const definition: WorkflowDefinition = options.definition ?? {
        id: randomUUID(),
        name: `Batch: ${prompt.slice(0, 60)}`,
        description: prompt,
        steps: [
          {
            id: 'eval_step',
            name: 'Eval',
            type: 'claude_prompt',
            dependsOn: [],
            config: {
              prompt,
              model: options.model,
              timeoutMs: options.timeoutMs,
            },
          },
        ],
      };

      const comparison = await this.startComparisonWorkflow(
        definition,
        {
          id: options.skillA.skillId ?? randomUUID(),
          name: options.skillA.skillName ?? 'Skill A',
          body: options.skillA.skillBody,
          dirName: options.skillA.skillDirName,
          source: options.skillA.source,
        },
        {
          id: options.skillB.skillId ?? randomUUID(),
          name: options.skillB.skillName ?? 'Skill B',
          body: options.skillB.skillBody,
          dirName: options.skillB.skillDirName,
          source: options.skillB.source,
        },
        { projectDir: options.projectDir },
      );

      comparisonIds.push(comparison.id);

      // Wait for the comparison to complete
      await this.waitForComparisonCompletion(comparison.id);

      completedCount++;

      this.db.updateBatch(batch.id, { completedCount, comparisonIds });

      this.broadcast(IPC_CHANNELS.WORKFLOW_BATCH_PROGRESS, {
        batchId: batch.id,
        completedCount,
        promptCount: options.prompts.length,
        status: 'running',
      });
    }

    // All prompts completed — compute batch aggregates
    let winRate: number | null = null;
    let avgQualityDelta: number | null = null;
    let avgTokenDeltaPct: number | null = null;
    let avgTimeDeltaPct: number | null = null;

    const metricsList = comparisonIds
      .map(id => this.db.getComparisonMetrics(id))
      .filter((m): m is NonNullable<typeof m> => m !== null);

    if (metricsList.length > 0) {
      const wins = metricsList.filter(m => m.winner === 'a').length;
      winRate = Math.round((wins / metricsList.length) * 1000) / 10;

      const qDeltas = metricsList.filter(m => m.qualityDelta !== null).map(m => m.qualityDelta!);
      const tDeltas = metricsList.filter(m => m.tokenDeltaPct !== null).map(m => m.tokenDeltaPct!);
      const tmDeltas = metricsList.filter(m => m.timeDeltaPct !== null).map(m => m.timeDeltaPct!);

      avgQualityDelta = qDeltas.length > 0
        ? Math.round((qDeltas.reduce((a, b) => a + b, 0) / qDeltas.length) * 100) / 100
        : null;
      avgTokenDeltaPct = tDeltas.length > 0
        ? Math.round((tDeltas.reduce((a, b) => a + b, 0) / tDeltas.length) * 10) / 10
        : null;
      avgTimeDeltaPct = tmDeltas.length > 0
        ? Math.round((tmDeltas.reduce((a, b) => a + b, 0) / tmDeltas.length) * 10) / 10
        : null;
    }

    this.db.updateBatch(batch.id, {
      status: 'completed',
      completedCount,
      comparisonIds,
      winRate,
      avgQualityDelta,
      avgTokenDeltaPct,
      avgTimeDeltaPct,
      completedAt: Date.now(),
    });

    this.activeBatches.delete(batch.id);

    this.broadcast(IPC_CHANNELS.WORKFLOW_BATCH_PROGRESS, {
      batchId: batch.id,
      completedCount,
      promptCount: options.prompts.length,
      status: 'completed',
    });
  }

  private waitForComparisonCompletion(comparisonId: string): Promise<void> {
    const comparison = this.db.getComparison(comparisonId);
    if (comparison && ['completed', 'failed', 'cancelled'].includes(comparison.status)) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.pendingComparisonCompletions.set(comparisonId, resolve);
    });
  }

  cancelBatch(batchId: string): void {
    this.activeBatches.delete(batchId);

    // Cancel any active comparisons in this batch
    const batch = this.db.getBatch(batchId);
    if (batch?.comparisonIds) {
      for (const compId of batch.comparisonIds) {
        const comp = this.db.getComparison(compId);
        if (comp && comp.status === 'running') {
          this.cancelWorkflow(comp.workflowAId);
          this.cancelWorkflow(comp.workflowBId);
          this.db.updateComparison(compId, { status: 'cancelled', completedAt: Date.now() });
        }
      }
    }

    this.db.updateBatch(batchId, { status: 'cancelled', completedAt: Date.now() });

    if (batch) {
      this.broadcast(IPC_CHANNELS.WORKFLOW_BATCH_PROGRESS, {
        batchId,
        completedCount: batch.completedCount,
        promptCount: batch.promptCount,
        status: 'cancelled',
      });
    }
  }

  exportBatch(batchId: string, format: 'json' | 'csv'): string {
    const batch = this.db.getBatch(batchId);
    if (!batch) return format === 'json' ? '[]' : '';

    const rows = (batch.comparisonIds as string[]).map((compId: string) => {
      const comp = this.db.getComparison(compId);
      const metrics = this.db.getComparisonMetrics(compId);

      return {
        comparisonId: compId,
        skillAName: comp?.skillAName ?? '',
        skillBName: comp?.skillBName ?? '',
        winner: comp?.winner ?? '',
        scoreA: comp?.scoreA ?? '',
        scoreB: comp?.scoreB ?? '',
        timeAMs: metrics?.timeAMs ?? '',
        timeBMs: metrics?.timeBMs ?? '',
        tokensA: metrics?.tokensA ?? '',
        tokensB: metrics?.tokensB ?? '',
        qualityA: metrics?.qualityA ?? '',
        qualityB: metrics?.qualityB ?? '',
      };
    });

    if (format === 'json') {
      return JSON.stringify(rows, null, 2);
    }

    const headers = ['comparisonId', 'skillAName', 'skillBName', 'winner', 'scoreA', 'scoreB', 'timeAMs', 'timeBMs', 'tokensA', 'tokensB', 'qualityA', 'qualityB'];
    const csvRows = rows.map((r: Record<string, unknown>) =>
      headers.map(h => {
        const val = String(r[h] ?? '');
        return val.includes(',') || val.includes('"') || val.includes('\n')
          ? `"${val.replace(/"/g, '""')}"`
          : val;
      }).join(',')
    );
    return [headers.join(','), ...csvRows].join('\n');
  }

  // -------------------------------------------------------------------------
  // Private: Orchestration
  // -------------------------------------------------------------------------

  /**
   * Execute workflow steps as a parallel DAG.
   * Independent steps run concurrently, controlled by a semaphore.
   * A step becomes "ready" when all its dependencies have completed.
   */
  private async executeWorkflow(
    workflow: Workflow,
    definition: WorkflowDefinition,
    options?: WorkflowOptions,
  ): Promise<void> {
    const steps = this.db.getStepsForWorkflow(workflow.id);
    const stepMap = new Map(steps.map((s) => [s.stepDefId, s]));
    const defMap = new Map(definition.steps.map((d) => [d.id, d]));

    const completedDefs = new Set(
      steps.filter((s) => s.status === 'completed').map((s) => s.stepDefId),
    );
    const failedDefs = new Set(
      steps.filter((s) => s.status === 'failed').map((s) => s.stepDefId),
    );
    const runningDefs = new Set<string>();

    const semaphore = new Semaphore(workflow.maxConcurrentSteps);
    let completedCount = completedDefs.size;

    // Step completion notification mechanism
    let notifyReady: () => void = () => {};

    const getReadySteps = (): WorkflowStepDef[] => {
      return definition.steps.filter((d) =>
        !completedDefs.has(d.id) &&
        !failedDefs.has(d.id) &&
        !runningDefs.has(d.id) &&
        d.dependsOn.every((dep) => completedDefs.has(dep)) &&
        !d.dependsOn.some((dep) => failedDefs.has(dep)),
      );
    };

    const getSkippableSteps = (): WorkflowStepDef[] => {
      return definition.steps.filter((d) =>
        !completedDefs.has(d.id) &&
        !failedDefs.has(d.id) &&
        !runningDefs.has(d.id) &&
        d.dependsOn.some((dep) => failedDefs.has(dep)),
      );
    };

    const launchStep = async (stepDef: WorkflowStepDef) => {
      const step = stepMap.get(stepDef.id);
      if (!step) return;

      runningDefs.add(stepDef.id);

      await semaphore.acquire();
      if (!this.activeWorkflows.has(workflow.id)) {
        semaphore.release();
        runningDefs.delete(stepDef.id);
        notifyReady();
        return;
      }

      this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_START, {
        workflowId: workflow.id,
        stepId: step.id,
        stepName: step.name,
      });

      try {
        await this.executeStep(workflow, step, stepDef, options);
        const updated = this.db.getStep(step.id);
        if (updated?.status === 'completed') {
          completedDefs.add(stepDef.id);
          completedCount++;
          this.db.updateWorkflow(workflow.id, { completedSteps: completedCount });
        } else if (updated?.status === 'failed') {
          failedDefs.add(stepDef.id);
        }
      } catch {
        failedDefs.add(stepDef.id);
      } finally {
        runningDefs.delete(stepDef.id);
        semaphore.release();
        this.saveCheckpoint(workflow, stepDef.id);
        notifyReady(); // Wake up the main loop
      }
    };

    // Main execution loop
    while (this.activeWorkflows.has(workflow.id)) {
      // Skip steps whose dependencies failed
      for (const skip of getSkippableSteps()) {
        const s = stepMap.get(skip.id);
        if (s) {
          this.db.updateStep(s.id, { status: 'skipped', completedAt: Date.now() });
          this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
            workflowId: workflow.id,
            stepId: s.id,
            status: 'skipped',
          });
        }
        failedDefs.add(skip.id); // treat skipped as "not completable" for downstream
      }

      const ready = getReadySteps();

      if (ready.length === 0 && runningDefs.size === 0) break; // All done

      // Launch all ready steps (fire-and-forget, runs in background with semaphore)
      for (const stepDef of ready) {
        launchStep(stepDef);
      }

      if (runningDefs.size > 0) {
        // Wait for any step to complete
        await new Promise<void>((resolve) => { notifyReady = resolve; });
      }
    }

    // Check cancellation
    if (!this.activeWorkflows.has(workflow.id)) return;

    // Workflow complete — always compute composite score
    this.db.updateWorkflow(workflow.id, { status: 'completed', completedAt: Date.now() });
    this.activeWorkflows.delete(workflow.id);

    // Auto-compute composite score from all steps/assets (runs even without an aggregate step)
    let score: CompositeScore | null = null;
    const finalWorkflow = this.db.getWorkflow(workflow.id);
    if (finalWorkflow?.scoreBreakdownJson) {
      try {
        score = JSON.parse(finalWorkflow.scoreBreakdownJson);
      } catch { /* ignore */ }
    }
    if (!score) {
      // Compute score automatically
      const allSteps = this.db.getStepsForWorkflow(workflow.id);
      const allAssets = this.db.getAssetsForWorkflow(workflow.id);
      const completedSteps = allSteps.filter(s => s.status === 'completed');
      const runnableAssets = allAssets.filter(a => ['pipeline', 'job', 'app', 'pipeline_run', 'job_run', 'bundle_run'].includes(a.assetType));
      const succeededAssets = runnableAssets.filter(a => a.runStatus === 'succeeded');
      const validatedAssets = allAssets.filter(a => a.validationPassed === true);

      const assetCompleteness = allAssets.length > 0
        ? Math.min((allAssets.length / Math.max(allSteps.length, 1)) * 10, 10)
        : 0;
      const deploymentSuccess = runnableAssets.length > 0
        ? (succeededAssets.length / runnableAssets.length) * 10
        : 5;
      const runtimeCorrectness = allSteps.length > 0
        ? (completedSteps.length / allSteps.length) * 10
        : 0;
      const codeQuality = 5; // default without judge
      const promptAdherence = 5; // default without judge
      const totalMs = allSteps.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
      const maxExpectedMs = allSteps.length * 300_000;
      const efficiency = maxExpectedMs > 0
        ? Math.max(0, Math.min(10, (1 - totalMs / maxExpectedMs) * 10))
        : 5;

      const weights = { assetCompleteness: 0.25, deploymentSuccess: 0.20, runtimeCorrectness: 0.30, codeQuality: 0.15, promptAdherence: 0.00, efficiency: 0.10 };
      const dimensions = { assetCompleteness, deploymentSuccess, runtimeCorrectness, codeQuality, promptAdherence, efficiency };
      const overall = Object.entries(dimensions).reduce((sum, [k, v]) => sum + v * (weights as any)[k], 0);

      score = {
        overall: Math.round(overall * 100) / 100,
        dimensions,
        weights,
        stepScores: Object.fromEntries(allSteps.map(s => [s.stepDefId, s.score ?? (s.status === 'completed' ? 7 : 0)])),
      };

      this.db.updateWorkflow(workflow.id, {
        compositeScore: score.overall,
        scoreBreakdownJson: JSON.stringify(score),
      });
      console.log(`[WorkflowEngine] Auto-computed composite score: ${score.overall}/10`);
    }

    this.broadcast(IPC_CHANNELS.WORKFLOW_COMPLETE, {
      workflowId: workflow.id,
      score,
    });

    this.cleanup(workflow.id);
  }

  /**
   * Topological sort of steps by dependencies (Kahn's algorithm).
   * Returns steps in a valid execution order.
   */
  private topologicalSort(steps: WorkflowStepDef[]): WorkflowStepDef[] {
    const stepById = new Map(steps.map((s) => [s.id, s]));
    const inDegree = new Map<string, number>();
    const adjacency = new Map<string, string[]>();

    for (const step of steps) {
      inDegree.set(step.id, step.dependsOn.length);
      if (!adjacency.has(step.id)) adjacency.set(step.id, []);
      for (const dep of step.dependsOn) {
        const existing = adjacency.get(dep) ?? [];
        existing.push(step.id);
        adjacency.set(dep, existing);
      }
    }

    // Start with steps that have no dependencies
    const queue: string[] = [];
    for (const [id, deg] of inDegree) {
      if (deg === 0) queue.push(id);
    }

    const sorted: WorkflowStepDef[] = [];

    while (queue.length > 0) {
      const id = queue.shift()!;
      const step = stepById.get(id);
      if (step) sorted.push(step);

      for (const neighbor of adjacency.get(id) ?? []) {
        const newDegree = (inDegree.get(neighbor) ?? 1) - 1;
        inDegree.set(neighbor, newDegree);
        if (newDegree === 0) queue.push(neighbor);
      }
    }

    // If sorted doesn't include all steps, there's a cycle — append remaining
    if (sorted.length < steps.length) {
      console.warn('[WorkflowEngine] Cycle detected in step dependencies — appending remaining steps');
      const sortedIds = new Set(sorted.map((s) => s.id));
      for (const step of steps) {
        if (!sortedIds.has(step.id)) sorted.push(step);
      }
    }

    return sorted;
  }

  /** Execute a single step based on its type. */
  private async executeStep(
    workflow: Workflow,
    step: WorkflowStep,
    stepDef: WorkflowStepDef,
    options?: WorkflowOptions,
  ): Promise<void> {
    this.db.updateStep(step.id, { status: 'running', startedAt: Date.now() });

    const config = JSON.parse(step.configJson);
    const startTime = Date.now();

    try {
      let retries = step.maxRetries;
      let lastError: unknown;

      while (true) {
        try {
          switch (stepDef.type) {
            case 'claude_prompt': {
              const result = await this.executePromptStep(
                workflow, step, config as PromptStepConfig, options,
              );
              const duration = Date.now() - startTime;
              this.db.updateStep(step.id, {
                status: 'completed',
                completedAt: Date.now(),
                durationMs: duration,
                outputText: result.output,
                totalTokens: result.tokens.total,
                inputTokens: result.tokens.input,
                outputTokens: result.tokens.output,
                toolEventsJson: JSON.stringify(result.toolEvents),
                sessionId: result.sessionId,
              });
              if (result.sessionId) {
                console.log(`[WorkflowEngine] Step "${step.name}" session_id: ${result.sessionId}`);
              }

              // Store truncated output in the variables map for interpolation
              const vars = this.workflowVariables.get(workflow.id) ?? {};
              vars[stepDef.id] = result.output.slice(0, MAX_VARIABLE_OUTPUT_CHARS);
              this.workflowVariables.set(workflow.id, vars);
              this.db.updateWorkflow(workflow.id, { variablesJson: JSON.stringify(vars) });

              // After bundle deploy, scan terraform state for deployed resources
              const workflowRecord = this.db.getWorkflow(workflow.id);
              if (workflowRecord?.runDir) {
                try {
                  const tfAssets = parseTerraformState(
                    workflowRecord.runDir,
                    workflow.id,
                    step.id,
                    null, // workspace host — will be extracted from state
                  );
                  for (const asset of tfAssets) {
                    try {
                      this.db.createAsset(asset);
                      this.broadcast(IPC_CHANNELS.WORKFLOW_ASSET_DETECTED, {
                        workflowId: workflow.id,
                        asset,
                      });
                    } catch { /* duplicate */ }
                  }
                  if (tfAssets.length > 0) {
                    console.log(`[WorkflowEngine] Parsed ${tfAssets.length} assets from terraform state`);
                  }
                } catch (err) {
                  console.warn('[WorkflowEngine] Failed to parse terraform state:', err);
                }
              }

              this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
                workflowId: workflow.id,
                stepId: step.id,
                status: 'completed',
              });
              return;
            }

            case 'gate': {
              await this.executeGateStep(workflow, step, config as GateStepConfig);
              const duration = Date.now() - startTime;
              this.db.updateStep(step.id, {
                status: 'completed',
                completedAt: Date.now(),
                durationMs: duration,
              });
              this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
                workflowId: workflow.id,
                stepId: step.id,
                status: 'completed',
              });
              return;
            }

            case 'aggregate': {
              await this.executeAggregateStep(workflow, step, config as AggregateStepConfig);
              const duration = Date.now() - startTime;
              this.db.updateStep(step.id, {
                status: 'completed',
                completedAt: Date.now(),
                durationMs: duration,
              });
              this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
                workflowId: workflow.id,
                stepId: step.id,
                status: 'completed',
              });
              return;
            }

            case 'validation': {
              const output = await this.executeValidationStep(workflow, step, config as ValidationStepConfig);
              const duration = Date.now() - startTime;
              this.db.updateStep(step.id, {
                status: 'completed',
                completedAt: Date.now(),
                durationMs: duration,
                outputText: output.summary,
                outputJson: JSON.stringify(output),
                score: output.score,
              });
              this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
                workflowId: workflow.id,
                stepId: step.id,
                status: 'completed',
                score: output.score,
              });
              return;
            }

            case 'judge': {
              if (!this.workflowJudge) {
                console.warn('[WorkflowEngine] WorkflowJudge not available, skipping judge step');
                this.db.updateStep(step.id, {
                  status: 'skipped',
                  completedAt: Date.now(),
                  durationMs: Date.now() - startTime,
                  outputText: 'WorkflowJudge not initialized.',
                });
                this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
                  workflowId: workflow.id,
                  stepId: step.id,
                  status: 'skipped',
                });
                return;
              }

              try {
                const config = stepDef.config as import('../../shared/types').JudgeStepConfig;
                const perspectives = config.perspectives ?? ['data-engineer'];
                const wfAId = config.comparisonWorkflowAId ?? workflow.id;
                const wfBId = config.comparisonWorkflowBId ?? workflow.id;

                // Find the comparison that references these workflows
                const comparisons = this.db.listComparisons();
                const comparison = comparisons.find(c =>
                  (c.workflowAId === wfAId && c.workflowBId === wfBId) ||
                  (c.workflowAId === wfBId && c.workflowBId === wfAId)
                );
                const comparisonId = comparison?.id ?? workflow.id;

                const verdicts = [];
                for (const perspectiveId of perspectives) {
                  const verdict = await this.workflowJudge.judge(comparisonId, perspectiveId, wfAId, wfBId);
                  verdicts.push(verdict);
                }

                const avgScoreA = verdicts.reduce((s, v) => s + v.scoreA, 0) / verdicts.length;
                const avgScoreB = verdicts.reduce((s, v) => s + v.scoreB, 0) / verdicts.length;
                const judgeScore = Math.max(avgScoreA, avgScoreB);

                const summaryText = verdicts.map(v =>
                  `${v.perspectiveName}: A=${v.scoreA}, B=${v.scoreB}, winner=${v.winner}`
                ).join('\n');

                this.db.updateStep(step.id, {
                  status: 'completed',
                  completedAt: Date.now(),
                  durationMs: Date.now() - startTime,
                  outputText: summaryText,
                  outputJson: JSON.stringify(verdicts),
                  score: judgeScore,
                });
                this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
                  workflowId: workflow.id,
                  stepId: step.id,
                  status: 'completed',
                  score: judgeScore,
                });
              } catch (err: any) {
                console.error(`[WorkflowEngine] Judge step failed:`, err);
                this.db.updateStep(step.id, {
                  status: 'failed',
                  completedAt: Date.now(),
                  durationMs: Date.now() - startTime,
                  errorMessage: err.message || String(err),
                });
                this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
                  workflowId: workflow.id,
                  stepId: step.id,
                  status: 'failed',
                });
              }
              return;
            }

            case 'eval_suite': {
              const result = await this.executeEvalSuiteStep(
                workflow, step, config as import('../../shared/types').EvalSuiteStepConfig, options,
              );
              const duration = Date.now() - startTime;
              this.db.updateStep(step.id, {
                status: 'completed',
                completedAt: Date.now(),
                durationMs: duration,
                outputText: result.output,
                outputJson: JSON.stringify(result.evalResult),
                score: result.evalResult?.composite_score ?? null,
                totalTokens: result.tokens.total,
                inputTokens: result.tokens.input,
                outputTokens: result.tokens.output,
                sessionId: result.sessionId,
              });

              // Store output in variables for interpolation
              const vars = this.workflowVariables.get(workflow.id) ?? {};
              vars[stepDef.id] = result.output.slice(0, MAX_VARIABLE_OUTPUT_CHARS);
              this.workflowVariables.set(workflow.id, vars);
              this.db.updateWorkflow(workflow.id, { variablesJson: JSON.stringify(vars) });

              // Broadcast eval-specific events
              if (result.evalResult) {
                this.broadcast(IPC_CHANNELS.EVAL_SUITE_COMPLETE, {
                  workflowId: workflow.id,
                  stepId: step.id,
                  evalResult: result.evalResult,
                });
              }

              this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
                workflowId: workflow.id,
                stepId: step.id,
                status: 'completed',
                score: result.evalResult?.composite_score,
              });
              return;
            }

            default: {
              throw new Error(`Unknown step type: ${stepDef.type}`);
            }
          }
        } catch (err) {
          lastError = err;
          if (retries > 0) {
            retries--;
            this.db.updateStep(step.id, {
              retryCount: step.maxRetries - retries,
            });
            console.warn(
              `[WorkflowEngine] Step ${stepDef.id} failed, retrying (${retries} left):`,
              err,
            );
            continue;
          }
          break;
        }
      }

      // Step failed after all retries
      const errMsg = lastError instanceof Error ? lastError.message : String(lastError);
      this.db.updateStep(step.id, {
        status: 'failed',
        completedAt: Date.now(),
        durationMs: Date.now() - startTime,
        errorMessage: errMsg,
      });
      this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
        workflowId: workflow.id,
        stepId: step.id,
        status: 'failed',
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.db.updateStep(step.id, {
        status: 'failed',
        completedAt: Date.now(),
        durationMs: Date.now() - startTime,
        errorMessage: errMsg,
      });
      this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, {
        workflowId: workflow.id,
        stepId: step.id,
        status: 'failed',
      });
    }
  }

  // -------------------------------------------------------------------------
  // Step Executors
  // -------------------------------------------------------------------------

  /**
   * Run an eval_suite step.
   *
   * Delegates to executePromptStep (same as Quick Eval) with:
   * - The evaluator's SKILL.md injected as system prompt
   * - The skill-evaluator MCP server merged into the run dir's .mcp.json
   * - A prompt that matches SKILL.md's dispatch table
   *
   * Claude Code runs the full evaluation session — same experience as Quick Eval.
   */
  private executeEvalSuiteStep(
    workflow: Workflow,
    step: WorkflowStep,
    config: import('../../shared/types').EvalSuiteStepConfig,
    options?: WorkflowOptions,
  ): Promise<{
    output: string;
    evalResult: import('../../shared/types').EvalPyramidResult | null;
    tokens: { total: number; input: number; output: number };
    sessionId: string | null;
  }> {
    // 1. Read the evaluator SKILL.md
    const evaluatorSkillMd = getEvaluatorSkillMd();
    if (!evaluatorSkillMd) {
      return Promise.reject(new Error(
        'Could not find the evaluator SKILL.md. Ensure it exists at the repo root.'
      ));
    }

    // 2. Merge the skill-evaluator MCP server into the run dir's .mcp.json
    //    (the run dir already has the project's .mcp.json copied during setup)
    const workflowRecord = this.db.getWorkflow(workflow.id);
    if (workflowRecord?.runDir) {
      const runMcpJson = path.join(workflowRecord.runDir, '.mcp.json');
      mergeEvaluatorIntoMcpJson(runMcpJson);
    }

    // 3. Build a prompt that matches SKILL.md's dispatch table
    const levels = config.levels?.join(',') || 'unit,static,output';
    let evalPrompt = `Evaluate the skill at ${config.skillDir} with levels: ${levels}.`;
    if (config.baselineVersionLabel) {
      evalPrompt += ` Compare against version "${config.baselineVersionLabel}".`;
    }

    // 4. Build a PromptStepConfig — same shape as Quick Eval
    const promptConfig: PromptStepConfig = {
      prompt: evalPrompt,
      skillBody: evaluatorSkillMd,
      model: config.agentModel,
      timeoutMs: (config.agentTimeout || 900) * 1000,
      resumeFromPrevious: false,
    };

    // 5. Delegate to executePromptStep — same streaming, same UI, same everything
    return this.executePromptStep(workflow, step, promptConfig, options)
      .then((result) => {
        // Try to parse structured eval results from the saved JSON file
        let evalResult: import('../../shared/types').EvalPyramidResult | null = null;
        try {
          const resultsPath = path.join(config.skillDir, 'eval', 'evaluation_results.json');
          if (fs.existsSync(resultsPath)) {
            const parsed = JSON.parse(fs.readFileSync(resultsPath, 'utf-8'));
            if (parsed.composite_score !== undefined) {
              evalResult = parsed;
            }
          }
        } catch { /* output text is still useful */ }

        return {
          output: result.output,
          evalResult,
          tokens: result.tokens,
          sessionId: result.sessionId,
        };
      });
  }

  /**
   * Run a claude_prompt step.
   * Spawns `claude -p --output-format stream-json`, streams output via IPC,
   * and hooks AssetInterceptor to detect created assets.
   */
  private executePromptStep(
    workflow: Workflow,
    step: WorkflowStep,
    config: PromptStepConfig,
    options?: WorkflowOptions,
  ): Promise<{ output: string; tokens: { total: number; input: number; output: number }; toolEvents: Array<{ toolName: string; toolInput: string; toolResult: string; timestamp: number }>; sessionId: string | null }> {
    return new Promise((resolve, reject) => {
      // Interpolate variables into the prompt
      const variables = this.workflowVariables.get(workflow.id) ?? {};
      const interpolatedPrompt = this.interpolatePrompt(config.prompt, variables);

      const env: Record<string, string | undefined> = { ...getShellEnv() };
      delete env.CLAUDECODE;

      const perms = this.resolvePermissions(config);
      const permissionDenials: Array<{ toolName: string; message: string; timestamp: number }> = [];
      const args = [
        '-p', interpolatedPrompt,
        '--output-format', 'stream-json',
        '--verbose',
        '--include-partial-messages',
        '--permission-mode', 'acceptEdits',
        perms.flag, perms.value,
      ];


      // Session chaining: resume from previous step's session (default: true)
      const shouldResume = config.resumeFromPrevious !== false; // default true
      if (shouldResume) {
        // Find the previous step's session ID by looking at completed steps
        const allSteps = this.db.getStepsForWorkflow(workflow.id);
        const stepDef = JSON.parse(step.dependsOnJson || '[]') as string[];
        // Find the most recent completed dependency step with a session ID
        for (const depId of stepDef) {
          const depStep = allSteps.find((s) => s.stepDefId === depId && s.sessionId);
          if (depStep?.sessionId) {
            args.push('--resume', depStep.sessionId);
            console.log(`[WorkflowEngine] Resuming session ${depStep.sessionId} from step "${depStep.name}"`);
            break;
          }
        }
      }

      // Inject skill body via system prompt if configured
      if (config.skillBody) {
        args.push('--append-system-prompt', config.skillBody);
      }

      // Model: step config > workflow options > default
      const model = config.model ?? options?.model;
      if (model) {
        args.push('--model', model);
      }

      // Timeout
      const timeoutMs = config.timeoutMs ?? 900_000; // default 15 min (SDP + deploy can take a while)

      console.log(
        `[WorkflowEngine] Spawning claude for step "${step.name}" ` +
        `prompt="${interpolatedPrompt.slice(0, 80)}${interpolatedPrompt.length > 80 ? '...' : ''}"`,
      );

      // Use run directory (isolated per run, with symlinks to project config)
      // Fall back to project dir or home
      const workflowRecord = this.db.getWorkflow(workflow.id);
      const cwd = workflowRecord?.runDir || options?.projectDir || process.env.HOME || getTempDir();

      // Explicitly pass MCP config with --strict-mcp-config to force loading in -p mode
      // Without --strict-mcp-config, MCP servers don't load in headless mode
      // See: https://github.com/anthropics/claude-code/issues/5037
      const mcpConfigPath = path.join(cwd, '.mcp.json');
      if (fs.existsSync(mcpConfigPath)) {
        args.push('--strict-mcp-config', '--mcp-config', mcpConfigPath);
        console.log(`[WorkflowEngine] Passing --strict-mcp-config --mcp-config ${mcpConfigPath}`);
      }

      const child = spawn('claude', args, {
        cwd,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      this.activeProcesses.set(step.id, child);

      // Set up asset interceptor for this step
      const interceptor = this.assetInterceptors.get(workflow.id);
      if (interceptor) {
        interceptor.setStep(step.id);
      }

      let streamText = '';
      let finalResultText = '';
      let stderrBuf = '';
      let currentToolName = '';
      let currentToolInput = '';
      let currentToolResult = '';
      let totalTokens = 0;
      let inputTokens = 0;
      let outputTokens = 0;
      let capturedSessionId: string | null = null;
      const toolEvents: Array<{ toolName: string; toolInput: string; toolResult: string; timestamp: number }> = [];
      let textDeltaBuffer = '';
      const urlSeenThisStep = new Set<string>();

      // Timeout handler
      const timeoutHandle = setTimeout(() => {
        console.warn(
          `[WorkflowEngine] Step "${step.name}" timed out after ${timeoutMs}ms`,
        );
        this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
          workflowId: workflow.id,
          stepId: step.id,
          chunk: `\n[TIMEOUT] Exceeded ${timeoutMs / 1000}s limit\n`,
        });
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* ignore */ }
      }, timeoutMs);

      // Parse stream-json output line by line
      const rl = readline.createInterface({ input: child.stdout!, crlfDelay: Infinity });

      let lineCount = 0;

      rl.on('line', (line: string) => {
        if (!line.trim()) return;
        lineCount++;

        let raw: Record<string, unknown>;
        try {
          raw = JSON.parse(line);
        } catch {
          // Non-JSON line (verbose status, MCP startup, etc.) — broadcast as output
          console.log(`[WorkflowEngine] [${step.name}] non-json: ${line.slice(0, 120)}`);
          this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
            workflowId: workflow.id,
            stepId: step.id,
            chunk: line + '\n',
          });
          streamText += line + '\n';
          this.scanForUrls(workflow, step, line, urlSeenThisStep);
          return;
        }

        const event = raw.type === 'stream_event'
          ? (raw.event as Record<string, unknown>) ?? raw
          : raw;

        // Capture session_id from any event that has it
        if (!capturedSessionId && raw.session_id) capturedSessionId = raw.session_id as string;
        const type = event.type as string | undefined;

        if (type === 'content_block_delta') {
          const delta = event.delta as Record<string, unknown> | undefined;
          if (delta?.type === 'text_delta' && typeof delta.text === 'string') {
            streamText += delta.text;
            this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
              workflowId: workflow.id,
              stepId: step.id,
              chunk: delta.text,
            });
            textDeltaBuffer += delta.text;
            if (textDeltaBuffer.length > 500) {
              this.scanForUrls(workflow, step, textDeltaBuffer, urlSeenThisStep);
              textDeltaBuffer = '';
            }
          } else if (delta?.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            currentToolInput += delta.partial_json;
          } else if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
              workflowId: workflow.id,
              stepId: step.id,
              chunk: delta.thinking,
            });
          }
        } else if (type === 'content_block_start') {
          const block = event.content_block as Record<string, unknown> | undefined;
          if (block?.type === 'tool_use') {
            currentToolName = (block.name as string) || 'unknown';
            currentToolInput = '';
            this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
              workflowId: workflow.id,
              stepId: step.id,
              chunk: `\n[Tool] ${currentToolName}\n`,
            });
          } else if (block?.type === 'thinking') {
            this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
              workflowId: workflow.id,
              stepId: step.id,
              chunk: '\n[Thinking...]\n',
            });
          }
        } else if (type === 'content_block_stop') {
          if (currentToolName && currentToolInput) {
            // Tool use completed — process through asset interceptor
            this.processToolForAssets(workflow, step, {
              toolName: currentToolName,
              toolInput: currentToolInput,
              toolResult: null, // result comes in 'assistant' event
            });
            toolEvents.push({
              toolName: currentToolName,
              toolInput: currentToolInput,
              toolResult: '', // result comes later
              timestamp: Date.now(),
            });
          }
          currentToolName = '';
          currentToolInput = '';
        } else if (type === 'assistant' || type === 'tool_result' || type === 'user') {
          // Extract tool results from messages (can come as 'assistant', 'user', or 'tool_result' type)
          const content = (event.content as Array<Record<string, unknown>>)
            ?? (Array.isArray(event) ? event : null);

          // Helper to process a tool result text
          const processToolResult = (resultText: string, toolUseId?: string, toolName?: string) => {
            currentToolResult = resultText;
            // Backfill the most recent tool event that has no result yet
            for (let i = toolEvents.length - 1; i >= 0; i--) {
              if (toolEvents[i].toolResult === '') {
                toolEvents[i].toolResult = resultText;
                break;
              }
            }
            const lines = resultText.split('\n');
            const preview = lines.slice(0, 3).join('\n');
            const suffix = lines.length > 3 ? `\n  ... (${lines.length - 3} more lines)` : '';
            this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
              workflowId: workflow.id,
              stepId: step.id,
              chunk: `  -> ${preview}${suffix}\n`,
            });
            if (toolUseId) {
              this.processToolForAssets(workflow, step, {
                toolName: String(toolName ?? currentToolName ?? 'unknown'),
                toolInput: currentToolInput,
                toolResult: resultText,
              });
            }
            this.scanForUrls(workflow, step, resultText, urlSeenThisStep);
          };

          // Direct tool_result event (top-level)
          if (type === 'tool_result') {
            const resultContent = (event.content as string) || (event.output as string) || '';
            if (resultContent) processToolResult(resultContent);
          }

          // Content array with tool_result blocks
          if (Array.isArray(content)) {
            for (const block of content) {
              if (block.type === 'tool_result') {
                const resultContent = block.content as string | Array<Record<string, unknown>> | undefined;
                let resultText = '';
                if (typeof resultContent === 'string') {
                  resultText = resultContent;
                } else if (Array.isArray(resultContent)) {
                  resultText = resultContent
                    .filter((c) => c.type === 'text')
                    .map((c) => c.text as string)
                    .join('\n');
                }
                if (resultText) {
                  processToolResult(resultText, block.tool_use_id as string, block.name as string);
                }
              }
            }
          }
        } else if (type === 'result') {
          const text = (event.result as string) || (event.text as string) || '';
          if (text) {
            finalResultText = text;
            this.scanForUrls(workflow, step, text, urlSeenThisStep);
          }

          // Capture session_id for --resume chaining
          const sid = (event.session_id as string) || (raw.session_id as string);
          if (sid) capturedSessionId = sid;

          // Extract token usage from result event
          const usage = event.usage as Record<string, number> | undefined;
          if (usage) {
            inputTokens = usage.input_tokens ?? 0;
            outputTokens = usage.output_tokens ?? 0;
            totalTokens = inputTokens + outputTokens;
          }

          this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
            workflowId: workflow.id,
            stepId: step.id,
            chunk: '\n[Done]\n',
          });
        } else if (type === 'error') {
          const errorMsg = ((event.error as Record<string, unknown>)?.message as string)
            || (event.message as string)
            || JSON.stringify(event);
          this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
            workflowId: workflow.id,
            stepId: step.id,
            chunk: `\n[Error] ${errorMsg}\n`,
          });
          // Detect permission denials in error messages
          this.checkPermissionDenial(errorMsg, workflow.id, step.id, perms, permissionDenials, currentToolName);
        }

        // Check tool results for permission denial patterns
        if (currentToolResult) {
          this.checkPermissionDenial(currentToolResult, workflow.id, step.id, perms, permissionDenials, currentToolName);
          currentToolResult = '';
        }
      });

      child.stderr?.on('data', (data: Buffer) => {
        const text = data.toString();
        stderrBuf += text;
        // Broadcast stderr as visible output so user sees Claude's progress
        const lines = text.split('\n').filter((l: string) => l.trim());
        for (const line of lines) {
          this.broadcast(IPC_CHANNELS.WORKFLOW_STEP_STREAM, {
            workflowId: workflow.id,
            stepId: step.id,
            chunk: `[stderr] ${line}\n`,
          });
          streamText += `[stderr] ${line}\n`;
          this.scanForUrls(workflow, step, line, urlSeenThisStep);
          this.checkPermissionDenial(line, workflow.id, step.id, perms, permissionDenials, currentToolName);
          // Detect permission prompts (asking for approval, not yet denied)
          for (const pattern of WorkflowEngine.PERMISSION_PROMPT_PATTERNS) {
            if (pattern.test(line)) {
              this.broadcast(IPC_CHANNELS.WORKFLOW_PERMISSION_PROMPT, {
                workflowId: workflow.id,
                stepId: step.id,
                prompt: line,
                timestamp: Date.now(),
              });
              break;
            }
          }
        }
      });

      child.on('close', (code) => {
        clearTimeout(timeoutHandle);
        this.activeProcesses.delete(step.id);

        // Flush remaining text_delta buffer for URL scanning
        if (textDeltaBuffer) {
          this.scanForUrls(workflow, step, textDeltaBuffer, urlSeenThisStep);
          textDeltaBuffer = '';
        }

        console.log(`[WorkflowEngine] Step "${step.name}" closed with code ${code}, received ${lineCount} stdout lines, ${stderrBuf.length} stderr bytes`);

        const output = finalResultText || streamText || '';
        const isTimeout = code === null && !output;

        if (isTimeout) {
          reject(new Error(`Step "${step.name}" timed out`));
          return;
        }

        if (code !== 0 && !output) {
          reject(new Error(
            `Step "${step.name}" exited with code ${code}. ` +
            (stderrBuf ? `stderr: ${stderrBuf.slice(0, 500)}` : ''),
          ));
          return;
        }

        resolve({
          output,
          tokens: { total: totalTokens, input: inputTokens, output: outputTokens },
          toolEvents,
          sessionId: capturedSessionId,
        });
      });

      child.on('error', (err) => {
        clearTimeout(timeoutHandle);
        this.activeProcesses.delete(step.id);
        reject(new Error(`Failed to spawn claude for step "${step.name}": ${err.message}`));
      });
    });
  }

  /**
   * Run a gate step — check if conditions are met based on prior step outcomes.
   * If the gate fails, throws an error which marks the step as failed.
   */
  private async executeGateStep(
    workflow: Workflow,
    step: WorkflowStep,
    config: GateStepConfig,
  ): Promise<void> {
    const steps = this.db.getStepsForWorkflow(workflow.id);
    const stepByDefId = new Map(steps.map((s) => [s.stepDefId, s]));

    const sourceSteps = config.sourceSteps.map((id) => stepByDefId.get(id)).filter(Boolean) as WorkflowStep[];

    switch (config.condition) {
      case 'all_passed': {
        const allPassed = sourceSteps.every((s) => s.status === 'completed');
        if (!allPassed) {
          const failed = sourceSteps.filter((s) => s.status !== 'completed').map((s) => s.name);
          throw new Error(`Gate failed: not all source steps passed. Failed: ${failed.join(', ')}`);
        }
        this.db.updateStep(step.id, {
          outputText: `Gate passed: all ${sourceSteps.length} source steps completed.`,
        });
        break;
      }

      case 'any_passed': {
        const anyPassed = sourceSteps.some((s) => s.status === 'completed');
        if (!anyPassed) {
          throw new Error('Gate failed: no source steps passed.');
        }
        const passed = sourceSteps.filter((s) => s.status === 'completed').map((s) => s.name);
        this.db.updateStep(step.id, {
          outputText: `Gate passed: ${passed.length}/${sourceSteps.length} steps completed (${passed.join(', ')}).`,
        });
        break;
      }

      case 'score_above': {
        const threshold = config.threshold ?? 5;
        const stepsWithScores = sourceSteps.filter((s) => s.score !== null);
        if (stepsWithScores.length === 0) {
          throw new Error('Gate failed: no source steps have scores.');
        }
        const avgScore =
          stepsWithScores.reduce((sum, s) => sum + (s.score ?? 0), 0) / stepsWithScores.length;
        if (avgScore < threshold) {
          throw new Error(
            `Gate failed: average score ${avgScore.toFixed(2)} is below threshold ${threshold}.`,
          );
        }
        this.db.updateStep(step.id, {
          outputText: `Gate passed: average score ${avgScore.toFixed(2)} >= threshold ${threshold}.`,
          score: avgScore,
        });
        break;
      }

      default: {
        throw new Error(`Unknown gate condition: ${config.condition}`);
      }
    }
  }

  /**
   * Run an aggregate step — compute composite score from all completed steps.
   */
  private async executeAggregateStep(
    workflow: Workflow,
    step: WorkflowStep,
    config: AggregateStepConfig,
  ): Promise<void> {
    const allSteps = this.db.getStepsForWorkflow(workflow.id);

    // If an eval_suite step exists with Python evaluator results, use those
    // instead of the Skillforge heuristic scoring. The evaluator's 5-level
    // pyramid is more rigorous (per MLflow eval best practices research).
    const evalStep = allSteps.find((s: any) => s.type === 'eval_suite' && s.outputJson);
    if (evalStep?.outputJson) {
      try {
        const evalResult = JSON.parse(evalStep.outputJson);
        if (evalResult.composite_score !== undefined && evalResult.levels) {
          // Map evaluator levels to Skillforge dimension names
          const levels = evalResult.levels as Record<string, { score: number }>;
          const dimensions = {
            assetCompleteness: (levels.output?.score ?? 0.5) * 10,
            deploymentSuccess: (levels.integration?.score ?? 0.5) * 10,
            runtimeCorrectness: (levels.thinking?.score ?? 0.5) * 10,
            codeQuality: (levels.static?.score ?? 0.5) * 10,
            promptAdherence: (levels.unit?.score ?? 0.5) * 10,
            efficiency: 5,
          };
          const overall = evalResult.composite_score * 10;
          const stepScores: Record<string, number> = {};
          for (const [k, v] of Object.entries(levels)) {
            stepScores[k] = (v as any).score * 10;
          }
          const score: CompositeScore = { overall, dimensions, weights: DEFAULT_WEIGHTS, stepScores };

          this.db.updateStep(step.id, {
            outputJson: JSON.stringify(score),
            score: score.overall,
            scoreDetailsJson: JSON.stringify(score.dimensions),
          });
          this.db.updateWorkflow(workflow.id, {
            compositeScore: score.overall,
            scoreBreakdownJson: JSON.stringify(score),
          });
          return;
        }
      } catch { /* fall through to heuristic */ }
    }

    const assets = this.db.getAssetsForWorkflow(workflow.id);

    // Filter to included steps (or all if not specified)
    const includeSet = config.includeSteps
      ? new Set(config.includeSteps)
      : null;
    const relevantSteps = includeSet
      ? allSteps.filter((s) => includeSet.has(s.stepDefId))
      : allSteps.filter((s) => s.id !== step.id); // exclude the aggregate step itself

    const weights = config.weights ?? DEFAULT_WEIGHTS;

    // Compute each dimension
    const totalAssets = assets.length;
    const assetCompleteness = totalAssets > 0
      ? Math.min((totalAssets / Math.max(relevantSteps.length, 1)) * 10, 10)
      : 0;

    const runnableAssets = assets.filter((a) =>
      ['pipeline', 'job', 'app', 'pipeline_run', 'job_run', 'bundle_run'].includes(a.assetType),
    );
    const succeededAssets = runnableAssets.filter((a) => a.runStatus === 'succeeded');
    const deploymentSuccess = runnableAssets.length > 0
      ? (succeededAssets.length / runnableAssets.length) * 10
      : 5; // default when no runnable assets

    // Runtime correctness: % of steps that completed successfully
    const completedSteps = relevantSteps.filter((s) => s.status === 'completed');
    const runtimeCorrectness = relevantSteps.length > 0
      ? (completedSteps.length / relevantSteps.length) * 10
      : 0;

    // Code quality: average of step scores that have them, or default 5
    const stepsWithScores = relevantSteps.filter((s) => s.score !== null);
    const codeQuality = stepsWithScores.length > 0
      ? stepsWithScores.reduce((sum, s) => sum + (s.score ?? 0), 0) / stepsWithScores.length
      : 5;

    // Prompt adherence: default 0 weight (requires judge step, Phase 3)
    const promptAdherence = 5;

    // Efficiency: normalized based on total time
    const totalMs = relevantSteps.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);
    const maxExpectedMs = relevantSteps.length * 300_000; // 5 min per step
    const efficiency = maxExpectedMs > 0
      ? Math.max(0, Math.min(10, (1 - totalMs / maxExpectedMs) * 10))
      : 5;

    const dimensions = {
      assetCompleteness,
      deploymentSuccess,
      runtimeCorrectness,
      codeQuality,
      promptAdherence,
      efficiency,
    };

    const overall =
      dimensions.assetCompleteness * weights.assetCompleteness +
      dimensions.deploymentSuccess * weights.deploymentSuccess +
      dimensions.runtimeCorrectness * weights.runtimeCorrectness +
      dimensions.codeQuality * weights.codeQuality +
      dimensions.promptAdherence * weights.promptAdherence +
      dimensions.efficiency * weights.efficiency;

    const stepScores: Record<string, number> = {};
    for (const s of relevantSteps) {
      stepScores[s.stepDefId] = s.score ?? (s.status === 'completed' ? 7 : 0);
    }

    const score: CompositeScore = {
      overall: Math.round(overall * 100) / 100,
      dimensions,
      weights,
      stepScores,
    };

    this.db.updateStep(step.id, {
      outputJson: JSON.stringify(score),
      score: score.overall,
      scoreDetailsJson: JSON.stringify(score.dimensions),
    });

    this.db.updateWorkflow(workflow.id, {
      compositeScore: score.overall,
      scoreBreakdownJson: JSON.stringify(score),
    });
  }

  /**
   * Run a validation step — validate detected assets using the ValidatorRegistry.
   * If no registry is configured, returns a neutral score with a skip message.
   */
  private async executeValidationStep(
    workflow: Workflow,
    step: WorkflowStep,
    config: ValidationStepConfig,
  ): Promise<{ summary: string; score: number; checks: Array<{ name: string; passed: boolean; expected: string; actual: string }> }> {
    if (!this.validatorRegistry) {
      return {
        summary: 'Validation skipped: no validator registry configured',
        score: 5,
        checks: [],
      };
    }

    // Before validating, scan for any assets we may have missed
    // (terraform state from bundle deploys, files in subdirectories)
    const workflowRecord = this.db.getWorkflow(workflow.id);
    if (workflowRecord?.runDir) {
      try {
        const tfAssets = parseTerraformState(
          workflowRecord.runDir,
          workflow.id,
          step.id,
          null,
        );
        for (const asset of tfAssets) {
          try {
            this.db.createAsset(asset as any);
            this.broadcast(IPC_CHANNELS.WORKFLOW_ASSET_DETECTED, {
              workflowId: workflow.id,
              asset,
            });
          } catch { /* duplicate — already exists */ }
        }
        if (tfAssets.length > 0) {
          console.log(`[WorkflowEngine] Validation: found ${tfAssets.length} assets from terraform state`);
        }
      } catch { /* ignore tfstate errors */ }
    }

    const assets = config.autoDetect
      ? this.db.getAssetsForWorkflow(workflow.id)
      : [];

    const allChecks: Array<{ name: string; passed: boolean; expected: string; actual: string }> = [];

    // Auto-detect mode: validate all detected assets
    if (config.autoDetect && assets.length > 0) {
      for (const asset of assets) {
        const result = await this.validatorRegistry.validateAsset(asset);
        allChecks.push(...result.checks);

        // Update asset validation status in DB
        this.db.updateAsset(asset.id, {
          validatedAt: Date.now(),
          validationPassed: result.passed,
          validationDetailsJson: JSON.stringify(result),
          runStatus: result.passed ? 'succeeded' : 'failed',
        });

        this.broadcast(IPC_CHANNELS.WORKFLOW_ASSET_VALIDATED, {
          workflowId: workflow.id,
          assetId: asset.id,
          passed: result.passed,
        });
      }
    }

    // Explicit validators from config
    for (const validatorConfig of config.validators ?? []) {
      const result = await this.validatorRegistry.runValidator(validatorConfig, assets);
      allChecks.push(...result.checks);
    }

    const passedCount = allChecks.filter((c) => c.passed).length;
    const score = allChecks.length > 0 ? (passedCount / allChecks.length) * 10 : 5;
    const summary = `Validation: ${passedCount}/${allChecks.length} checks passed (score: ${score.toFixed(1)}/10)`;

    return { summary, score, checks: allChecks };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /**
   * Interpolate `{{step.<id>.output}}` variables in a prompt string.
   * Single-pass only to prevent injection (per design doc risk mitigation).
   */
  private interpolatePrompt(
    template: string,
    variables: Record<string, string>,
  ): string {
    return template
      // {{step.<id>.output}} — step output references
      .replace(
        /\{\{step\.(\w+)\.output\}\}/g,
        (_match, stepId: string) => variables[stepId] ?? _match,
      )
      // {{variable_name}} — plain variable references (e.g., {{run_prefix}})
      .replace(
        /\{\{(\w+)\}\}/g,
        (_match, varName: string) => variables[varName] ?? _match,
      );
  }

  /**
   * Scan text for Databricks workspace URLs and create detected assets for each.
   * Called from every output channel: streaming text, tool results, stderr, final result.
   */
  private scanForUrls(
    workflow: Workflow,
    step: WorkflowStep,
    text: string,
    seen: Set<string>,
  ): void {
    if (!text) return;

    // Match Databricks workspace URLs
    const urlPattern =
      /https?:\/\/[^\s"'<>]+(?:azuredatabricks\.net|cloud\.databricks\.com|gcp\.databricks\.com)[^\s"'<>)}\]]+/gi;

    let match;
    while ((match = urlPattern.exec(text)) !== null) {
      const url = match[0].replace(/[.,;:!?]+$/, ''); // trim trailing punctuation
      if (seen.has(url)) continue;
      seen.add(url);

      const assetType = this.classifyDatabricksUrl(url);
      const assetId = this.extractIdFromUrl(url);

      const asset: DetectedAsset = {
        id: randomUUID(),
        workflowId: workflow.id,
        stepId: step.id,
        assetType,
        assetId: assetId || url,
        assetName: this.extractNameFromUrl(url),
        createdByTool: 'url_detected',
        detectionLayer: 2,
        confidence: 'medium',
        createdAt: Date.now(),
        runStatus: 'unknown',
        validatedAt: null,
        validationPassed: null,
        validationDetailsJson: null,
        assetUrl: url,
      };

      try {
        this.db.createAsset(asset);
        this.broadcast(IPC_CHANNELS.WORKFLOW_ASSET_DETECTED, {
          workflowId: workflow.id,
          asset,
        });
      } catch { /* duplicate or other error */ }
    }
  }

  private classifyDatabricksUrl(url: string): AssetType {
    if (url.includes('/pipelines/') || url.includes('#pipeline/')) return 'pipeline';
    if (url.includes('/jobs/') || url.includes('#job/')) return 'job';
    if (url.includes('/sql/dashboards/') || url.includes('/dashboardsv3/')) return 'dashboard';
    if (url.includes('/workspace/') || url.includes('#notebook/')) return 'notebook';
    if (url.includes('/repos/')) return 'notebook';
    if (url.includes('/serving-endpoints/')) return 'serving_endpoint';
    if (url.includes('/apps/')) return 'app';
    return 'unknown';
  }

  private extractIdFromUrl(url: string): string {
    const idMatch = url.match(/\/([a-f0-9-]{36}|\d{10,})/);
    return idMatch ? idMatch[1] : url.split('/').pop() || url;
  }

  private extractNameFromUrl(url: string): string {
    try {
      const parsed = new URL(url);
      const segments = parsed.pathname.split('/').filter(Boolean);
      return segments[segments.length - 1] || url;
    } catch {
      return url;
    }
  }

  /** Process a tool event through the asset interceptor and persist any detected asset. */
  private processToolForAssets(
    workflow: Workflow,
    step: WorkflowStep,
    event: ToolEvent,
  ): void {
    try {
      const interceptor = this.assetInterceptors.get(workflow.id);
      if (!interceptor) return;

      const asset = interceptor.processToolEvent(event);
      if (!asset) return;

      // Persist to database (INSERT OR REPLACE handles duplicates)
      this.db.createAsset({
        id: asset.id,
        workflowId: workflow.id,
        stepId: step.id,
        assetType: asset.assetType,
        assetId: asset.assetId,
        assetName: asset.assetName,
        assetUrl: asset.assetUrl,
        createdByTool: asset.createdByTool,
        detectionLayer: asset.detectionLayer,
        confidence: asset.confidence,
        runStatus: asset.runStatus,
      });

      // Broadcast to UI
      this.broadcast(IPC_CHANNELS.WORKFLOW_ASSET_DETECTED, {
        workflowId: workflow.id,
        asset,
      });
    } catch (err) {
      console.warn('[WorkflowEngine] Failed to process tool for assets:', err);
    }
  }

  /** Set up an isolated run directory with symlinks to project config files. */
  private setupRunDirectory(runDir: string, projectDir: string): void {
    fs.mkdirSync(runDir, { recursive: true });

    // Symlink config dirs that Claude needs
    const symlinkTargets = ['.claude', '.ai-dev-kit'];
    for (const target of symlinkTargets) {
      const src = path.join(projectDir, target);
      const dest = path.join(runDir, target);
      try {
        if (fs.existsSync(src) && !fs.existsSync(dest)) {
          fs.symlinkSync(src, dest);
        }
      } catch (err) {
        console.warn(`[WorkflowEngine] Failed to symlink ${target}:`, err);
      }
    }

    // Copy .mcp.json (not symlink) and remove defer_loading so MCP tools
    // are available immediately in -p mode, not deferred
    const mcpSrc = path.join(projectDir, '.mcp.json');
    const mcpDest = path.join(runDir, '.mcp.json');
    try {
      if (fs.existsSync(mcpSrc) && !fs.existsSync(mcpDest)) {
        const mcpContent = JSON.parse(fs.readFileSync(mcpSrc, 'utf-8'));
        // Remove defer_loading from all servers so they load eagerly in -p mode
        for (const server of Object.values(mcpContent.mcpServers ?? mcpContent.servers ?? {}) as Array<Record<string, unknown>>) {
          delete server.defer_loading;
        }
        fs.writeFileSync(mcpDest, JSON.stringify(mcpContent, null, 2));
        console.log('[WorkflowEngine] Copied .mcp.json with defer_loading removed');
      }
    } catch (err) {
      // Fallback: just symlink
      try {
        if (fs.existsSync(mcpSrc) && !fs.existsSync(mcpDest)) {
          fs.symlinkSync(mcpSrc, mcpDest);
        }
      } catch { /* ignore */ }
      console.warn(`[WorkflowEngine] Failed to process .mcp.json, falling back to symlink:`, err);
    }

    console.log(`[WorkflowEngine] Run directory ready: ${runDir}`);
  }

  /**
   * Inject a skill into the run directory with proper isolation.
   *
   * If `.claude` in the run dir is a symlink (from setupRunDirectory), we replace
   * it with a real directory, selectively symlinking everything inside except the
   * `.claude/skills/<skillDirName>` we're injecting. This mirrors the isolation
   * pattern from SkillEvalEngine.prepareSkillDir().
   */
  private injectSkillIntoRunDir(
    runDir: string,
    projectDir: string,
    skillDirName: string,
    skillBody: string,
    excludeSkills?: string[],
    skillFiles?: Array<{ name: string; content: string }>,
  ): void {
    const claudeDir = path.join(runDir, '.claude');

    try {
      // If .claude is a symlink, replace it with a real directory
      if (fs.existsSync(claudeDir) && fs.lstatSync(claudeDir).isSymbolicLink()) {
        const originalClaudeDir = fs.realpathSync(claudeDir);
        fs.unlinkSync(claudeDir);
        fs.mkdirSync(claudeDir, { recursive: true });

        // Symlink all entries from the original .claude EXCEPT skills/
        // (we'll handle skills separately for isolation)
        if (fs.existsSync(originalClaudeDir)) {
          const entries = fs.readdirSync(originalClaudeDir, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.name === 'skills') continue; // handle separately
            const src = path.join(originalClaudeDir, entry.name);
            const dest = path.join(claudeDir, entry.name);
            try {
              fs.symlinkSync(src, dest, entry.isDirectory() ? 'dir' : 'file');
            } catch { /* skip on error */ }
          }
        }

        // Skills directory: inject > project > user priority
        // - Injected skill overwrites any installed version with the same name
        // - All OTHER skills are symlinked (they provide useful context like databricks-bundles, databricks-jobs, etc.)
        const originalSkillsDir = path.join(originalClaudeDir, 'skills');
        const targetSkillsDir = path.join(claudeDir, 'skills');
        fs.mkdirSync(targetSkillsDir, { recursive: true });

        if (fs.existsSync(originalSkillsDir)) {
          const excludeSet = new Set([skillDirName, ...(excludeSkills ?? [])]);
          const skillEntries = fs.readdirSync(originalSkillsDir, { withFileTypes: true });
          for (const entry of skillEntries) {
            // Skip the injected skill AND any explicitly excluded skills
            if (excludeSet.has(entry.name)) {
              console.log(`[WorkflowEngine] Excluding skill "${entry.name}" from run dir`);
              continue;
            }
            const src = path.join(originalSkillsDir, entry.name);
            const dest = path.join(targetSkillsDir, entry.name);
            try {
              fs.symlinkSync(src, dest, entry.isDirectory() ? 'dir' : 'file');
            } catch { /* skip on error */ }
          }
        }

        console.log(`[WorkflowEngine] Skill priority: inject "${skillDirName}" > project > user (other skills symlinked)`);
      } else {
        // .claude doesn't exist or is a real directory — just ensure skills dir exists
        const targetSkillsDir = path.join(claudeDir, 'skills');
        fs.mkdirSync(targetSkillsDir, { recursive: true });
      }

      // Write the injected skill — all files if available, or just SKILL.md
      // Skip writing if no actual skill body (e.g., exclude-only isolation)
      if (skillBody) {
        const skillDir = path.join(claudeDir, 'skills', skillDirName);
        fs.mkdirSync(skillDir, { recursive: true });

        if (skillFiles && skillFiles.length > 0) {
          // Write ALL skill files (SKILL.md, references/*, etc.)
          for (const file of skillFiles) {
            const filePath = path.join(skillDir, file.name);
            const fileDir = path.dirname(filePath);
            fs.mkdirSync(fileDir, { recursive: true });
            fs.writeFileSync(filePath, file.content, 'utf-8');
          }
          console.log(`[WorkflowEngine] Injected skill "${skillDirName}" (${skillFiles.length} files) into run dir: ${runDir}`);
        } else {
          // Fallback: just write SKILL.md
          fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillBody, 'utf-8');
          console.log(`[WorkflowEngine] Injected skill "${skillDirName}" (SKILL.md only, ${skillBody.length} chars) into run dir: ${runDir}`);
        }
      } else {
        console.log(`[WorkflowEngine] Isolation only (no skill injected), excluded: ${excludeSkills?.join(', ')}`);
      }
    } catch (err) {
      console.warn(`[WorkflowEngine] Failed to inject skill "${skillDirName}":`, err);
    }
  }

  /** Broadcast an IPC event to all BrowserWindow instances.
   *  Automatically injects `side` field ('a' | 'b') for workflows in A/B comparisons,
   *  and emits a dedicated WORKFLOW_COMPARISON_PROGRESS event for split-pane rendering.
   */
  private broadcast(channel: string, data: unknown): void {
    let enrichedData = data;

    // If data has a workflowId and the workflow is part of a comparison, inject `side`
    if (data && typeof data === 'object' && 'workflowId' in data) {
      const workflowId = (data as { workflowId: string }).workflowId;
      const side = this.comparisonSides.get(workflowId);
      if (side) {
        enrichedData = { ...data as Record<string, unknown>, side };
      }
    }

    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(channel, enrichedData);

      // Also emit comparison-progress for workflow step events so the split-pane UI can listen on one channel
      if (enrichedData && typeof enrichedData === 'object' && 'side' in (enrichedData as Record<string, unknown>)) {
        win.webContents.send(IPC_CHANNELS.WORKFLOW_COMPARISON_PROGRESS, enrichedData);
      }
    }
  }

  /** Save a checkpoint after a step completes. */
  private saveCheckpoint(workflow: Workflow, stepDefId: string): void {
    const variables = this.workflowVariables.get(workflow.id) ?? {};
    const interceptor = this.assetInterceptors.get(workflow.id);
    const assets = interceptor?.getAssets() ?? [];

    this.db.saveCheckpoint({
      workflowId: workflow.id,
      stepDefId,
      stateJson: JSON.stringify({
        variables,
        assetIds: assets.map((a) => a.id),
        completedAt: Date.now(),
      }),
    });

    this.broadcast(IPC_CHANNELS.WORKFLOW_CHECKPOINT, {
      workflowId: workflow.id,
      stepDefId,
    });
  }

  /** Clean up in-memory state for a completed/cancelled workflow. */
  private cleanup(workflowId: string): void {
    this.workflowVariables.delete(workflowId);
    this.assetInterceptors.delete(workflowId);
    this.activeWorkflows.delete(workflowId);
    this.comparisonSides.delete(workflowId);
  }
}
