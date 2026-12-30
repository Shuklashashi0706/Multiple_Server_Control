import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ActionError } from '@/lib/actions';
import { audit } from '@/lib/audit';
import { changeGroups, groupChangeSchema } from '@/lib/groups';
import { guard, jsonError } from '@/lib/http';
import { getProject, getServer } from '@/lib/inventory';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({ project: z.string().max(64), change: groupChangeSchema });

/**
 * POST { project, change } — organise a project's Claude sessions into groups. No Face ID: it only
 * changes headings, never a server, and the change can be undone.
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  const { id } = await ctx.params;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError(400, 'invalid JSON'); }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return jsonError(400, 'invalid change');
  const server = getServer(id);
  const project = server && getProject(server, parsed.data.project);
  if (!project) return jsonError(404, 'unknown project');
  const { change } = parsed.data;
  const log = { email: g.user.email, verb: `group-${change.op}`, server: id, project: project.name };
  try {
    await changeGroups(project.dir, change);
    await audit({ ...log, ok: true, detail: 'name' in change ? change.name.slice(0, 100) : undefined });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'could not change groups';
    await audit({ ...log, ok: false, detail: message.slice(0, 200) });
    return jsonError(e instanceof ActionError ? e.status : 500, message);
  }
}
