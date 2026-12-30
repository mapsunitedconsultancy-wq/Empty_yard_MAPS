'use client';

import { use, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileText,
  Lock,
  Unlock,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import { ZipDownloadButton } from '@/components/ui/zip-download-button';
import { useContainerDetail } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo, validateIsoContainer } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

type DetailTab = 'Overview' | 'Photos' | 'Surveys' | 'M&R & Wash' | 'Charges' | 'Movements' | 'Visits';

const TABS: DetailTab[] = ['Overview', 'Photos', 'Surveys', 'M&R & Wash', 'Charges', 'Movements', 'Visits'];

export default function ContainerDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const decodedNo = decodeURIComponent(id).toUpperCase();
  const { activeDepotId } = useDepotSession();
  const detailQuery = useContainerDetail(activeDepotId, decodedNo);
  const [tab, setTab] = useState<DetailTab>('Overview');
  const [actionNote, setActionNote] = useState<string | null>(null);

  if (detailQuery.isLoading) {
    return <PageSkeleton title="Container" />;
  }

  if (detailQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load container record."
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }

  const data = detailQuery.data;
  if (!data) {
    return (
      <div className="space-y-4">
        <Link href="/stock" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E88B2A] hover:underline">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Empty Stock
        </Link>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
          <EmptyTableState
            title={`Container ${formatContainerNo(decodedNo)} not found`}
            description="No container with this number exists in the active depot yet."
          />
        </div>
      </div>
    );
  }

  const { container, currentVisit, visits, flags, placement, gateTxs, surveys, photos, washJobs, estimates, ptiChecks, charges, activeReleaseLetter } = data;
  const iso = validateIsoContainer(container.number as string);
  const openFlags = flags.filter((f) => !f.cleared_at);
  const ownerObj = container.owner as unknown as { name?: string } | null;
  const slotObj = placement?.slot as unknown as { code?: string } | null;

  const totalChargesPaise = charges.reduce(
    (sum, c) => sum + BigInt((c as { total_paise?: number }).total_paise ?? 0),
    0n
  );

  async function handleHoldToggle() {
    if (!activeDepotId || !currentVisit) return;
    setActionNote(null);
    if (currentVisit.status === 'On hold') {
      const cmdId = await syncSend('visit.release_hold', { visit_id: currentVisit.id }, { depotId: activeDepotId });
      setActionNote(`Hold release saved on device (${cmdId.slice(0, 8)}...) — syncing.`);
    } else {
      const cmdId = await syncSend(
        'visit.hold',
        { visit_id: currentVisit.id, reason: 'Manual hold from container detail' },
        { depotId: activeDepotId }
      );
      setActionNote(`Hold saved on device (${cmdId.slice(0, 8)}...) — syncing.`);
    }
  }

  async function handleClearFlag(flagId: string) {
    if (!activeDepotId) return;
    const cmdId = await syncSend('flag.clear', { flag_id: flagId }, { depotId: activeDepotId });
    setActionNote(`Flag clear saved on device (${cmdId.slice(0, 8)}...) — syncing.`);
  }

  return (
    <div className="space-y-4">
      <Link href="/stock" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#E88B2A] hover:underline">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Empty Stock
      </Link>

      {/* Header Card */}
      <div className="rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-mono-code text-2xl font-bold tracking-tight text-[#0A1628] dark:text-white">
                {formatContainerNo(container.number as string)}
              </h1>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                  iso.valid
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-red-200 bg-red-50 text-red-700'
                }`}
              >
                <CheckCircle2 className="h-3 w-3" />
                {iso.valid ? 'ISO 6346 OK' : iso.message}
              </span>
              {currentVisit && <StatusChip status={currentVisit.status as string} />}
              {currentVisit && <GradeChip grade={currentVisit.grade as string | null} />}
              <LocationChip slotCode={slotObj?.code ?? null} tier={placement?.tier as number | null} size="md" />
            </div>
            <p className="text-xs text-slate-500">
              {ownerObj?.name ?? 'Unknown line'} · ISO {String(container.iso_code ?? '—')} · Visits: {String(container.visit_count ?? 0)}
              {currentVisit?.in_at ? ` · Gate In ${formatIstDateTime(currentVisit.in_at as string)} IST` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeReleaseLetter?.id && (
              <Link
                href={`/release-orders?tab=letters&letter=${encodeURIComponent(activeReleaseLetter.id)}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-800 hover:bg-sky-100"
              >
                <FileText className="h-3.5 w-3.5" />
                {activeReleaseLetter.number ?? 'Release Letter'}
              </Link>
            )}
            {currentVisit && !currentVisit.out_at && currentVisit.status !== 'On hold' && !activeReleaseLetter?.id && (
              <Link
                href={`/release-orders?tab=letters&new=1&containers=${encodeURIComponent(String(container.number))}`}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <FileText className="h-3.5 w-3.5 text-[#E88B2A]" /> Release letter
              </Link>
            )}
            {currentVisit && (
              <ZipDownloadButton
                url={`/api/docs/container-bundle/${encodeURIComponent(currentVisit.id as string)}`}
                fallbackFilename={`${String(container.number)}_reports_and_photos.zip`}
                label="Download ZIP (Reports + Photos)"
                onError={(msg) => setActionNote(`ZIP error: ${msg}`)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628] transition hover:opacity-95 disabled:opacity-50"
              />
            )}
            {currentVisit && !currentVisit.out_at && (
              <button
                type="button"
                onClick={() => void handleHoldToggle()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
              >
                {currentVisit.status === 'On hold' ? (
                  <>
                    <Unlock className="h-3.5 w-3.5 text-emerald-600" /> Release hold
                  </>
                ) : (
                  <>
                    <Lock className="h-3.5 w-3.5 text-amber-600" /> Place on hold
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {actionNote && (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {actionNote}
          </div>
        )}

        {openFlags.length > 0 && (
          <div className="mt-4 space-y-2">
            {openFlags.map((fl) => (
              <div
                key={fl.id as string}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
              >
                <span className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                  <strong>Returning container flag:</strong> {String(fl.kind)} — {String(fl.note || '—')}
                </span>
                <button
                  type="button"
                  onClick={() => void handleClearFlag(fl.id as string)}
                  className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold hover:bg-amber-100"
                >
                  Clear flag
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-[#E2DBD0] pb-2 dark:border-slate-800">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === t
                ? 'bg-[#0A1628] text-white dark:bg-[#E88B2A] dark:text-[#0A1628]'
                : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300'
            }`}
          >
            {t}
          </button>
        ))}
      </div>

      {/* Tab Body */}
      <div className="rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        {tab === 'Overview' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-100 bg-[#F9F7F3] p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60">
              <div className="text-slate-500">Tare / Max Gross</div>
              <div className="font-mono-code mt-1 font-semibold">
                {container.tare_kg ?? '—'} kg / {container.max_gross_kg ?? '—'} kg
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-[#F9F7F3] p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60">
              <div className="text-slate-500">Cleanliness</div>
              <div className="mt-1 font-semibold">{String(currentVisit?.cleanliness ?? '—')}</div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-[#F9F7F3] p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60">
              <div className="text-slate-500">Photo status</div>
              <div className="mt-1">
                <StatusChip status={String(currentVisit?.photo_status ?? 'none')} />
              </div>
            </div>
            <div className="rounded-lg border border-slate-100 bg-[#F9F7F3] p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60">
              <div className="text-slate-500">Accrued charges</div>
              <div className="font-mono-code mt-1 font-semibold tabular-nums">
                {formatInrFromPaise(totalChargesPaise)}
              </div>
            </div>
          </div>
        )}

        {tab === 'Photos' && (
          photos.length === 0 ? (
            <EmptyTableState
              title="No photos uploaded yet"
              description="Photos uploaded from the surveyor phone or desk camera will appear here with 1-hour private signed URLs."
            />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {photos.map((ph) => (
                <div key={ph.id as string} className="overflow-hidden rounded-lg border border-[#E2DBD0] dark:border-slate-700">
                  {ph.signed_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={ph.signed_url} alt={String(ph.slot_code)} className="h-40 w-full object-cover" />
                  ) : (
                    <div className="flex h-40 items-center justify-center bg-slate-100 text-xs text-slate-400">
                      Preview unavailable
                    </div>
                  )}
                  <div className="p-2 text-[11px]">
                    <div className="font-semibold capitalize">{String(ph.slot_code).replace(/_/g, ' ')}</div>
                    <div className="font-mono-code text-slate-500">{formatIstDateTime(ph.taken_at as string)}</div>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'Surveys' && (
          surveys.length === 0 ? (
            <EmptyTableState title="No surveys recorded for this visit" />
          ) : (
            <div className="space-y-2 text-xs">
              {surveys.map((sv) => (
                <div key={sv.id as string} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 p-3 dark:border-slate-800">
                  <div>
                    <div className="font-semibold">
                      {String(sv.kind)} · {String(sv.mode).toUpperCase()} {sv.number ? `· ${String(sv.number)}` : ''}
                    </div>
                    <div className="text-slate-500">{String(sv.remarks || 'No remarks')}</div>
                    {String((sv as Record<string, unknown>).backup_ref ?? '') ? (
                      <div className="mt-1 inline-block rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                        {String((sv as Record<string, unknown>).backup_ref)}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <GradeChip grade={sv.grade as string} />
                    <span className="font-mono-code text-slate-500">{formatIstDateTime(sv.occurred_at as string)}</span>
                    <a
                      href={`/api/docs/survey/${encodeURIComponent(sv.id as string)}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-md border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      View PDF
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'M&R & Wash' && (
          <div className="space-y-4 text-xs">
            <div>
              <h3 className="mb-2 font-semibold">Washing ({washJobs.length})</h3>
              {washJobs.length === 0 ? (
                <p className="text-slate-400">No wash jobs.</p>
              ) : (
                washJobs.map((w) => (
                  <div key={w.id as string} className="mb-1.5 flex items-center justify-between rounded-lg border border-slate-100 p-2.5 dark:border-slate-800">
                    <span>{String(w.wash_type_code)} · {String(w.certificate_no ?? '—')}</span>
                    <StatusChip status={String(w.status)} />
                  </div>
                ))
              )}
            </div>
            <div>
              <h3 className="mb-2 font-semibold">Estimates ({estimates.length})</h3>
              {estimates.length === 0 ? (
                <p className="text-slate-400">No M&amp;R estimates.</p>
              ) : (
                estimates.map((e) => (
                  <div key={e.id as string} className="mb-1.5 flex items-center justify-between rounded-lg border border-slate-100 p-2.5 dark:border-slate-800">
                    <span className="font-mono-code">{String(e.number)} · {formatInrFromPaise(Number(e.total_paise ?? 0))}</span>
                    <StatusChip status={String(e.status)} />
                  </div>
                ))
              )}
            </div>
            <div>
              <h3 className="mb-2 font-semibold">Reefer PTI ({ptiChecks.length})</h3>
              {ptiChecks.length === 0 ? (
                <p className="text-slate-400">No PTI checks.</p>
              ) : (
                ptiChecks.map((p) => (
                  <div key={p.id as string} className="mb-1.5 flex items-center justify-between rounded-lg border border-slate-100 p-2.5 dark:border-slate-800">
                    <span>{String(p.certificate_no ?? 'PTI')} · {formatIstDateTime(p.checked_at as string)}</span>
                    <StatusChip status={String(p.result)} />
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'Charges' && (
          charges.length === 0 ? (
            <EmptyTableState title="No charges posted yet" />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                  <tr>
                    <th className="p-2 text-left">Head</th>
                    <th className="p-2 text-left">SAC</th>
                    <th className="p-2 text-right">Qty</th>
                    <th className="p-2 text-right">Rate</th>
                    <th className="p-2 text-right">Taxable</th>
                    <th className="p-2 text-right">GST</th>
                    <th className="p-2 text-right">Total</th>
                    <th className="p-2 text-left">Bill To</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {charges.map((ch) => {
                    const row = ch as Record<string, unknown>;
                    return (
                      <tr key={String(row.charge_id ?? row.id)}>
                        <td className="p-2 font-medium">{String(row.charge_code ?? '—')}</td>
                        <td className="font-mono-code p-2">{String(row.sac ?? '—')}</td>
                        <td className="font-mono-code p-2 text-right tabular-nums">{String(row.qty ?? 1)}</td>
                        <td className="font-mono-code p-2 text-right tabular-nums">{formatInrFromPaise(Number(row.rate_paise ?? 0))}</td>
                        <td className="font-mono-code p-2 text-right tabular-nums">{formatInrFromPaise(Number(row.taxable_paise ?? 0))}</td>
                        <td className="font-mono-code p-2 text-right tabular-nums">{formatInrFromPaise(Number(row.gst_paise ?? 0))}</td>
                        <td className="font-mono-code p-2 text-right font-semibold tabular-nums">{formatInrFromPaise(Number(row.total_paise ?? 0))}</td>
                        <td className="p-2">{String(row.bill_to_name ?? row.bill_to ?? '—')}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}

        {tab === 'Movements' && (
          gateTxs.length === 0 ? (
            <EmptyTableState title="No gate movements recorded" />
          ) : (
            <div className="space-y-2 text-xs">
              {gateTxs.map((tx) => (
                <div key={tx.id as string} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 p-3 dark:border-slate-800">
                  <div>
                    <div className="font-semibold uppercase">Gate {String(tx.direction)}</div>
                    <div className="text-slate-500">
                      Truck {String(tx.truck_no || '—')} · Driver {String(tx.driver_name || '—')}
                      {tx.gate_pass_no ? ` · GP: ${String(tx.gate_pass_no)}` : ''}
                      {tx.eir_no ? ` · EIR: ${String(tx.eir_no)}` : ''}
                    </div>
                    {String((tx as Record<string, unknown>).backup_ref ?? '') ? (
                      <div className="mt-1 inline-block rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900">
                        {String((tx as Record<string, unknown>).backup_ref)}
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {tx.gate_pass_no ? (
                      <a
                        href={`/api/docs/gatepass/${encodeURIComponent(String(tx.gate_pass_no))}`}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-md border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        Gate Pass PDF
                      </a>
                    ) : null}
                    {tx.eir_no ? (
                      <a
                        href={`/api/docs/eir/${encodeURIComponent(String(tx.eir_no))}`}
                        target="_blank"
                        rel="noreferrer"
                        className="rounded-md border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] font-semibold text-[#0A1628] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                      >
                        EIR PDF
                      </a>
                    ) : null}
                    <span className="font-mono-code text-slate-500">{formatIstDateTime(tx.occurred_at as string)}</span>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {tab === 'Visits' && (
          <div className="space-y-2 text-xs">
            {visits.map((v) => (
              <div key={v.id as string} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 p-3 dark:border-slate-800">
                <div>
                  <span className="font-mono-code">{formatIstDateTime(v.in_at as string)}</span>
                  <span className="mx-1.5 text-slate-400">→</span>
                  <span className="font-mono-code">{v.out_at ? formatIstDateTime(v.out_at as string) : 'Open'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <GradeChip grade={v.grade as string | null} />
                  <StatusChip status={v.status as string} />
                  <ZipDownloadButton
                    url={`/api/docs/container-bundle/${encodeURIComponent(v.id as string)}`}
                    fallbackFilename={`${String(container.number)}_reports_and_photos.zip`}
                    onError={(msg) => setActionNote(`ZIP error: ${msg}`)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
