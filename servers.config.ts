// Inventory — the source of truth for what exists and what is permitted.
// Validated by src/lib/inventory.ts at startup; the app refuses to boot on a bad entry.
//
// Tailnet: taild1eed0.ts.net. Dashboard host: srvr-a-65-109-28-34 (reached as localhost).
// Every project's `dir`, `pm2`, `branches` and `tmux` must mirror the table at the top of
// /usr/local/bin/deploy-wrapper on that server — generate those with `npm run wrappers`.
// Fingerprints from: ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub   (recorded 2026-08-27)

export const servers = [
  {
    id: 'srv-a',
    host: 'localhost', // srvr-a-65-109-28-34.taild1eed0.ts.net — the dashboard's own box
    user: 'root',
    env: 'production',
    hostKeyFingerprint: 'SHA256:ZsZO1yLjkR/ULDE2K6CNExnh6h4dY2fmwVOJNA7fCOA',
    projects: [
      { name: 'feedrec-api', dir: '/root/home/feed_recommendation_system', pm2: 'feedrec-api', branches: ['main'], tmux: 'claude-feedrec-api' },
      { name: 'pulse-mgmt-dashboard', dir: '/root/home/pulse_mgmt_dashboard', pm2: 'pulse-mgmt-dashboard', branches: ['dev', 'main'], tmux: 'claude-pulse-mgmt-dashboard' },
      { name: 'pulse-mgmt-dashboard-prod', dir: '/root/home/pulse_mgmt_dashboard_prod', pm2: 'pulse-mgmt-dashboard-prod', branches: ['main'], tmux: 'claude-pulse-mgmt-dashboard-prod' },
      { name: 'imgeval-master-prod', dir: '/root/home/img_eval_ai_agent', pm2: 'imgeval-master-prod', branches: ['main', 'dev'], tmux: 'claude-imgeval-master-prod' },
      { name: 'my-flask-app', dir: '/root/home/feed_apis', pm2: 'my-flask-app', branches: ['testmain'], tmux: 'claude-my-flask-app' },
      // frontend_test_feed_recc (/root/home/feed_recc_frontend_test) is not a git repo — shown in the pm2 list only.
    ],
  },
  {
    id: 'srv-b',
    host: 'srvr-b-85-10-205-94.taild1eed0.ts.net',
    user: 'root',
    env: 'production',
    hostKeyFingerprint: 'SHA256:9weX162Was6hGzjxaMSIuv7mP34+NlNQJwdxevawldI',
    projects: [
      { name: 'dashboard-hub', dir: '/root/dashboards/dashboard_hub', pm2: 'dashboard-hub', branches: ['main'], tmux: 'claude-dashboard-hub' },
      { name: 'analytics-backend', dir: '/root/dashboards/Analytics_dashboard/backend', pm2: 'analytics-backend', branches: ['main'], tmux: 'claude-analytics-backend' },
      { name: 'analytics-frontend', dir: '/root/dashboards/Analytics_dashboard/frontend', pm2: 'analytics-frontend', branches: ['main'], tmux: 'claude-analytics-frontend' },
      { name: 'device-info-backend', dir: '/root/dashboards/device_info_dashboard/backend', pm2: 'device-info-backend', branches: ['main'], tmux: 'claude-device-info-backend' },
      { name: 'device-info-frontend', dir: '/root/dashboards/device_info_dashboard/frontend', pm2: 'device-info-frontend', branches: ['main'], tmux: 'claude-device-info-frontend' },
      { name: 'users-verification-backend', dir: '/root/dashboards/users_verification_dashboard/backend', pm2: 'users-verification-backend', branches: ['main'], tmux: 'claude-users-verification-backend' },
      { name: 'users-verification-frontend', dir: '/root/dashboards/users_verification_dashboard/frontend', pm2: 'users-verification-frontend', branches: ['main'], tmux: 'claude-users-verification-frontend' },
      { name: 'women-info-backend', dir: '/root/dashboards/women_info_dashboard/backend', pm2: 'women-info-backend', branches: ['main'], tmux: 'claude-women-info-backend' },
      { name: 'women-info-frontend', dir: '/root/dashboards/women_info_dashboard/frontend', pm2: 'women-info-frontend', branches: ['main'], tmux: 'claude-women-info-frontend' },
      { name: 'posts-distribution-dashboard', dir: '/root/dashboards/posts_distribution_dashboard', pm2: 'posts-distribution-dashboard', branches: ['main'], tmux: 'claude-posts-distribution-dashboard' },
      { name: 'user-tier-dashboard', dir: '/root/dashboards/user_tier_dashboard', pm2: 'user-tier-dashboard', branches: ['main'], tmux: 'claude-user-tier-dashboard' },
      { name: 'nfthing-dashboard', dir: '/root/dashboards/verified_users_dashboard', pm2: 'nfthing-dashboard', branches: ['main'], tmux: 'claude-nfthing-dashboard' },
      { name: 'videos-dashboard', dir: '/root/dashboards/videos_dashboard', pm2: 'videos-dashboard', branches: ['main'], tmux: 'claude-videos-dashboard' },
      { name: 'women-acquisition-dashboard', dir: '/root/dashboards/women_acquisition_dashboard', pm2: 'women-acquisition-dashboard', branches: ['main'], tmux: 'claude-women-acquisition-dashboard' },
      { name: 'women-growth-dashboard', dir: '/root/dashboards/women_growth_dashboard', pm2: 'women-growth-dashboard', branches: ['main'], tmux: 'claude-women-growth-dashboard' },
      { name: 'payments-dashboard', dir: '/root/dashboards/payments_dashboard', pm2: 'payments-dashboard', branches: ['main'], tmux: 'claude-payments-dashboard' },
      { name: 'payouts-dashboard', dir: '/root/dashboards/withdrawal_dashboard', pm2: 'payouts-dashboard', branches: ['main'], tmux: 'claude-payouts-dashboard' },
      { name: 'membrane-dm-dashboard', dir: '/root/dashboards/membrane_dm_dashboard', pm2: 'membrane-dm-dashboard', branches: ['main'], tmux: 'claude-membrane-dm-dashboard' },
      { name: 'engagement-events-dashboard', dir: '/root/dashboards/engagement_events_dashboard', pm2: 'engagement-events-dashboard', branches: ['main'], tmux: 'claude-engagement-events-dashboard' },
      { name: 'notification-analytics-dashboard', dir: '/root/dashboards/notification_analytics_dashboard', pm2: 'notification-analytics-dashboard', branches: ['main'], tmux: 'claude-notification-analytics-dashboard' },
      { name: 'referral-dashboard', dir: '/root/dashboards/referral_dashboard', pm2: 'referral-dashboard', branches: ['main'], tmux: 'claude-referral-dashboard' },
      { name: 'pulse-dashboard', dir: '/root/dashboards/pulse_dashboard', pm2: 'pulse-dashboard', branches: ['main'], tmux: 'claude-pulse-dashboard' },
      { name: 'pulse-junk', dir: '/root/dashboards/pulse_dashboard', pm2: 'pulse-junk', branches: ['main'], tmux: 'claude-pulse-junk' },
      { name: 'ex', dir: '/root/dashboards/pulse_dashboard', pm2: 'ex', branches: ['main'], tmux: 'claude-ex' },
      { name: 'feedagentdashboard', dir: '/root/dashboards/feedagentdashboard', pm2: 'feedagentdashboard', branches: ['main'], tmux: 'claude-feedagentdashboard' },
    ],
  },
];
