'use client';

import { Suspense, useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, FileText, KeyRound, Lock, Map, Save, ShieldCheck, Smartphone, Upload, UserPlus } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { ReleaseLetterSettingsCard } from '@/components/settings/release-letter-settings-card';
import { SecuritySettingsCard } from '@/components/settings/security-settings-card';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { FullExcelDownloadButton } from '@/components/ui/full-excel-download-button';
import { StatusChip } from '@/components/ui/status-chip';
import { useSettingsData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { syncSend } from '@/lib/sync';

type SettingsTab = 'company' | 'release-letter' | 'layouts' | 'devices' | 'roles' | 'security';

function SettingsInner() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { activeDepotId, activeMembership } = useDepotSession();
  const companyId = activeMembership?.company_id ?? null;
  const q = useSettingsData(activeDepotId, companyId);

  const initialTab = searchParams.get('tab');
  const [tab, setTab] = useState<SettingsTab>(
    initialTab === 'roles' ||
      initialTab === 'devices' ||
      initialTab === 'layouts' ||
      initialTab === 'release-letter' ||
      initialTab === 'security'
      ? initialTab
      : 'company'
  );
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  // Company & Depot state
  const [legalName, setLegalName] = useState('');
  const [gstin, setGstin] = useState('');
  const [pan, setPan] = useState('');
  const [stateCode, setStateCode] = useState('24');
  const [depotAddress, setDepotAddress] = useState('');
  const [publishedUrl, setPublishedUrl] = useState('');
  const [gatePassCopies, setGatePassCopies] = useState<'driver_only' | 'two_per_a4'>('driver_only');
  const [quickThreshold, setQuickThreshold] = useState('4');
  const [photosDueHours, setPhotosDueHours] = useState('24');
  const [apptCap, setApptCap] = useState('10');

  // Layout import state
  const [layoutJson, setLayoutJson] = useState('');

  // Device registration
  const [regCode, setRegCode] = useState('');

  // Create staff account (one-click — no Auth UUID copy-paste needed)
  const [newFullName, setNewFullName] = useState('');
  const [newLoginId, setNewLoginId] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPin, setNewPin] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState('surveyor');
  const [newPartyId, setNewPartyId] = useState('');
  const [creatingUser, setCreatingUser] = useState(false);
  const [pinDrafts, setPinDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const comp = q.data?.company;
    const dep = q.data?.depot;
    if (!comp || !dep) return;
    setLegalName(comp.legal_name);
    setGstin(comp.gstin ?? '');
    setPan(comp.pan ?? '');
    setStateCode(comp.state_code);
    setDepotAddress(dep.address ?? '');
    setPublishedUrl(dep.published_app_url ?? '');
    const s = dep.settings ?? {};
    setGatePassCopies(s.gate_pass_copies === 'two_per_a4' ? 'two_per_a4' : 'driver_only');
    setQuickThreshold(String(s.quick_survey_queue_threshold ?? 4));
    setPhotosDueHours(String(s.photos_due_hours ?? 24));
    setApptCap(String(s.appointment_hourly_cap ?? 10));
  }, [q.data?.company, q.data?.depot]);

  if (q.isLoading) return <PageSkeleton title="Depot Settings" />;
  if (q.error || !q.data) {
    return <ErrorBanner message="Unable to load depot settings." onRetry={() => void q.refetch()} />;
  }

  const { company, depot, layouts, devices, members, roles, parties } = q.data;

  async function handleSaveCompany(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId) return;
    setErrMsg(null);
    await syncSend(
      'admin.update_company',
      {
        legal_name: legalName.trim(),
        gstin: gstin.trim().toUpperCase() || null,
        pan: pan.trim().toUpperCase() || null,
        state_code: stateCode.trim() || '24',
        depot_address: depotAddress.trim(),
        published_app_url: publishedUrl.trim() || null,
        depot_settings: {
          gate_pass_copies: gatePassCopies,
          quick_survey_queue_threshold: Number(quickThreshold) || 4,
          photos_due_hours: Number(photosDueHours) || 24,
          appointment_hourly_cap: Number(apptCap) || 10,
        },
      },
      { depotId: activeDepotId, baseVersion: company.version }
    );
    setNote('Company & depot settings queued with optimistic version check.');
  }

  async function handleLayoutImport(mode: 'dry_run' | 'apply') {
    if (!activeDepotId) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(layoutJson) as Record<string, unknown>;
    } catch {
      setErrMsg('Invalid JSON. Paste a valid yard layout JSON containing a "blocks" array.');
      return;
    }
    if (!Array.isArray(parsed.blocks)) {
      setErrMsg('Layout JSON must contain a top-level "blocks" array.');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'yard.import_layout',
      { mode, layout: parsed },
      { depotId: activeDepotId }
    );
    setNote(
      mode === 'dry_run'
        ? 'Dry-run validation queued — check the command sync log for block/slot/TEU summary.'
        : 'Layout import queued as a draft version (activate it below once ready).'
    );
  }

  async function handleActivateLayout(layoutId: string) {
    if (!activeDepotId) return;
    await syncSend('yard.activate_layout', { layout_id: layoutId }, { depotId: activeDepotId });
    setNote('Layout activation queued — server rejects if any occupied slot would disappear.');
  }

  async function handleRegisterDevice(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !regCode.trim()) return;
    await syncSend('device.register', { code: regCode.trim() }, { depotId: activeDepotId });
    setRegCode('');
    setNote('Device registration queued (issues initial 200-number offline block).');
  }

  async function handleRevokeDevice(deviceId: string) {
    if (!activeDepotId) return;
    await syncSend(
      'device.revoke',
      { device_id: deviceId, reason: 'Revoked from Settings console' },
      { depotId: activeDepotId }
    );
    setNote('Device revocation queued — active PIN sessions will be closed.');
  }

  async function handleRequestBlock(deviceId: string) {
    if (!activeDepotId) return;
    await syncSend(
      'numbers.request_block',
      { device_id: deviceId, doc_type: 'GP_IN', size: 200 },
      { depotId: activeDepotId }
    );
    setNote('Offline GP_IN number block (200) queued for device.');
  }

  async function handleCreateStaffAccount(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !newFullName.trim() || !newLoginId.trim() || !newPassword) return;
    if (newPin && newPin.length !== 6) {
      setErrMsg('Passkey must be exactly 6 digits (or leave blank to set later).');
      return;
    }
    setCreatingUser(true);
    setErrMsg(null);
    setNote(null);
    try {
      const resp = await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          depotId: activeDepotId,
          fullName: newFullName.trim(),
          loginId: newLoginId.trim(),
          password: newPassword,
          role: newRole,
          pin: newPin || undefined,
          phone: newPhone.trim() || undefined,
          partyId: newPartyId || null,
        }),
      });
      const data = (await resp.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        login_id?: string;
        role?: string;
        pin_set?: boolean;
        pin_warning?: string;
      } | null;

      if (!resp.ok || !data?.ok) {
        setErrMsg(data?.error ?? 'Could not create staff account.');
        return;
      }

      const createdName = newFullName.trim();
      setNewFullName('');
      setNewLoginId('');
      setNewPassword('');
      setNewPin('');
      setNewPhone('');
      setNewPartyId('');
      await queryClient.invalidateQueries({ queryKey: ['settings-data', activeDepotId, companyId] });
      setNote(
        data.pin_warning
          ? `Created ${createdName} (Login ID: ${data.login_id}). Note: ${data.pin_warning}`
          : `Created ${createdName} (Login ID: ${data.login_id} · Role: ${data.role}${
              data.pin_set ? ' · 6-digit passkey active' : ''
            }). They can sign in now.`
      );
    } finally {
      setCreatingUser(false);
    }
  }

  async function handleToggleMember(userId: string, role: string, currentActive: boolean, partyId: string | null) {
    if (!activeDepotId) return;
    await syncSend(
      'admin.set_membership',
      { user_id: userId, role, active: !currentActive, party_id: partyId },
      { depotId: activeDepotId }
    );
    setNote(`Membership update queued (${!currentActive ? 'activated' : 'disabled'}).`);
  }

  async function handleSetUserPin(userId: string, fullName: string) {
    if (!activeDepotId) return;
    const raw = (pinDrafts[userId] ?? '').replace(/\D/g, '');
    if (raw.length !== 6) {
      setErrMsg(`Passkey for ${fullName} must be exactly 6 digits.`);
      return;
    }
    setErrMsg(null);
    await syncSend(
      'admin.set_pin',
      { user_id: userId, pin: raw },
      { depotId: activeDepotId }
    );
    setPinDrafts((prev) => ({ ...prev, [userId]: '' }));
    setNote(`6-digit passkey queued for ${fullName}. (PIN is bcrypt-hashed in Postgres; never stored in logs.)`);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Settings</h1>
          <p className="text-xs text-slate-500">
            Depot configuration ({depot.code}), print defaults, data-driven yard layouts, devices, and RBAC memberships
          </p>
        </div>
        <Link href="/device" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900">
          <KeyRound className="h-3.5 w-3.5 text-[#E88B2A]" /> PIN Unlock Screen
        </Link>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      <div className="flex flex-wrap gap-1.5">
        {([
          { key: 'company', label: 'Company & Print Settings', icon: Save },
          { key: 'release-letter', label: 'Release letter', icon: FileText },
          { key: 'layouts', label: `Yard Layouts (${layouts.length})`, icon: Map },
          { key: 'devices', label: `Devices & Blocks (${devices.length})`, icon: Smartphone },
          { key: 'roles', label: `Users & Roles (${members.length})`, icon: ShieldCheck },
          { key: 'security', label: 'Security', icon: Lock },
        ] as const).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={
                tab === t.key
                  ? 'inline-flex items-center gap-1.5 rounded-lg bg-[#0A1628] px-3 py-1.5 text-xs font-semibold text-white'
                  : 'inline-flex items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3 py-1.5 text-xs text-slate-700 hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
              }
            >
              <Icon className="h-3.5 w-3.5" /> {t.label}
            </button>
          );
        })}
      </div>

      {tab === 'company' && (
        <div className="space-y-4">
        <form onSubmit={handleSaveCompany} className="space-y-4 rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Legal Company Name</label>
              <input required value={legalName} onChange={(e) => setLegalName(e.target.value)} className="h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">GSTIN</label>
              <input value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">PAN / State Code</label>
              <div className="grid grid-cols-3 gap-1.5">
                <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="PAN" className="font-mono-code col-span-2 h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
                <input value={stateCode} onChange={(e) => setStateCode(e.target.value)} placeholder="24" maxLength={2} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Depot Address</label>
              <input value={depotAddress} onChange={(e) => setDepotAddress(e.target.value)} className="h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Published App URL (for QR)</label>
              <input value={publishedUrl} onChange={(e) => setPublishedUrl(e.target.value)} placeholder="https://..." className="h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Gate Pass Print Layout</label>
              <select value={gatePassCopies} onChange={(e) => setGatePassCopies(e.target.value as 'driver_only' | 'two_per_a4')} className="h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
                <option value="driver_only">Driver copy only (default)</option>
                <option value="two_per_a4">2 copies per A4</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Quick Survey Queue Threshold</label>
              <input type="number" min={1} value={quickThreshold} onChange={(e) => setQuickThreshold(e.target.value)} className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500">Photos Due (h)</label>
                <input type="number" min={1} value={photosDueHours} onChange={(e) => setPhotosDueHours(e.target.value)} className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500">Appt Cap/hr</label>
                <input type="number" min={1} value={apptCap} onChange={(e) => setApptCap(e.target.value)} className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-[#E2DBD0] pt-3 dark:border-slate-800">
            <span className="font-mono-code text-[11px] text-slate-500">
              Company version v{company.version} · {company.is_demo ? 'DEMO mode' : 'PRODUCTION mode'}
            </span>
            <button type="submit" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-5 text-xs font-semibold text-[#0A1628]">
              <Save className="h-3.5 w-3.5" /> Save Settings
            </button>
          </div>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2DBD0] bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <div className="max-w-xl">
            <div className="text-sm font-semibold text-[#0A1628] dark:text-slate-100">
              Full Software Data Export (Excel .xlsx)
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Download all depot records in a single multi-sheet Excel workbook (Summary, Empty Stock,
              Containers, Visits, Gate Transactions, Surveys, Damages, Washing, M&amp;R, PTI,
              Release Orders &amp; Letters, Charges, Invoices, Payments, LOLO Register, Parties,
              Tariffs, Contracts, Equipment, Documents &amp; EDI). Money formatted in INR, dates in IST.
            </p>
          </div>
          <FullExcelDownloadButton
            depotId={activeDepotId}
            label="Download Full Data (.xlsx)"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50"
            onSuccess={(filename) => {
              setErrMsg(null);
              setNote(`Downloaded full depot Excel workbook: ${filename}`);
            }}
            onError={(msg) => setErrMsg(msg)}
          />
        </div>
        </div>
      )}

      {tab === 'release-letter' && activeDepotId && (
        <ReleaseLetterSettingsCard
          depotId={activeDepotId}
          initialRaw={depot.settings?.release_letter}
          onSaved={(msg) => setNote(msg)}
        />
      )}

      {tab === 'security' && (
        <SecuritySettingsCard onSaved={(msg) => setNote(msg)} />
      )}

      {tab === 'layouts' && (
        <div className="space-y-4">
          <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <div className="text-sm font-semibold">Import Yard Layout JSON</div>
            <textarea
              rows={6}
              value={layoutJson}
              onChange={(e) => setLayoutJson(e.target.value)}
              placeholder='Paste layout JSON (e.g. yard-layout-for-software.json with {"name": "...", "blocks": [...]})'
              className="font-mono-code w-full rounded-lg border border-[#E2DBD0] p-3 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void handleLayoutImport('dry_run')} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] px-3.5 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700">
                <CheckCircle2 className="h-3.5 w-3.5" /> Dry Run Validation
              </button>
              <button type="button" onClick={() => void handleLayoutImport('apply')} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 text-xs font-semibold text-[#0A1628]">
                <Upload className="h-3.5 w-3.5" /> Import Draft Layout
              </button>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
              Layout Versions ({layouts.length})
            </div>
            {layouts.length === 0 ? (
              <EmptyTableState title="No yard layouts imported yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Version / Name</th>
                      <th className="px-3 py-2 font-semibold">Plot (m) / Tiers</th>
                      <th className="px-3 py-2 font-semibold">SHA-256</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 font-semibold">Activated (IST)</th>
                      <th className="px-3 py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {layouts.map((l) => (
                      <tr key={l.id}>
                        <td className="px-3 py-2 font-medium">v{l.version} · {l.name}</td>
                        <td className="font-mono-code px-3 py-2">{l.plot_w_m ?? '—'}×{l.plot_l_m ?? '—'}m · {l.default_max_tiers}T</td>
                        <td className="font-mono-code px-3 py-2 text-slate-500">{l.sha256.slice(0, 12)}…</td>
                        <td className="px-3 py-2"><StatusChip status={l.status} /></td>
                        <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(l.activated_at)}</td>
                        <td className="px-3 py-2 text-right">
                          {l.status !== 'active' && (
                            <button type="button" onClick={() => void handleActivateLayout(l.id)} className="rounded bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white">
                              Activate
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'devices' && (
        <div className="space-y-4">
          <form onSubmit={handleRegisterDevice} className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
            <input required value={regCode} onChange={(e) => setRegCode(e.target.value)} placeholder="One-time device registration code" className="font-mono-code h-10 min-w-[240px] flex-1 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <button type="submit" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
              <Smartphone className="h-3.5 w-3.5" /> Register Device
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            {devices.length === 0 ? (
              <EmptyTableState title="No devices registered yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Label / Kind</th>
                      <th className="px-3 py-2 font-semibold">Last Seen (IST)</th>
                      <th className="px-3 py-2 font-semibold">Version / Storage</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {devices.map((d) => (
                      <tr key={d.id}>
                        <td className="px-3 py-2 font-medium">{d.label} <span className="font-mono-code text-[11px] uppercase text-slate-500">({d.kind})</span></td>
                        <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(d.last_seen_at)}</td>
                        <td className="font-mono-code px-3 py-2">{d.app_version ?? '—'} · {d.storage_persisted ? 'Persisted' : 'Standard'}</td>
                        <td className="px-3 py-2"><StatusChip status={d.revoked_at ? 'cancelled' : 'active'} /></td>
                        <td className="px-3 py-2 text-right">
                          {!d.revoked_at && (
                            <div className="inline-flex gap-1.5">
                              <button type="button" onClick={() => void handleRequestBlock(d.id)} className="rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700">
                                +200 Block
                              </button>
                              <button type="button" onClick={() => void handleRevokeDevice(d.id)} className="rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700">
                                Revoke
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'roles' && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateStaffAccount}
            className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <div>
              <h2 className="text-sm font-semibold">Create Staff Account</h2>
              <p className="text-[11px] text-slate-500">
                Give your surveyor or clerk a simple User ID (like <code className="font-mono-code">staff1</code>), password, and 6-digit passkey — no UUIDs required.
              </p>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <input
                required
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="Full name"
                className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                required
                value={newLoginId}
                onChange={(e) => setNewLoginId(e.target.value)}
                placeholder="User ID or Email (e.g. staff1)"
                className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                required
                type="password"
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Password (min 6 chars)"
                className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6-digit passkey (optional)"
                className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs tracking-widest dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value)}
                className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                {roles.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.code}
                  </option>
                ))}
              </select>
              <input
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                placeholder="Phone (optional)"
                className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                value={newPartyId}
                onChange={(e) => setNewPartyId(e.target.value)}
                className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">Party scope (portal only)</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.short_name ?? p.name} ({p.kind})
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={creatingUser}
                className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] disabled:opacity-60"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {creatingUser ? 'Creating…' : 'Create Account'}
              </button>
            </div>
          </form>

          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
              Depot Memberships ({members.length})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Name / User ID</th>
                    <th className="px-3 py-2 font-semibold">Role</th>
                    <th className="px-3 py-2 font-semibold">Phone</th>
                    <th className="px-3 py-2 font-semibold">6-Digit Passkey</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {members.map((m) => (
                    <tr key={m.id}>
                      <td className="px-3 py-2">
                        <div className="font-medium">{m.full_name}</div>
                        <div className="font-mono-code text-[10px] text-slate-500">{m.user_id}</div>
                      </td>
                      <td className="font-mono-code px-3 py-2 font-semibold">{m.role}</td>
                      <td className="font-mono-code px-3 py-2">{m.phone ?? '—'}</td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={6}
                            placeholder="6 digits"
                            value={pinDrafts[m.user_id] ?? ''}
                            onChange={(e) =>
                              setPinDrafts((prev) => ({
                                ...prev,
                                [m.user_id]: e.target.value.replace(/\D/g, '').slice(0, 6),
                              }))
                            }
                            aria-label={`6-digit passkey for ${m.full_name}`}
                            className="font-mono-code h-8 w-20 rounded border border-[#E2DBD0] bg-white px-2 text-xs tracking-widest dark:border-slate-700 dark:bg-slate-800"
                          />
                          <button
                            type="button"
                            disabled={(pinDrafts[m.user_id] ?? '').length !== 6}
                            onClick={() => void handleSetUserPin(m.user_id, m.full_name)}
                            className="h-8 rounded bg-[#0A1628] px-2 text-[11px] font-semibold text-white hover:bg-[#162742] disabled:opacity-40"
                          >
                            Set PIN
                          </button>
                        </div>
                      </td>
                      <td className="px-3 py-2"><StatusChip status={m.active ? 'active' : 'cancelled'} /></td>
                      <td className="px-3 py-2 text-right">
                        <button type="button" onClick={() => void handleToggleMember(m.user_id, m.role, m.active, m.party_id)} className="rounded border border-[#E2DBD0] px-2.5 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700">
                          {m.active ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
              RBAC Roles Catalog ({roles.length})
            </div>
            <div className="grid grid-cols-1 gap-2 p-4 sm:grid-cols-2 lg:grid-cols-3">
              {roles.map((r) => (
                <div key={r.code} className="rounded-lg border border-[#E2DBD0] bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
                  <div className="font-mono-code text-xs font-bold">{r.code}</div>
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-200">{r.name}</div>
                  {r.description && <p className="mt-1 text-[11px] text-slate-500">{r.description}</p>}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Depot Settings" />}>
      <SettingsInner />
    </Suspense>
  );
}
