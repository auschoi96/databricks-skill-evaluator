import { contextBridge, ipcRenderer } from 'electron';
import type {
  SkillsAPI,
  ConfigAPI,
  PromptAPI,
  WorkflowAPI,
  FileAPI,
  GroundTruthAPI,
  JudgeAPI,
  GroundTruthCreateInput,
  AppConfig,
  Prompt,
  PromptFilters,
  WorkflowDefinition,
  WorkflowOptions,
  WorkflowFilters,
  WorkflowTemplateFilters,
  DetectedAsset,
  CompositeScore,
  QuickEvalOptions,
  WorkflowBatchOptions,
  WorkflowComparisonSummary,
} from '../shared/types';
import { IPC_CHANNELS } from '../shared/types';

// -- Config API --

const configAPI: ConfigAPI = {
  getConfig: () =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_GET),

  setConfig: (key: string, value: unknown) =>
    ipcRenderer.invoke(IPC_CHANNELS.CONFIG_SET, key, value),

  onConfigChanged: (callback: (config: AppConfig) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, config: AppConfig) => callback(config);
    ipcRenderer.on(IPC_CHANNELS.CONFIG_CHANGED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.CONFIG_CHANGED, listener);
  },

  openDirectoryDialog: (options?: { defaultPath?: string; title?: string; createDirectory?: boolean }) =>
    ipcRenderer.invoke('dialog:open-directory', options),
};

// -- Skills API --

const skillsAPI: SkillsAPI = {
  scan: (projectDir?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SKILLS_SCAN, projectDir),

  getSkillBody: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.SKILLS_GET_BODY, filePath),
};

// -- Prompt API --

const promptAPI: PromptAPI = {
  create: (input: Partial<Prompt> & { title: string; body: string }) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_CREATE, input),

  get: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_GET, id),

  list: (filters?: PromptFilters) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_LIST, filters),

  update: (id: string, updates: Partial<Prompt>) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_UPDATE, id, updates),

  delete: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_DELETE, id),

  incrementUsage: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_INCREMENT_USAGE, id),

  getCategories: () =>
    ipcRenderer.invoke(IPC_CHANNELS.PROMPT_GET_CATEGORIES),
};

// -- Workflow API --

