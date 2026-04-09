import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { execSync } from 'node:child_process';
import { getShellEnv } from './ShellEnv';

const SKILLFORGE_DIR = path.join(os.homedir(), '.skillforge');

/**
 * Generates a temporary .mcp.json that includes the skill-evaluator MCP server
 * alongside the user's existing MCP servers. This enables Skillforge to spawn
 * `claude -p` with the evaluator available as an MCP tool provider.
 *
 * Architecture: Skillforge GUI → claude -p (with evaluator MCP) → Claude Code
 * orchestrates 5-level eval via MCP tools → results returned as stream-json.
 */

interface MCPServerConfig {
  command: string;
  args: string[];
  env?: Record<string, string>;
  defer_loading?: boolean;
}

interface MCPJsonConfig {
  mcpServers: Record<string, MCPServerConfig>;
}

/**
 * Find the Python interpreter that has skill_evaluator installed.
 * Searches in order: the shell env PATH, common virtualenv locations.
 */
function findPythonWithEvaluator(): string | null {
  const env = getShellEnv();

  // Try common python commands
  for (const pythonCmd of ['python', 'python3']) {
    try {
      const result = execSync(
        `${pythonCmd} -c "import skill_evaluator; print(skill_evaluator.__file__)"`,
        { encoding: 'utf-8', timeout: 10_000, env, stdio: ['pipe', 'pipe', 'pipe'] },
      );
      if (result.trim()) {
        // Get the actual python path
        const pythonPath = execSync(`which ${pythonCmd}`, {
          encoding: 'utf-8', timeout: 5_000, env, stdio: ['pipe', 'pipe', 'pipe'],
        }).trim();
        return pythonPath || pythonCmd;
      }
    } catch {
      // skill_evaluator not installed with this python
    }
  }

  return null;
}

/**
 * Find the run_server.py entrypoint for the skill-evaluator.
 * Searches relative to the skillforge-main directory and common install locations.
 */
