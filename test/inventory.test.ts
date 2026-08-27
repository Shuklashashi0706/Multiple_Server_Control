import { describe, expect, it } from 'vitest';
import { inventory } from '@/lib/inventory';

// Guards the real servers.config.ts: the app refuses to boot if this fails.
describe('servers.config.ts', () => {
  it('parses and has unique ids', () => {
    const servers = inventory();
    expect(servers.length).toBeGreaterThan(0);
    expect(new Set(servers.map((s) => s.id)).size).toBe(servers.length);
    for (const s of servers) expect(s.projects.length).toBeGreaterThan(0);
  });
});
