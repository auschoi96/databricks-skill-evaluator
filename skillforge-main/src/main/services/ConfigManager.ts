import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { ipcMain, BrowserWindow, dialog } from 'electron';
import type { AppConfig, PermissionProfile } from '../../shared/types';

const CONFIG_DIR = path.join(os.homedir(), '.skillforge');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

const DEFAULT_CONFIG: AppConfig = {
  theme: 'dbx-dark',
  defaultModel: 'claude-sonnet-4-6',
  defaultTimeout: 120_000,
  skillScanPaths: [],
};

/**
 * ConfigManager reads/writes ~/.skillforge/config.json.
 * Provides IPC handlers for renderer access and notifies on changes.
 */
export class ConfigManager {
  private config: AppConfig;
  private changeListeners: Array<(config: AppConfig) => void> = [];

  constructor() {
    this.config = this.load();
  }

  /** Register a callback that fires when config changes. */
  onChange(listener: (config: AppConfig) => void): void {
    this.changeListeners.push(listener);
  }

  /** Load config from disk, falling back to defaults. */
  private load(): AppConfig {
    try {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
      if (fs.existsSync(CONFIG_FILE)) {
        const raw = fs.readFileSync(CONFIG_FILE, 'utf-8');
        const parsed = JSON.parse(raw) as Partial<AppConfig>;
        // Migrate legacy 'dark' theme to 'neon'
        let theme = parsed.theme ?? DEFAULT_CONFIG.theme;
        if (theme === ('dark' as string)) theme = 'neon';

        return {
          theme,
          defaultModel: parsed.defaultModel ?? DEFAULT_CONFIG.defaultModel,
          defaultTimeout: parsed.defaultTimeout ?? DEFAULT_CONFIG.defaultTimeout,
          skillScanPaths: parsed.skillScanPaths ?? DEFAULT_CONFIG.skillScanPaths,
          defaultProjectDir: parsed.defaultProjectDir,
          permissionProfiles: parsed.permissionProfiles,
          defaultPermissionProfileId: parsed.defaultPermissionProfileId,
        };
      }
    } catch (err) {
      console.error('[ConfigManager] Failed to load config:', err);
    }
    return { ...DEFAULT_CONFIG };
  }

  /** Persist config to disk. */
  private save(): void {
    try {
      fs.mkdirSync(CONFIG_DIR, { recursive: true });
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(this.config, null, 2), 'utf-8');
    } catch (err) {
      console.error('[ConfigManager] Failed to save config:', err);
    }
  }

  /** Get the full config object. */
  getConfig(): AppConfig {
    return this.config;
  }

  /** Set a top-level config key. */
  set<K extends keyof AppConfig>(key: K, value: AppConfig[K]): void {
    this.config[key] = value;
    this.save();
    this.broadcastChange();
  }

  /** Register IPC handlers for renderer communication. */
  registerIPC(): void {
    ipcMain.handle('config:get', () => {
      return this.getConfig();
    });

    ipcMain.handle('config:set', (_event, key: string, value: unknown) => {
      if (key === 'theme') {
        this.set('theme', value as AppConfig['theme']);
      } else if (key === 'defaultModel') {
        this.set('defaultModel', typeof value === 'string' ? value : DEFAULT_CONFIG.defaultModel);
      } else if (key === 'defaultTimeout') {
        this.set('defaultTimeout', typeof value === 'number' ? value : DEFAULT_CONFIG.defaultTimeout);
      } else if (key === 'skillScanPaths') {
        this.set('skillScanPaths', Array.isArray(value) ? value : DEFAULT_CONFIG.skillScanPaths);
      } else if (key === 'defaultProjectDir') {
        this.set('defaultProjectDir', typeof value === 'string' ? value : undefined);
      } else if (key === 'permissionProfiles') {
        this.set('permissionProfiles', Array.isArray(value) ? value as PermissionProfile[] : undefined);
      } else if (key === 'defaultPermissionProfileId') {
        this.set('defaultPermissionProfileId', typeof value === 'string' ? value : undefined);
      }
      return this.getConfig();
    });

    ipcMain.handle('dialog:open-directory', async (_event, options?: { defaultPath?: string; title?: string; createDirectory?: boolean }) => {
      const win = BrowserWindow.getFocusedWindow();
      if (!win) return null;
      const properties: Array<'openDirectory' | 'createDirectory'> = ['openDirectory'];
      if (options?.createDirectory !== false) properties.push('createDirectory');
      const result = await dialog.showOpenDialog(win, {
        title: options?.title ?? 'Select Directory',
        defaultPath: options?.defaultPath,
        properties,
      });
      if (result.canceled || result.filePaths.length === 0) return null;
      return result.filePaths[0];
    });
  }

  /** Broadcast config change to all renderer windows and notify listeners. */
  private broadcastChange(): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('config:changed', this.config);
      }
    }
    for (const listener of this.changeListeners) {
      try { listener(this.config); } catch {}
    }
  }
}
