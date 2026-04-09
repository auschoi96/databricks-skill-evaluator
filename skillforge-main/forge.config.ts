import type { ForgeConfig } from '@electron-forge/shared-types';
import { VitePlugin } from '@electron-forge/plugin-vite';
import { MakerDMG } from '@electron-forge/maker-dmg';
import { MakerZIP } from '@electron-forge/maker-zip';
import path from 'node:path';
import fs from 'node:fs';

/**
 * Native modules externalised by Vite that must be shipped with the app.
 * The afterCopy hook resolves their full dependency trees and copies
 * everything into the build so asar.unpack can extract the .node binaries.
 */
const NATIVE_MODULES = ['node-pty', 'better-sqlite3'];

/** Walk a module's production dependencies recursively. */
function collectDeps(mod: string, nodeModules: string, seen = new Set<string>()): string[] {
  if (seen.has(mod)) return [];
  seen.add(mod);

  const pkgPath = path.join(nodeModules, mod, 'package.json');
  if (!fs.existsSync(pkgPath)) return [mod];

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
  const deps = Object.keys(pkg.dependencies ?? {});
  for (const dep of deps) {
    collectDeps(dep, nodeModules, seen);
  }
  return [...seen];
}

function copyNativeModules(buildPath: string) {
  const srcNodeModules = path.join(__dirname, 'node_modules');
  const destNodeModules = path.join(buildPath, 'node_modules');

  const allModules = new Set<string>();
  for (const mod of NATIVE_MODULES) {
    for (const dep of collectDeps(mod, srcNodeModules)) {
      allModules.add(dep);
    }
  }

  for (const mod of allModules) {
    const src = path.join(srcNodeModules, mod);
    const dest = path.join(destNodeModules, mod);
    if (fs.existsSync(src)) {
      fs.cpSync(src, dest, { recursive: true });
      console.log(`  copied: ${mod}`);
    } else {
      console.warn(`  not found: ${mod}`);
    }
  }
}

const config: ForgeConfig = {
  packagerConfig: {
    asar: {
      unpack: '**/node_modules/**',
    },
    name: 'SkillForge',
    icon: './build/icon',
    extraResource: [
      // Bundle the evaluator SKILL.md so Claude knows how to orchestrate evaluations.
      // At runtime, read from: process.resourcesPath + '/SKILL.md'
      '../SKILL.md',
    ],
    afterCopy: [
      (buildPath, _electronVersion, _platform, _arch, callback) => {
        console.log('Copying native modules + dependencies into build...');
        try {
          copyNativeModules(buildPath);
          callback();
        } catch (err) {
          callback(err as Error);
        }
      },
    ],
  },
  makers: [
    new MakerDMG({ icon: './build/icon.icns' }),
    new MakerZIP({}, ['darwin']),
  ],
  plugins: [
    new VitePlugin({
      build: [
        {
          entry: 'src/main/main.ts',
          config: 'vite.main.config.ts',
          target: 'main',
        },
        {
          entry: 'src/main/preload.ts',
          config: 'vite.preload.config.ts',
          target: 'preload',
        },
      ],
      renderer: [
        {
          name: 'main_window',
          config: 'vite.renderer.config.ts',
        },
      ],
    }),
  ],
};

export default config;
