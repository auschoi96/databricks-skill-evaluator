import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';
import * as fs from 'node:fs';
import { IPC_CHANNELS } from '../shared/types';
import type { Prompt, PromptFilters, WorkflowDefinition, WorkflowOptions, WorkflowFilters, WorkflowTemplateFilters, GroundTruthCreateInput } from '../shared/types';
import { ConfigManager } from './services/ConfigManager';
import { PromptDatabase } from './services/PromptDatabase';
import { scanSkills } from './services/SkillScanner';
import { WorkflowDatabase } from './services/WorkflowDatabase';
import { WorkflowEngine } from './services/WorkflowEngine';
import { SkillVersionTracker } from './services/SkillVersionTracker';
import { ValidatorRegistry, DatabricksAuthResolver, PipelineValidator, JobValidator, DashboardValidator, TableValidator, WorkspaceValidator, BundleValidator } from './services/validators';
import { GroundTruthEngine } from './services/GroundTruthEngine';
import { WorkflowJudge } from './services/WorkflowJudge';
import { generateEvalMCPConfig, mergeEvaluatorIntoMcpJson } from './services/EvaluatorMCPConfig';
import { getShellEnv } from './services/ShellEnv';

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
try { if (require('electron-squirrel-startup')) app.quit(); } catch { /* not on Windows */ }

declare const MAIN_WINDOW_VITE_DEV_SERVER_URL: string | undefined;
declare const MAIN_WINDOW_VITE_NAME: string;

