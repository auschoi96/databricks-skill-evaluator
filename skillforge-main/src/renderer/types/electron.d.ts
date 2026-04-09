import type { SkillsAPI, ConfigAPI, PromptAPI, WorkflowAPI, FileAPI, JudgeAPI, EvalSuiteAPI } from '../../shared/types';

declare global {
  interface Window {
    skillsAPI: SkillsAPI;
    configAPI: ConfigAPI;
    promptAPI: PromptAPI;
    workflowAPI: WorkflowAPI;
    fileAPI: FileAPI;
    judgeAPI: JudgeAPI;
    evalSuiteAPI: EvalSuiteAPI;
  }
}
