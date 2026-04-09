import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { spawnSync } from 'node:child_process';

export interface DatabricksAuth {
  host: string;
  token: string;
}

/**
 * Resolves Databricks credentials from multiple sources:
 * 1. ~/.databrickscfg with static token
 * 2. `databricks auth token` CLI (for OAuth / auth_type=databricks-cli)
 * 3. Environment variables: DATABRICKS_HOST + DATABRICKS_TOKEN
 * 4. App config: ~/.skillforge/config.json → databricks.host + databricks.token
 */
export class DatabricksAuthResolver {
  /**
   * Resolve auth credentials.
   * @param profile — explicit profile name, or auto-detected from .mcp.json
   * @param projectDir — project directory to read .mcp.json from
   */
  static resolve(profile?: string, projectDir?: string): DatabricksAuth | null {
    // Auto-detect profile from .mcp.json if not explicitly provided
    const p = profile ?? DatabricksAuthResolver.profileFromMcpConfig(projectDir) ?? 'DEFAULT';
    console.log(`[DatabricksAuthResolver] Resolving auth for profile "${p}"${projectDir ? ` (project: ${projectDir})` : ''}`);

    // 1. ~/.databrickscfg (static token)
    const cfgAuth = DatabricksAuthResolver.parseDatabricksCfg(p);
    if (cfgAuth) return cfgAuth;

    // 2. `databricks auth token` CLI — handles OAuth / auth_type=databricks-cli
    const cliAuth = DatabricksAuthResolver.fromCli(p);
    if (cliAuth) return cliAuth;

    // 3. Environment variables
    const envAuth = DatabricksAuthResolver.fromEnv();
    if (envAuth) return envAuth;

    // 4. App config
    const appAuth = DatabricksAuthResolver.fromAppConfig();
    if (appAuth) return appAuth;

    return null;
  }

  /**
   * Extract DATABRICKS_CONFIG_PROFILE from the project's .mcp.json.
   * The ai-dev-kit MCP server config sets this env var to specify the profile.
   */
  private static profileFromMcpConfig(projectDir?: string): string | null {
    if (!projectDir) return null;
    try {
      const mcpPath = path.join(projectDir, '.mcp.json');
      if (!fs.existsSync(mcpPath)) return null;
      const raw = fs.readFileSync(mcpPath, 'utf-8');
      const config = JSON.parse(raw);
      // Look for DATABRICKS_CONFIG_PROFILE in any MCP server's env
      const servers = config.mcpServers ?? config.servers ?? {};
      for (const server of Object.values(servers) as Array<Record<string, unknown>>) {
        const env = server.env as Record<string, string> | undefined;
        if (env?.DATABRICKS_CONFIG_PROFILE) {
          console.log(`[DatabricksAuthResolver] Found profile "${env.DATABRICKS_CONFIG_PROFILE}" in .mcp.json`);
          return env.DATABRICKS_CONFIG_PROFILE;
        }
      }
    } catch { /* ignore */ }
    return null;
  }

  /** Check if auth is available */
  static isAvailable(profile?: string): boolean {
    return DatabricksAuthResolver.resolve(profile) !== null;
  }

