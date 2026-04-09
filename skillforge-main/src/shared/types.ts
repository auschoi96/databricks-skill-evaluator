/** Active view in the SkillForge app */
export type ActiveView = 'home' | 'skills' | 'prompts' | 'terminal' | 'settings' | 'workflows';

// -- Skills & Agents Types --

export interface SkillItem {
  id: string;
  name: string;
  description: string;
  level: 'project' | 'user';
  type: 'skill';
  dirName: string;
  userInvocable: boolean;
  argumentHint: string;
  allowedTools: string[];
  bodyPreview: string;
  fullBody: string;
  path: string;
}

export interface AgentItem {
  id: string;
  name: string;
  description: string;
  level: 'user';
  type: 'agent';
  fileName: string;
  model: string;
  color: string;
  skills: string[];
  bodyPreview: string;
  fullBody: string;
  path: string;
}

export type CatalogEntry = SkillItem | AgentItem;

export interface SkillScanResult {
  items: CatalogEntry[];
  projectSkillCount: number;
  userSkillCount: number;
  agentCount: number;
}

export interface SkillsAPI {
  scan: (projectDir?: string) => Promise<SkillScanResult>;
  getSkillBody: (path: string) => Promise<string>;
}

// -- Prompt Catalog Types --

export interface Prompt {
  id: string;
  title: string;
  body: string;
  category: string;
  tags: string[];
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  usageCount: number;
}

export interface PromptFilters {
  category?: string;
  search?: string;
  tags?: string[];
}

export interface PromptAPI {
  create: (input: Partial<Prompt> & { title: string; body: string }) => Promise<Prompt>;
  get: (id: string) => Promise<Prompt | null>;
  list: (filters?: PromptFilters) => Promise<Prompt[]>;
  update: (id: string, updates: Partial<Prompt>) => Promise<Prompt | null>;
  delete: (id: string) => Promise<boolean>;
  incrementUsage: (id: string) => Promise<Prompt | null>;
  getCategories: () => Promise<string[]>;
}

// -- Permission Profile Types --

export interface PermissionProfile {
  id: string;
  name: string;
  builtin?: boolean;
  description: string;
  allowedTools: string[];
  mcpPatterns?: string[];
  useDisallowedMode?: boolean;
  disallowedTools?: string[];
}

