export interface GitStatus {
  branch: string | null; // null when detached
  detached: boolean;
  oid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** Changed, added, deleted, renamed, unmerged or untracked entries. Ignored files excluded. */
  dirty: number;
}

/** Parse `git status --porcelain=v2 --branch`. */
export function parsePorcelainV2(stdout: string): GitStatus {
  const s: GitStatus = { branch: null, detached: false, oid: null, upstream: null, ahead: 0, behind: 0, dirty: 0 };
  for (const line of stdout.split('\n')) {
    if (!line) continue;
    if (line.startsWith('# ')) {
      const [key, ...rest] = line.slice(2).split(' ');
      const value = rest.join(' ');
      switch (key) {
        case 'branch.oid': s.oid = value === '(initial)' ? null : value; break;
        case 'branch.head':
          if (value === '(detached)') { s.detached = true; s.branch = null; } else { s.branch = value; }
          break;
        case 'branch.upstream': s.upstream = value; break;
        case 'branch.ab': {
          const m = /\+(\d+) -(\d+)/.exec(value);
          if (m) { s.ahead = Number(m[1]); s.behind = Number(m[2]); }
          break;
        }
      }
      continue;
    }
    // 1 = ordinary change, 2 = rename/copy, u = unmerged, ? = untracked, ! = ignored
    const tag = line[0];
    if (tag === '1' || tag === '2' || tag === 'u' || tag === '?') s.dirty += 1;
  }
  return s;
}

export interface Commit {
  sha: string;
  short: string;
  author: string;
  at: string; // ISO
  subject: string;
}

/** Parse `git log --format='%H%x1f%h%x1f%an%x1f%at%x1f%s'`. */
export function parseGitLog(stdout: string): Commit[] {
  const out: Commit[] = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    const parts = line.split('\x1f');
    if (parts.length < 5) continue;
    const [sha, short, author, at, ...subject] = parts;
    const secs = Number(at);
    if (!sha || !short || !Number.isFinite(secs)) continue;
    out.push({
      sha,
      short,
      author: author ?? '',
      at: new Date(secs * 1000).toISOString(),
      subject: subject.join('\x1f').trim(),
    });
  }
  return out;
}