  /** Parse ~/.databrickscfg */
  private static parseDatabricksCfg(profile: string): DatabricksAuth | null {
    const cfgPath = path.join(os.homedir(), '.databrickscfg');
    try {
      if (!fs.existsSync(cfgPath)) return null;
      const content = fs.readFileSync(cfgPath, 'utf-8');
      const lines = content.split('\n');

      let currentSection = '';
      let host = '';
      let token = '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith(';')) continue;

        // Section header: [PROFILE_NAME]
        const sectionMatch = line.match(/^\[(.+)]$/);
        if (sectionMatch) {
          // If we already found our section and it had values, return them
          if (currentSection === profile && host && token) {
            return { host: host.replace(/\/$/, ''), token };
          }
          currentSection = sectionMatch[1].trim();
          host = '';
          token = '';
          continue;
        }

        // Key-value pair: key = value
        if (currentSection === profile) {
          const eqIdx = line.indexOf('=');
          if (eqIdx === -1) continue;
          const key = line.slice(0, eqIdx).trim().toLowerCase();
          const value = line.slice(eqIdx + 1).trim();

          if (key === 'host') host = value;
          else if (key === 'token') token = value;
        }
      }

      // Check the last section
      if (currentSection === profile && host && token) {
        return { host: host.replace(/\/$/, ''), token };
      }
    } catch {
      // File not readable — fall through
    }
    return null;
  }

  /**
   * Use `databricks auth token` CLI to get an OAuth token.
   * This handles auth_type=databricks-cli profiles that use OAuth
   * (tokens managed by the Databricks CLI / keychain).
   */
  private static fromCli(profile: string): DatabricksAuth | null {
    try {
      // First get the host from the config
      const host = DatabricksAuthResolver.getHostFromCfg(profile);
      if (!host) return null;

      // Use the CLI to get a fresh token
      const result = spawnSync('databricks', ['auth', 'token', '--host', host, '--profile', profile], {
        encoding: 'utf-8',
        timeout: 10_000,
        env: { ...process.env },
      });

      if (result.status !== 0 || !result.stdout) {
        console.warn(`[DatabricksAuthResolver] CLI auth failed for profile "${profile}": ${result.stderr?.slice(0, 200)}`);
        return null;
      }

      // The CLI outputs JSON with access_token field, or just the token as text
      const output = result.stdout.trim();
      let token = '';

      try {
        const parsed = JSON.parse(output);
        token = parsed.access_token ?? parsed.token ?? '';
      } catch {
        // Not JSON — might be the raw token
        token = output.split('\n')[0].trim();
      }

      if (token && token.length > 10) {
        console.log(`[DatabricksAuthResolver] Got OAuth token via CLI for ${host}`);
        return { host: host.replace(/\/$/, ''), token };
      }
    } catch (err) {
      console.warn('[DatabricksAuthResolver] Failed to run databricks CLI:', err);
    }
    return null;
  }

  /** Extract host from ~/.databrickscfg for a given profile (without requiring token) */
  private static getHostFromCfg(profile: string): string | null {
    const cfgPath = path.join(os.homedir(), '.databrickscfg');
    try {
      if (!fs.existsSync(cfgPath)) return null;
      const content = fs.readFileSync(cfgPath, 'utf-8');
      const lines = content.split('\n');
      let currentSection = '';
      let host = '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith(';')) continue;
        const sectionMatch = line.match(/^\[(.+)]$/);
        if (sectionMatch) {
          if (currentSection === profile && host) return host;
          currentSection = sectionMatch[1].trim();
          host = '';
          continue;
        }
        if (currentSection === profile) {
          const eqIdx = line.indexOf('=');
          if (eqIdx === -1) continue;
          const key = line.slice(0, eqIdx).trim().toLowerCase();
          const value = line.slice(eqIdx + 1).trim();
          if (key === 'host') host = value;
        }
      }
      if (currentSection === profile && host) return host;
    } catch { /* ignore */ }
    return null;
  }

  /** Read from environment variables */
  private static fromEnv(): DatabricksAuth | null {
    const host = process.env.DATABRICKS_HOST;
    const token = process.env.DATABRICKS_TOKEN;
    if (host && token) {
      return { host: host.replace(/\/$/, ''), token };
    }
    return null;
  }

  /** Read from app config */
  private static fromAppConfig(): DatabricksAuth | null {
    const configPath = path.join(os.homedir(), '.skillforge', 'config.json');
    try {
      if (!fs.existsSync(configPath)) return null;
      const raw = fs.readFileSync(configPath, 'utf-8');
      const config = JSON.parse(raw) as Record<string, unknown>;
      const dbx = config.databricks as Record<string, unknown> | undefined;
      if (dbx && typeof dbx.host === 'string' && typeof dbx.token === 'string' && dbx.host && dbx.token) {
        return { host: (dbx.host as string).replace(/\/$/, ''), token: dbx.token as string };
      }
    } catch {
      // Config not readable — fall through
    }
    return null;
  }
}
