/** Runs once when the server starts. Demo mode has no servers to watch. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SSH_FAKE !== '1' && process.env.SSH_KEY_PATH) {
    const { startShareWatch } = await import('./lib/share-watch');
    startShareWatch();
  }
}
