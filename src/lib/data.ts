import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Directory for everything the app writes: audit.jsonl, passkeys.json. Inside the checkout by default. */
export function dataDir(): string {
  return process.env.DATA_DIR || join(process.cwd(), 'data');
}

export function dataPath(name: string): string {
  return join(dataDir(), name);
}

export async function ensureDataDir(): Promise<void> {
  await mkdir(dataDir(), { recursive: true, mode: 0o700 });
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw e;
  }
}

/** Write via a temp file + rename so a crash can never leave a half-written file. */
export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  await rename(tmp, file);
}

export async function appendLine(file: string, line: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  await appendFile(file, line.endsWith('\n') ? line : `${line}\n`, { mode: 0o600 });
}
