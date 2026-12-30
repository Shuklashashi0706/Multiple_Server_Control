// How a group change made on the phone is applied. Used by both sides, so the dashboard's preview and
// what ends up in VS Code are the same. The rules and limits are the ones the VS Code extension uses:
// a session is in at most one group, 100 groups per folder, names up to 100 characters.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_GROUPS = 100;
export const MAX_GROUP_NAME = 100;

export function cleanName(name) {
  const text = Array.from(String(name), (c) => (/[\p{C}\p{Z}]/u.test(c) ? ' ' : c)).join('');
  return Array.from(text.replace(/ +/g, ' ').trim()).slice(0, MAX_GROUP_NAME).join('').trim();
}

/** Is this a change we are willing to apply? Everything is checked again on the computer. */
export function validEdit(e) {
  if (!e || typeof e !== 'object' || !UUID.test(e.id)) return false;
  if (typeof e.dir !== 'string' || !/^\/[A-Za-z0-9._/-]{1,255}$/.test(e.dir)) return false;
  const named = typeof e.name === 'string' && cleanName(e.name) !== '';
  const group = typeof e.group === 'string' && e.group.length > 0 && e.group.length <= 200;
  switch (e.op) {
    case 'create': return UUID.test(e.group) && named && (e.session === undefined || UUID.test(e.session));
    case 'rename': return group && named;
    case 'delete': return group;
    case 'move': return UUID.test(e.session) && (e.group === null || group);
    default: return false;
  }
}

/** Apply one change to a folder's groups. Returns the same array when it changes nothing. */
export function applyEdit(groups, e) {
  const without = (list) => list.map((g) => (g.sessionIds.includes(e.session) ? { ...g, sessionIds: g.sessionIds.filter((s) => s !== e.session) } : g));
  const at = groups.find((g) => g.id === e.group);
  switch (e.op) {
    case 'create':
      if (at || groups.length >= MAX_GROUPS) return groups;
      return [...(e.session ? without(groups) : groups), { id: e.group, name: cleanName(e.name), collapsed: false, sessionIds: e.session ? [e.session] : [] }];
    case 'rename':
      return !at || at.name === cleanName(e.name) ? groups : groups.map((g) => (g === at ? { ...g, name: cleanName(e.name) } : g));
    case 'delete':
      return at ? groups.filter((g) => g !== at) : groups;
    case 'move':
      if (e.group === null) return groups.some((g) => g.sessionIds.includes(e.session)) ? without(groups) : groups;
      // The target may have been deleted in VS Code meanwhile: then leave the session where it is.
      if (!at || at.sessionIds.includes(e.session)) return groups;
      return without(groups).map((g) => (g.id === e.group ? { ...g, sessionIds: [...g.sessionIds, e.session] } : g));
    default:
      return groups;
  }
}
