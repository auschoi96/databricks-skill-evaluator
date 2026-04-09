import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { SkillItem, AgentItem, CatalogEntry, SkillScanResult } from '../../shared/types';

/** Parse simple YAML frontmatter delimited by --- lines */
function parseFrontmatter(content: string): { meta: Record<string, string>; body: string } {
  const meta: Record<string, string> = {};
  const trimmed = content.trimStart();
  if (!trimmed.startsWith('---')) {
    return { meta, body: content };
  }

  const endIdx = trimmed.indexOf('---', 3);
  if (endIdx === -1) {
    return { meta, body: content };
  }

  const yamlBlock = trimmed.slice(3, endIdx).trim();
  const body = trimmed.slice(endIdx + 3).trim();

  for (const line of yamlBlock.split('\n')) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    let value = line.slice(colonIdx + 1).trim();
    // Strip surrounding quotes
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    meta[key] = value;
  }

  return { meta, body };
}

/** Parse a comma-separated or YAML list value */
function parseList(value: string | undefined): string[] {
  if (!value) return [];
  // Handle inline YAML list: [a, b, c]
  if (value.startsWith('[') && value.endsWith(']')) {
    return value.slice(1, -1).split(',').map(s => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  }
  // Handle comma-separated
  return value.split(',').map(s => s.trim()).filter(Boolean);
}

function scanDirectory(dir: string): string[] {
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => d.name);
  } catch {
    return [];
  }
}

function readFileSafe(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, 'utf-8');
  } catch {
    return null;
  }
}

/** Scan a directory of skills (subdir/SKILL.md pattern) */
function scanSkillDir(baseDir: string, level: 'project' | 'user', prefix?: string): SkillItem[] {
  const dirs = scanDirectory(baseDir);
  const items: SkillItem[] = [];

  for (const dirName of dirs) {
    const skillPath = path.join(baseDir, dirName, 'SKILL.md');
    const content = readFileSafe(skillPath);
    if (!content) continue;

    const { meta, body } = parseFrontmatter(content);
    const displayName = prefix ? `${prefix}:${meta.name || dirName}` : (meta.name || dirName);

    items.push({
      id: `${level}:${prefix ? prefix + ':' : ''}${dirName}`,
      name: displayName,
      description: meta.description || '',
      level,
      type: 'skill',
      dirName,
      userInvocable: meta.user_invocable !== 'false',
      argumentHint: meta['argument-hint'] || '',
      allowedTools: parseList(meta['allowed-tools']),
      bodyPreview: body.slice(0, 200),
      fullBody: body,
      path: skillPath,
    });
  }

  return items;
}

/** Scan a directory of commands (flat *.md files, not subdirectories) */
function scanCommandDir(baseDir: string, level: 'project' | 'user', prefix?: string): SkillItem[] {
  let files: string[];
  try {
    files = fs.readdirSync(baseDir).filter(f => f.endsWith('.md'));
  } catch {
    return [];
  }

  const items: SkillItem[] = [];

  for (const fileName of files) {
    const filePath = path.join(baseDir, fileName);
    const content = readFileSafe(filePath);
    if (!content) continue;

    const { meta, body } = parseFrontmatter(content);
    const baseName = fileName.replace(/\.md$/, '');
    const displayName = prefix ? `${prefix}:${meta.name || baseName}` : (meta.name || baseName);

    items.push({
      id: `${level}:cmd:${prefix ? prefix + ':' : ''}${baseName}`,
      name: displayName,
      description: meta.description || '',
      level,
      type: 'skill',
      dirName: baseName,
      userInvocable: true,
      argumentHint: meta['argument-hint'] || '',
      allowedTools: parseList(meta['allowed-tools']),
      bodyPreview: body.slice(0, 200),
      fullBody: body,
      path: filePath,
    });
  }

  return items;
}

function scanAgents(agentsDir: string): AgentItem[] {
  let files: string[];
  try {
    files = fs.readdirSync(agentsDir).filter(f => f.endsWith('.md'));
  } catch {
    return [];
  }

  const items: AgentItem[] = [];
  for (const fileName of files) {
    const filePath = path.join(agentsDir, fileName);
    const content = readFileSafe(filePath);
    if (!content) continue;

    const { meta, body } = parseFrontmatter(content);
    const baseName = fileName.replace(/\.md$/, '');

    items.push({
      id: `user:${baseName}`,
      name: meta.name || baseName,
      description: meta.description || '',
      level: 'user',
      type: 'agent',
      fileName,
      model: meta.model || '',
      color: meta.color || '',
      skills: parseList(meta.skills),
      bodyPreview: body.slice(0, 200),
      fullBody: body,
      path: filePath,
    });
  }

  return items;
}

/** Scan installed plugin caches for skills and commands */
function scanPlugins(pluginsDir: string): SkillItem[] {
  const items: SkillItem[] = [];
  const cacheDir = path.join(pluginsDir, 'cache');

  // Walk: cache/<publisher>/<plugin>/<version>/
  let publishers: string[];
  try {
    publishers = fs.readdirSync(cacheDir, { withFileTypes: true })
      .filter(d => d.isDirectory()).map(d => d.name);
  } catch {
    return items;
  }

  for (const pub of publishers) {
    const pubDir = path.join(cacheDir, pub);
    let plugins: string[];
    try {
      plugins = fs.readdirSync(pubDir, { withFileTypes: true })
        .filter(d => d.isDirectory()).map(d => d.name);
    } catch {
      continue;
    }

    for (const pluginName of plugins) {
      const pluginDir = path.join(pubDir, pluginName);
      // Find the latest version directory
      let versions: string[];
      try {
        versions = fs.readdirSync(pluginDir, { withFileTypes: true })
          .filter(d => d.isDirectory()).map(d => d.name)
          .sort().reverse();
      } catch {
        continue;
      }
      if (versions.length === 0) continue;
      const versionDir = path.join(pluginDir, versions[0]);
      const prefix = pluginName;

      // Scan skills (subdir/SKILL.md)
      items.push(...scanSkillDir(path.join(versionDir, 'skills'), 'user', prefix));
      // Scan commands (flat *.md)
      items.push(...scanCommandDir(path.join(versionDir, 'commands'), 'user', prefix));
    }
  }

  return items;
}

export function scanSkills(projectDir: string): SkillScanResult {
  const homeDir = os.homedir();
  const claudeDir = path.join(homeDir, '.claude');

  // Project-level: skills (subdir/SKILL.md) + commands (flat *.md)
  const projectSkills = [
    ...scanSkillDir(path.join(projectDir, '.claude', 'skills'), 'project'),
    ...scanCommandDir(path.join(projectDir, '.claude', 'commands'), 'project'),
  ];

  // User-level: skills + commands
  const userSkills = [
    ...scanSkillDir(path.join(claudeDir, 'skills'), 'user'),
    ...scanCommandDir(path.join(claudeDir, 'commands'), 'user'),
  ];

  // Installed plugins: skills + commands from cache
  const pluginSkills = scanPlugins(path.join(claudeDir, 'plugins'));

  const agents = scanAgents(path.join(claudeDir, 'agents'));

  const allSkills = [...projectSkills, ...userSkills, ...pluginSkills];
  const items: CatalogEntry[] = [...allSkills, ...agents];

  return {
    items,
    projectSkillCount: projectSkills.length,
    userSkillCount: userSkills.length + pluginSkills.length,
    agentCount: agents.length,
  };
}
