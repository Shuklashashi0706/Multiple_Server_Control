/**
 * Shown only when a development flag is set. Both flags are refused under NODE_ENV=production
 * (see lib/ssh/index.ts and lib/session.ts), so this banner can never appear on the real dashboard —
 * and if you can see it, nothing on screen came from a real server.
 */
export function DemoBanner() {
  const fake = process.env.SSH_FAKE === '1';
  const bypass = process.env.AUTH_DEV_BYPASS === '1';
  if (!fake && !bypass) return null;
  return (
    <div className="demo-banner" role="status">
      <strong>DEV</strong>
      {fake && ' · fake data: no server was contacted'}
      {bypass && ' · login bypassed'}
    </div>
  );
}
