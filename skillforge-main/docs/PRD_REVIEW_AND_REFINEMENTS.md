# PRD Review and Refinements: Unified Skill Evaluation Platform

> Roundtable review of `PRD_UNIFIED_SKILL_EVALUATION.md` from Product, Engineering, and UX perspectives.

**Reviewed by:** Roundtable Moderator (Solutions Architect)  
**Date:** 2026-04-07  
**PRD Version:** 1.0

---

## 1. Strengths

The PRD gets several things right that are worth preserving:

- **The gap analysis table in Section 1 is compelling.** It clearly names the current blind spot: single-prompt evals can't tell you whether a skill produces working Databricks assets. This is the strongest hook in the document.

- **The integration strategy is conservative and correct.** Building `UnifiedEvalOrchestrator` on top of existing engines (not replacing them) reduces risk significantly. The `startComparisonWorkflow` method already exists in `WorkflowEngine.ts` and provides a real skeleton to extend.

- **Skill version tracking is purely additive.** SHA-256 hashing + auto-increment version numbers is invisible to the user and deterministic. This is the right design — no user behavior change required to get value.

- **Ground truth "record mode" is the right UX.** Asking users to manually define expected outputs is friction. Snapshotting a successful run and letting users relax constraints is how you actually get adoption.

- **The `judge` step as a first-class step type is architecturally sound.** `WorkflowStepType` already includes `'judge'` in `types.ts:347`, so this is wired into the type system already.

- **Phase gating is explicit.** Each phase lists what it does NOT include. This is discipline-enforcing and should survive into implementation.

---

## 2. Concerns

### 2.1 Product Perspective

**The problem statement buries the lead.**  
The most powerful insight — "a skill might produce beautiful prose about how it would build an SDP pipeline while being unable to actually create one that runs" — is buried in paragraph 2. This is the entire reason to build this. It should open Section 1.

**User story 3.4 (Custom Judge Perspectives) is premature for MVP.**  
A new user who can barely define a workflow will not be configuring judge perspectives with custom system prompts and dimension weights. This user story belongs in a "power user" tier, not alongside the core stories.

**There is no story for the "cold start" problem.**  
What does a user do before they have any workflow templates? The PRD assumes templates exist. The Quick Compare wizard (Section 3.5) covers single-prompt, but there's no story for "I want to run a workflow eval for the first time and have nothing configured." An onboarding template — a single pre-built "Hello Lakehouse" workflow — should be explicitly called out as a P0 deliverable.

**Success metrics in Section 9 are post-launch targets, not proxies for early validation.**  
"10 workflow comparisons per week at 3 months" doesn't help decide if you built the right thing at 2 weeks. Add an earlier leading indicator: "At least 1 user completes a workflow comparison end-to-end without asking for help" as a Week 1 usability gate.

**The merged draft acceptance rate target of 30% is optimistic with no baseline.**  
The existing single-prompt merged draft has no tracked acceptance rate. Establishing that baseline first (from the current eval flow) would ground this target.

### 2.2 Engineering Perspective

**The `startComparisonWorkflow` method does not currently inject skill content.**  
Looking at `WorkflowEngine.ts:353-391`, the method receives `skillA` and `skillB` with `id`, `name`, and optional `body`, but passes only `skillId` and `skillName` to `startWorkflow`. There's no mechanism to inject skill content into the subprocess environment. The existing `SkillEvalEngine` handles this via temp directories with `.claude/skills/` isolation. This isolation mechanism needs to be ported to `WorkflowEngine` before any A/B comparison is meaningful. This is a material gap, not a small tweak.

**The global process semaphore is under-specified.**  
The risk table mentions "max 4 claude processes across both sides" but the PRD never specifies where this semaphore lives. `WorkflowEngine` already has a per-workflow semaphore (it accepts `maxConcurrentSteps`). A global semaphore across two parallel workflow instances would need to live in `UnifiedEvalOrchestrator` and be passed down, or the existing `WorkflowEngine` semaphore would need to be made cross-workflow. This interaction is architecturally load-bearing and needs to be called out in the implementation plan.