const workflowAPI: WorkflowAPI = {
  startWorkflow: (definition: WorkflowDefinition, options?: WorkflowOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_START, definition, options),

  resumeWorkflow: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_RESUME, workflowId),

  cancelWorkflow: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_CANCEL, workflowId),

  rerunStep: (workflowId: string, stepDefId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_RERUN_STEP, workflowId, stepDefId),

  sendInput: (workflowId: string, stepId: string, text: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_SEND_INPUT, workflowId, stepId, text),

  getWorkflow: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET, workflowId),

  listWorkflows: (filters?: WorkflowFilters) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_LIST, filters),

  deleteWorkflow: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_DELETE, workflowId),

  getSteps: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_STEPS, workflowId),

  getStep: (stepId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_STEP, stepId),

  getAssets: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_ASSETS, workflowId),

  getSkillFiles: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_SKILL_FILES, workflowId),

  getScore: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_SCORE, workflowId),

  saveTemplate: (definition: WorkflowDefinition) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_SAVE_TEMPLATE, definition),

  listTemplates: (filters?: WorkflowTemplateFilters) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_LIST_TEMPLATES, filters),

  getTemplate: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_TEMPLATE, id),

  updateTemplate: (templateId: string, updates: Partial<Pick<import('../shared/types').WorkflowTemplate, 'name' | 'description' | 'category' | 'tags' | 'definitionJson'>>) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_UPDATE_TEMPLATE, templateId, updates),

  deleteTemplate: (templateId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_DELETE_TEMPLATE, templateId),

  startComparison: (definition: WorkflowDefinition, skillA: { id: string; name: string; body?: string; dirName?: string; source?: string }, skillB: { id: string; name: string; body?: string; dirName?: string; source?: string }, projectDir?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_START_COMPARISON, definition, skillA, skillB, projectDir),

  getComparison: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_COMPARISON, id),

  listComparisons: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_LIST_COMPARISONS),

  getWorkflowStats: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_STATS),

  getCostSummary: (workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_COST_SUMMARY, workflowId),

  onStepStart: (cb: (data: { workflowId: string; stepId: string; stepName: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { workflowId: string; stepId: string; stepName: string }) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_STEP_START, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_STEP_START, listener);
  },

  onStepProgress: (cb: (data: { workflowId: string; stepId: string; message: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { workflowId: string; stepId: string; message: string }) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_STEP_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_STEP_PROGRESS, listener);
  },

  onStepComplete: (cb: (data: { workflowId: string; stepId: string; status: string; score?: number }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { workflowId: string; stepId: string; status: string; score?: number }) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_STEP_COMPLETE, listener);
  },

  onStepStream: (cb: (data: { workflowId: string; stepId: string; chunk: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { workflowId: string; stepId: string; chunk: string }) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_STEP_STREAM, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_STEP_STREAM, listener);
  },

  onAssetDetected: (cb: (data: { workflowId: string; asset: DetectedAsset }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { workflowId: string; asset: DetectedAsset }) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_ASSET_DETECTED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_ASSET_DETECTED, listener);
  },

  onPermissionDenied: (cb: (data: { workflowId: string; stepId: string; toolName: string; profileId: string; profileName: string; message: string; timestamp: number }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_PERMISSION_DENIED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_PERMISSION_DENIED, listener);
  },

  onPermissionPrompt: (cb: (data: { workflowId: string; stepId: string; prompt: string; timestamp: number }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_PERMISSION_PROMPT, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_PERMISSION_PROMPT, listener);
  },

  onAssetValidated: (cb: (data: { workflowId: string; assetId: string; passed: boolean }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { workflowId: string; assetId: string; passed: boolean }) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_ASSET_VALIDATED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_ASSET_VALIDATED, listener);
  },

  onComplete: (cb: (data: { workflowId: string; score: CompositeScore | null }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { workflowId: string; score: CompositeScore | null }) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_COMPLETE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_COMPLETE, listener);
  },

  // Quick Eval
  quickEval: (options: QuickEvalOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_QUICK_EVAL, options),

  // Summary & Draft
  generateSummary: (comparisonId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GENERATE_SUMMARY, comparisonId),

  getComparisonSummary: (comparisonId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_SUMMARY, comparisonId),

  saveDraft: (comparisonId: string, targetPath?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_SAVE_DRAFT, comparisonId, targetPath),

  installDraft: (sourcePath: string, targetDir: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_INSTALL_DRAFT, sourcePath, targetDir),

  onSummaryStream: (callback: (data: { comparisonId: string; stage: string; message: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { comparisonId: string; stage: string; message: string }) => callback(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_SUMMARY_STREAM, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_SUMMARY_STREAM, listener);
  },

  onSummaryReady: (callback: (data: { comparisonId: string; summary: WorkflowComparisonSummary }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { comparisonId: string; summary: WorkflowComparisonSummary }) => callback(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_SUMMARY_READY, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_SUMMARY_READY, listener);
  },

  // Comparison Metrics
  getComparisonMetrics: (comparisonId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_COMPARISON_METRICS, comparisonId),

  // Batch
  startBatch: (options: WorkflowBatchOptions) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_START_BATCH, options),

  getBatch: (batchId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_BATCH, batchId),

  listBatches: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_LIST_BATCHES),

  cancelBatch: (batchId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_CANCEL_BATCH, batchId),

  exportBatch: (batchId: string, format: 'json' | 'csv') =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_EXPORT_BATCH, batchId, format),

  onBatchProgress: (callback: (data: { batchId: string; completedCount: number; promptCount: number; status: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: { batchId: string; completedCount: number; promptCount: number; status: string }) => callback(data);
    ipcRenderer.on(IPC_CHANNELS.WORKFLOW_BATCH_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.WORKFLOW_BATCH_PROGRESS, listener);
  },

  // Unified Stats
  getUnifiedStats: () =>
    ipcRenderer.invoke(IPC_CHANNELS.WORKFLOW_GET_UNIFIED_STATS),
};

