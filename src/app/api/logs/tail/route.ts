import { z } from 'zod';
import { currentUser } from '@/lib/session';
import { getServer } from '@/lib/inventory';
import { PM2_NAME_RE } from '@/lib/protocol';
import { logTail, TAIL_MAX_MS } from '@/lib/logs';
import { audit } from '@/lib/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const query = z.object({
  server: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  process: z.string().regex(PM2_NAME_RE),
});

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * GET ?server=&process= → SSE of new pm2 log lines, secrets masked. One `pm2 logs` process per
 * open connection; closing the panel aborts it. Hard-capped at 10 minutes on both ends.
 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return new Response('unauthenticated', { status: 401 });
  const q = query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!q.success) return new Response('invalid request', { status: 400 });
  const server = getServer(q.data.server);
  if (!server) return new Response('unknown server', { status: 400 });
  const name = q.data.process;

  const encoder = new TextEncoder();
  const startedAt = Date.now();
  let redacted = 0;
  let count = 0;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (s: string) => { if (!closed) { try { controller.enqueue(encoder.encode(s)); } catch { closed = true; } } };
      const beat = setInterval(() => send(': keepalive\n\n'), 15_000);
      const finish = (reason: string) => {
        if (closed) return;
        send(sse('end', { reason, ms: Date.now() - startedAt }));
        closed = true;
        clearInterval(beat);
        try { controller.close(); } catch { /* already closed */ }
        void audit({ email: user.email, verb: 'logs-tail', server: server.id, project: name, ok: true, ms: Date.now() - startedAt, detail: `${count} lines, ${redacted} redacted, ${reason}` });
      };

      send(sse('meta', { server: server.id, process: name, maxMs: TAIL_MAX_MS }));
      logTail(server, name, (line, hits) => { count++; redacted += hits; send(sse('line', { text: line })); }, req.signal)
        .then(() => finish(req.signal.aborted ? 'closed' : 'ended'))
        .catch((e: unknown) => { send(sse('error', { message: e instanceof Error ? e.message : String(e) })); finish('error'); });
      req.signal.addEventListener('abort', () => finish('closed'), { once: true });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
