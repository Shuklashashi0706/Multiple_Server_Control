import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FilesView } from '@/components/FilesView';
import { serverLabel, servers } from '@/lib/inventory';
import { currentUser } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function FilesPage({ searchParams }: { searchParams: Promise<{ server?: string; project?: string }> }) {
  if (!(await currentUser())) redirect('/login');
  const { server, project } = await searchParams;
  const list = servers().map((s) => ({ id: s.id, label: serverLabel(s), projects: s.projects.map((p) => p.name) }));
  const from = list.find((s) => s.id === server)?.projects.includes(project ?? '') ? { server: server!, project: project! } : null;
  return (
    <main className="app narrow">
      <header className="topbar">
        <div>
          <h1>Files</h1>
          <div className="muted small">copy between servers and repos</div>
        </div>
        <Link className="btn btn-quiet" href={from ? `/s/${from.server}/${from.project}` : '/'} aria-label="Back">←</Link>
      </header>
      <FilesView servers={list} startFrom={from} />
    </main>
  );
}
