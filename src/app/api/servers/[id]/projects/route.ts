import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ActionError } from '@/lib/actions';
import { audit } from '@/lib/audit';
import { checkStepUp, guard, jsonError } from '@/lib/http';
import { addProject, removeProject } from '@/lib/projects';
import { DIR_RE } from '@/lib/protocol';
import { currentUser } from '@/lib/session';
import { serverProjects } from '@/lib/status';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
const addSchema = z.object({ dir: z.string().max(128).regex(DIR_RE) });
const removeSchema = z.object({ name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/) });

export async function GET(_req: Request, ctx: Ctx) {
  if (!(await currentUser())) return jsonError(401, 'unauthenticated');
  const { id } = await ctx.params;
  const data = await serverProjects(id);
  if (!data) return jsonError(404, 'unknown server');
  return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
}

async function change(req: Request, ctx: Ctx, verb: 'project-add' | 'project-remove') {
  const g = await guard(req);
  if ('error' in g) return g.error;
  const { id } = await ctx.params;
  let body: unknown;
  try { body = await req.json(); } catch { return jsonError(400, 'invalid JSON'); }
  const add = verb === 'project-add' ? addSchema.safeParse(body) : null;
  const remove = verb === 'project-remove' ? removeSchema.safeParse(body) : null;
  const arg = add?.data?.dir ?? remove?.data?.name;
  if (!arg) return jsonError(400, 'invalid request');

  const check = checkStepUp(req, g.user, { verb, server: id, arg });
  if (!check.ok) {
    await audit({ email: g.user.email, verb, server: id, arg, ok: false, detail: `step-up ${check.reason}` });
    return jsonError(403, `Face ID required (${check.reason})`);
  }
  try {
    if (verb === 'project-add') return NextResponse.json(await addProject(g.user.email, id, arg), { status: 201 });
    await removeProject(g.user.email, id, arg);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'could not change the project list';
    await audit({ email: g.user.email, verb, server: id, arg, ok: false, detail: message.slice(0, 200) });
    return jsonError(e instanceof ActionError ? e.status : 502, message);
  }
}

/** POST { dir } adds a folder as a project. */
export async function POST(req: Request, ctx: Ctx) {
  return change(req, ctx, 'project-add');
}

/** DELETE { name } takes a project off the list. The folder on the server is left alone. */
export async function DELETE(req: Request, ctx: Ctx) {
  return change(req, ctx, 'project-remove');
}
