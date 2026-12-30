import { DIR_RE } from '../protocol';

export interface Folder {
  dir: string;
  /** When its git data last changed, or null if unknown. */
  changedAt: string | null;
}

/** Parse `list-folders`: "<unix seconds>\t<dir>" per line. Skips names the registry could not hold. */
export function parseFolders(out: string): Folder[] {
  const seen = new Map<string, Folder>();
  for (const line of out.split('\n')) {
    const [at = '', dir = ''] = line.trimEnd().split('\t');
    if (!DIR_RE.test(dir) || dir.includes('..') || dir.length > 128 || seen.has(dir)) continue;
    const s = Number.parseFloat(at);
    seen.set(dir, { dir, changedAt: s > 0 ? new Date(s * 1000).toISOString() : null });
  }
  return [...seen.values()].sort((a, b) => (b.changedAt ?? '').localeCompare(a.changedAt ?? ''));
}