**The `judge` step type is already in the type system but not implemented.**  
`WorkflowStepType` in `types.ts:347` already includes `'judge'`, which is encouraging. However `WorkflowEngine.ts` has no handler for `judge` steps — it falls through to unhandled. Phase 2 is picking up a stub, not building from scratch. The PRD should acknowledge this.

**Database migration strategy is absent.**  
The PRD adds 4 new tables and 6 `ALTER TABLE` statements. There's no mention of how schema migrations are managed. `SkillEvalDatabase.ts` uses SQLite with `CREATE TABLE IF NOT EXISTS` — there's no migration framework. For the `ALTER TABLE` statements (adding columns to existing tables), SQLite's limited `ALTER TABLE` support (no column type changes, no constraints on existing columns) could cause silent issues. A migration strategy — even just a version counter and conditional `ALTER TABLE` calls — needs to be called out.

**The `CustomAssertion.expression` field (JavaScript eval) is a security concern.**  
`GroundTruth` in Section 4.3.2 includes `CustomAssertion.expression: string` evaluated as a JavaScript expression against workflow context. In an Electron app where the main process has full Node.js access, arbitrary expression evaluation from user input is a real attack surface — especially if workflow templates are ever shared between users or loaded from external sources. This needs either sandboxing (`vm.runInNewContext` with a restricted context) or replacement with a structured assertion DSL.

**Evidence truncation strategy for the judge is under-specified.**  
Section 4.2.5 says "truncate step outputs to 20K chars." A full Lakehouse workflow might generate tool event streams with hundreds of entries. Tool events contain SQL queries, file paths, and API responses — 20K chars for all steps combined may discard critical evidence. The truncation strategy should be per-step (not total), and the PRD should specify what gets cut first (full SQL bodies, large JSON responses) vs. what is always preserved (tool names, success/failure, asset names).

**Phase 3 requires `UnifiedEvalOrchestrator` but Phase 1 and 2 don't build it.**  
Phase 1 builds `SkillVersionTracker` + `GroundTruthEngine`. Phase 2 builds `WorkflowJudge`. Neither builds `UnifiedEvalOrchestrator`, which Phase 3 then needs to create from scratch while also building the full comparison view and comparison IPC channels. Phase 3 is the biggest phase and carries all the integration risk. Consider splitting it: Phase 3a builds the orchestrator and isolation layer (no UI), Phase 3b builds the split-pane comparison UI.

### 2.3 UX Perspective

**The split-pane DAG view assumes users understand DAG execution.**  
The ASCII wireframe in Section 6.2 shows both DAGs side-by-side with step status labels. Users who came from "Quick Compare" (single prompt) may not have the mental model for what a DAG step is, why steps are "waiting," or what the dependency structure means. A brief "how this works" tooltip or step-level explanation ("this step waits for bronze to complete before starting") would prevent confusion during the first run.

**The Comparison Results view has too many panels competing for attention.**  
Section 6.3 shows five separate panels at once: Radar Chart, Dimension Bars, Judge Verdicts, Ground Truth Compliance, and the implied winner banner. For a first-time user, this is overwhelming. A progressive disclosure approach — show the winner prominently, then expand to details — maps better to how users actually want to process results ("did B win? yes. why? let me read the judge summary. how did ground truth go? let me check.").

**The Ground Truth Editor (Section 6.6) is deceptively complex.**  
Four tabs (Files, Assets, Schemas, Custom), each with add/remove rows and regex patterns — this is a power-user UI that will block non-technical users. The "Record from Run" button is the right escape hatch, but it's buried at the bottom. It should be the primary CTA with manual editing as the secondary option.

**Skill version labels are an opt-in behavior that users will skip.**  
Section 4.4.2 says versions are tracked automatically and users can "optionally label versions after the fact." In practice, users will not go back and label past versions unless prompted. Consider an inline prompt: when a user starts a run with a skill that was last used 24+ hours ago, show "Your skill may have changed. Want to label this as a new version?" This small nudge would drive the leading indicator metric from Section 9.4.

