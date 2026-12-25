'use client';

import { useState, type FormEvent } from 'react';
import { Container, Search } from 'lucide-react';
import { StatusChip } from '@/components/ui/status-chip';
import { formatContainerNo, normalizeContainerNo, validateIsoContainer } from '@/lib/domain/iso6346';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '@/lib/supabase/client';

interface TrackResult {
  status: 'ok' | 'not_found' | 'invalid' | 'rate_limited';
  container_no?: string;
  depot_name?: string;
  in_at_ist?: string;
  out_at_ist?: string | null;
  coarse_status?: string;
  message?: string;
}

export default function PublicTrackPage() {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<TrackResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const preview = input.trim() ? validateIsoContainer(input) : null;

  async function handleTrack(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);

    const normalized = normalizeContainerNo(input);
    const check = validateIsoContainer(normalized);
    if (!check.valid) {
      setResult({ status: 'invalid', message: check.message });
      return;
    }
    if (!isSupabaseConfigured()) {
      setError('Tracking service is not configured yet.');
      return;
    }

    setLoading(true);
    try {
      const supabase = getSupabaseBrowserClient();
      const { data, error: rpcErr } = await supabase.rpc('public_track_container', {
        p_container_no: normalized,
      });
      if (rpcErr) {
        setError('Unable to check container status right now. Please try again shortly.');
      } else {
        setResult((data ?? null) as TrackResult | null);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-6 py-8">
      <div className="text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0A1628] text-[#E88B2A]">
          <Container className="h-6 w-6" />
        </div>
        <h1 className="font-display text-3xl font-bold">Track Container</h1>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Public status lookup for empty container visits (no account required). Returns coarse depot status and IST timestamps only.
        </p>
      </div>

      <form onSubmit={handleTrack} className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <label htmlFor="track-container" className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
          ISO 6346 Container Number
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="track-container"
            required
            value={input}
            onChange={(e) => setInput(e.target.value.toUpperCase())}
            placeholder="e.g. ABCD1234567"
            maxLength={14}
            className="font-mono-code h-11 flex-1 rounded-xl border border-[#E2DBD0] bg-white px-3.5 text-sm uppercase tracking-wider focus:border-[#E88B2A] focus:outline-none dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex h-11 items-center justify-center gap-1.5 rounded-xl bg-[#E88B2A] px-5 text-sm font-semibold text-[#0A1628] hover:bg-[#d67d20] disabled:opacity-60"
          >
            <Search className="h-4 w-4" />
            {loading ? 'Checking…' : 'Track'}
          </button>
        </div>
        {preview && (
          <div className={`text-xs ${preview.valid ? 'text-emerald-700 dark:text-emerald-300' : 'text-amber-700 dark:text-amber-300'}`}>
            {preview.formatted} — {preview.message}
          </div>
        )}
      </form>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200">
          {error}
        </div>
      )}

      {result && result.status === 'invalid' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          {result.message ?? 'Invalid container number.'}
        </div>
      )}

      {result && result.status === 'rate_limited' && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          {result.message ?? 'Too many requests. Please wait a minute and try again.'}
        </div>
      )}

      {result && result.status === 'not_found' && (
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-5 text-center dark:border-slate-800 dark:bg-slate-900">
          <div className="font-mono-code text-sm font-semibold">
            {result.container_no ? formatContainerNo(result.container_no) : input}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            No visit found for this container number.
          </p>
        </div>
      )}

      {result && result.status === 'ok' && (
        <div className="space-y-3 rounded-2xl border border-[#E2DBD0] bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DBD0] pb-3 dark:border-slate-800">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500">Container</div>
              <div className="font-mono-code text-lg font-bold">
                {result.container_no ? formatContainerNo(result.container_no) : input}
              </div>
            </div>
            <StatusChip status={result.coarse_status ?? 'In yard'} />
          </div>

          <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <div className="sm:col-span-2">
              <dt className="text-[11px] text-slate-500">Depot</dt>
              <dd className="font-semibold">{result.depot_name ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500">Gate In (IST)</dt>
              <dd className="font-mono-code font-medium">{result.in_at_ist ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-[11px] text-slate-500">Gate Out (IST)</dt>
              <dd className="font-mono-code font-medium">{result.out_at_ist ?? 'Still in depot'}</dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}
