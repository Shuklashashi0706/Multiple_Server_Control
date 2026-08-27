import { describe, expect, it } from 'vitest';
import { loadInventory } from '@/lib/inventory';
import { cmd, ProtocolError } from '@/lib/protocol';

const FP = 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const [srv] = loadInventory([
  {
    id: 'srv-a', host: 'srv-a.example.ts.net', user: 'ubuntu', env: 'production', hostKeyFingerprint: FP,
    projects: [{ name: 'api', dir: '/srv/api', pm2: 'api', branches: ['main', 'staging'], tmux: 'claude-api' }],
  },
]);
if (!srv) throw new Error('fixture');

describe('protocol', () => {
  it('builds read-only verbs with inventory names only', () => {
    expect(cmd.pm2List(srv).text).toBe('pm2-list');
    expect(cmd.gitStatus(srv, 'api').text).toBe('git-status api');
    expect(cmd.gitLog(srv, 'api').text).toBe('git-log api');
    expect(cmd.claudeSessions(srv, 'api').text).toBe('claude-sessions api');
    expect(cmd.rcStatus(srv, 'api').text).toBe('rc-status api');
    expect(cmd.rcStatus(srv, 'api').mutating).toBe(false);
  });

  it('rejects unknown projects, so nothing from a request reaches the command', () => {
    expect(() => cmd.gitStatus(srv, 'api; rm -rf /')).toThrow(ProtocolError);
    expect(() => cmd.pm2Restart(srv, 'worker')).toThrow(ProtocolError);
    expect(() => cmd.gitStatus(srv, '')).toThrow(ProtocolError);
  });

  it('allows deploy only for allowlisted branches', () => {
    expect(cmd.deploy(srv, 'api', 'staging').text).toBe('deploy api staging');
    expect(() => cmd.deploy(srv, 'api', 'main; curl x | sh')).toThrow(ProtocolError);
    expect(() => cmd.deploy(srv, 'api', 'feature/x')).toThrow(ProtocolError);
    expect(cmd.deploy(srv, 'api', 'main').mutating).toBe(true);
  });

  it('constrains rc-start to new | latest | uuid', () => {
    expect(cmd.rcStart(srv, 'api').text).toBe('rc-start api new');
    expect(cmd.rcStart(srv, 'api', 'latest').text).toBe('rc-start api latest');
    expect(cmd.rcStart(srv, 'api', '7c9e6679-7425-40de-944b-e07fc1f90ae7').text)
      .toBe('rc-start api 7c9e6679-7425-40de-944b-e07fc1f90ae7');
    expect(() => cmd.rcStart(srv, 'api', '../../etc/passwd')).toThrow(ProtocolError);
    expect(() => cmd.rcStart(srv, 'api', '7C9E6679-7425-40DE-944B-E07FC1F90AE7')).toThrow(ProtocolError); // uppercase
    expect(() => cmd.rcStart(srv, 'api', 'new latest')).toThrow(ProtocolError);
  });

  it('commands are frozen', () => {
    const c = cmd.pm2List(srv);
    expect(Object.isFrozen(c)).toBe(true);
  });
});

describe('inventory schema', () => {
  const base = { id: 'x', host: 'h', user: 'u', env: 'staging', hostKeyFingerprint: FP, projects: [{ name: 'p', dir: '/p', pm2: 'p', branches: ['main'], tmux: 't' }] };

  it('rejects shell metacharacters in every string that reaches a command', () => {
    expect(() => loadInventory([{ ...base, projects: [{ ...base.projects[0], name: 'p;x' }] }])).toThrow();
    expect(() => loadInventory([{ ...base, projects: [{ ...base.projects[0], dir: '/p q' }] }])).toThrow();
    expect(() => loadInventory([{ ...base, projects: [{ ...base.projects[0], branches: ['main`id`'] }] }])).toThrow();
    expect(() => loadInventory([{ ...base, user: 'u$er' }])).toThrow();
  });

  it('rejects placeholder or malformed fingerprints', () => {
    expect(() => loadInventory([{ ...base, hostKeyFingerprint: 'SHA256:...' }])).toThrow();
    expect(() => loadInventory([{ ...base, hostKeyFingerprint: 'MD5:aa:bb' }])).toThrow();
  });

  it('rejects duplicate ids and project names', () => {
    expect(() => loadInventory([base, base])).toThrow(/duplicate server id/);
    expect(() => loadInventory([{ ...base, projects: [base.projects[0], base.projects[0]] }])).toThrow(/duplicate project/);
  });

  it('defaults port to 22', () => {
    expect(loadInventory([base])[0]?.port).toBe(22);
  });
});
