import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { getServer, serverLabel } from '@/lib/inventory';
import { CommandPanel } from '@/components/CommandPanel';
import { ServerSections } from '@/components/ServerSections';

export const dynamic = 'force-dynamic';

/** Server page: header from the registry, sections that load only when opened. */
export default async function ServerPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) redirect('/login');
  const { id } = await params;
  const server = getServer(id);
  if (!server) notFound();

  return (
    <main className="app narrow">
      <header className="topbar">
        <div>
          <h1>{serverLabel(server)}</h1>
          <div className="muted small mono">
            {server.publicIp ?? server.host}
            <span className="sep">·</span>
            <span className={server.env === 'production' ? 'prod-text' : ''}>{server.env}</span>
            <span className="sep">·</span>
            {server.user}@{server.host}
          </div>
        </div>
        <Link className="btn btn-quiet" href="/" aria-label="Back to servers">←</Link>
      </header>

      <ServerSections
        serverId={server.id}
        serverName={serverLabel(server)}
        env={server.env}
        projectCount={server.projects.length}
      />
      <div style={{ marginTop: 14 }}>
        <CommandPanel serverId={server.id} env={server.env} projects={server.projects.map((p) => p.name)} />
      </div>

      <footer className="foot muted small">
        <Link href="/audit">audit log</Link> · <Link href="/settings/passkey">passkeys</Link>
      </footer>
    </main>
  );
}
