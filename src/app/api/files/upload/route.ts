import { Readable } from 'node:stream';
import type { ReadableStream as WebStream } from 'node:stream/web';
import { NextResponse } from 'next/server';
import { ActionError } from '@/lib/actions';
import { takeUpload } from '@/lib/files';
import { checkStepUp, guard, jsonError } from '@/lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** POST ?name=… with the file as the body. Not covered by middleware.ts, so the checks here are the only ones. */
export async function POST(req: Request) {
  const g = await guard(req);
  if ('error' in g) return g.error;
  const check = checkStepUp(req, g.user, { verb: 'files', arg: 'upload' });
  if (!check.ok) return jsonError(403, `Face ID required (${check.reason})`);
  if (!req.body) return jsonError(400, 'That file is empty.');
  try {
    const name = (new URL(req.url).searchParams.get('name') ?? '').normalize('NFC');
    return NextResponse.json({ item: await takeUpload(name, Readable.fromWeb(req.body as unknown as WebStream), g.user.email) });
  } catch (e) {
    if (e instanceof ActionError) return jsonError(e.status, e.message);
    return jsonError(500, e instanceof Error ? e.message : 'the upload failed');
  }
}
