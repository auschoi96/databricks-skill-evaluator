import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { WorkflowDatabase } from './WorkflowDatabase';
import {
  BUILTIN_PERMISSION_PROFILES,
  IPC_CHANNELS,
} from '../../shared/types';
import type {
  JudgePerspective,
  JudgeVerdict,
  JudgeSynthesis,
  Workflow,
  WorkflowToolEvent,
} from '../../shared/types';
import { getShellEnv } from './ShellEnv';

/** Timeout for each judge invocation (2 minutes). */
const JUDGE_TIMEOUT_MS = 120_000;

/** Max chars of step output included in evidence to avoid exceeding context. */
const MAX_STEP_OUTPUT_CHARS = 3000;

/** Max files to include per step. */
const MAX_FILES_PER_STEP = 5;

/** Max chars per file content. */
const MAX_FILE_CONTENT_CHARS = 2000;

const DEFAULT_PROMPT_TEMPLATE = `You are a {{perspective_name}} evaluating two implementations of the same Databricks workflow.

{{perspective_description}}

## Evaluation Criteria
{{criteria_list}}

## Side A: {{skill_a_name}}
{{evidence_a}}

## Side B: {{skill_b_name}}
{{evidence_b}}

## Instructions
Compare both implementations on each evaluation criterion. Score each side 0-10.
- 0-3: Poor (major issues, missing key elements)
- 4-6: Adequate (works but has notable gaps)
- 7-8: Good (solid implementation with minor issues)
- 9-10: Excellent (best practices, production-ready)

For dimension_scores, provide a score for each criterion by name.
Be specific in your reasoning — cite actual code, configurations, or patterns you observed.
If one side failed to deploy or produce results, that should heavily impact its score.`;

const BUILT_IN_PERSPECTIVES: JudgePerspective[] = [
  {
    id: 'data-engineer',
    name: 'Data Engineer',
    description: 'Evaluates pipeline architecture, data quality, performance, and best practices',
    evaluationCriteria: [
      'Pipeline architecture (medallion layers, SCD patterns)',
      'Data quality expectations and enforcement',
      'Schema design and evolution handling',
      'Performance optimization (partitioning, clustering, caching)',
      'Error handling and retry logic',
      'Code organization and maintainability',
    ],
    isBuiltIn: true,
    model: 'claude-sonnet-4-6',
  },
  {
    id: 'security',
    name: 'Security Reviewer',
    description: 'Evaluates security practices, access control, and data protection',
    evaluationCriteria: [
      'Credential handling (no hardcoded secrets)',
      'Unity Catalog permissions and grants',
      'Data masking and PII handling',
      'Network security considerations',
      'Audit logging',
    ],
    isBuiltIn: true,
    model: 'claude-sonnet-4-6',
  },
  {
    id: 'cost',
    name: 'Cost Optimizer',
    description: 'Evaluates resource efficiency and cost optimization',
    evaluationCriteria: [
      'Compute selection (serverless vs classic)',
      'Data format efficiency (Delta, Z-ordering)',
      'Pipeline trigger mode (continuous vs triggered)',
      'Unnecessary data movement or duplication',
      'Storage optimization',
    ],
    isBuiltIn: true,
    model: 'claude-sonnet-4-6',
  },
  {
    id: 'best-practices',
    name: 'Best Practices',
    description: 'Evaluates adherence to Databricks and industry best practices',
    evaluationCriteria: [
      'DABs project structure and configuration',
      'Naming conventions',
      'Documentation and comments',
      'Testing and validation',
      'Deployment patterns',
      'Idempotency and reproducibility',
    ],
    isBuiltIn: true,
    model: 'claude-sonnet-4-6',
  },
];

export class WorkflowJudge {
  private broadcastFn?: (channel: string, data: unknown) => void;

  constructor(private readonly db: WorkflowDatabase) {}

  setBroadcast(fn: (channel: string, data: unknown) => void): void {
    this.broadcastFn = fn;
  }

