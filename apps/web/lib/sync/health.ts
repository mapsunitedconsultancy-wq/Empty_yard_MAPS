// Reliable online detection — does NOT trust navigator.onLine (lies under metal gate canopies).
// Pings /api/health with a 3s timeout; 2 consecutive failures = offline.

const HEALTH_TIMEOUT_MS = 3_000;
let consecutiveFailures = 0;
let isOnlineState = true;
const listeners = new Set<(online: boolean) => void>();

function setOnline(next: boolean): void {
  if (isOnlineState !== next) {
    isOnlineState = next;
    for (const cb of listeners) cb(next);
  }
}

export function isCurrentlyOnline(): boolean {
  return isOnlineState;
}

export function onOnlineStatusChange(cb: (online: boolean) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export async function probeServerHealth(endpoint = '/api/health'): Promise<boolean> {
  if (typeof fetch === 'undefined') return true;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (res.ok) {
      consecutiveFailures = 0;
      setOnline(true);
      return true;
    }
    consecutiveFailures += 1;
  } catch {
    consecutiveFailures += 1;
  } finally {
    clearTimeout(timer);
  }
  if (consecutiveFailures >= 2) {
    setOnline(false);
  }
  return false;
}