// -- File API --

const fileAPI: FileAPI = {
  readFile: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_READ, filePath),

  fileStat: (filePath: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.FILE_STAT, filePath),
};

// -- Ground Truth API --

const groundTruthAPI: GroundTruthAPI = {
  create: (input: GroundTruthCreateInput) =>
    ipcRenderer.invoke(IPC_CHANNELS.GROUND_TRUTH_CREATE, input),

  record: (workflowId: string, name: string, description?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GROUND_TRUTH_RECORD, workflowId, name, description),

  get: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GROUND_TRUTH_GET, id),

  list: (workflowDefinitionId?: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GROUND_TRUTH_LIST, workflowDefinitionId),

  delete: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GROUND_TRUTH_DELETE, id),

  validate: (groundTruthId: string, workflowId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GROUND_TRUTH_VALIDATE, groundTruthId, workflowId),
};

// -- Judge API --

const judgeAPI: JudgeAPI = {
  run: (comparisonId: string, perspectiveId: string, workflowAId: string, workflowBId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_RUN, comparisonId, perspectiveId, workflowAId, workflowBId),

  runAll: (comparisonId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_RUN_ALL, comparisonId),

  getVerdicts: (comparisonId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_GET_VERDICTS, comparisonId),

  getSynthesis: (comparisonId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_GET_SYNTHESIS, comparisonId),

  listPerspectives: () =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_LIST_PERSPECTIVES),

  createPerspective: (input: { name: string; description: string; evaluationCriteria: string[] }) =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_CREATE_PERSPECTIVE, input),

  updatePerspective: (id: string, updates: { name?: string; description?: string; evaluationCriteria?: string[] }) =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_UPDATE_PERSPECTIVE, id, updates),

  deletePerspective: (id: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_DELETE_PERSPECTIVE, id),

  getDefaultTemplate: () =>
    ipcRenderer.invoke(IPC_CHANNELS.JUDGE_GET_DEFAULT_TEMPLATE),

  onProgress: (cb: (data: { comparisonId: string; stage: string; totalPerspectives: number; completedPerspectives: number; completedPerspective?: string; activePerspectives?: string[]; message: string }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.JUDGE_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.JUDGE_PROGRESS, listener);
  },
};

// -- Eval Suite API (Python evaluator bridge) --

const evalSuiteAPI = {
  startEval: (skillDir: string, levels: string[], options?: {
    baselineVersionLabel?: string;
    baselineRunId?: string;
    model?: string;
    projectDir?: string;
  }) => ipcRenderer.invoke(IPC_CHANNELS.EVAL_SUITE_START, skillDir, levels, options),

  tagVersion: (skillDir: string, versionLabel: string, mlflowRunId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VERSION_TAG, skillDir, versionLabel, mlflowRunId),

  listVersions: (skillDir: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.VERSION_LIST, skillDir),

  onLevelProgress: (cb: (data: { skillName: string; level: string; status: string; score?: number }) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.EVAL_LEVEL_PROGRESS, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.EVAL_LEVEL_PROGRESS, listener);
  },

  onSuiteComplete: (cb: (data: any) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, data: any) => cb(data);
    ipcRenderer.on(IPC_CHANNELS.EVAL_SUITE_COMPLETE, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.EVAL_SUITE_COMPLETE, listener);
  },
};

// -- Expose to renderer --

contextBridge.exposeInMainWorld('configAPI', configAPI);
contextBridge.exposeInMainWorld('skillsAPI', skillsAPI);
contextBridge.exposeInMainWorld('promptAPI', promptAPI);
contextBridge.exposeInMainWorld('workflowAPI', workflowAPI);
contextBridge.exposeInMainWorld('fileAPI', fileAPI);
contextBridge.exposeInMainWorld('groundTruthAPI', groundTruthAPI);
contextBridge.exposeInMainWorld('judgeAPI', judgeAPI);
contextBridge.exposeInMainWorld('evalSuiteAPI', evalSuiteAPI);