**The merged draft view (Section 6.4) doesn't show a clear next action.**  
The three buttons at the bottom — Save Draft, Install to .claude/skills/, Export — appear after a very dense annotated diff view. Most users won't understand the difference between "Save Draft" and "Install." Clarify: "Save Draft" should be renamed "Save for Later" and "Install" should explain the consequence ("This replaces your current skill file").

---

## 3. Recommendations

| # | Recommendation | Priority | Rationale |
|---|---|---|---|
| R1 | Reorder Section 1: lead with the prose-vs-reality insight, then the gap table | High | Stronger hook, clearer problem statement |
| R2 | Demote custom judge perspectives to a later phase (Phase 5 or 6), not Phase 2 | High | Reduces Phase 2 scope, not needed for core value |
| R3 | Add a built-in "Hello Lakehouse" starter template as a P0 deliverable | High | Solves cold start problem, critical for first-run experience |
| R4 | Specify skill isolation mechanism for WorkflowEngine explicitly | Critical | Current `startComparisonWorkflow` does not inject skill content |
| R5 | Add database migration strategy (version counter + conditional ALTER TABLE) | High | SQLite ALTER TABLE limitations will cause silent breakage |
| R6 | Replace `CustomAssertion.expression` (JS eval) with structured assertion DSL | High | Security risk in Electron main process |
| R7 | Specify per-step (not total) evidence truncation with explicit priority ordering | Medium | Prevents important evidence from being silently discarded |
| R8 | Split Phase 3 into 3a (orchestrator + isolation) and 3b (split-pane UI) | Medium | Phase 3 is currently too large; integration risk needs its own phase |
| R9 | Make "Record from Run" the primary CTA in Ground Truth Editor, move manual editing to secondary | Medium | Manual ground truth authoring will block adoption |
| R10 | Add an inline nudge for skill version labeling when a skill is reused after 24h+ | Low | Drives the version label adoption metric without requiring user discipline |
| R11 | Rename "Save Draft" → "Save for Later" and add consequence text to "Install" | Low | Reduces confusion in the merged draft action flow |
| R12 | Add a Week 1 usability gate to Section 9: "1 user completes end-to-end without help" | Medium | Current metrics are too far in the future to guide early iteration |

---

## 4. Refined MVP Scope

The absolute minimum viable version that delivers the core value proposition ("does this skill version actually build working Databricks assets better than the previous version?"):

### Must Have (MVP)

1. **Skill version tracking** (Phase 1 as written) — automatic SHA-256 versioning, no UI changes required, just silent DB tracking. This is the foundation everything else references.

2. **Skill isolation in WorkflowEngine** — port the temp directory + `.claude/skills/` injection from `SkillEvalEngine` into the workflow comparison path. Without this, A/B comparison is invalid.

3. **Workflow A/B comparison with existing numeric scoring** — extend the existing `startComparisonWorkflow` to use isolated environments and emit real-time streaming events. The judge is NOT required for MVP — the existing composite score is sufficient to declare a winner.

4. **One built-in starter workflow template** ("Hello Lakehouse": data gen → bronze/silver pipeline → validate) — users need a working example before they can author their own.

5. **Comparison results view** — simplified version of Section 6.3 showing: winner, composite scores, dimension breakdown. No radar chart in MVP. Judge verdict panel is optional (add after judge is built).

### Should Have (Post-MVP Phase 2)

6. **Ground truth recording mode** (snapshot from successful run) — the manual editor can wait; record mode is the high-value feature.

7. **Workflow LLM judge** (single perspective: "Data Engineer") — one built-in perspective is enough to prove the concept. Multi-perspective is Phase 3+.

8. **Version leaderboard** — aggregate scores by version across workflow runs.

### Nice to Have (Phase 3+)

9. Ground truth manual editor with full schema/file/asset tabs
10. Custom judge perspectives
11. Improvement synthesis / merged drafts (workflow-informed)
12. Unified analytics dashboard with heatmap
13. Batch workflow comparisons
14. Version diff view

