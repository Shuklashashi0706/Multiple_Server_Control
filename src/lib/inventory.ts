// The registry: which servers exist and which projects you care about on each.
//
// Backed by DATA_DIR/inventory.json at RUNTIME (not compiled in), so adding a server or a project
// needs no rebuild and no redeploy. servers.config.ts seeds the file on first boot.
//
// Every string here can end up inside an SSH command, so the shapes are deliberately strict:
// no spaces, no shell metacharacters, no "..".

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { dataPath } from './data';
import { seed } from '../../servers.config';

const name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'lowercase letters, digits, dashes');
const absPath = z
  .string()
  .regex(/^\/[A-Za-z0-9._\/-]+$/, 'absolute path, no spaces or shell characters')
  .refine((p) => !p.includes('..') && !p.endsWith('/'), 'no ".." and no trailing slash');

export const projectSchema = z.object({
  name,
  dir: absPath,
  /** Deployable only if listed AND mirrored into the server's wrapper. Absent = not deployable. */
  deployBranches: z.array(z.string().regex(/^[A-Za-z0-9._\/-]{1,128}$/)).default([]),
});

export const serverSchema = z.object({
  id: name,
  label: z.string().max(64).optional(),
  host: z.string().regex(/^[A-Za-z0-9.-]{1,253}$/),
  port: z.number().int().min(1).max(65535).default(22),
  user: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/),
  env: z.enum(['production', 'staging', 'development']),
  /** Shown on the home page. Detected from the server, cached here so the list needs no network. */
  publicIp: z.string().regex(/^[0-9a-fA-F.:]{3,45}$/).optional(),
  hostKeyFingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}=?$/, 'OpenSSH SHA256 fingerprint'),
  projects: z.array(projectSchema).default([]),
});

export const registrySchema = z.object({
  version: z.literal(1),
  servers: z
    .array(serverSchema)
    .superRefine((servers, ctx) => {
      const ids = new Set<string>();
      for (const s of servers) {
        if (ids.has(s.id)) ctx.addIssue({ code: 'custom', message: `duplicate server id "${s.id}"` });
        ids.add(s.id);
        const names = new Set<string>();
        const dirs = new Set<string>();
        for (const p of s.projects) {
          if (names.has(p.name)) ctx.addIssue({ code: 'custom', message: `duplicate project "${p.name}" on ${s.id}` });
          if (dirs.has(p.dir)) ctx.addIssue({ code: 'custom', message: `duplicate directory "${p.dir}" on ${s.id}` });
          names.add(p.name);
          dirs.add(p.dir);
        }
      }
    }),
});

export type Server = z.infer<typeof serverSchema>;
export type Project = z.infer<typeof projectSchema>;
export type Registry = z.infer<typeof registrySchema>;

export function parseRegistry(input: unknown): Registry {
  const result = registrySchema.safeParse(input);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`inventory is invalid:\n${lines.join('\n')}`);
  }
  return result.data;
}

function file(): string {
  return dataPath('inventory.json');
}

let cache: { at: number; mtimeMs: number; data: Registry } | null = null;
const RECHECK_MS = 2_000;

/** The validated registry. Seeds from servers.config.ts on first use; picks up file edits. */
export function registry(): Registry {
  const path = file();
  if (!existsSync(path)) {
    const seeded = parseRegistry(seed);
    saveRegistry(seeded);
    cache = { at: Date.now(), mtimeMs: statSync(path).mtimeMs, data: seeded };
    return seeded;
  }
  const now = Date.now();
  if (cache && now - cache.at < RECHECK_MS) return cache.data;
  const mtimeMs = statSync(path).mtimeMs;
  if (cache && cache.mtimeMs === mtimeMs) {
    cache.at = now;
    return cache.data;
  }
  const data = parseRegistry(JSON.parse(readFileSync(path, 'utf8')));
  cache = { at: now, mtimeMs, data };
  return data;
}

/** Validate, then write atomically. Invalid input throws before anything is written. */
export function saveRegistry(next: unknown): Registry {
  const checked = parseRegistry(next);
  const path = file();
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(checked, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
  cache = { at: Date.now(), mtimeMs: statSync(path).mtimeMs, data: checked };
  return checked;
}

export function servers(): Server[] {
  return registry().servers;
}

export function getServer(id: string): Server | undefined {
  return servers().find((s) => s.id === id);
}

export function getProject(server: Server, projectName: string): Project | undefined {
  return server.projects.find((p) => p.name === projectName);
}

/** Display name for a server: its label if set, else its id. */
export function serverLabel(s: Server): string {
  return s.label || s.id;
}

/** Test hook. */
export function _clearRegistryCache(): void {
  cache = null;
}
