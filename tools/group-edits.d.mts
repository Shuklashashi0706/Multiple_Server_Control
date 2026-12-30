export interface Group { id: string; name: string; collapsed?: boolean; sessionIds: string[] }
export type GroupEdit = { id: string; at: string; dir: string } & (
  | { op: 'create'; group: string; name: string; session?: string }
  | { op: 'rename'; group: string; name: string }
  | { op: 'delete'; group: string }
  | { op: 'move'; session: string; group: string | null }
);
export const MAX_GROUPS: number;
export const MAX_GROUP_NAME: number;
export function cleanName(name: string): string;
export function validEdit(e: unknown): e is GroupEdit;
export function applyEdit<T extends Group>(groups: T[], e: GroupEdit): T[];
