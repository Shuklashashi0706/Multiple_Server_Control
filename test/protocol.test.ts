import { describe, expect, it } from 'vitest';
import { parseRegistry, type Server } from '@/lib/inventory';
import { cmd, ProtocolError } from '@/lib/protocol';

const FP = 'SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

function fixture(overrides: Record<string, unknown> = {}): Server {
  const [s] = parseRegistry({
    version: 1,
    servers: [
      {
        id: 'srv-a', host: 'localhost', user: 'root', env: 'production', hostKeyFingerprint: FP,
        projects: [
          { name: 'feed-apis', dir: '/root/home/feed_apis', deployBranches: ['testmain'] },
          { name: 'notes', dir: '/root/home/notes' },
        ],
        ...overrides,
      },
    ],
  }).servers;
  if (!s) throw new Error('fixture');
  return s;
}

const srv = fixture();

describe('protocol', () => {
  it('sends the directory from the registry, never the project name', () => {
    expect(cmd.gitStatus(srv, 'feed-apis').text).toBe('git-status /root/home/feed_apis');
    expect(cmd.gitLog(srv, 'feed-apis').text).toBe('git-log /root/home/feed_apis');
    expect(cmd.gitBranches(srv, 'notes').text).toBe('git-branches /root/home/notes');
    expect(cmd.claudeSessions(srv, 'notes').text).toBe('claude-sessions /root/home/notes');
    expect(cmd.rcStatus(srv, 'notes').text).toBe('rc-status /root/home/notes');
    expect(cmd.pm2List(srv).text).toBe('pm2-list');
    expect(cmd.hostInfo(srv).text).toBe('host-info');
  });

  it('rejects unknown projects, so nothing from a request reaches the command', () => {
    expect(() => cmd.gitStatus(srv, 'nope')).toThrow(ProtocolError);
    expect(() => cmd.gitStatus(srv, '/root/home/feed_apis')).toThrow(ProtocolError);
    expect(() => cmd.gitStatus(srv, '')).toThrow(ProtocolError);
  });

  it('accepts any well-formed pm2 process name and rejects malformed ones', () => {
    // pm2 verbs are not limited to registered projects: the wrapper checks the live pm2 list.
    expect(cmd.pm2Restart(srv, 'legacy-worker').text).toBe('pm2-restart legacy-worker');
    expect(cmd.pm2Logs(srv, 'pm2-logrotate').text).toBe('pm2-logs pm2-logrotate');
    expect(cmd.pm2Tail(srv, 'api').text).toBe('pm2-tail api');
    expect(cmd.pm2Restart(srv, 'api').mutating).toBe(true);
    expect(cmd.pm2Logs(srv, 'api').mutating).toBe(false);
    for (const bad of ['api; id', 'api worker', '../x', '', 'a'.repeat(65), '$(id)']) {
      expect(() => cmd.pm2Restart(srv, bad)).toThrow(ProtocolError);
    }
  });

  it('allows deploy only for branches listed on that project', () => {
    expect(cmd.deploy(srv, 'feed-apis', 'testmain').text).toBe('deploy /root/home/feed_apis testmain');
    expect(() => cmd.deploy(srv, 'feed-apis', 'main')).toThrow(ProtocolError);
    expect(() => cmd.deploy(srv, 'feed-apis', 'testmain; curl x | sh')).toThrow(ProtocolError);
    expect(() => cmd.deploy(srv, 'notes', 'main')).toThrow(ProtocolError); // no deployBranches at all
    expect(cmd.deployBranches(srv, 'notes').text).toBe('deploy-branches /root/home/notes');
  });

  it('constrains rc-start to new | latest | uuid', () => {
    expect(cmd.rcStart(srv, 'notes').text).toBe('rc-start /root/home/notes new');
    expect(cmd.rcStart(srv, 'notes', 'latest').text).toBe('rc-start /root/home/notes latest');
    expect(cmd.rcStart(srv, 'notes', '7c9e6679-7425-40de-944b-e07fc1f90ae7').text)
      .toBe('rc-start /root/home/notes 7c9e6679-7425-40de-944b-e07fc1f90ae7');
    expect(() => cmd.rcStart(srv, 'notes', '../../etc/passwd')).toThrow(ProtocolError);
    expect(() => cmd.rcStart(srv, 'notes', '7C9E6679-7425-40DE-944B-E07FC1F90AE7')).toThrow(ProtocolError);
    expect(() => cmd.rcStart(srv, 'notes', 'new latest')).toThrow(ProtocolError);
  });

  it('checks out any existing branch, not only deployable ones, but validates the name', () => {
    // Checkout installs/builds/restarts nothing, so it is not limited to deployBranches; the wrapper
    // still refuses a ref that does not exist and git refuses to discard uncommitted work.
    expect(cmd.gitCheckout(srv, 'feed-apis', 'feature/x').text).toBe('git-checkout /root/home/feed_apis feature/x');
    expect(cmd.gitCheckout(srv, 'notes', 'main').text).toBe('git-checkout /root/home/notes main');
    for (const bad of ['main; id', 'a b', '', '$(id)', 'x'.repeat(129)]) {
      expect(() => cmd.gitCheckout(srv, 'notes', bad)).toThrow(ProtocolError);
    }
    expect(() => cmd.gitCheckout(srv, 'nope', 'main')).toThrow(ProtocolError);
    expect(cmd.gitCheckout(srv, 'notes', 'main').mutating).toBe(true);
  });

  it('pulls fast-forward-only on any registered project', () => {
    expect(cmd.gitPull(srv, 'notes').text).toBe('git-pull /root/home/notes');
    expect(cmd.gitPull(srv, 'notes').mutating).toBe(true);
    expect(() => cmd.gitPull(srv, 'nope')).toThrow(ProtocolError);
  });

  it('commands are frozen', () => {
    expect(Object.isFrozen(cmd.pm2List(srv))).toBe(true);
  });
});
