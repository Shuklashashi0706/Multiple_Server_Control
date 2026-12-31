import { Readable } from 'node:stream';
import { ActionError } from '@/lib/actions';
import { audit } from '@/lib/audit';
import { getItem, hold, openItem } from '@/lib/files';
import { isUnlocked, jsonError } from '@/lib/http';
import { currentUser, devBypass } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Download one item: a file as it is, a folder as .tar.gz. A plain link, so Face ID must already have passed. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return jsonError(401, 'unauthenticated');
  if (!devBypass() && !isUnlocked(req, user)) return jsonError(403, 'Face ID required');
  try {
    const item = await getItem((await ctx.params).id);
    const release = hold(item.id);
    const body = openItem(item.id);
    body.once('close', release);
    const name = item.kind === 'folder' ? `${item.name}.tar.gz` : item.name;
    await audit({ email: user.email, verb: 'file-download', ok: true, detail: item.name });
    return new Response(Readable.toWeb(body) as unknown as ReadableStream, {
      headers: {
        // Always a download, never shown as a page: a shared .html must not run as this site.
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
        'Content-Length': String(item.bytes),
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'no-store',
      },
    });
  } catch (e) {
    if (e instanceof ActionError) return jsonError(e.status, e.message);
    return jsonError(500, 'could not read that file');
  }
}