  private broadcast(channel: string, data: unknown): void {
    this.broadcastFn?.(channel, data);
  }

  getBuiltInPerspectives(): JudgePerspective[] {
    return BUILT_IN_PERSPECTIVES;
  }

  getDefaultPromptTemplate(): string {
    return DEFAULT_PROMPT_TEMPLATE;
  }

  getAllPerspectives(): JudgePerspective[] {
    const custom = this.db.listCustomPerspectives();
    return [...BUILT_IN_PERSPECTIVES, ...custom];
  }

  /** Run ALL built-in judges in parallel, then synthesize a final verdict. */
  async judgeAll(comparisonId: string): Promise<{ verdicts: JudgeVerdict[]; synthesis: JudgeSynthesis }> {
    const perspectives = BUILT_IN_PERSPECTIVES;
    console.log(`[WorkflowJudge] Running all ${perspectives.length} perspectives in parallel...`);

    // Broadcast: all judges starting
    this.broadcast(IPC_CHANNELS.JUDGE_PROGRESS, {
      comparisonId,
      stage: 'judging',
      totalPerspectives: perspectives.length,
      completedPerspectives: 0,
      activePerspectives: perspectives.map(p => p.name),
      message: `Running ${perspectives.length} judge perspectives...`,
    });

    // Run all perspectives in parallel, broadcast as each completes
    let completedCount = 0;
    const results = await Promise.allSettled(
      perspectives.map(async (p) => {
        const verdict = await this.judge(comparisonId, p.id, '', '');
        completedCount++;
        this.broadcast(IPC_CHANNELS.JUDGE_PROGRESS, {
          comparisonId,
          stage: 'judging',
          totalPerspectives: perspectives.length,
          completedPerspectives: completedCount,
          completedPerspective: p.name,
          message: `${p.name} complete (${completedCount}/${perspectives.length})`,
        });
        return verdict;
      }),
    );

    const verdicts: JudgeVerdict[] = [];
    for (const r of results) {
      if (r.status === 'fulfilled') verdicts.push(r.value);
      else console.warn(`[WorkflowJudge] Perspective failed:`, r.reason);
    }

    console.log(`[WorkflowJudge] ${verdicts.length}/${perspectives.length} perspectives completed. Running synthesis...`);

    // Broadcast: synthesis starting
    this.broadcast(IPC_CHANNELS.JUDGE_PROGRESS, {
      comparisonId,
      stage: 'synthesizing',
      totalPerspectives: perspectives.length,
      completedPerspectives: verdicts.length,
      message: 'Running synthesis agent (Opus)...',
    });

    const synthesis = await this.synthesize(comparisonId, verdicts);

    // Broadcast: complete
    this.broadcast(IPC_CHANNELS.JUDGE_PROGRESS, {
      comparisonId,
      stage: 'complete',
      totalPerspectives: perspectives.length,
      completedPerspectives: verdicts.length,
      message: 'Judge evaluation complete',
    });

    return { verdicts, synthesis };
  }

