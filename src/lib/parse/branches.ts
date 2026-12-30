export interface Branch {
  name: string; // without the "origin/" prefix
  at: string; // ISO, last commit on that branch
  author: string;
  subject: string;
  current: boolean;
}

/** The project page shows only the branches with the newest commits. */
export const BRANCHES_SHOWN = 5;

/**
 * Parse `git for-each-ref --format='%(refname:short)%09%(committerdate:unix)%09%(authorname)%09%(subject)'`
 * over refs/remotes/origin, newest first. `origin/HEAD` is dropped.
 */
export function parseBranches(stdout: string, currentBranch: string | null = null): Branch[] {
  const out: Branch[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const [ref, at, author, ...rest] = line.split('\t');
    const secs = Number(at);
    if (!ref || !Number.isFinite(secs)) continue;
    const short = ref.replace(/^origin\//, '');
    if (short === 'HEAD' || !short) continue;
    out.push({
      name: short,
      at: new Date(secs * 1000).toISOString(),
      author: author ?? '',
      subject: rest.join('\t').trim(),
      current: currentBranch != null && short === currentBranch,
    });
  }
  return out.slice(0, BRANCHES_SHOWN);
}
