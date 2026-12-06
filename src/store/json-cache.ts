import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** Reads a JSON object file, treating a missing file as empty. */
export function readJsonFile<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

/** Writes JSON atomically (temp file + rename) so a crash never leaves a half-written cache. */
export function writeJsonFile(file: string, data: unknown, pretty = false) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data));
  renameSync(tmp, file);
}

const open = new Set<JsonCache<unknown>>();
let hooked = false;
function hookExit() {
  if (hooked) return;
  hooked = true;
  process.on('exit', () => {
    for (const cache of open) cache.flush();
  });
}

/**
 * A key → value JSON file cache. Writes are batched and flushed on `flush()` or process exit;
 * a flush merges with what is on disk so concurrent CLI runs don't drop each other's entries.
 */
export class JsonCache<T> {
  private data: Record<string, T>;
  private dirty = new Set<string>();
  private readonly file: string;
  constructor(file: string) {
    this.file = file;
    this.data = readJsonFile<Record<string, T>>(file, {});
    open.add(this as JsonCache<unknown>);
    hookExit();
  }
  get = (key: string): T | undefined => this.data[key];
  has = (key: string) => key in this.data;
  keys = () => Object.keys(this.data);
  set(key: string, value: T) {
    this.data[key] = value;
    this.dirty.add(key);
  }
  flush() {
    if (!this.dirty.size) return;
    const onDisk = readJsonFile<Record<string, T>>(this.file, {});
    for (const key of this.dirty) onDisk[key] = this.data[key];
    this.data = { ...onDisk, ...this.data };
    writeJsonFile(this.file, onDisk);
    this.dirty.clear();
  }
}
