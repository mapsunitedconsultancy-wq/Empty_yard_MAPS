'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FileCheck2, MapPin, Search, X } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { useLocatorSearch } from '@/lib/data';
import { parseLocationId } from '@/lib/domain/yard';
import { StatusChip } from './status-chip';

export function GlobalSearchModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { activeDepotId } = useDepotSession();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      setQuery('');
      setDebounced('');
    }
  }, [open]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), 150);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const searchQuery = useLocatorSearch(activeDepotId, debounced);
  const parsedSlot = parseLocationId(debounced);

  if (!open) return null;

  const goTo = (href: string) => {
    onClose();
    router.push(href);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-20 backdrop-blur-[1px]">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-xl overflow-hidden rounded-xl border border-[#E2DBD0] bg-white shadow-2xl dark:border-slate-700 dark:bg-[#131D2E]">
        <div className="flex items-center gap-2 border-b border-[#E2DBD0] px-4 py-3 dark:border-slate-800">
          <Search className="h-4 w-4 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search container no, slot (A-01-01), RO or booking..."
            className="w-full bg-transparent text-sm text-[#0A1628] outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {parsedSlot && (
            <button
              type="button"
              onClick={() => goTo(`/map?locate=${encodeURIComponent(parsedSlot.slotCode)}`)}
              className="mb-1 flex w-full items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-left text-xs hover:border-[#E88B2A] dark:border-amber-800 dark:bg-amber-950/40"
            >
              <span className="flex items-center gap-2 font-medium text-[#0A1628] dark:text-amber-100">
                <MapPin className="h-4 w-4 text-[#E88B2A]" />
                Locate slot <span className="font-mono-code font-semibold">{parsedSlot.locationId}</span> on Yard Map
              </span>
              <span className="text-[11px] font-semibold text-[#B5630F] dark:text-[#E88B2A]">Open →</span>
            </button>
          )}

          {debounced.trim().length < 2 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500">
              Type at least 2 characters to search containers, release orders, or surveys.
            </div>
          ) : searchQuery.isLoading ? (
            <div className="space-y-2 p-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-10 animate-pulse rounded-lg bg-slate-100 dark:bg-slate-800" />
              ))}
            </div>
          ) : searchQuery.error ? (
            <div className="px-3 py-6 text-center text-xs text-red-600">
              Could not search right now. Check your connection and try again.
            </div>
          ) : (searchQuery.data ?? []).length === 0 ? (
            <div className="px-3 py-6 text-center text-xs text-slate-500">
              No matching records found for <strong className="font-mono-code">{debounced}</strong>.
            </div>
          ) : (
            <div className="space-y-1">
              {(searchQuery.data ?? []).map((row) => (
                <button
                  key={`${row.entity_kind}-${row.entity_id}`}
                  type="button"
                  onClick={() => {
                    if (row.entity_kind === 'container') {
                      goTo(`/containers/${encodeURIComponent(row.primary_key)}`);
                    } else if (row.entity_kind === 'release_order') {
                      goTo(`/stock?q=${encodeURIComponent(row.primary_key)}`);
                    } else {
                      goTo('/dashboard');
                    }
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {row.entity_kind === 'container' ? (
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-[#E88B2A]" />
                    ) : (
                      <FileCheck2 className="h-3.5 w-3.5 shrink-0 text-teal-600" />
                    )}
                    <div className="min-w-0">
                      <div className="font-mono-code truncate font-semibold text-[#0A1628] dark:text-slate-100">
                        {row.primary_key || '—'}
                      </div>
                      <div className="truncate text-[11px] text-slate-500">
                        {row.entity_kind.replace('_', ' ')} · {row.secondary_label || '—'}
                      </div>
                    </div>
                  </div>
                  <StatusChip status={row.status_label} />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
