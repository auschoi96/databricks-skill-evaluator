import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';

const TEMP_DIR = path.join(os.tmpdir(), 'skillforge');

export function getTempDir(): string {
  if (!fs.existsSync(TEMP_DIR)) fs.mkdirSync(TEMP_DIR, { recursive: true });
  return TEMP_DIR;
}

export function getTempFilePath(filename: string): string {
  return path.join(getTempDir(), filename);
}
