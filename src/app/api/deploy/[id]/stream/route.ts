import { currentUser } from '@/lib/session';
import { getJob, subscribe, type DeployEvent } from '@/lib/deploys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const HEARTBEAT_MS = 15_000;

function sse(event: string, data: unknown, id?: number): string {
  return `${id !== undefined ? `id: ${id}\n` : ''}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Server-Sent Events for one deploy job. Replays buffered lines from `Last-Event-ID` (or ?from=)
 * then streams live ones; ends with a `done` event. EventSource reconnects on its own and sends
 * Last-Event-ID, so a locked phone picks up where it left off. Read-only, so no CSRF header.
 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await currentUser())) return new Response('unauthenticated', { status: 401 });
  const { id } = await ctx.params;
  const job = getJob(id);
  if (!job) return new Response('no such deploy', { status: 404 });

  const url = new URL(req.url);
  const fromHeader = req.headers.get('last-event-id');
  const from = Math.max(0, Number(fromHeader ?? url.searchParams.get('from') ?? 0) + (fromHeader ? 1 : 0) || 0);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const send = (s: string) => { if (!closed) controller.enqueue(encoder.encode(s)); };
      const finish = () => {
        if (closed) return;
        closed = true;
        clearInterval(beat);
        unsub();
        try { controller.close(); } catch { /* already closed */ }
      };

      send(sse('meta', { server: job.server, project: job.project, branch: job.branch, startedAt: job.startedAt }));
      for (let i = from; i < job.lines.length; i++) send(sse('line', { index: i, text: job.lines[i] }, i));

      const onEvent = (e: DeployEvent) => {
        if (e.type === 'line') send(sse('line', { index: e.index, text: e.text }, e.index));
        else { send(sse('done', e)); finish(); }
      };
      const unsub = job.status === 'running' ? subscribe(job.id, onEvent) : () => {};
      const beat = setInterval(() => send(': keepalive\n\n'), HEARTBEAT_MS);

      if (job.status !== 'running') {
        send(sse('done', { type: 'done', status: job.status, exitCode: job.exitCode, ms: job.finishedAt ? Date.parse(job.finishedAt) - Date.parse(job.startedAt) : 0, error: job.error }));
        finish();
      }
      req.signal.addEventListener('abort', finish);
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