---

## 5. Technical Implementation Plan

### Phase 1: Skill Isolation + Version Tracking (2-3 days)

**Goal:** Make A/B comparisons valid by injecting skills correctly, and track versions silently.

| Step | Task | Effort |
|---|---|---|
| 1.1 | Add `skill_versions` table to `WorkflowDatabase` with migration guard | 2h |
| 1.2 | Build `SkillVersionTracker` service: SHA-256 hash, upsert version record, return versionId | 2h |
| 1.3 | Port skill isolation from `SkillEvalEngine` to `WorkflowEngine.startWorkflow` — create isolated temp dir, symlink MCP config, write `.claude/skills/<skillDirName>/` with skill content | 4h |
| 1.4 | Extend `WorkflowOptions` with `skillBody`, `skillDirName` fields | 1h |
| 1.5 | Wire `SkillVersionTracker.trackSkill()` into `startWorkflow` call path | 1h |
| 1.6 | Add `skillVersionId` column to `eval_workflows` with migration guard | 1h |
| **Total** | | **~11h** |

**Validation:** Run `startComparisonWorkflow` with two different skill bodies; verify each side's `.claude/skills/` dir contains only its own skill; verify two version records created in DB.

### Phase 2: Built-in Template + Basic Comparison UI (2-3 days)

**Goal:** First end-to-end workflow comparison a new user can run without configuration.

| Step | Task | Effort |
|---|---|---|
| 2.1 | Define "Hello Lakehouse" workflow template JSON (data gen → bronze SDP → validate) | 2h |
| 2.2 | Add template library to `WorkflowDatabase` (seed on init) | 2h |
| 2.3 | Extend real-time IPC events: emit `side` field on existing workflow events to enable split-pane rendering | 2h |
| 2.4 | Build `WorkflowCompareView` — simplified split-pane showing two DAG progress panels | 4h |
| 2.5 | Build `ComparisonResultsView` — winner banner, scores, dimension bars (no radar, no judge) | 3h |
| 2.6 | Add "Workflow Compare" entry point to nav and Quick Eval wizard | 2h |
| **Total** | | **~15h** |

**Validation:** User selects "Hello Lakehouse" template, picks two skill versions, clicks Compare; sees both DAGs updating in real time; sees results view with winner after completion.

### Phase 3: Ground Truth (Record Mode) (2 days)

**Goal:** Let users snapshot a successful run as a regression baseline.

| Step | Task | Effort |
|---|---|---|
| 3.1 | Add `ground_truths` and `ground_truth_results` tables with migration guard | 2h |
| 3.2 | Build `GroundTruthEngine` — record mode: extract files, assets, table schemas from completed workflow run | 4h |
| 3.3 | Build `GroundTruthEngine` — validate mode: check actual vs. expected, produce GroundTruthResult | 3h |
| 3.4 | Wire ground truth validation into workflow completion path | 1h |
| 3.5 | Build "Record from Run" UI — button in workflow detail, shows snapshot summary, confirm/save | 3h |
| 3.6 | Show ground truth pass/fail in `ComparisonResultsView` | 2h |
| **Total** | | **~15h** |

**Validation:** Run a workflow successfully; click "Record as Ground Truth"; re-run same workflow; verify ground truth pass/fail matches expectations; change something in the skill to break a check; verify it fails.

### Phase 4: Workflow LLM Judge (Single Perspective) (2 days)

**Goal:** Qualitative analysis of why one skill won.

| Step | Task | Effort |
|---|---|---|
| 4.1 | Add `judge_verdicts` table with migration guard | 1h |
| 4.2 | Build `WorkflowJudge` service: evidence assembly, single-perspective Sonnet call with `--json-schema`, verdict parsing | 4h |
| 4.3 | Implement `judge` step type handler in `WorkflowEngine` (stub already exists in type system) | 3h |
| 4.4 | Ship one built-in perspective: "Data Engineer" | 1h |
| 4.5 | Build `JudgeVerdictPanel` component — score, reasoning, strengths/weaknesses | 3h |
| 4.6 | Add judge verdict section to `ComparisonResultsView` | 1h |
| **Total** | | **~13h** |

