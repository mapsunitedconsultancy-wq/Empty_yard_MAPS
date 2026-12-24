'use client';

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';

interface ZipDownloadButtonProps {
  /** GET URL (e.g. /api/docs/container-bundle/<id>) */
  url?: string;
  /** Optional POST body for bulk ZIP downloads */
  method?: 'GET' | 'POST';
  body?: unknown;
  fallbackFilename?: string;
  label?: string;
  title?: string;
  className?: string;
  disabled?: boolean;
  onError?: (message: string) => void;
}

export async function triggerZipDownload(opts: {
  url: string;
  method?: 'GET' | 'POST';
  body?: unknown;
  fallbackFilename?: string;
}): Promise<void> {
  const res = await fetch(opts.url, {
    method: opts.method ?? 'GET',
    credentials: 'include',
    headers: opts.method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.method === 'POST' ? JSON.stringify(opts.body ?? {}) : undefined,
  });

  if (!res.ok) {
    let msg = `Download failed (HTTP ${res.status}).`;
    try {
      const json = (await res.json()) as { error?: string; detail?: string };
      if (json.error) msg = json.detail ? `${json.error} (${json.detail})` : json.error;
    } catch {
      // keep default status message
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') ?? '';
  const match = cd.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] ?? opts.fallbackFilename ?? 'container_bundle.zip';

  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

export function ZipDownloadButton({
  url,
  method = 'GET',
  body,
  fallbackFilename,
  label = 'ZIP',
  title = 'Download 3 reports + all submitted photos as ZIP',
  className = 'inline-flex items-center gap-1 rounded-md border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold text-[#0A1628] transition hover:border-[#E88B2A] hover:text-[#E88B2A] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100',
  disabled = false,
  onError,
}: ZipDownloadButtonProps) {
  const [busy, setBusy] = useState(false);

  async function handleClick() {
    if (!url || busy || disabled) return;
    setBusy(true);
    try {
      await triggerZipDownload({ url, method, body, fallbackFilename });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ZIP download failed.';
      if (onError) onError(msg);
      else console.error('[ZipDownloadButton]', msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={disabled || busy || !url}
      title={title}
      className={className}
    >
      {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Download className="h-3 w-3" />}
      <span>{busy ? 'Zipping…' : label}</span>
    </button>
  );
}