function findRunServer(): string | null {
  const candidates = [
    // Dev mode: __dirname is skillforge-main/.vite/build/
    // ../../../run_server.py = repo root
    path.resolve(__dirname, '../../../run_server.py'),
    // Fallbacks for other build structures
    path.resolve(__dirname, '../../run_server.py'),
    path.resolve(__dirname, '../../../../run_server.py'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Read an existing .mcp.json file and return its parsed contents.
 * Returns null if the file doesn't exist or can't be parsed.
 */
function readExistingMCPConfig(mcpJsonPath: string): MCPJsonConfig | null {
  try {
    if (fs.existsSync(mcpJsonPath)) {
      const raw = fs.readFileSync(mcpJsonPath, 'utf-8');
      return JSON.parse(raw);
    }
  } catch {
    // Ignore parse errors
  }
  return null;
}

/**
 * Resolve Databricks credentials for the evaluator MCP server environment.
 * Tries: config profile → environment variables → databricks auth CLI.
 */
function resolveDatabricksEnv(profile?: string): Record<string, string> {
  const env: Record<string, string> = {};
  const shellEnv = getShellEnv();

  if (profile) {
    env.DATABRICKS_CONFIG_PROFILE = profile;
  }

  // Try to get host from profile
  const cfgPath = path.join(os.homedir(), '.databrickscfg');
  if (fs.existsSync(cfgPath)) {
    const content = fs.readFileSync(cfgPath, 'utf-8');
    const profileName = profile || 'DEFAULT';
    const profileRegex = new RegExp(`\\[${profileName}\\][\\s\\S]*?host\\s*=\\s*(\\S+)`, 'i');
    const match = content.match(profileRegex);
    if (match) {
      env.DATABRICKS_HOST = match[1].replace(/\/$/, '');
    }
  }

  // Try to get a fresh OAuth token
  try {
    const tokenResult = execSync(
      `databricks auth token --profile ${profile || 'DEFAULT'}`,
      { encoding: 'utf-8', timeout: 15_000, env: shellEnv, stdio: ['pipe', 'pipe', 'pipe'] },
    );
    const tokenData = JSON.parse(tokenResult);
    if (tokenData.access_token) {
      env.DATABRICKS_TOKEN = tokenData.access_token;
    }
  } catch {
    // Fall through — token may be available via other means
  }

  return env;
}

export interface EvalMCPConfigResult {
  mcpJsonPath: string;
  pythonPath: string;
  serverPath: string;
  evaluatorAvailable: boolean;
  error?: string;
}

/**
 * Generate a .mcp.json for a run that includes the skill-evaluator MCP server.
 *
 * @param runDir - Isolated run directory (e.g., ~/.skillforge/runs/<runId>/)
 * @param projectDir - Original project directory (where user's .mcp.json lives)
 * @param databricksProfile - Databricks CLI profile name
 * @returns Path to the generated .mcp.json and status info
 */
export function generateEvalMCPConfig(
  runDir: string,
  projectDir?: string,
  databricksProfile?: string,
): EvalMCPConfigResult {
  // Find Python + evaluator
  const pythonPath = findPythonWithEvaluator();
  const serverPath = findRunServer();

  if (!pythonPath || !serverPath) {
    return {
      mcpJsonPath: '',
      pythonPath: pythonPath || '',
      serverPath: serverPath || '',
      evaluatorAvailable: false,
      error: !pythonPath
        ? 'Python with skill_evaluator not found. Run: pip install -e /path/to/databricks-skill-evaluator'
        : 'run_server.py not found. Check the skill-evaluator installation.',
    };
  }

  // Start with existing MCP config from project dir
  let config: MCPJsonConfig = { mcpServers: {} };
  if (projectDir) {
    const existingPath = path.join(projectDir, '.mcp.json');
    const existing = readExistingMCPConfig(existingPath);
    if (existing) {
      config = existing;
      // Remove defer_loading for -p mode (same as WorkflowEngine)
      for (const serverName of Object.keys(config.mcpServers)) {
        delete config.mcpServers[serverName].defer_loading;
      }
    }
  }

  // Add skill-evaluator MCP server
  const dbEnv = resolveDatabricksEnv(databricksProfile);
  config.mcpServers['skill-evaluator'] = {
    command: pythonPath,
    args: [serverPath],
    env: {
      ...dbEnv,
      // Ensure the Python path includes the evaluator package
      PYTHONPATH: path.dirname(path.dirname(serverPath)),
    },
  };

  // Write to run directory
  fs.mkdirSync(runDir, { recursive: true });
  const mcpJsonPath = path.join(runDir, 'evaluator.mcp.json');
  fs.writeFileSync(mcpJsonPath, JSON.stringify(config, null, 2));

  console.log(`[EvaluatorMCPConfig] Generated ${mcpJsonPath}`);
  console.log(`  Python: ${pythonPath}`);
  console.log(`  Server: ${serverPath}`);
  console.log(`  MCP servers: ${Object.keys(config.mcpServers).join(', ')}`);

  return {
    mcpJsonPath,
    pythonPath,
    serverPath,
    evaluatorAvailable: true,
  };
}

/**
 * Merge the skill-evaluator MCP server into an existing .mcp.json file.
 * Call this AFTER the run directory has been set up (with the project's
 * .mcp.json already copied in). This adds the evaluator server so Claude
 * can call evaluation tools alongside the project's existing MCP servers.
 *
 * @param mcpJsonPath - Path to the .mcp.json to modify (in the run dir)
 * @returns true if the evaluator was added, false if Python/server not found
 */
export function mergeEvaluatorIntoMcpJson(mcpJsonPath: string): boolean {
  const pythonPath = findPythonWithEvaluator();
  const serverPath = findRunServer();

  if (!pythonPath || !serverPath) {
    console.warn('[EvaluatorMCPConfig] Cannot merge: evaluator not found');
    return false;
  }

  // Read existing config or start fresh
  let config: MCPJsonConfig = { mcpServers: {} };
  try {
    if (fs.existsSync(mcpJsonPath)) {
      const raw = fs.readFileSync(mcpJsonPath, 'utf-8');
      config = JSON.parse(raw);
      if (!config.mcpServers) config.mcpServers = {};
      // Remove defer_loading for -p mode
      for (const serverName of Object.keys(config.mcpServers)) {
        delete config.mcpServers[serverName].defer_loading;
      }
    }
  } catch {
    config = { mcpServers: {} };
  }

  // Add skill-evaluator server
  const dbEnv = resolveDatabricksEnv();
  config.mcpServers['skill-evaluator'] = {
    command: pythonPath,
    args: [serverPath],
    env: {
      ...dbEnv,
      PYTHONPATH: path.dirname(path.dirname(serverPath)),
    },
  };

  // Write back
  fs.mkdirSync(path.dirname(mcpJsonPath), { recursive: true });
  fs.writeFileSync(mcpJsonPath, JSON.stringify(config, null, 2));

  console.log(`[EvaluatorMCPConfig] Merged evaluator into ${mcpJsonPath}`);
  console.log(`  Servers: ${Object.keys(config.mcpServers).join(', ')}`);
  return true;
}

/**
 * Get the evaluator's SKILL.md content (the instructions that teach
 * Claude how to orchestrate the evaluation pipeline).
 *
 * Search order:
 * 1. Packaged app resources (process.resourcesPath/SKILL.md) — works in production builds
 * 2. Relative to compiled output — works in dev mode (electron-forge start)
 * 3. Relative to repo root — fallback for monorepo development
 */
export function getEvaluatorSkillMd(): string | null {
  const candidates: string[] = [];

  // 1. Dev mode: __dirname is skillforge-main/.vite/build/
  //    ../../../SKILL.md = databricks-skill-evaluator/SKILL.md (repo root)
  candidates.push(path.resolve(__dirname, '../../../SKILL.md'));

  // 2. Packaged app: extraResource copies SKILL.md into the Resources dir
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'SKILL.md'));
  }

  // 3. Additional fallbacks for different build output structures
  candidates.push(
    path.resolve(__dirname, '../../SKILL.md'),
    path.resolve(__dirname, '../../../../SKILL.md'),
  );

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      console.log(`[EvaluatorMCPConfig] Found SKILL.md at: ${candidate}`);
      return fs.readFileSync(candidate, 'utf-8');
    }
  }

  console.warn('[EvaluatorMCPConfig] SKILL.md not found. Checked:', candidates);
  return null;
}
