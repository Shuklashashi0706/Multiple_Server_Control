// SEED inventory — copied to DATA_DIR/inventory.json the first time the app boots, and after that
// the JSON file is the source of truth (edit it directly, or from the UI). Changing this file only
// affects a fresh install.
//
// Tailnet: taild1eed0.ts.net. Dashboard host: srvr-a-65-109-28-34, reached as localhost.
// Fingerprints from: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub   (recorded 2026-08-27)
//
// Projects are the ones you actually work on — not every git repo on the box. pm2 processes are
// discovered live and are NOT listed here; the server page shows all of them.
// `deployBranches` is the one thing that is deliberately not self-service: a project is deployable
// only if it is listed here AND `npm run wrappers` has been re-run and the wrapper reinstalled.

export const seed = {
  version: 1,
  servers: [
    {
      id: 'srv-a',
      label: 'srvr-a-65-109-28-34',
      host: 'localhost', // the dashboard's own box
      user: 'root',
      env: 'production',
      publicIp: '65.109.28.34',
      hostKeyFingerprint: 'SHA256:ZsZO1yLjkR/ULDE2K6CNExnh6h4dY2fmwVOJNA7fCOA',
      projects: [
        { name: 'feed-apis', dir: '/root/home/feed_apis', deployBranches: ['testmain'] },
        { name: 'pulse-mgmt-dashboard', dir: '/root/home/pulse_mgmt_dashboard', deployBranches: ['dev'] },
        { name: 'pulse-mgmt-dashboard-prod', dir: '/root/home/pulse_mgmt_dashboard_prod', deployBranches: ['main'] },
        { name: 'img-eval-ai-agent', dir: '/root/home/img_eval_ai_agent', deployBranches: ['main'] },
      ],
    },
    {
      id: 'srv-b',
      label: 'srvr-b-85-10-205-94',
      host: 'srvr-b-85-10-205-94.taild1eed0.ts.net',
      user: 'root',
      env: 'production',
      publicIp: '85.10.205.94',
      hostKeyFingerprint: 'SHA256:9weX162Was6hGzjxaMSIuv7mP34+NlNQJwdxevawldI',
      projects: [
        { name: 'pulse-dashboard', dir: '/root/dashboards/pulse_dashboard', deployBranches: ['main'] },
      ],
    },
  ],
};
