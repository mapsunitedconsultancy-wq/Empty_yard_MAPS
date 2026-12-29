'use client';

import { useState } from 'react';
import { FileSpreadsheet, Loader2 } from 'lucide-react';

interface FullExcelDownloadButtonProps {
  depotId: string | null;
  label?: string;
  className?: string;
  onSuccess?: (filename: string) => void;
  onError?: (message: string) => void;
}

export function FullExcelDownloadButton({
  depotId,
  label = 'Download Full Data (.xlsx)',
  className,
  onSuccess,
  onError,
}: FullExcelDownloadButtonProps) {
  const [busy, setBusy] = useState(false);

  async function handleDownload() {
    if (!depotId || busy) return;
    setBusy(true);
    try {
      const resp = await fetch(
        `/api/exports/full-excel?depotId=${encodeURIComponent(depotId)}`,
        { method: 'GET' }
      );
      if (!resp.ok) {
        const body = (await resp.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `Export failed (HTTP ${resp.status}).`);
      }

      const disposition = resp.headers.get('content-disposition') ?? '';
      const match = disposition.match(/filename="([^"]+)"/i);
      const filename =
        match?.[1] ?? `empty_yard_full_data_${new Date().toISOString().slice(0, 10)}.xlsx`;

      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onSuccess?.(filename);
    } catch (err) {
      onError?.(err instanceof Error ? err.message : 'Unable to download Excel file.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      disabled={!depotId || busy}
      onClick={() => void handleDownload()}
      className={
        className ??
        'inline-flex items-center gap-1.5 rounded-lg border border-emerald-600/40 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-200'
      }
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <FileSpreadsheet className="h-3.5 w-3.5" />
      )}
      {busy ? 'Building Excel…' : label}
    </button>
  );
}
