import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { currentUser } from '@/lib/session';
import { getProject, getServer, serverLabel } from '@/lib/inventory';
import { ProjectView } from '@/components/ProjectView';

export const dynamic = 'force-dynamic';

export default async function ProjectPage({ params }: { params: Promise<{ id: string; project: string }> }) {
  const user = await currentUser();
  if (!user) redirect('/login');
  const { id, project: projectName } = await params;
  const server = getServer(id);
  const project = server && getProject(server, projectName);
  if (!server || !project) notFound();

  return (
    <main className="app narrow">
      <header className="topbar">
        <div>
          <h1>{project.name}</h1>
          <div className="muted small mono">
            {project.dir}
            <span className="sep">·</span>
            {serverLabel(server)}
          </div>
        </div>
        <Link className="btn btn-quiet" href={`/s/${server.id}`} aria-label="Back to server">←</Link>
      </header>

      <ProjectView serverId={server.id} project={project.name} env={server.env} />
    </main>
  );
}
