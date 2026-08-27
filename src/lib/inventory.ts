import { z } from 'zod';
import { servers as raw } from '../../servers.config';

// Every string here is later used to build an SSH command, so the shapes are deliberately strict.
const name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, 'lowercase letters, digits, dashes');

export const projectSchema = z.object({
  name,
  dir: z.string().regex(/^\/[A-Za-z0-9._\/-]+$/, 'absolute path, no spaces'),
  pm2: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
  branches: z.array(z.string().regex(/^[A-Za-z0-9._\/-]{1,128}$/)).min(1),
  tmux: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});

export const serverSchema = z.object({
  id: name,
  host: z.string().regex(/^[A-Za-z0-9.-]{1,253}$/),
  port: z.number().int().min(1).max(65535).default(22),
  user: z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/),
  env: z.enum(['production', 'staging', 'development']),
  hostKeyFingerprint: z.string().regex(/^SHA256:[A-Za-z0-9+/]{43}=?$/, 'OpenSSH SHA256 fingerprint'),
  projects: z.array(projectSchema).min(1),
});

export const inventorySchema = z
  .array(serverSchema)
  .min(1)
  .superRefine((servers, ctx) => {
    const ids = new Set<string>();
    for (const s of servers) {
      if (ids.has(s.id)) ctx.addIssue({ code: 'custom', message: `duplicate server id "${s.id}"` });
      ids.add(s.id);
      const names = new Set<string>();
      for (const p of s.projects) {
        if (names.has(p.name)) ctx.addIssue({ code: 'custom', message: `duplicate project "${p.name}" on ${s.id}` });
        names.add(p.name);
      }
    }
  });

export type Server = z.infer<typeof serverSchema>;
export type Project = z.infer<typeof projectSchema>;

export function loadInventory(input: unknown): Server[] {
  const result = inventorySchema.safeParse(input);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`);
    throw new Error(`servers.config.ts is invalid:\n${lines.join('\n')}`);
  }
  return result.data;
}

let cached: Server[] | null = null;

/** The validated inventory. Throws on first use if servers.config.ts is invalid. */
export function inventory(): Server[] {
  if (!cached) cached = loadInventory(raw);
  return cached;
}

export function getServer(id: string): Server | undefined {
  return inventory().find((s) => s.id === id);
}

export function getProject(server: Server, projectName: string): Project | undefined {
  return server.projects.find((p) => p.name === projectName);
}