export const BUILTIN_PERMISSION_PROFILES: PermissionProfile[] = [
  {
    id: 'full-access',
    name: 'Full Access',
    builtin: true,
    description: 'All tools including Bash with common CLI patterns, file editing, web access, and MCP',
    allowedTools: [
      'Bash(git *)', 'Bash(databricks *)', 'Bash(pip *)', 'Bash(npm *)', 'Bash(npx *)',
      'Bash(python *)', 'Bash(node *)', 'Bash(cargo *)', 'Bash(make *)',
      'Bash(ls *)', 'Bash(cat *)', 'Bash(mkdir *)', 'Bash(cp *)', 'Bash(mv *)', 'Bash(rm *)',
      'Bash(cd *)', 'Bash(pwd)', 'Bash(which *)', 'Bash(echo *)', 'Bash(curl *)',
      'Bash(terraform *)', 'Bash(docker *)', 'Bash(kubectl *)',
      'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Agent', 'WebFetch', 'WebSearch', 'NotebookEdit', 'Skill',
      'mcp__databricks__*', 'mcp__lakeweave__*',
    ],
  },
  {
    id: 'databricks-full',
    name: 'Databricks Full',
    builtin: true,
    description: 'Full access with Databricks CLI + MCP, all common CLIs pre-approved',
    allowedTools: [
      'Bash(git *)', 'Bash(databricks *)', 'Bash(pip *)', 'Bash(npm *)', 'Bash(npx *)',
      'Bash(python *)', 'Bash(node *)', 'Bash(cargo *)', 'Bash(make *)',
      'Bash(ls *)', 'Bash(cat *)', 'Bash(mkdir *)', 'Bash(cp *)', 'Bash(mv *)', 'Bash(rm *)',
      'Bash(cd *)', 'Bash(pwd)', 'Bash(which *)', 'Bash(echo *)', 'Bash(curl *)',
      'Bash(terraform *)', 'Bash(docker *)', 'Bash(kubectl *)',
      'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Agent', 'WebFetch', 'WebSearch', 'NotebookEdit', 'Skill',
      'mcp__databricks__*', 'mcp__lakeweave__*',
    ],
  },
  {
    id: 'code-only',
    name: 'Code Only',
    builtin: true,
    description: 'File read/write and common Bash CLIs, no web access or MCP',
    allowedTools: [
      'Bash(git *)', 'Bash(pip *)', 'Bash(npm *)', 'Bash(npx *)', 'Bash(python *)', 'Bash(node *)',
      'Bash(ls *)', 'Bash(cat *)', 'Bash(mkdir *)', 'Bash(cp *)', 'Bash(mv *)', 'Bash(rm *)',
      'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Agent', 'NotebookEdit',
    ],
  },
  {
    id: 'read-only',
    name: 'Read Only',
    builtin: true,
    description: 'Read files, search, and web — no modifications',
    allowedTools: ['Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch'],
  },
  {
    id: 'judge-locked',
    name: 'Judge (Locked)',
    builtin: true,
    description: 'No tools — pure text generation for unbiased judging',
    useDisallowedMode: true,
    disallowedTools: ['Bash', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Skill'],
    allowedTools: [],
  },
  {
    id: 'synthesis-reader',
    name: 'Synthesis (Read)',
    builtin: true,
    description: 'Read-only Bash + file tools for analyzing skill files',
    allowedTools: ['Bash(*)', 'Read', 'Glob', 'Grep'],
  },
];

// -- Config Types --

export interface AppConfig {
  theme: 'dbx-dark' | 'neon' | 'light';
  defaultModel: string;
  defaultTimeout: number;
  skillScanPaths: string[];
  defaultProjectDir?: string;
  databricksProfile?: string;
  databricksHost?: string;
  permissionProfiles?: PermissionProfile[];
  defaultPermissionProfileId?: string;
}

export interface ConfigAPI {
  getConfig: () => Promise<AppConfig>;
  setConfig: (key: string, value: unknown) => Promise<AppConfig>;
  onConfigChanged: (callback: (config: AppConfig) => void) => () => void;
  openDirectoryDialog: (options?: { defaultPath?: string; title?: string; createDirectory?: boolean }) => Promise<string | null>;
}

// -- Skill Source Types (shared by workflow comparisons) --

export type SkillBSource = 'installed' | 'custom' | 'github' | 'path';

export interface SkillBConfig {
  source: SkillBSource;
  skillId?: string;
  skillName?: string;
  skillDirName?: string;
  skillPath?: string;
  skillBody?: string;
  githubUrl?: string;
}

// -- Skill Version Types --

export interface SkillVersion {
  id: string;
  skillId: string;
  skillName: string;
  version: string;       // SHA-256 hash of content (first 16 hex chars)
  body: string;          // full skill content
  source: string;        // 'installed' | 'custom' | 'github' | 'path'
  createdAt: number;
}

// -- Workflow Types --

export type WorkflowStatus = 'pending' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
export type WorkflowStepType = 'claude_prompt' | 'validation' | 'judge' | 'gate' | 'aggregate' | 'eval_suite';
export type WorkflowStepStatus = 'pending' | 'waiting' | 'running' | 'completed' | 'failed' | 'skipped';
export type AssetType =
  | 'pipeline' | 'pipeline_run'
  | 'job' | 'job_run'
  | 'dashboard' | 'dashboard_published'
  | 'table' | 'view' | 'streaming_table' | 'materialized_view'
  | 'schema' | 'catalog' | 'volume' | 'function'
  | 'serving_endpoint' | 'app'
  | 'notebook' | 'bundle' | 'bundle_run'
  | 'unknown';
export type AssetConfidence = 'high' | 'medium' | 'low';
export type AssetRunStatus = 'unknown' | 'pending' | 'running' | 'succeeded' | 'failed';

export interface PromptStepConfig {
  prompt: string;
  skillId?: string;
  skillName?: string;
  skillBody?: string;
  skillDirName?: string;
  skillPath?: string;
  model?: string;
  mode?: 'single' | 'ab_comparison';
  allowedTools?: string[];
  timeoutMs?: number;
  resumeFromPrevious?: boolean;  // default true — resume the previous step's session
  permissionProfileId?: string;
  allowedToolsOverride?: string[];
}

export interface ValidationStepConfig {
  validators: ValidatorConfig[];
  autoDetect?: boolean;
  failOnError?: boolean;
}

export interface ValidatorConfig {
  type: string;
  expectState?: string;
  minRows?: number;
  checkQueries?: boolean;
  [key: string]: unknown;
}

export interface GateStepConfig {
  condition: 'all_passed' | 'any_passed' | 'score_above';
  threshold?: number;
  sourceSteps: string[];
}

export interface AggregateStepConfig {
  weights?: ScoringWeights;
  includeSteps?: string[];
}

export interface EvalSuiteStepConfig {
  skillDir: string;
  levels: ('unit' | 'integration' | 'static' | 'thinking' | 'output' | 'all')[];
  baselineVersionLabel?: string;
  baselineRunId?: string;
  mcpJsonPath?: string;
  judgeModel?: string;
  agentModel?: string;
  agentTimeout?: number;
}

export type StepConfig = PromptStepConfig | ValidationStepConfig | GateStepConfig | AggregateStepConfig | JudgeStepConfig | EvalSuiteStepConfig;

export interface WorkflowStepDef {
  id: string;
  name: string;
  type: WorkflowStepType;
  dependsOn: string[];
  config: StepConfig;
  timeoutMs?: number;
  retryCount?: number;
}

export interface WorkflowDefinition {
  id: string;
  name: string;
  description: string;
  steps: WorkflowStepDef[];
  variables?: Record<string, string>;
  scoringWeights?: ScoringWeights;
}

export interface ScoringWeights {
  assetCompleteness: number;
  deploymentSuccess: number;
  runtimeCorrectness: number;
  codeQuality: number;
  promptAdherence: number;
  efficiency: number;
}

export interface Workflow {
  id: string;
  name: string;
  description: string;
  definitionJson: string;
  skillId: string | null;
  skillName: string | null;
  status: WorkflowStatus;
  totalSteps: number;
  completedSteps: number;
  variablesJson: string;
  compositeScore: number | null;
  scoreBreakdownJson: string | null;
  maxConcurrentSteps: number;
  createdAt: number;
  completedAt: number | null;
  resumedAt: number | null;
  skillVersionId: string | null;  // references skill_versions.id
  runId: string | null;          // unique run identifier
  runDir: string | null;         // isolated run directory path
  projectDir: string | null;     // original project directory
}

export interface WorkflowStep {
  id: string;
  workflowId: string;
  stepDefId: string;
  name: string;
  type: WorkflowStepType;
  dependsOnJson: string;
  configJson: string;
  status: WorkflowStepStatus;
  startedAt: number | null;
  completedAt: number | null;
  durationMs: number | null;
  outputText: string | null;
  outputJson: string | null;
  errorMessage: string | null;
  score: number | null;
  scoreDetailsJson: string | null;
  evalSessionId: string | null;
  retryCount: number;
  maxRetries: number;
  totalTokens: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  toolEventsJson: string | null;
  sessionId: string | null;      // claude session ID for --resume chaining
}

export interface WorkflowToolEvent {
  toolName: string;
  toolInput: string;
  toolResult: string;
  timestamp: number;
}

export interface PermissionDenialEvent {
  workflowId: string;
  stepId: string;
  toolName: string;
  profileId: string;
  profileName: string;
  message: string;
  timestamp: number;
}

export interface DetectedAsset {
  id: string;
  workflowId: string;
  stepId: string;
  assetType: AssetType;
  assetId: string;
  assetName: string | null;
  assetUrl: string | null;
  createdByTool: string;
  detectionLayer: 1 | 2 | 3 | 4;
  confidence: AssetConfidence;
  createdAt: number;
  runStatus: AssetRunStatus;
  validatedAt: number | null;
  validationPassed: boolean | null;
  validationDetailsJson: string | null;
}

export interface WorkflowCheckpoint {
  id: string;
  workflowId: string;
  stepDefId: string | null;
  stateJson: string;
  createdAt: number;
}

export interface CompositeScore {
  overall: number;
  dimensions: {
    assetCompleteness: number;
    deploymentSuccess: number;
    runtimeCorrectness: number;
    codeQuality: number;
    promptAdherence: number;
    efficiency: number;
  };
  weights: ScoringWeights;
  stepScores: Record<string, number>;
}

export interface WorkflowTemplate {
  id: string;
  name: string;
  description: string;
  definitionJson: string;
  category: string;
  tags: string[];
  usageCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface WorkflowTemplateFilters {
  category?: string;
  search?: string;
  tags?: string[];
}

export interface WorkflowComparison {
  id: string;
  name: string;
  definitionJson: string;
  workflowAId: string;
  workflowBId: string;
  skillAId: string | null;
  skillAName: string | null;
  skillBId: string | null;
  skillBName: string | null;
  status: WorkflowStatus;
  winner: 'a' | 'b' | 'tie' | null;
  scoreA: number | null;
  scoreB: number | null;
  comparisonJson: string | null;
  createdAt: number;
  completedAt: number | null;
}

export interface WorkflowComparisonResult {
  winner: 'a' | 'b' | 'tie';
  scoreA: CompositeScore;
  scoreB: CompositeScore;
  dimensionWinners: Record<string, 'a' | 'b' | 'tie'>;
  summary: string;
}

// -- Comparison Metrics Types --

export interface WorkflowComparisonMetrics {
  id: string;
  comparisonId: string;
  timeAMs: number;
  timeBMs: number;
  timeDeltaMs: number;
  timeDeltaPct: number;
  tokensA: number;
  tokensB: number;
  tokenDelta: number;
  tokenDeltaPct: number;
  toolsA: number;
  toolsB: number;
  toolsUniqueA: string[];
  toolsUniqueB: string[];
  toolsOverlap: string[];
  qualityA: number;
  qualityB: number;
  qualityDelta: number;
  winner: 'a' | 'b' | 'tie';
  computedAt: number;
}

export interface MergedDraftFile {
  name: string;
  content: string;
  annotations?: Array<{
    line: number;
    origin: 'skill_a' | 'skill_b' | 'merged' | 'new';
    note?: string;
  }>;
}

export interface WorkflowComparisonSummary {
  id: string;
  comparisonId: string;
  executiveSummary: string;
  keyIssues: Array<{ issue: string; severity: 'high' | 'medium' | 'low'; found: boolean }>;
  suggestedImprovements: Array<{ what: string; why: string; section?: string }>;
  mergedDraft: {
    files: MergedDraftFile[];
    metadata?: {
      skillAName: string;
      skillBName: string;
      mergeStrategy: string;
    };
  } | null;
  actionItems: string[];
  generatedAt: number;
}

export interface WorkflowBatch {
  id: string;
  name: string;
  definitionJson?: string;
  skillAId: string;
  skillAName: string;
  skillBId: string;
  skillBName: string;
  promptCount: number;
  completedCount: number;
  comparisonIds: string[];
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  winRate: number | null;
  avgQualityDelta: number | null;
  avgTokenDeltaPct: number | null;
  avgTimeDeltaPct: number | null;
  createdAt: number;
  completedAt: number | null;
}

export interface WorkflowBatchOptions {
  name: string;
  prompts: string[];
  definition?: WorkflowDefinition;
  skillA: SkillBConfig;
  skillB: SkillBConfig;
  model?: string;
  timeoutMs?: number;
  projectDir?: string;
}

export interface QuickEvalOptions {
  prompt: string;
  skillA: SkillBConfig;
  skillB?: SkillBConfig;
  model?: string;
  timeoutMs?: number;
  projectDir?: string;
}

export interface UnifiedStats {
  totalWorkflows: number;
  completedWorkflows: number;
  totalComparisons: number;
  completedComparisons: number;
  avgCompositeScore: number | null;
  totalTokensUsed: number;
  overallWinRate: number | null;
  avgQualityDelta: number | null;
  skillsTestedCount: number;
  topSkills: Array<{ name: string; winRate: number; count: number }>;
}

// -- Judge Types --

export interface JudgePerspective {
  id: string;
  name: string;
  description: string;
  evaluationCriteria: string[];
  isBuiltIn: boolean;
  promptTemplate?: string;   // custom prompt template (uses {{variables}})
  model?: string;            // model to use (default: claude-sonnet-4-6)
}

export interface JudgeVerdict {
  id: string;
  comparisonId: string;
  perspectiveId: string;
  perspectiveName: string;
  scoreA: number;
  scoreB: number;
  winner: 'a' | 'b' | 'tie';
  reasoning: string;
  strengthsA: string[];
  weaknessesA: string[];
  strengthsB: string[];
  weaknessesB: string[];
  dimensionScores: Record<string, { a: number; b: number }>;
  createdAt: number;
}

export interface JudgeStepConfig {
  perspectives?: string[];
  comparisonWorkflowAId?: string;
  comparisonWorkflowBId?: string;
}

export interface JudgeSynthesis {
  id: string;
  comparisonId: string;
  overallWinner: 'a' | 'b' | 'tie';
  overallScoreA: number;
  overallScoreB: number;
  summary: string;
  keyStrengthsA: string[];
  keyStrengthsB: string[];
  keyWeaknessesA: string[];
  keyWeaknessesB: string[];
  recommendation: string;
  createdAt: number;
}

// -- Eval Pyramid Types (from Python evaluator) --

export interface EvalLevelResult {
  level: string;
  score: number;
  passed: boolean;
  num_feedbacks: number;
  feedbacks: Array<{ name: string; value: string; rationale: string; source: string }>;
  task_results?: any[];
  artifacts?: Record<string, string>;
  metadata?: Record<string, any>;
  trace_ids?: string[];
}

export interface EvalPyramidResult {
  skill_name: string;
  composite_score: number;
  duration_seconds: number;
  mlflow_run_id: string | null;
  levels: Record<string, EvalLevelResult>;
  suggestions: string[];
  comparison?: VersionComparisonResult | null;
}

export interface VersionComparisonResult {
  baseline_run_id: string;
  baseline_version_label: string;
  current_run_id: string;
  per_level_deltas: Record<string, number>;
  num_regressions: number;
  num_improvements: number;
  regressions: Array<{ level?: string; metric?: string; detail: string; delta: number }>;
  improvements: Array<{ level?: string; metric?: string; detail: string; delta: number }>;
  classification: 'IMPROVED' | 'REGRESSED' | 'UNCHANGED';
  composite_delta: number;
  baseline_composite: number;
  current_composite: number;
}

export interface TaggedVersion {
  version_label: string;
  mlflow_run_id: string;
  start_time: string;
  content_hash: string;
  composite_score?: number;
  [key: string]: any;  // per-level scores like unit_score, static_score, etc.
}

export interface EvalSuiteAPI {
  startEval: (skillDir: string, levels: string[], options?: { baselineVersionLabel?: string; baselineRunId?: string }) => Promise<EvalPyramidResult>;
  tagVersion: (skillDir: string, versionLabel: string, mlflowRunId: string) => Promise<void>;
  listVersions: (skillDir: string) => Promise<TaggedVersion[]>;
  compareVersions: (skillDir: string, baselineVersionLabel: string, levels?: string[]) => Promise<EvalPyramidResult>;
  onLevelProgress: (cb: (data: { skillName: string; level: string; status: string; score?: number }) => void) => () => void;
  onSuiteComplete: (cb: (data: EvalPyramidResult) => void) => () => void;
}

export interface JudgeAPI {
  run: (comparisonId: string, perspectiveId: string, workflowAId: string, workflowBId: string) => Promise<JudgeVerdict>;
  runAll: (comparisonId: string) => Promise<{ verdicts: JudgeVerdict[]; synthesis: JudgeSynthesis }>;
  getVerdicts: (comparisonId: string) => Promise<JudgeVerdict[]>;
  getSynthesis: (comparisonId: string) => Promise<JudgeSynthesis | null>;
  listPerspectives: () => Promise<JudgePerspective[]>;
  createPerspective: (input: { name: string; description: string; evaluationCriteria: string[] }) => Promise<JudgePerspective>;
  updatePerspective: (id: string, updates: { name?: string; description?: string; evaluationCriteria?: string[] }) => Promise<void>;
  deletePerspective: (id: string) => Promise<boolean>;
  getDefaultTemplate: () => Promise<string>;
  onProgress: (cb: (data: { comparisonId: string; stage: string; totalPerspectives: number; completedPerspectives: number; completedPerspective?: string; activePerspectives?: string[]; message: string }) => void) => () => void;
}

export interface WorkflowCostSummary {
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  totalSteps: number;
  totalDurationMs: number;
  costByStep: Record<string, { tokens: number; durationMs: number }>;
}

export interface WorkflowAggregateStats {
  totalWorkflows: number;
  completedWorkflows: number;
  failedWorkflows: number;
  avgCompositeScore: number | null;
  avgDurationMs: number | null;
  totalTokensUsed: number;
  avgScoreByDimension: Record<string, number>;
  topSkills: Array<{ skillName: string; avgScore: number; workflowCount: number }>;
}

export interface WorkflowFilters {
  status?: WorkflowStatus;
  skillId?: string;
}

// -- Ground Truth Types --

export interface GroundTruth {
  id: string;
  workflowDefinitionId: string;
  name: string;
  description: string;
  expectedFiles: GroundTruthFile[];
  expectedAssets: GroundTruthAsset[];
  expectedOutputPatterns: string[];
  createdFromRunId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GroundTruthFile {
  path: string;
  mustExist: boolean;
  contentPatterns?: string[];
}

export interface GroundTruthAsset {
  assetType: AssetType;
  namePattern: string;
  mustExist: boolean;
  expectedStatus?: AssetRunStatus;
}

export interface GroundTruthResult {
  id: string;
  groundTruthId: string;
  workflowId: string;
  passed: boolean;
  score: number;
  fileChecks: Array<{ path: string; passed: boolean; expected: string; actual: string }>;
  assetChecks: Array<{ type: string; name: string; passed: boolean; expected: string; actual: string }>;
  outputChecks: Array<{ pattern: string; passed: boolean }>;
  checkedAt: number;
}

export interface GroundTruthCreateInput {
  workflowDefinitionId: string;
  name: string;
  description?: string;
  expectedFiles: GroundTruthFile[];
  expectedAssets: GroundTruthAsset[];
  expectedOutputPatterns: string[];
}

export interface GroundTruthAPI {
  create: (input: GroundTruthCreateInput) => Promise<GroundTruth>;
  record: (workflowId: string, name: string, description?: string) => Promise<GroundTruth>;
  get: (id: string) => Promise<GroundTruth | null>;
  list: (workflowDefinitionId?: string) => Promise<GroundTruth[]>;
  delete: (id: string) => Promise<boolean>;
  validate: (groundTruthId: string, workflowId: string) => Promise<GroundTruthResult>;
}

export interface WorkflowOptions {
  skillId?: string;
  skillName?: string;
  skillBody?: string;       // SKILL.md content for injection into run dir
  skillFiles?: Array<{ name: string; content: string }>;  // ALL skill files (SKILL.md, references/*, etc.)
  skillDirName?: string;    // directory name under .claude/skills/
  skillSource?: string;     // 'installed' | 'custom' | 'github' | 'path'
  skillGithubUrl?: string;  // GitHub URL for fetching full skill directory
  excludeSkills?: string[]; // skill dirNames to exclude from .claude/skills/ symlinks
  model?: string;
  maxConcurrentSteps?: number;
  projectDir?: string;  // working directory for claude processes (where .mcp.json lives)
}

export interface WorkflowAPI {
  startWorkflow: (definition: WorkflowDefinition, options?: WorkflowOptions) => Promise<Workflow>;
  resumeWorkflow: (workflowId: string) => Promise<Workflow>;
  cancelWorkflow: (workflowId: string) => Promise<void>;
  rerunStep: (workflowId: string, stepDefId: string) => Promise<void>;
  sendInput: (workflowId: string, stepId: string, text: string) => Promise<{ success: boolean; error?: string }>;
  getWorkflow: (workflowId: string) => Promise<Workflow | null>;
  listWorkflows: (filters?: WorkflowFilters) => Promise<Workflow[]>;
  deleteWorkflow: (workflowId: string) => Promise<boolean>;
  getSteps: (workflowId: string) => Promise<WorkflowStep[]>;
  getStep: (stepId: string) => Promise<WorkflowStep | null>;
  getAssets: (workflowId: string) => Promise<DetectedAsset[]>;
  getSkillFiles: (workflowId: string) => Promise<Array<{ name: string; content: string }>>;
  getScore: (workflowId: string) => Promise<CompositeScore | null>;
  saveTemplate: (definition: WorkflowDefinition) => Promise<WorkflowTemplate>;
  listTemplates: (filters?: WorkflowTemplateFilters) => Promise<WorkflowTemplate[]>;
  getTemplate: (id: string) => Promise<WorkflowTemplate | null>;
  updateTemplate: (templateId: string, updates: Partial<Pick<WorkflowTemplate, 'name' | 'description' | 'category' | 'tags' | 'definitionJson'>>) => Promise<void>;
  deleteTemplate: (templateId: string) => Promise<boolean>;
  startComparison: (definition: WorkflowDefinition, skillA: { id: string; name: string }, skillB: { id: string; name: string }) => Promise<WorkflowComparison>;
  getComparison: (id: string) => Promise<WorkflowComparison | null>;
  listComparisons: () => Promise<WorkflowComparison[]>;
  getWorkflowStats: () => Promise<WorkflowAggregateStats>;
  getCostSummary: (workflowId: string) => Promise<WorkflowCostSummary | null>;
  onStepStart: (cb: (data: { workflowId: string; stepId: string; stepName: string }) => void) => () => void;
  onStepProgress: (cb: (data: { workflowId: string; stepId: string; message: string }) => void) => () => void;
  onStepComplete: (cb: (data: { workflowId: string; stepId: string; status: string; score?: number }) => void) => () => void;
  onStepStream: (cb: (data: { workflowId: string; stepId: string; chunk: string }) => void) => () => void;
  onAssetDetected: (cb: (data: { workflowId: string; asset: DetectedAsset }) => void) => () => void;
  onPermissionDenied: (cb: (data: PermissionDenialEvent) => void) => () => void;
  onPermissionPrompt: (cb: (data: { workflowId: string; stepId: string; prompt: string; timestamp: number }) => void) => () => void;
  onAssetValidated: (cb: (data: { workflowId: string; assetId: string; passed: boolean }) => void) => () => void;
  onComplete: (cb: (data: { workflowId: string; score: CompositeScore | null }) => void) => () => void;

  // Quick Eval
  quickEval: (options: QuickEvalOptions) => Promise<WorkflowComparison>;

  // Summary & Draft
  generateSummary: (comparisonId: string) => Promise<WorkflowComparisonSummary | null>;
  getComparisonSummary: (comparisonId: string) => Promise<WorkflowComparisonSummary | null>;
  saveDraft: (comparisonId: string, targetPath?: string) => Promise<{ success: boolean; path: string; fileCount: number }>;
  installDraft: (sourcePath: string, targetDir: string) => Promise<{ success: boolean; path: string }>;
  onSummaryStream: (callback: (data: { comparisonId: string; stage: string; message: string }) => void) => () => void;
  onSummaryReady: (callback: (data: { comparisonId: string; summary: WorkflowComparisonSummary }) => void) => () => void;

  // Comparison Metrics
  getComparisonMetrics: (comparisonId: string) => Promise<WorkflowComparisonMetrics | null>;

  // Batch
  startBatch: (options: WorkflowBatchOptions) => Promise<WorkflowBatch>;
  getBatch: (batchId: string) => Promise<WorkflowBatch | null>;
  listBatches: () => Promise<WorkflowBatch[]>;
  cancelBatch: (batchId: string) => Promise<void>;
  exportBatch: (batchId: string, format: 'json' | 'csv') => Promise<string>;
  onBatchProgress: (callback: (data: { batchId: string; completedCount: number; promptCount: number; status: string }) => void) => () => void;

  // Unified Stats
  getUnifiedStats: () => Promise<UnifiedStats>;
}

// -- File Viewer API --

export interface FileAPI {
  readFile: (filePath: string) => Promise<{ content: string | null; error: string | null }>;
  fileStat: (filePath: string) => Promise<{ size: number; modified: number; error: string | null }>;
}

// -- IPC Channels (eval-related only) --

export const IPC_CHANNELS = {
  // Config
  CONFIG_GET: 'config:get',
  CONFIG_SET: 'config:set',
  CONFIG_CHANGED: 'config:changed',
  // Skills Scanner
  SKILLS_SCAN: 'skills:scan',
  SKILLS_GET_BODY: 'skills:get-body',
  // Prompt Catalog
  PROMPT_CREATE: 'prompt:create',
  PROMPT_GET: 'prompt:get',
  PROMPT_LIST: 'prompt:list',
  PROMPT_UPDATE: 'prompt:update',
  PROMPT_DELETE: 'prompt:delete',
  PROMPT_INCREMENT_USAGE: 'prompt:increment-usage',
  PROMPT_GET_CATEGORIES: 'prompt:get-categories',
  // Workflow
  WORKFLOW_START: 'workflow:start',
  WORKFLOW_RESUME: 'workflow:resume',
  WORKFLOW_CANCEL: 'workflow:cancel',
  WORKFLOW_GET: 'workflow:get',
  WORKFLOW_LIST: 'workflow:list',
  WORKFLOW_DELETE: 'workflow:delete',
  WORKFLOW_GET_STEPS: 'workflow:get-steps',
  WORKFLOW_GET_STEP: 'workflow:get-step',
  WORKFLOW_GET_ASSETS: 'workflow:get-assets',
  WORKFLOW_GET_SCORE: 'workflow:get-score',
  WORKFLOW_SAVE_TEMPLATE: 'workflow:save-template',
  WORKFLOW_LIST_TEMPLATES: 'workflow:list-templates',
  WORKFLOW_DELETE_TEMPLATE: 'workflow:delete-template',
  WORKFLOW_GET_TEMPLATE: 'workflow:get-template',
  WORKFLOW_UPDATE_TEMPLATE: 'workflow:update-template',
  // A/B Comparison
  WORKFLOW_START_COMPARISON: 'workflow:start-comparison',
  WORKFLOW_GET_COMPARISON: 'workflow:get-comparison',
  WORKFLOW_LIST_COMPARISONS: 'workflow:list-comparisons',
  WORKFLOW_COMPARISON_PROGRESS: 'workflow:comparison-progress',
  // Analytics
  WORKFLOW_GET_STATS: 'workflow:get-stats',
  WORKFLOW_GET_COST_SUMMARY: 'workflow:get-cost-summary',
  WORKFLOW_STEP_START: 'workflow:step-start',
  WORKFLOW_STEP_PROGRESS: 'workflow:step-progress',
  WORKFLOW_STEP_COMPLETE: 'workflow:step-complete',
  WORKFLOW_STEP_STREAM: 'workflow:step-stream',
  WORKFLOW_GET_SKILL_FILES: 'workflow:get-skill-files',
  WORKFLOW_ASSET_DETECTED: 'workflow:asset-detected',
  WORKFLOW_PERMISSION_DENIED: 'workflow:permission-denied',
  WORKFLOW_ASSET_VALIDATED: 'workflow:asset-validated',
  WORKFLOW_COMPLETE: 'workflow:complete',
  WORKFLOW_CHECKPOINT: 'workflow:checkpoint',
  WORKFLOW_RERUN_STEP: 'workflow:rerun-step',
  WORKFLOW_SEND_INPUT: 'workflow:send-input',
  WORKFLOW_PERMISSION_PROMPT: 'workflow:permission-prompt',
  // Judge
  JUDGE_RUN: 'judge:run',
  JUDGE_GET_VERDICTS: 'judge:get-verdicts',
  JUDGE_LIST_PERSPECTIVES: 'judge:list-perspectives',
  JUDGE_RUN_ALL: 'judge:run-all',
  JUDGE_PROGRESS: 'judge:progress',
  JUDGE_GET_SYNTHESIS: 'judge:get-synthesis',
  JUDGE_CREATE_PERSPECTIVE: 'judge:create-perspective',
  JUDGE_UPDATE_PERSPECTIVE: 'judge:update-perspective',
  JUDGE_DELETE_PERSPECTIVE: 'judge:delete-perspective',
  JUDGE_GET_DEFAULT_TEMPLATE: 'judge:get-default-template',
  // Ground Truth
  GROUND_TRUTH_CREATE: 'ground-truth:create',
  GROUND_TRUTH_RECORD: 'ground-truth:record',
  GROUND_TRUTH_GET: 'ground-truth:get',
  GROUND_TRUTH_LIST: 'ground-truth:list',
  GROUND_TRUTH_DELETE: 'ground-truth:delete',
  GROUND_TRUTH_VALIDATE: 'ground-truth:validate',
  // Quick Eval & Summary
  WORKFLOW_QUICK_EVAL: 'workflow:quick-eval',
  WORKFLOW_GENERATE_SUMMARY: 'workflow:generate-summary',
  WORKFLOW_GET_SUMMARY: 'workflow:get-summary',
  WORKFLOW_SAVE_DRAFT: 'workflow:save-draft',
  WORKFLOW_INSTALL_DRAFT: 'workflow:install-draft',
  WORKFLOW_SUMMARY_STREAM: 'workflow:summary-stream',
  WORKFLOW_SUMMARY_READY: 'workflow:summary-ready',
  // Comparison Metrics
  WORKFLOW_GET_COMPARISON_METRICS: 'workflow:get-comparison-metrics',
  // Batch
  WORKFLOW_START_BATCH: 'workflow:start-batch',
  WORKFLOW_GET_BATCH: 'workflow:get-batch',
  WORKFLOW_LIST_BATCHES: 'workflow:list-batches',
  WORKFLOW_CANCEL_BATCH: 'workflow:cancel-batch',
  WORKFLOW_EXPORT_BATCH: 'workflow:export-batch',
  WORKFLOW_BATCH_PROGRESS: 'workflow:batch-progress',
  // Unified Stats
  WORKFLOW_GET_UNIFIED_STATS: 'workflow:get-unified-stats',
  // File Viewer
  FILE_READ: 'file:read',
  FILE_STAT: 'file:stat',
  // Eval Suite (Python evaluator bridge)
  EVAL_SUITE_START: 'eval:suite:start',
  EVAL_LEVEL_PROGRESS: 'eval:level:progress',
  EVAL_SUITE_COMPLETE: 'eval:suite:complete',
  EVAL_COMPARISON_RESULT: 'eval:comparison:result',
  // Version Tracking
  VERSION_TAG: 'version:tag',
  VERSION_LIST: 'version:list',
  VERSION_COMPARE: 'version:compare',
} as const;
