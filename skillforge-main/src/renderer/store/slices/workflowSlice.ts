import type { StateCreator } from 'zustand';
import type { Workflow, WorkflowStep, DetectedAsset, CompositeScore, WorkflowComparison, WorkflowComparisonMetrics, WorkflowComparisonSummary, WorkflowBatch } from '@shared/types';

const STREAM_BUFFER_MAX = 50_000;

export interface WorkflowSlice {
  // Workflow list
  workflows: Workflow[];
  setWorkflows: (workflows: Workflow[]) => void;
  addWorkflow: (workflow: Workflow) => void;
  updateWorkflow: (id: string, patch: Partial<Workflow>) => void;
  removeWorkflow: (id: string) => void;

  // Active workflow (currently viewed)
  activeWorkflowId: string | null;
  setActiveWorkflowId: (id: string | null) => void;

  // Steps per workflow
  workflowSteps: Record<string, WorkflowStep[]>;
  setWorkflowSteps: (workflowId: string, steps: WorkflowStep[]) => void;
  updateWorkflowStep: (workflowId: string, stepId: string, patch: Partial<WorkflowStep>) => void;

  // Step streaming output
  workflowStepStreams: Record<string, string>;
  appendStepStream: (stepId: string, chunk: string) => void;
  clearStepStream: (stepId: string) => void;

  // Detected assets per workflow
  workflowAssets: Record<string, DetectedAsset[]>;
  setWorkflowAssets: (workflowId: string, assets: DetectedAsset[]) => void;
  addDetectedAsset: (workflowId: string, asset: DetectedAsset) => void;
  updateAssetStatus: (workflowId: string, assetId: string, update: Partial<DetectedAsset>) => void;

  // Composite scores
  workflowScores: Record<string, CompositeScore>;
  setWorkflowScore: (workflowId: string, score: CompositeScore) => void;

  // New workflow modal
  showNewWorkflowModal: boolean;
  setShowNewWorkflowModal: (show: boolean) => void;

  // Comparisons
  comparisons: WorkflowComparison[];
  setComparisons: (comparisons: WorkflowComparison[]) => void;
  addComparison: (comparison: WorkflowComparison) => void;
  updateComparison: (id: string, patch: Partial<WorkflowComparison>) => void;
  activeComparisonId: string | null;
  setActiveComparisonId: (id: string | null) => void;
  showNewComparisonModal: boolean;
  setShowNewComparisonModal: (show: boolean) => void;

  // Comparison metrics
  comparisonMetrics: Record<string, WorkflowComparisonMetrics>;
  setComparisonMetrics: (comparisonId: string, metrics: WorkflowComparisonMetrics) => void;

  // Comparison summaries (merged drafts)
  comparisonSummaries: Record<string, WorkflowComparisonSummary>;
  setComparisonSummary: (comparisonId: string, summary: WorkflowComparisonSummary) => void;

  // Summary streaming
  summaryStreamBuffers: Record<string, string>;
  appendSummaryStreamChunk: (comparisonId: string, chunk: string) => void;
  clearSummaryStreamBuffer: (comparisonId: string) => void;
  analysisStage: Record<string, { stage: string; message: string }>;
  setAnalysisStage: (comparisonId: string, stage: string, message: string) => void;

  // Batches
  batches: WorkflowBatch[];
  setBatches: (batches: WorkflowBatch[]) => void;
  addBatch: (batch: WorkflowBatch) => void;
  updateBatch: (id: string, patch: Partial<WorkflowBatch>) => void;
  activeBatchId: string | null;
  setActiveBatchId: (id: string | null) => void;
  batchProgress: Record<string, { completedCount: number; promptCount: number; currentPrompt: string }>;
  setBatchProgress: (batchId: string, progress: { completedCount: number; promptCount: number; currentPrompt: string }) => void;

  // Permission denials
  permissionDenials: Record<string, Array<{ toolName: string; profileId: string; profileName: string; message: string; timestamp: number }>>;
  addPermissionDenial: (stepId: string, denial: { toolName: string; profileId: string; profileName: string; message: string; timestamp: number }) => void;

