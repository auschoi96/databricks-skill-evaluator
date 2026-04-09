import * as crypto from 'node:crypto';
import type { WorkflowDatabase } from './WorkflowDatabase';

export interface SkillVersion {
  id: string;
  skillId: string;
  skillName: string;
  version: string;       // SHA-256 hash of content (first 16 hex chars)
  body: string;          // full skill content
  source: string;        // 'installed' | 'custom' | 'github' | 'path'
  createdAt: number;
}

/**
 * SkillVersionTracker records content hashes to detect changes between runs.
 *
 * NOTE: For version comparison workflows, use the Python evaluator's explicit
 * version tagging via `evalSuiteAPI.tagVersion()` (backed by MLflow run tags)
 * instead of relying on auto-detected content hashes. The hash-based tracking
 * here is kept for content change detection in the GUI, but is NOT used for
 * baseline comparison — that requires explicit user tagging.
 *
 * See: src/skill_evaluator/version_tracker.py for the MLflow-backed system.
 */
export class SkillVersionTracker {
  constructor(private readonly db: WorkflowDatabase) {}

  /**
   * Track a skill, creating a version record if the content is new.
   * Returns the versionId.
   *
   * This records content hashes for GUI display and change detection.
   * For evaluation baseline comparisons, use evalSuiteAPI.tagVersion() instead.
   */
  trackSkill(skillId: string, skillName: string, body: string, source?: string): string {
    const hash = crypto.createHash('sha256').update(body).digest('hex').slice(0, 16);

    // Check if this version already exists
    const existing = this.db.getSkillVersion(skillId, hash);
    if (existing) return existing.id;

    // Create new version
    const version = this.db.createSkillVersion({
      skillId,
      skillName,
      version: hash,
      body,
      source: source ?? 'unknown',
    });
    return version.id;
  }

  /** Compute SHA-256 hash of skill content (first 16 hex chars). */
  static computeHash(body: string): string {
    return crypto.createHash('sha256').update(body).digest('hex').slice(0, 16);
  }
}