  /** Synthesize a final summary from multiple judge verdicts. */
  private async synthesize(comparisonId: string, verdicts: JudgeVerdict[]): Promise<JudgeSynthesis> {
    const comparison = this.db.getComparison(comparisonId);
    const skillAName = comparison?.skillAName || 'Skill A';
    const skillBName = comparison?.skillBName || 'Skill B';

    // Build synthesis prompt
    const verdictSummaries = verdicts.map(v => {
      return `### ${v.perspectiveName}
Winner: ${v.winner === 'a' ? skillAName : v.winner === 'b' ? skillBName : 'Tie'}
Scores: A=${v.scoreA}, B=${v.scoreB}
Reasoning: ${v.reasoning}
Strengths A: ${v.strengthsA.join('; ')}
Weaknesses A: ${v.weaknessesA.join('; ')}
Strengths B: ${v.strengthsB.join('; ')}
Weaknesses B: ${v.weaknessesB.join('; ')}`;
    }).join('\n\n');

    const avgA = verdicts.length > 0 ? verdicts.reduce((s, v) => s + v.scoreA, 0) / verdicts.length : 0;
    const avgB = verdicts.length > 0 ? verdicts.reduce((s, v) => s + v.scoreB, 0) / verdicts.length : 0;

    // Get run dirs so the synthesis agent can READ skill files directly
    const workflowA = this.db.getWorkflow(comparison?.workflowAId || '');
    const workflowB = this.db.getWorkflow(comparison?.workflowBId || '');
    const runDirA = workflowA?.runDir || '';
    const runDirB = workflowB?.runDir || '';
    // Point to the EXACT injected skill directory, not the entire skills folder
    const skillDirNameA = comparison?.skillAName || comparison?.skillAId || '';
    const skillDirNameB = comparison?.skillBName || comparison?.skillBId || '';
    // Find the injected skill by looking for the non-symlink directory
    const findInjectedSkillDir = (runDir: string): string => {
      const skillsBase = path.join(runDir, '.claude', 'skills');
      try {
        const entries = fs.readdirSync(skillsBase, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            const fullPath = path.join(skillsBase, entry.name);
            // Injected skills are real dirs, not symlinks
            if (!fs.lstatSync(fullPath).isSymbolicLink()) {
              return fullPath;
            }
          }
        }
      } catch {}
      return skillsBase;
    };
    const skillDirA = runDirA ? findInjectedSkillDir(runDirA) : '(not available)';
    const skillDirB = runDirB ? findInjectedSkillDir(runDirB) : '(not available)';

    const prompt = `You are a senior Databricks skills architect. Your goal is to deeply analyze two competing Claude Code skills and produce actionable recommendations for creating ONE SUPERIOR MERGED SKILL.

## Context
Two skills were tested by running the exact same workflow. Multiple expert judges evaluated the results.

## Your Task
1. READ and deeply analyze BOTH skill directories (SKILL.md + all reference files)
2. Review the expert judge reports below
3. Determine the winner — this becomes the BASE for the merged skill
4. Produce specific, actionable recommendations for improving the winner by incorporating the best parts of the loser

## Skill A: ${skillAName}
Skill directory: ${skillDirA}
Use Glob("${skillDirA}/**/*") to discover ALL files, then Read each one. Include SKILL.md and all subdirectories (references/, agents/, etc.)

## Skill B: ${skillBName}
Skill directory: ${skillDirB}
Use Glob("${skillDirB}/**/*") to discover ALL files, then Read each one. Include SKILL.md and all subdirectories (references/, agents/, etc.)

## Expert Judge Reviews (${verdicts.length} perspectives)
${verdictSummaries}

## Average Scores
A: ${avgA.toFixed(1)}/10, B: ${avgB.toFixed(1)}/10

## Instructions
FIRST: Read both skill directories thoroughly using the Read tool. Understand the structure, content, and patterns of each skill.

THEN produce your analysis:
1. Determine the overall winner — this becomes the BASE SKILL
2. Identify the top 3 SKILL-LEVEL strengths of each
3. Identify the top 3 SKILL-LEVEL weaknesses of each
4. Write a concrete recommendation for creating ONE SUPERIOR MERGED SKILL:
   - Use the WINNING skill as the base
   - What sections of the winner's SKILL.md should be enhanced with content from the loser?
   - What reference files from the loser should be adopted or merged?
   - What patterns or best practices from the loser should be incorporated?
   - Cite specific file names, section headers, and content to merge

The recommendation should read like a detailed PR description.`;

    const schema = JSON.stringify({
      type: 'object',
      properties: {
        overall_winner: { type: 'string', enum: ['a', 'b', 'tie'] },
        summary: { type: 'string' },
        key_strengths_a: { type: 'array', items: { type: 'string' } },
        key_strengths_b: { type: 'array', items: { type: 'string' } },
        key_weaknesses_a: { type: 'array', items: { type: 'string' } },
        key_weaknesses_b: { type: 'array', items: { type: 'string' } },
        recommendation: { type: 'string' },
      },
      required: ['overall_winner', 'summary', 'key_strengths_a', 'key_strengths_b', 'key_weaknesses_a', 'key_weaknesses_b', 'recommendation'],
    });