**Validation:** Run comparison with judge step in workflow; verify structured verdict JSON stored in DB; verify verdict displays in results view with reasoning.

### Phase 5: Version Leaderboard + Analytics (1-2 days)

**Goal:** Make the iteration loop visible — is the skill improving?

| Step | Task | Effort |
|---|---|---|
| 5.1 | Build `SkillVersionBrowser` component — version timeline with scores | 3h |
| 5.2 | Extend `SkillLeaderboard` with version breakdown and workflow avg scores | 2h |
| 5.3 | Build version trend line chart (SVG, reuse existing chart pattern) | 3h |
| 5.4 | Wire `Skills > Versions` nav entry | 1h |
| **Total** | | **~9h** |

### Phase 6: Improvement Synthesis + Multi-Perspective Judge (3-4 days)

**Goal:** Actionable merged drafts informed by workflow artifacts.

| Step | Task | Effort |
|---|---|---|
| 6.1 | Build `ImprovementSynthesizer` — evidence packaging + Opus streaming + draft parsing | 5h |
| 6.2 | Add `workflow_merged_drafts` table with migration guard | 1h |
| 6.3 | Build `WorkflowMergedDraftView` with evidence-linked annotations | 4h |
| 6.4 | Build `DecisionPanel` component | 2h |
| 6.5 | Add custom perspective authoring to judge step config UI | 3h |
| 6.6 | Add remaining built-in judge perspectives (Security, Cost, Best Practices) | 2h |
| **Total** | | **~17h** |

**Total estimated effort across all phases: ~80h of focused implementation.**

---

## 6. Open Questions

These decisions require input from the product owner before implementation begins:

| # | Question | Options | Stakes |
|---|---|---|---|
| OQ1 | **Is the Databricks workspace requirement a hard dependency?** The workflow engine validates real Databricks assets. Does the MVP require a live workspace, or should there be a "dry run" mode that skips REST validation? | Hard dependency vs. dry-run mode | Determines whether non-Databricks users can adopt the tool at all |
| OQ2 | **How should shared data generation be handled?** If both sides of a comparison run a `data_gen` step, should they share the same generated data (run once, shared) or generate independently (run twice, potentially different data)? The `side?: 'both' \| 'a_only' \| 'b_only'` annotation in the PRD suggests independence, but independent data gen introduces variance that confounds skill comparison. | Shared data gen step vs. independent per side | Core to comparison validity |
| OQ3 | **What is the asset collision strategy for teams sharing a workspace?** The PRD proposes `{{comparison.prefix}}` variable injection. Does this require skills to use the prefix variable, or does SkillForge inject it via prompt modification? Skills that hardcode names will collide. | Prompt injection vs. skill convention vs. UC catalog isolation | Determines whether existing skills work out of the box |
| OQ4 | **Is the `CustomAssertion.expression` (JavaScript eval) feature worth building at all?** Given the security concerns, a structured assertion DSL (e.g., `asset.count('pipeline') >= 3`) would be safer and cover 90% of use cases. | Keep JS eval with sandboxing vs. build structured DSL vs. drop the feature | Security posture and maintenance burden |
| OQ5 | **How long should workflow run artifacts (temp dirs, generated files) be retained?** The existing `TempDirManager` cleans up after evals. For workflow comparisons where users may want to "install the draft" days later, the run artifacts (files created by Claude sessions) need to be available. | Retain until user action vs. configurable retention vs. always clean up | Storage usage and "save and come back" UX |
| OQ6 | **Single or multiple Databricks workspaces for the two sides?** Running both sides in the same workspace risks naming collisions even with prefixes. Running them in different workspaces requires the user to configure two profiles. | Single workspace (prefix isolation) vs. dual workspace support | Setup complexity vs. collision risk |

---

*This review should be shared with the product owner for decisions on OQ1-OQ6 before Phase 1 implementation begins.*