  // Permission prompts (awaiting user input)
  permissionPrompts: Record<string, { prompt: string; timestamp: number }>;
  setPermissionPrompt: (stepId: string, prompt: string, timestamp: number) => void;
  clearPermissionPrompt: (stepId: string) => void;

  // Quick Eval + Batch modals
  showQuickEvalModal: boolean;
  setShowQuickEvalModal: (show: boolean) => void;
  showBatchModal: boolean;
  setShowBatchModal: (show: boolean) => void;
}

export const createWorkflowSlice = <Store extends WorkflowSlice>(): StateCreator<Store, [], [], WorkflowSlice> =>
  (set) => ({
    workflows: [],
    setWorkflows: (workflows) => set({ workflows } as Partial<Store>),
    addWorkflow: (workflow) =>
      set((state) => ({ workflows: [workflow, ...state.workflows] } as Partial<Store>)),
    updateWorkflow: (id, patch) =>
      set((state) => ({
        workflows: state.workflows.map((w: Workflow) =>
          w.id === id ? { ...w, ...patch } : w
        ),
      } as Partial<Store>)),
    removeWorkflow: (id) =>
      set((state) => ({
        workflows: state.workflows.filter((w: Workflow) => w.id !== id),
      } as Partial<Store>)),

    activeWorkflowId: null,
    setActiveWorkflowId: (id) => set({ activeWorkflowId: id } as Partial<Store>),

    workflowSteps: {},
    setWorkflowSteps: (workflowId, steps) =>
      set((state) => ({
        workflowSteps: { ...state.workflowSteps, [workflowId]: steps },
      } as Partial<Store>)),
    updateWorkflowStep: (workflowId, stepId, patch) =>
      set((state) => {
        const steps = state.workflowSteps[workflowId] ?? [];
        return {
          workflowSteps: {
            ...state.workflowSteps,
            [workflowId]: steps.map((s: WorkflowStep) =>
              s.id === stepId ? { ...s, ...patch } : s
            ),
          },
        } as Partial<Store>;
      }),

    workflowStepStreams: {},
    appendStepStream: (stepId, chunk) =>
      set((state) => {
        const current = state.workflowStepStreams[stepId] ?? '';
        const capped = current.length + chunk.length > STREAM_BUFFER_MAX
          ? (current + chunk).slice(-STREAM_BUFFER_MAX)
          : current + chunk;
        return {
          workflowStepStreams: {
            ...state.workflowStepStreams,
            [stepId]: capped,
          },
        } as Partial<Store>;
      }),
    clearStepStream: (stepId) =>
      set((state) => {
        const { [stepId]: _, ...rest } = state.workflowStepStreams;
        return { workflowStepStreams: rest } as Partial<Store>;
      }),

    workflowAssets: {},
    setWorkflowAssets: (workflowId, assets) =>
      set((state) => ({
        workflowAssets: { ...state.workflowAssets, [workflowId]: assets },
      } as Partial<Store>)),
    addDetectedAsset: (workflowId, asset) =>
      set((state) => {
        const existing = state.workflowAssets[workflowId] ?? [];
        return {
          workflowAssets: {
            ...state.workflowAssets,
            [workflowId]: [...existing, asset],
          },
        } as Partial<Store>;
      }),
    updateAssetStatus: (workflowId, assetId, update) =>
      set((state) => {
        const existing = state.workflowAssets[workflowId] ?? [];
        return {
          workflowAssets: {
            ...state.workflowAssets,
            [workflowId]: existing.map((a: DetectedAsset) =>
              a.id === assetId ? { ...a, ...update } : a
            ),
          },
        } as Partial<Store>;
      }),

    workflowScores: {},
    setWorkflowScore: (workflowId, score) =>
      set((state) => ({
        workflowScores: { ...state.workflowScores, [workflowId]: score },
      } as Partial<Store>)),

    showNewWorkflowModal: false,
    setShowNewWorkflowModal: (show) => set({ showNewWorkflowModal: show } as Partial<Store>),

    comparisons: [],
    setComparisons: (comparisons) => set({ comparisons } as Partial<Store>),
    addComparison: (comparison) =>
      set((state) => ({ comparisons: [comparison, ...state.comparisons] } as Partial<Store>)),
    updateComparison: (id, patch) =>
      set((state) => ({
        comparisons: state.comparisons.map((c: WorkflowComparison) =>
          c.id === id ? { ...c, ...patch } : c
        ),
      } as Partial<Store>)),
    activeComparisonId: null,
    setActiveComparisonId: (id) => set({ activeComparisonId: id } as Partial<Store>),
    showNewComparisonModal: false,
    setShowNewComparisonModal: (show) => set({ showNewComparisonModal: show } as Partial<Store>),

    comparisonMetrics: {},
    setComparisonMetrics: (comparisonId, metrics) =>
      set((state) => ({
        comparisonMetrics: { ...state.comparisonMetrics, [comparisonId]: metrics },
      } as Partial<Store>)),

    comparisonSummaries: {},
    setComparisonSummary: (comparisonId, summary) =>
      set((state) => ({
        comparisonSummaries: { ...state.comparisonSummaries, [comparisonId]: summary },
      } as Partial<Store>)),

    summaryStreamBuffers: {},
    appendSummaryStreamChunk: (comparisonId, chunk) =>
      set((state) => {
        const current = state.summaryStreamBuffers[comparisonId] ?? '';
        const capped = current.length + chunk.length > STREAM_BUFFER_MAX
          ? (current + chunk).slice(-STREAM_BUFFER_MAX)
          : current + chunk;
        return {
          summaryStreamBuffers: {
            ...state.summaryStreamBuffers,
            [comparisonId]: capped,
          },
        } as Partial<Store>;
      }),
    clearSummaryStreamBuffer: (comparisonId) =>
      set((state) => {
        const { [comparisonId]: _, ...rest } = state.summaryStreamBuffers;
        return { summaryStreamBuffers: rest } as Partial<Store>;
      }),
    analysisStage: {},
    setAnalysisStage: (comparisonId, stage, message) =>
      set((state) => ({
        analysisStage: { ...state.analysisStage, [comparisonId]: { stage, message } },
      } as Partial<Store>)),

    batches: [],
    setBatches: (batches) => set({ batches } as Partial<Store>),
    addBatch: (batch) =>
      set((state) => ({ batches: [batch, ...state.batches] } as Partial<Store>)),
    updateBatch: (id, patch) =>
      set((state) => ({
        batches: state.batches.map((b: WorkflowBatch) =>
          b.id === id ? { ...b, ...patch } : b
        ),
      } as Partial<Store>)),
    activeBatchId: null,
    setActiveBatchId: (id) => set({ activeBatchId: id } as Partial<Store>),
    batchProgress: {},
    setBatchProgress: (batchId, progress) =>
      set((state) => ({
        batchProgress: { ...state.batchProgress, [batchId]: progress },
      } as Partial<Store>)),

    permissionDenials: {},
    addPermissionDenial: (stepId, denial) =>
      set((state) => ({
        permissionDenials: {
          ...state.permissionDenials,
          [stepId]: [...(state.permissionDenials[stepId] ?? []), denial],
        },
      } as Partial<Store>)),

    permissionPrompts: {},
    setPermissionPrompt: (stepId, prompt, timestamp) =>
      set((state) => ({
        permissionPrompts: {
          ...state.permissionPrompts,
          [stepId]: { prompt, timestamp },
        },
      } as Partial<Store>)),
    clearPermissionPrompt: (stepId) =>
      set((state) => {
        const { [stepId]: _, ...rest } = state.permissionPrompts;
        return { permissionPrompts: rest } as Partial<Store>;
      }),

    showQuickEvalModal: false,
    setShowQuickEvalModal: (show) => set({ showQuickEvalModal: show } as Partial<Store>),
    showBatchModal: false,
    setShowBatchModal: (show) => set({ showBatchModal: show } as Partial<Store>),
  });
