// Adding and removing projects from the phone.
//
// Only the dashboard's own list changes; nothing on the server is created, moved or deleted. A folder
// can be added only if the server's wrapper lists it, so this never reaches a directory the wrapper
// would refuse, and the branches a project may deploy come from the wrapper, never from the request.

import { ActionError } from './actions';
import { adapterFor } from './adapter';
import { audit } from './audit';
import { _clearRegistryCache, getServer, registry, saveRegistry, type Project, type Server } from './inventory';
import type { Folder } from './parse/folders';

/** Names that would collide with /api/servers/<id>/<name>. */
const RESERVED = ['folders', 'groups', 'processes', 'projects'];

function mustGet(serverId: string): Server {
  const s = getServer(serverId);
  if (!s) throw new ActionError(`unknown server "${serverId}"`, 404);
  return s;
}

/** "/root/home/Feed_APIs" -> "feed-apis", with a number added if that name is taken. */
export function projectNameFor(dir: string, taken: string[]): string {
  const base = (dir.split('/').pop() ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 58).replace(/-+$/, '') || 'project';
  const used = new Set([...taken, ...RESERVED]);
  if (!used.has(base)) return base;
  for (let i = 2; ; i++) if (!used.has(`${base}-${i}`)) return `${base}-${i}`;
}

export interface FolderList {
  folders: Folder[];
  projects: Array<{ name: string; dir: string }>;
}

export async function listFolders(serverId: string): Promise<FolderList> {
  const server = mustGet(serverId);
  const folders = await adapterFor(server).listFolders();
  return { folders, projects: mustGet(serverId).projects.map(({ name, dir }) => ({ name, dir })) };
}

/** Read the file fresh, change one server's projects, write it back. Synchronous, so never interleaved. */
function updateProjects(serverId: string, change: (projects: Project[]) => Project[]): void {
  _clearRegistryCache();
  const current = registry();
  if (!current.servers.some((s) => s.id === serverId)) throw new ActionError(`unknown server "${serverId}"`, 404);
  saveRegistry({ ...current, servers: current.servers.map((s) => (s.id === serverId ? { ...s, projects: change(s.projects) } : s)) });
}

export async function addProject(email: string, serverId: string, dir: string): Promise<Project> {
  const server = mustGet(serverId);
  const folders = await adapterFor(server).listFolders();
  if (!folders.some((f) => f.dir === dir)) throw new ActionError('That folder is not in the list for this server.', 400);

  // What the installed wrapper would deploy for this folder: usually nothing.
  const probe: Project = { name: 'probe', dir, deployBranches: [] };
  const deployBranches = await adapterFor({ ...server, projects: [probe] }).deployBranches('probe');

  let added: Project | undefined;
  updateProjects(serverId, (projects) => {
    if (projects.some((p) => p.dir === dir)) throw new ActionError('That folder is already added.', 409);
    added = { name: projectNameFor(dir, projects.map((p) => p.name)), dir, deployBranches };
    return [...projects, added];
  });
  await audit({ email, verb: 'project-add', server: serverId, project: added!.name, arg: dir, ok: true });
  return added!;
}

export async function removeProject(email: string, serverId: string, name: string): Promise<void> {
  let dir: string | undefined;
  updateProjects(serverId, (projects) => {
    dir = projects.find((p) => p.name === name)?.dir;
    if (!dir) throw new ActionError('That project is not in the list.', 404);
    return projects.filter((p) => p.name !== name);
  });
  await audit({ email, verb: 'project-remove', server: serverId, project: name, arg: dir, ok: true });
}
