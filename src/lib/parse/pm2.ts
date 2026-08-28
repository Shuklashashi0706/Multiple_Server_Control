import { z } from 'zod';

const raw = z
  .object({
    pid: z.number().nullable().optional(),
    name: z.string(),
    pm_id: z.number(),
    pm2_env: z
      .object({
        status: z.string().optional(),
        pm_uptime: z.number().optional(),
        restart_time: z.number().optional(),
        version: z.string().optional(),
        exec_mode: z.string().optional(),
        pm_cwd: z.string().optional(),
      })
      .passthrough(),
    monit: z.object({ memory: z.number().optional(), cpu: z.number().optional() }).optional(),
  })
  .passthrough();

export interface Pm2Process {
  id: number;
  name: string;
  status: string; // online | stopped | errored | launching | stopping | waiting restart | …
  pid: number | null;
  uptimeMs: number | null;
  restarts: number;
  memoryBytes: number | null;
  cpu: number | null;
  version: string | null;
  /** Working directory, used to match a process to a registered project. */
  cwd: string | null;
}

/** Parse `pm2 jlist`. Tolerates pm2's occasional non-JSON preamble lines. */
export function parsePm2List(stdout: string, now: number = Date.now()): Pm2Process[] {
  // pm2 sometimes prints "[PM2] ..." notices first; the JSON array starts at "[{" or "[]".
  const start = stdout.search(/\[\s*[{\]]/);
  const end = stdout.lastIndexOf(']');
  if (start === -1 || end === -1 || end < start) throw new Error('pm2 jlist: no JSON array in output');
  const json = JSON.parse(stdout.slice(start, end + 1));
  const list = z.array(raw).parse(json);
  return list.map((p) => {
    const status = p.pm2_env.status ?? 'unknown';
    const up = p.pm2_env.pm_uptime;
    return {
      id: p.pm_id,
      name: p.name,
      status,
      pid: p.pid ?? null,
      uptimeMs: status === 'online' && typeof up === 'number' ? Math.max(0, now - up) : null,
      restarts: p.pm2_env.restart_time ?? 0,
      memoryBytes: p.monit?.memory ?? null,
      cpu: p.monit?.cpu ?? null,
      version: p.pm2_env.version ?? null,
      cwd: p.pm2_env.pm_cwd ?? null,
    };
  });
}
