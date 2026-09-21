// SEED inventory — copied to DATA_DIR/inventory.json the first time the app boots, and after that
// the JSON file is the source of truth (edit it directly; the app picks it up within ~2 seconds).
// Changing this file only affects a fresh install.
//
// Tailnet: taild1eed0.ts.net. Dashboard host: srvr-a-65-109-28-34, reached as localhost.
// Fingerprints from: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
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
        { name: 'demo-test-pulse-mgmt-db', dir: '/root/home/demo_test_pulse_mgmt_db', deployBranches: [] },
        { name: 'demo-pulse-mgmt-db', dir: '/root/home/demo_pulse_mgmt_db', deployBranches: [] },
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
    {
      id: 'bluesky',
      label: 'Bluesky post · srvr-d',
      host: 'srvr-d-65-21-237-251.taild1eed0.ts.net',
      user: 'root',
      env: 'production',
      publicIp: '65.21.237.251',
      hostKeyFingerprint: 'SHA256:2XDucqG/DSeCeiGCY8Q/FxcFk7peKDE8qoS91Xndhiw',
      projects: [
        { name: 'bsky-data-extraction', dir: '/home/jyoti/BSKY_DATA_EXTRACTION', deployBranches: [] },
      ],
    },
    {
      id: 'feedapis',
      label: 'Feed_APIs · srver-c',
      host: 'srver-c-157-90-51-8.taild1eed0.ts.net', // note: machine name is "srver-c", not "srvr-c"
      user: 'root',
      env: 'production',
      publicIp: '157.90.51.8',
      hostKeyFingerprint: 'SHA256:dNN8szQy7em3KW6iRCTf7eMtfeW8j/md0VYVxF1obYg',
      projects: [
        // Both sit at /root/<name>, outside the wrapper's roots, so they are permitted by exact path.
        { name: 'feed-apis', dir: '/root/feed_apis', deployBranches: [] },
        { name: 'testfeed-apis', dir: '/root/testfeed_apis', deployBranches: [] },
      ],
    },
    {
      id: 'odysee',
      label: 'Odysee · srvr-e',
      host: 'srvr-e-65-109-55-43.taild1eed0.ts.net',
      user: 'root',
      env: 'production',
      publicIp: '65.109.55.43',
      hostKeyFingerprint: 'SHA256:/PmjvEPPJM24wAQps/7j3D5D2v+68Il/xIBqG8Ym6J4',
      projects: [
        { name: 'fktr-odysee', dir: '/root/projects/FKTR_ODYSEE', deployBranches: [] },
      ],
    },
    {
      id: 'ads-dashboard',
      label: 'Ads dashboard · srvr-f',
      host: 'srvr-f-78-47-36-163.taild1eed0.ts.net',
      user: 'root',
      env: 'production',
      publicIp: '78.47.36.163',
      hostKeyFingerprint: 'SHA256:9eg1xLOmc83BwRvK4ZNYYXgdc6Ij2D5WVfwbPgCP7LQ',
      projects: [
        { name: 'ads-dashboard-production', dir: '/root/home/ads_dashboard_production', deployBranches: [] },
        { name: 'ads-dashboard-test', dir: '/root/home/ads_dashboard_test', deployBranches: [] },
      ],
    },
  ],
};