let mainWindow: BrowserWindow | null = null;
let configManager: ConfigManager | null = null;
let promptDb: PromptDatabase | null = null;
let workflowDb: WorkflowDatabase | null = null;
let workflowEngine: WorkflowEngine | null = null;
let groundTruthEngine: GroundTruthEngine | null = null;
let workflowJudge: WorkflowJudge | null = null;

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 12, y: 12 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`)
    );
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function initConfigManager(): void {
  configManager = new ConfigManager();
  configManager.registerIPC();
  console.log('[main] ConfigManager initialized');
}

function initSkillsScanner(): void {
  console.log('[main] Skills scanner initialized');

  ipcMain.handle(IPC_CHANNELS.SKILLS_SCAN, (_event, projectDir?: string) => {
    return scanSkills(projectDir || app.getAppPath());
  });

  ipcMain.handle(IPC_CHANNELS.SKILLS_GET_BODY, async (_event, filePath: string) => {
    try {
      return fs.readFileSync(filePath, 'utf-8');
    } catch {
      return '';
    }
  });
}

function initPromptDatabase(): void {
  promptDb = new PromptDatabase();
  console.log('[main] PromptDatabase initialized');

  ipcMain.handle(IPC_CHANNELS.PROMPT_CREATE, (_event, input: Partial<Prompt> & { title: string; body: string }) => {
    return promptDb!.createPrompt(input);
  });

  ipcMain.handle(IPC_CHANNELS.PROMPT_GET, (_event, id: string) => {
    return promptDb!.getPrompt(id);
  });

  ipcMain.handle(IPC_CHANNELS.PROMPT_LIST, (_event, filters?: PromptFilters) => {
    return promptDb!.listPrompts(filters);
  });

  ipcMain.handle(IPC_CHANNELS.PROMPT_UPDATE, (_event, id: string, updates: Partial<Prompt>) => {
    return promptDb!.updatePrompt(id, updates);
  });

  ipcMain.handle(IPC_CHANNELS.PROMPT_DELETE, (_event, id: string) => {
    return promptDb!.deletePrompt(id);
  });

  ipcMain.handle(IPC_CHANNELS.PROMPT_INCREMENT_USAGE, (_event, id: string) => {
    return promptDb!.incrementUsage(id);
  });

  ipcMain.handle(IPC_CHANNELS.PROMPT_GET_CATEGORIES, () => {
    return promptDb!.getCategories();
  });
}

function initWorkflow(): void {
  workflowDb = new WorkflowDatabase();
  const versionTracker = new SkillVersionTracker(workflowDb);
  workflowEngine = new WorkflowEngine(workflowDb, undefined, versionTracker);
  console.log('[main] Workflow engine initialized (with SkillVersionTracker)');

  // Initialize validator registry
  const validatorRegistry = new ValidatorRegistry();
  validatorRegistry.registerValidator(new PipelineValidator());
  validatorRegistry.registerValidator(new JobValidator());
  validatorRegistry.registerValidator(new DashboardValidator());
  validatorRegistry.registerValidator(new TableValidator());
  validatorRegistry.registerValidator(new WorkspaceValidator());
  validatorRegistry.registerValidator(new BundleValidator());

  // Try to resolve Databricks auth at startup (may succeed if env vars or PAT are set)
  const configProjectDir = configManager?.getConfig()?.defaultProjectDir;
  const auth = DatabricksAuthResolver.resolve(undefined, configProjectDir);
  if (auth) {
    validatorRegistry.setAuth(auth);
    console.log(`[main] Databricks auth resolved: ${auth.host}`);
  } else {
    console.warn('[main] No Databricks auth found at startup — will retry per-workflow with project dir');
  }

  workflowEngine.setValidatorRegistry(validatorRegistry);

  // Give the engine access to config for permission profiles
  if (configManager) {
    workflowEngine.setConfigManager(configManager);
  }

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_START, async (_event, definition: WorkflowDefinition, options?: WorkflowOptions) => {
    // Re-resolve auth with the project dir so we pick up .mcp.json profile
    if (options?.projectDir) {
      const projectAuth = DatabricksAuthResolver.resolve(undefined, options.projectDir);
      if (projectAuth) {
        validatorRegistry.setAuth(projectAuth);
        console.log(`[main] Databricks auth refreshed for project: ${projectAuth.host}`);
      }
    }
    return workflowEngine!.startWorkflow(definition, options);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_RESUME, async (_event, workflowId: string) => {
    return workflowEngine!.resumeWorkflow(workflowId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_CANCEL, async (_event, workflowId: string) => {
    return workflowEngine!.cancelWorkflow(workflowId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_RERUN_STEP, async (_event, workflowId: string, stepDefId: string) => {
    return workflowEngine!.rerunStep(workflowId, stepDefId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_SEND_INPUT, async (_event, workflowId: string, stepId: string, text: string) => {
    return workflowEngine!.sendInput(workflowId, stepId, text);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET, (_event, workflowId: string) => {
    return workflowDb!.getWorkflow(workflowId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_LIST, (_event, filters?: WorkflowFilters) => {
    return workflowDb!.listWorkflows(filters);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_DELETE, (_event, workflowId: string) => {
    return workflowDb!.deleteWorkflow(workflowId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_STEPS, (_event, workflowId: string) => {
    return workflowDb!.getStepsForWorkflow(workflowId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_STEP, (_event, stepId: string) => {
    return workflowDb!.getStep(stepId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_ASSETS, (_event, workflowId: string) => {
    return workflowDb!.getAssetsForWorkflow(workflowId);
  });

  // Skill files from run directory
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_SKILL_FILES, (_event, workflowId: string) => {
    const workflow = workflowDb!.getWorkflow(workflowId);
    if (!workflow?.runDir) return [];
    const skillsDir = path.join(workflow.runDir, '.claude', 'skills');
    if (!fs.existsSync(skillsDir)) return [];
    const files: Array<{ name: string; content: string }> = [];
    const entries = fs.readdirSync(skillsDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const fullPath = path.join(skillsDir, entry.name);
      // Only read the injected skill (non-symlink), not all symlinked skills
      if (fs.lstatSync(fullPath).isSymbolicLink()) continue;
      const readDir = (dir: string, prefix: string) => {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          const itemPath = path.join(dir, item.name);
          const rel = prefix ? `${prefix}/${item.name}` : item.name;
          if (item.isDirectory()) readDir(itemPath, rel);
          else if (!item.name.match(/\.(png|svg|jpg|gif|ico)$/i)) {
            try { files.push({ name: rel, content: fs.readFileSync(itemPath, 'utf-8') }); } catch {}
          }
        }
      };
      readDir(fullPath, '');
    }
    return files;
  });

  // Score
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_SCORE, (_event, workflowId: string) => {
    const workflow = workflowDb!.getWorkflow(workflowId);
    if (!workflow?.scoreBreakdownJson) return null;
    try { return JSON.parse(workflow.scoreBreakdownJson); } catch { return null; }
  });

  // Templates
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_SAVE_TEMPLATE, async (_event, definition: WorkflowDefinition) => {
    return workflowDb!.createTemplate({
      name: definition.name,
      description: definition.description,
      definitionJson: JSON.stringify(definition),
      category: 'custom',
      tags: [],
    });
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_LIST_TEMPLATES, (_event, filters?: WorkflowTemplateFilters) => {
    return workflowDb!.listTemplates(filters);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_DELETE_TEMPLATE, (_event, templateId: string) => {
    return workflowDb!.deleteTemplate(templateId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_TEMPLATE, (_event, id: string) => {
    return workflowDb!.getTemplate(id);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_UPDATE_TEMPLATE, (_event, id: string, updates: Partial<Pick<import('../shared/types').WorkflowTemplate, 'name' | 'description' | 'category' | 'tags' | 'definitionJson'>>) => {
    return workflowDb!.updateTemplate(id, updates);
  });

  // A/B Comparison
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_START_COMPARISON, async (_event, definition: WorkflowDefinition, skillA: { id: string; name: string; body?: string; dirName?: string; source?: string; files?: Array<{ name: string; content: string }> }, skillB: { id: string; name: string; body?: string; dirName?: string; source?: string; files?: Array<{ name: string; content: string }> }, projectDir?: string) => {
    return workflowEngine!.startComparisonWorkflow(definition, skillA, skillB, { projectDir });
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_COMPARISON, (_event, id: string) => {
    return workflowDb!.getComparison(id);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_LIST_COMPARISONS, () => {
    return workflowDb!.listComparisons();
  });

  // Analytics
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_STATS, () => {
    return workflowDb!.getWorkflowAggregateStats();
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_COST_SUMMARY, (_event, workflowId: string) => {
    return workflowDb!.getCostSummary(workflowId);
  });

  // Quick Eval & Summary
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_QUICK_EVAL, async (_event, options) => {
    return workflowEngine!.startQuickEval(options);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GENERATE_SUMMARY, async (_event, comparisonId: string) => {
    return workflowEngine!.generateComparisonSummary(comparisonId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_SUMMARY, (_event, comparisonId: string) => {
    return workflowDb!.getComparisonSummary(comparisonId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_SAVE_DRAFT, async (_event, comparisonId: string, targetPath?: string) => {
    return workflowEngine!.saveMergedDraft(comparisonId, targetPath);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_INSTALL_DRAFT, async (_event, sourcePath: string, targetDir: string) => {
    return workflowEngine!.installDraft(sourcePath, targetDir);
  });

  // Comparison Metrics
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_COMPARISON_METRICS, (_event, comparisonId: string) => {
    return workflowDb!.getComparisonMetrics(comparisonId);
  });

  // Batch
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_START_BATCH, async (_event, options) => {
    return workflowEngine!.startBatchComparison(options);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_BATCH, (_event, batchId: string) => {
    return workflowDb!.getBatch(batchId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_LIST_BATCHES, () => {
    return workflowDb!.listBatches();
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_CANCEL_BATCH, async (_event, batchId: string) => {
    return workflowEngine!.cancelBatch(batchId);
  });

  ipcMain.handle(IPC_CHANNELS.WORKFLOW_EXPORT_BATCH, async (_event, batchId: string, format: 'json' | 'csv') => {
    return workflowEngine!.exportBatch(batchId, format);
  });

  // Unified Stats
  ipcMain.handle(IPC_CHANNELS.WORKFLOW_GET_UNIFIED_STATS, () => {
    return workflowDb!.getUnifiedStats();
  });

  // -- Eval Suite (Python evaluator bridge via claude -p) --

  ipcMain.handle(IPC_CHANNELS.EVAL_SUITE_START, async (_event, skillDir: string, levels: string[], options?: {
    baselineVersionLabel?: string;
    baselineRunId?: string;
    model?: string;
    projectDir?: string;
  }) => {
    // Create a 1-step workflow with eval_suite step type
    const definition = {
      id: `eval-${Date.now()}`,
      name: `Eval: ${skillDir.split('/').pop()}`,
      description: 'Skill evaluation via Python evaluator',
      steps: [{
        id: 'eval',
        name: 'Run Evaluation Suite',
        type: 'eval_suite' as const,
        dependsOn: [],
        config: {
          skillDir,
          levels,
          baselineVersionLabel: options?.baselineVersionLabel,
          baselineRunId: options?.baselineRunId,
          agentModel: options?.model,
        },
      }],
    };

    return workflowEngine!.startWorkflow(definition, {
      projectDir: options?.projectDir,
      model: options?.model,
    });
  });

  ipcMain.handle(IPC_CHANNELS.VERSION_TAG, async (_event, skillDir: string, versionLabel: string, mlflowRunId: string) => {
    // Spawn claude -p to call the tag_version MCP tool
    const { spawn } = require('node:child_process');
    const os = require('node:os');

    const runDir = path.join(os.homedir(), '.skillforge', 'runs', `tag-${Date.now()}`);
    const mcpResult = generateEvalMCPConfig(runDir);
    if (!mcpResult.evaluatorAvailable) {
      return { error: mcpResult.error };
    }

    return new Promise((resolve) => {
      const prompt = `Tag the skill at "${skillDir}" with version label "${versionLabel}" and MLflow run ID "${mlflowRunId}". Use the tag_version tool.`;
      const env = { ...getShellEnv() };
      delete env.CLAUDECODE;

      const child = spawn('claude', [
        '-p', prompt,
        '--output-format', 'json',
        '--strict-mcp-config',
        '--mcp-config', mcpResult.mcpJsonPath,
        '--allowedTools', 'mcp__skill-evaluator__*',
      ], { env, stdio: ['pipe', 'pipe', 'pipe'] });

      let output = '';
      child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
      child.on('close', () => {
        try {
          resolve(JSON.parse(output));
        } catch {
          resolve({ status: 'tagged', output });
        }
      });
      child.on('error', (err: Error) => resolve({ error: err.message }));
    });
  });

  ipcMain.handle(IPC_CHANNELS.VERSION_LIST, async (_event, skillDir: string) => {
    const { spawn } = require('node:child_process');
    const os = require('node:os');

    const runDir = path.join(os.homedir(), '.skillforge', 'runs', `versions-${Date.now()}`);
    const mcpResult = generateEvalMCPConfig(runDir);
    if (!mcpResult.evaluatorAvailable) {
      return { versions: [], error: mcpResult.error };
    }

    return new Promise((resolve) => {
      const prompt = `List all tagged versions for the skill at "${skillDir}". Use the list_versions tool. Return the result as JSON.`;
      const env = { ...getShellEnv() };
      delete env.CLAUDECODE;

      const child = spawn('claude', [
        '-p', prompt,
        '--output-format', 'json',
        '--strict-mcp-config',
        '--mcp-config', mcpResult.mcpJsonPath,
        '--allowedTools', 'mcp__skill-evaluator__*',
      ], { env, stdio: ['pipe', 'pipe', 'pipe'] });

      let output = '';
      child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString(); });
      child.on('close', () => {
        try {
          resolve(JSON.parse(output));
        } catch {
          resolve({ versions: [], raw: output });
        }
      });
      child.on('error', (err: Error) => resolve({ versions: [], error: err.message }));
    });
  });
}

function initGroundTruth(): void {
  if (!workflowDb) throw new Error('WorkflowDatabase must be initialized before GroundTruthEngine');
  groundTruthEngine = new GroundTruthEngine(workflowDb);
  console.log('[main] GroundTruthEngine initialized');

  ipcMain.handle(IPC_CHANNELS.GROUND_TRUTH_CREATE, async (_event, input: GroundTruthCreateInput) => {
    return groundTruthEngine!.createManual(input);
  });

  ipcMain.handle(IPC_CHANNELS.GROUND_TRUTH_RECORD, async (_event, workflowId: string, name: string, description?: string) => {
    return groundTruthEngine!.recordFromRun(workflowId, name, description);
  });

  ipcMain.handle(IPC_CHANNELS.GROUND_TRUTH_GET, (_event, id: string) => {
    return workflowDb!.getGroundTruth(id);
  });

  ipcMain.handle(IPC_CHANNELS.GROUND_TRUTH_LIST, (_event, workflowDefinitionId?: string) => {
    return workflowDb!.listGroundTruths(workflowDefinitionId);
  });

  ipcMain.handle(IPC_CHANNELS.GROUND_TRUTH_DELETE, (_event, id: string) => {
    return workflowDb!.deleteGroundTruth(id);
  });

  ipcMain.handle(IPC_CHANNELS.GROUND_TRUTH_VALIDATE, async (_event, groundTruthId: string, workflowId: string) => {
    return groundTruthEngine!.validateRun(groundTruthId, workflowId);
  });
}

function initJudge(): void {
  if (!workflowDb) throw new Error('WorkflowDatabase must be initialized before WorkflowJudge');
  workflowJudge = new WorkflowJudge(workflowDb);
  workflowJudge.setBroadcast((channel, data) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, data);
    }
  });
  workflowEngine!.setWorkflowJudge(workflowJudge);
  console.log('[main] WorkflowJudge initialized');

  ipcMain.handle(IPC_CHANNELS.JUDGE_RUN, async (_event, comparisonId: string, perspectiveId: string, workflowAId: string, workflowBId: string) => {
    return workflowJudge!.judge(comparisonId, perspectiveId, workflowAId, workflowBId);
  });

  ipcMain.handle(IPC_CHANNELS.JUDGE_GET_VERDICTS, (_event, comparisonId: string) => {
    return workflowDb!.getVerdictsForComparison(comparisonId);
  });

  ipcMain.handle(IPC_CHANNELS.JUDGE_LIST_PERSPECTIVES, () => {
    return workflowJudge!.getAllPerspectives();
  });

  ipcMain.handle(IPC_CHANNELS.JUDGE_RUN_ALL, async (_event, comparisonId: string) => {
    return workflowJudge!.judgeAll(comparisonId);
  });

  ipcMain.handle(IPC_CHANNELS.JUDGE_GET_SYNTHESIS, (_event, comparisonId: string) => {
    return workflowDb!.getSynthesisForComparison(comparisonId);
  });

  ipcMain.handle(IPC_CHANNELS.JUDGE_CREATE_PERSPECTIVE, (_event, input: { name: string; description: string; evaluationCriteria: string[] }) => {
    return workflowDb!.createCustomPerspective(input);
  });

  ipcMain.handle(IPC_CHANNELS.JUDGE_UPDATE_PERSPECTIVE, (_event, id: string, updates: { name?: string; description?: string; evaluationCriteria?: string[] }) => {
    return workflowDb!.updateCustomPerspective(id, updates);
  });

  ipcMain.handle(IPC_CHANNELS.JUDGE_DELETE_PERSPECTIVE, (_event, id: string) => {
    return workflowDb!.deleteCustomPerspective(id);
  });

  ipcMain.handle(IPC_CHANNELS.JUDGE_GET_DEFAULT_TEMPLATE, () => {
    return workflowJudge!.getDefaultPromptTemplate();
  });
}

function initFileViewer(): void {
  ipcMain.handle(IPC_CHANNELS.FILE_READ, async (_event, filePath: string) => {
    try {
      const content = fs.readFileSync(filePath, 'utf-8');
      return { content, error: null };
    } catch (err: any) {
      return { content: null, error: err.message };
    }
  });

  ipcMain.handle(IPC_CHANNELS.FILE_STAT, async (_event, filePath: string) => {
    try {
      const stat = fs.statSync(filePath);
      return { size: stat.size, modified: stat.mtimeMs, error: null };
    } catch (err: any) {
      return { size: 0, modified: 0, error: err.message };
    }
  });

  console.log('[main] FileViewer initialized');
}

app.on('ready', () => {
  initConfigManager();
  initSkillsScanner();
  initPromptDatabase();
  initWorkflow();
  initGroundTruth();
  initJudge();
  initFileViewer();
  createWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});

app.on('before-quit', () => {
  if (promptDb) {
    promptDb.close();
  }
  if (workflowEngine) {
    workflowEngine.shutdown();
  }
  if (workflowDb) {
    workflowDb.close();
  }
});
