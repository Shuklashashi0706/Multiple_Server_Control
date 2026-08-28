export interface HostInfo {
  hostname: string | null;
  publicIp: string | null;
  os: string | null;
  kernel: string | null;
  uptime: string | null;
}

/** Parse the `key=value` lines printed by the wrapper's `host-info` verb. */
export function parseHostInfo(stdout: string): HostInfo {
  const map = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) map.set(line.slice(0, i).trim(), line.slice(i + 1).trim());
  }
  const ip = map.get('ip') ?? '';
  return {
    hostname: map.get('hostname') || null,
    publicIp: /^[0-9a-fA-F.:]{3,45}$/.test(ip) ? ip : null,
    os: map.get('os') || null,
    kernel: map.get('kernel') || null,
    uptime: map.get('uptime') || null,
  };
}
