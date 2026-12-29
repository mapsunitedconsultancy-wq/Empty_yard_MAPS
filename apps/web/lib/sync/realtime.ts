// Private Realtime broadcast client (`depot:<id>`) with snapshot buffer & events_since gap fill.
// Realtime is a hint; Postgres is the truth.

import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { getMetaValue, setMetaValue } from './db';
import type { DepotEvent } from './types';

export interface SubscribeDepotOptions {
  supabase: SupabaseClient;
  depotId: string;
  onEvent: (event: DepotEvent) => void;
  onFullRefetch: () => void;
  onUploadProgress?: (payload: { photo_id: string; slot_code: string; pct: number }) => void;
}

export interface DepotSubscriptionHandle {
  /** Call immediately after initial snapshot query completes with its `as_of_seq`. */
  markSnapshotReady: (asOfSeq: number) => Promise<void>;
  /** Broadcast ephemeral photo upload progress (never stored in Postgres). */
  sendUploadProgress: (payload: { photo_id: string; slot_code: string; pct: number }) => Promise<void>;
  /** Force a manual gap fill from last known event seq. */
  gapFill: () => Promise<void>;
  /** Unsubscribe and tear down timers/listeners. */
  unsubscribe: () => void;
}

const GAP_LIMIT = 2_000;

export function subscribeDepot(opts: SubscribeDepotOptions): DepotSubscriptionHandle {
  const { supabase, depotId, onEvent, onFullRefetch, onUploadProgress } = opts;
  const topic = `depot:${depotId}`;

  let channel: RealtimeChannel | null = null;
  let lastSeq = 0;
  let snapshotReady = false;
  let closed = false;
  let resubTimer: ReturnType<typeof setTimeout> | null = null;
  const buffer: DepotEvent[] = [];

  // Serialize every event & gap fill strictly in sequence order.
  let queue: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    queue = queue.then(task, task);
    return queue;
  };

  const applyOrderedEvent = async (ev: DepotEvent): Promise<void> => {
    if (ev.seq <= lastSeq) return;
    if (ev.seq !== lastSeq + 1) {
      await runGapFill();
      return;
    }
    lastSeq = ev.seq;
    await setMetaValue('last_event_seq', lastSeq);
    onEvent(ev);
  };

  const runGapFill = async (): Promise<void> => {
    if (closed) return;
    const { data, error } = await supabase.rpc('events_since', {
      p_depot: depotId,
      p_after: lastSeq,
      p_limit: GAP_LIMIT,
    });
    if (error || !Array.isArray(data)) return;

    const rows = (data as DepotEvent[]).sort((a, b) => a.seq - b.seq);
    if (rows.length >= GAP_LIMIT) {
      const latest = rows[rows.length - 1];
      if (latest) {
        lastSeq = latest.seq;
        await setMetaValue('last_event_seq', lastSeq);
      }
      onFullRefetch();
      return;
    }

    for (const row of rows) {
      if (row.seq > lastSeq) {
        lastSeq = row.seq;
        await setMetaValue('last_event_seq', lastSeq);
        onEvent(row);
      }
    }
  };

  const attachChannel = (): void => {
    if (closed) return;
    if (channel) {
      void supabase.removeChannel(channel);
      channel = null;
    }

    channel = supabase
      .channel(topic, { config: { private: true } })
      .on('broadcast', { event: 'upload.progress' }, ({ payload }) => {
        if (payload && typeof payload === 'object' && 'photo_id' in payload) {
          onUploadProgress?.(payload as { photo_id: string; slot_code: string; pct: number });
        }
      })
      .on('broadcast', { event: '*' }, ({ event, payload }) => {
        if (event === 'upload.progress' || !payload || typeof payload !== 'object') return;
        const ev = payload as DepotEvent;
        if (typeof ev.seq !== 'number') return;

        if (!snapshotReady) {
          buffer.push(ev);
          return;
        }
        void enqueue(() => applyOrderedEvent(ev));
      })
      .subscribe((status) => {
        if (closed) return;
        if (status === 'SUBSCRIBED') {
          if (snapshotReady) {
            void enqueue(() => runGapFill());
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          if (resubTimer) clearTimeout(resubTimer);
          resubTimer = setTimeout(() => {
            resubTimer = null;
            attachChannel();
          }, 2_000);
        }
      });
  };

  const onVisibility = () => {
    if (document.visibilityState === 'visible' && snapshotReady && !closed) {
      void enqueue(() => runGapFill());
    }
  };

  const onOnline = () => {
    if (snapshotReady && !closed) {
      void enqueue(() => runGapFill());
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibility);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('online', onOnline);
  }

  void getMetaValue<number>('last_event_seq', 0).then((seq) => {
    if (!snapshotReady && seq > lastSeq) {
      lastSeq = seq;
    }
  });

  attachChannel();

  return {
    markSnapshotReady: (asOfSeq: number) =>
      enqueue(async () => {
        lastSeq = Math.max(0, asOfSeq);
        await setMetaValue('last_event_seq', lastSeq);
        snapshotReady = true;

        const pending = buffer
          .splice(0, buffer.length)
          .filter((ev) => ev.seq > lastSeq)
          .sort((a, b) => a.seq - b.seq);

        for (const ev of pending) {
          await applyOrderedEvent(ev);
        }
        await runGapFill();
      }),

    sendUploadProgress: async (payload) => {
      if (!channel || closed) return;
      await channel.send({
        type: 'broadcast',
        event: 'upload.progress',
        payload,
      });
    },

    gapFill: () => enqueue(() => runGapFill()),

    unsubscribe: () => {
      closed = true;
      if (resubTimer) {
        clearTimeout(resubTimer);
        resubTimer = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibility);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
      }
      if (channel) {
        void supabase.removeChannel(channel);
        channel = null;
      }
    },
  };
}
