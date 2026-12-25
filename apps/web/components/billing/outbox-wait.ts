'use client';

import { getSyncDb, type OutboxRow } from '@/lib/sync';

export async function waitForOutboxResult(
  id: string,
  timeoutMs = 12_000
): Promise<OutboxRow | null> {
  const deadline = Date.now() + timeoutMs;
  const db = getSyncDb();
  while (Date.now() < deadline) {
    const row = await db.outbox.get(id);
    if (
      row &&
      (row.state === 'applied' || row.state === 'needs_attention' || row.state === 'rejected')
    ) {
      return row;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return (await db.outbox.get(id)) ?? null;
}