    const env = { ...getShellEnv() };
    delete (env as any).CLAUDECODE;

    console.log(`[WorkflowJudge] Running synthesis with Opus 4.6 — agent can Read skill files from:`);
    console.log(`[WorkflowJudge]   Skill A: ${skillDirA}`);
    console.log(`[WorkflowJudge]   Skill B: ${skillDirB}`);

    // Use async spawn so we don't block the Electron main process
    // (spawnSync freezes the entire app while Opus reads files and thinks)
    const rawOutput = await new Promise<string>((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      const synthProfile = BUILTIN_PERMISSION_PROFILES.find(p => p.id === 'synthesis-reader')!;
      const child = spawn('claude', [
        '-p', prompt,
        '--output-format', 'json',
        '--json-schema', schema,
        '--model', 'claude-opus-4-6',
        '--allowedTools', synthProfile.allowedTools.join(','),
      ], {
        env: { ...env, CI: 'true' },
        cwd: process.env.HOME,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: false,
      });

      // Close stdin immediately so the child can't try to read from terminal
      child.stdin?.end();

      const timeout = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
        resolve(stdout || '{}');
      }, 600_000); // 10 min timeout

      child.stdout?.on('data', (data: Buffer) => { stdout += data.toString(); });
      child.stderr?.on('data', (data: Buffer) => { stderr += data.toString(); });

      child.on('close', (code) => {
        clearTimeout(timeout);
        if (stderr) console.log(`[WorkflowJudge] Synthesis stderr: ${stderr.slice(0, 300)}`);
        resolve(stdout || '{}');
      });

