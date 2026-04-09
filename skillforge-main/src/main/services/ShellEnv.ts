import { execSync } from 'node:child_process';

/**
 * Captures the user's full interactive login shell environment.
 *
 * When Electron is launched from Dock/Finder, process.env has a minimal PATH
 * (missing nvm, pyenv, homebrew additions, etc.) because macOS GUI apps don't
 * source ~/.zshrc. This module runs the user's login shell with `env -0` once
 * at startup to capture the complete environment, which is then used for all
 * PTY spawns.
 */

let cachedEnv: Record<string, string> | null = null;

/** Return the user's default shell binary path. */
export function getDefaultShell(): string {
  if (process.platform === 'win32') {
    return process.env.COMSPEC || 'cmd.exe';
  }
  return process.env.SHELL || '/bin/bash';
}

/** Return login shell arguments (empty on Windows where login shells don't apply). */
export function getLoginShellArgs(): string[] {
  if (process.platform === 'win32') return [];
  return ['-l'];
}

/**
 * Return the shell command string for "shell mode" sessions.
 * e.g. "/bin/zsh -l" on macOS, "cmd.exe" on Windows.
 */
export function getShellModeCommand(): string {
  const shell = getDefaultShell();
  const args = getLoginShellArgs();
  return args.length > 0 ? `${shell} ${args.join(' ')}` : shell;
}

/** Resolve the user's full shell environment (cached after first call). */
export function getShellEnv(): Record<string, string> {
  if (cachedEnv) return cachedEnv;

  // On Windows, we can't easily capture the full shell env via a login shell.
  // Use process.env directly.
  if (process.platform === 'win32') {
    cachedEnv = { ...process.env } as Record<string, string>;
    return cachedEnv;
  }

  try {
    const shell = getDefaultShell();
    // -i = interactive (sources rc file), -l = login (sources profile)
    // env -0 outputs null-delimited for safe parsing of multi-line values
    const raw = execSync(`${shell} -ilc "env -0"`, {
      encoding: 'utf-8',
      timeout: 15_000,
      stdio: ['pipe', 'pipe', 'pipe'], // suppress stderr noise from shell init
    });

    const env: Record<string, string> = {};
    for (const entry of raw.split('\0')) {
      const idx = entry.indexOf('=');
      if (idx > 0) {
        env[entry.substring(0, idx)] = entry.substring(idx + 1);
      }
    }

    // Sanity check: must at least have PATH and HOME
    if (env.PATH && env.HOME) {
      cachedEnv = env;
      console.log(`[ShellEnv] Captured shell env (${Object.keys(env).length} vars, PATH has ${env.PATH.split(':').length} entries)`);
      return cachedEnv;
    }
  } catch (err) {
    console.warn('[ShellEnv] Failed to capture shell env, falling back to process.env:', err);
  }

  // Fallback: use Electron's process.env (minimal but better than nothing)
  cachedEnv = { ...process.env } as Record<string, string>;
  return cachedEnv;
}
