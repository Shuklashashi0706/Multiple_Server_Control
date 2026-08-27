// pm2 process file for the dashboard itself, on the dashboard host (srvr-a-65-109-28-34).
//   npm ci && npm run build && pm2 start ecosystem.config.cjs && pm2 save
module.exports = {
  apps: [
    {
      name: 'dashboard',
      script: 'node_modules/next/dist/bin/next',
      // Bind to loopback only: tailscale serve is the sole way in. Never 0.0.0.0.
      args: 'start -H 127.0.0.1 -p 3000',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '400M',
      env: { NODE_ENV: 'production' },
    },
  ],
};