      child.on('error', (err) => {
        clearTimeout(timeout);
        console.warn(`[WorkflowJudge] Synthesis spawn error:`, err);
        resolve('{}');
      });
    });

    let parsed: any = {};
    try {
      console.log(`[WorkflowJudge] Synthesis raw output (first 500 chars): ${rawOutput.slice(0, 500)}`);
      const jsonOutput = JSON.parse(rawOutput);
      parsed = jsonOutput.structured_output ?? jsonOutput;
      if (typeof parsed === 'string') parsed = JSON.parse(parsed);
      if (parsed.result && typeof parsed.result === 'string') {
        try { parsed = JSON.parse(parsed.result); } catch { /* keep current parsed */ }
      }
      console.log(`[WorkflowJudge] Parsed synthesis keys: ${Object.keys(parsed).join(', ')}`);
    } catch (err) {
      console.warn(`[WorkflowJudge] Synthesis parse error:`, err);
      parsed = { overall_winner: avgA > avgB ? 'a' : avgB > avgA ? 'b' : 'tie', summary: 'Synthesis failed — could not parse Opus output', key_strengths_a: [], key_strengths_b: [], key_weaknesses_a: [], key_weaknesses_b: [], recommendation: '' };
    }

    const synthesis: JudgeSynthesis = {
      id: randomUUID(),
      comparisonId,
      overallWinner: parsed.overall_winner ?? 'tie',
      overallScoreA: Math.round(avgA * 10) / 10,
      overallScoreB: Math.round(avgB * 10) / 10,
      summary: parsed.summary ?? '',
      keyStrengthsA: parsed.key_strengths_a ?? [],
      keyStrengthsB: parsed.key_strengths_b ?? [],
      keyWeaknessesA: parsed.key_weaknesses_a ?? [],
      keyWeaknessesB: parsed.key_weaknesses_b ?? [],
      recommendation: parsed.recommendation ?? '',
      createdAt: Date.now(),
    };

    // Store in DB
    this.db.createJudgeSynthesis(synthesis);
    console.log(`[WorkflowJudge] Synthesis complete: winner=${synthesis.overallWinner}, A=${synthesis.overallScoreA}, B=${synthesis.overallScoreB}`);
    return synthesis;
  }

  /** Run the judge for a comparison, evaluating from a specific perspective. */
  async judge(
    comparisonId: string,
    perspectiveId: string,
    workflowAId: string,
    workflowBId: string,
  ): Promise<JudgeVerdict> {
    const perspective = BUILT_IN_PERSPECTIVES.find(p => p.id === perspectiveId)
      ?? this.db.getCustomPerspective(perspectiveId);
    if (!perspective) throw new Error(`Unknown perspective: ${perspectiveId}`);

    // If workflow IDs not provided, look them up from the comparison record
    let aId = workflowAId;
    let bId = workflowBId;
    if (!aId || !bId) {
      const comparison = this.db.getComparison(comparisonId);
      if (comparison) {
        aId = aId || comparison.workflowAId;
        bId = bId || comparison.workflowBId;
      }
    }
    if (!aId || !bId) throw new Error('Could not resolve workflow IDs for comparison');

    const evidenceA = this.assembleEvidence(aId);
    const evidenceB = this.assembleEvidence(bId);
    const workflowA = this.db.getWorkflow(aId);
    const workflowB = this.db.getWorkflow(bId);

    const prompt = this.buildJudgePrompt(perspective, evidenceA, evidenceB, workflowA, workflowB);

    const schema = JSON.stringify({
      type: 'object',
      properties: {
        score_a: { type: 'number', minimum: 0, maximum: 10 },
        score_b: { type: 'number', minimum: 0, maximum: 10 },
        winner: { type: 'string', enum: ['a', 'b', 'tie'] },
        reasoning: { type: 'string' },
        strengths_a: { type: 'array', items: { type: 'string' } },
        weaknesses_a: { type: 'array', items: { type: 'string' } },
        strengths_b: { type: 'array', items: { type: 'string' } },
        weaknesses_b: { type: 'array', items: { type: 'string' } },
        dimension_scores: {
          type: 'object',
          additionalProperties: {
            type: 'object',
            properties: { a: { type: 'number' }, b: { type: 'number' } },
          },
        },
      },
      required: ['score_a', 'score_b', 'winner', 'reasoning', 'strengths_a', 'weaknesses_a', 'strengths_b', 'weaknesses_b'],
    });

    console.log(`[WorkflowJudge] Running ${perspective.name} judge for comparison ${comparisonId}`);

    const env: Record<string, string | undefined> = { ...getShellEnv() };
    delete env.CLAUDECODE;

    const judgeProfile = BUILTIN_PERMISSION_PROFILES.find(p => p.id === 'judge-locked')!;
    const judgeArgs = [
      '-p', prompt,
      '--output-format', 'json',
      '--json-schema', schema,
      '--model', perspective.model || 'claude-sonnet-4-6',
      '--max-turns', '3',
      '--disallowedTools', judgeProfile.disallowedTools!.join(','),
    ];

    return new Promise<JudgeVerdict>((resolve, reject) => {
      const child: ChildProcess = spawn('claude', judgeArgs, {
        cwd: process.env.HOME ?? '/tmp',
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: false,
      });

      // Close stdin immediately so the child can't try to read from terminal
      child.stdin?.end();

      let stdout = '';
      let stderr = '';

      const timeout = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* ignore */ }
        console.warn('[WorkflowJudge] Judge process timed out');
        reject(new Error('Judge process timed out'));
      }, JUDGE_TIMEOUT_MS);

      child.stdout?.on('data', (data: Buffer) => { stdout += data.toString(); });
      child.stderr?.on('data', (data: Buffer) => { stderr += data.toString(); });

      child.on('close', (code) => {
        clearTimeout(timeout);

        if (!stdout.trim()) {
          reject(new Error(`Judge returned empty output. stderr: ${stderr.slice(0, 300)}`));
          return;
        }

        try {
          // With --json-schema, output is { type: "result", structured_output: { ... } }
          const wrapper = JSON.parse(stdout.trim());
          let parsed = wrapper.structured_output ?? wrapper;
          if (typeof parsed === 'string') {
            parsed = JSON.parse(parsed.replace(/^```json?\s*\n?/i, '').replace(/\n?```\s*$/i, '').trim());
          }

          const verdict: JudgeVerdict = {
            id: randomUUID(),
            comparisonId,
            perspectiveId,
            perspectiveName: perspective.name,
            scoreA: Number(parsed.score_a) || 0,
            scoreB: Number(parsed.score_b) || 0,
            winner: parsed.winner ?? 'tie',
            reasoning: parsed.reasoning ?? '',
            strengthsA: parsed.strengths_a ?? [],
            weaknessesA: parsed.weaknesses_a ?? [],
            strengthsB: parsed.strengths_b ?? [],
            weaknessesB: parsed.weaknesses_b ?? [],
            dimensionScores: parsed.dimension_scores ?? {},
            createdAt: Date.now(),
          };

          this.db.createJudgeVerdict(verdict);

          console.log(`[WorkflowJudge] ${perspective.name} verdict: A=${verdict.scoreA}, B=${verdict.scoreB}, winner=${verdict.winner}`);
          resolve(verdict);
        } catch (err) {
          reject(new Error(`Failed to parse judge output: ${stdout.slice(0, 300)}`));
        }
      });

      child.on('error', (err) => {
        clearTimeout(timeout);
        reject(new Error(`Judge process error: ${err.message}`));
      });
    });
  }

  /** Assemble all evidence from a workflow into a text summary. */
  /** Read the full skill content (SKILL.md + all reference files) from a workflow's run directory */
  private assembleSkillContent(workflowId: string): string {
    const workflow = this.db.getWorkflow(workflowId);
    if (!workflow?.runDir) return '(skill content not available)';

    const parts: string[] = [];
    const skillsDir = path.join(workflow.runDir, '.claude', 'skills');

    try {
      if (!fs.existsSync(skillsDir)) return '(no skills directory)';
      const skillDirs = fs.readdirSync(skillsDir, { withFileTypes: true })
        .filter(e => e.isDirectory());

      for (const skillDir of skillDirs) {
        const skillPath = path.join(skillsDir, skillDir.name);
        // Check if this is a real directory (not a symlink) — those are injected skills
        const isInjected = !fs.lstatSync(skillPath).isSymbolicLink();
        if (!isInjected) continue; // skip symlinked skills, only show the injected one

        parts.push(`### Skill: ${skillDir.name}`);

        // Recursively read all files in the skill directory
        const readDir = (dir: string, prefix: string): void => {
          try {
            const entries = fs.readdirSync(dir, { withFileTypes: true });
            for (const entry of entries) {
              const fullPath = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                readDir(fullPath, `${prefix}${entry.name}/`);
              } else if (entry.isFile()) {
                // Skip images and large binary files
                if (/\.(png|svg|jpg|jpeg|gif|ico)$/i.test(entry.name)) continue;
                try {
                  const content = fs.readFileSync(fullPath, 'utf-8');
                  const truncated = content.length > 3000
                    ? content.slice(0, 3000) + '\n... (truncated)'
                    : content;
                  parts.push(`\n#### ${prefix}${entry.name}\n\`\`\`\n${truncated}\n\`\`\``);
                } catch { /* skip unreadable files */ }
              }
            }
          } catch { /* skip on error */ }
        };

        readDir(skillPath, '');
      }
    } catch (err) {
      parts.push(`(error reading skills: ${err})`);
    }

    return parts.join('\n') || '(no injected skill found)';
  }

  private assembleEvidence(workflowId: string): string {
    const workflow = this.db.getWorkflow(workflowId);
    if (!workflow) return '(workflow not found)';

    const steps = this.db.getStepsForWorkflow(workflowId);
    const assets = this.db.getAssetsForWorkflow(workflowId);

    const parts: string[] = [];
    parts.push(`Workflow: ${workflow.name}`);
    parts.push(`Status: ${workflow.status}`);
    parts.push(`Duration: ${workflow.completedAt && workflow.createdAt ? Math.round((workflow.completedAt - workflow.createdAt) / 1000) + 's' : 'unknown'}`);
    parts.push(`Composite Score: ${workflow.compositeScore ?? 'not computed'}`);
    parts.push('');

    for (const step of steps) {
      parts.push(`--- Step: ${step.name} (${step.type}) ---`);
      parts.push(`Status: ${step.status}`);
      if (step.durationMs) parts.push(`Duration: ${Math.round(step.durationMs / 1000)}s`);
      if (step.score !== null) parts.push(`Score: ${step.score}`);
      if (step.outputText) {
        const output = step.outputText.length > MAX_STEP_OUTPUT_CHARS
          ? step.outputText.slice(0, MAX_STEP_OUTPUT_CHARS) + '\n... (truncated)'
          : step.outputText;
        parts.push(`Output:\n${output}`);
      }

      // Tool events summary
      if (step.toolEventsJson) {
        try {
          const events: WorkflowToolEvent[] = JSON.parse(step.toolEventsJson);
          parts.push(`Tool calls: ${events.length}`);
          const toolSummary = events.map(e => `  - ${e.toolName}`).join('\n');
          parts.push(toolSummary);

          // Files created by this step
          const files: string[] = [];
          for (const evt of events) {
            if (evt.toolName === 'Write' || evt.toolName === 'Edit') {
              try {
                const input = JSON.parse(evt.toolInput);
                if (input.file_path) files.push(input.file_path);
              } catch { /* ignore */ }
            }
          }
          if (files.length > 0) {
            parts.push(`Files created/modified: ${files.length}`);
            for (const filePath of files.slice(0, MAX_FILES_PER_STEP)) {
              try {
                if (fs.existsSync(filePath)) {
                  const content = fs.readFileSync(filePath, 'utf-8');
                  const truncated = content.length > MAX_FILE_CONTENT_CHARS
                    ? content.slice(0, MAX_FILE_CONTENT_CHARS) + '\n... (truncated)'
                    : content;
                  const fileName = filePath.split('/').pop() || filePath;
                  parts.push(`\nFile: ${fileName}\n\`\`\`\n${truncated}\n\`\`\``);
                }
              } catch { /* ignore */ }
            }
          }
        } catch { /* ignore */ }
      }
      parts.push('');
    }

    if (assets.length > 0) {
      parts.push(`--- Detected Assets (${assets.length}) ---`);
      for (const asset of assets) {
        parts.push(`  ${asset.assetType}: ${asset.assetName || asset.assetId} (${asset.runStatus}${asset.validationPassed ? ', validated' : ''})`);
      }
    }

    return parts.join('\n');
  }

  /** Build the judge prompt for a specific perspective. */
  private buildJudgePrompt(
    perspective: JudgePerspective,
    evidenceA: string,
    evidenceB: string,
    workflowA: Workflow | null,
    workflowB: Workflow | null,
  ): string {
    const template = perspective.promptTemplate || DEFAULT_PROMPT_TEMPLATE;
    const criteriaList = perspective.evaluationCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n');

    // Replace all template variables
    return template
      .replace(/\{\{perspective_name\}\}/g, perspective.name)
      .replace(/\{\{perspective_description\}\}/g, perspective.description)
      .replace(/\{\{criteria_list\}\}/g, criteriaList)
      .replace(/\{\{skill_a_name\}\}/g, workflowA?.skillName || 'Unknown Skill')
      .replace(/\{\{skill_b_name\}\}/g, workflowB?.skillName || 'Unknown Skill')
      .replace(/\{\{evidence_a\}\}/g, evidenceA)
      .replace(/\{\{evidence_b\}\}/g, evidenceB);
  }
}
