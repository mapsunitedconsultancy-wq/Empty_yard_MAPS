'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ClipboardPaste,
  Download,
  FileCheck2,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { ReleaseLetterRow } from '@/lib/data';
import { istDateKey } from '@/lib/domain/dates';
import { formatContainerNo, normalizeContainerNo } from '@/lib/domain/iso6346';
import { formatLineDisplayName } from '@/lib/domain/lines';
import {
  addIstDays,
  buildReleaseLetterFilename,
  buildReleaseLetterSubject,
  cleanOptionalText,
  isBoxWaitingAtGate,
  mapContainerTypeToShortCode,
  parseAndValidatePastedContainers,
  renderReleaseLetterBody,
  summarizeEmptyPickerReason,
  type LetterheadKind,
  type RejectedPasteItem,
  type ReleaseLetterSettings,
  type YardCandidateBox,
} from '@/lib/domain/release-letter';
import { sendAndWaitForCommand } from '@/lib/sync';
import { ReleaseLetterDocumentPreview } from './release-letter-document-preview';

interface PartyOption {
  id: string;
  kind: string;
  name: string;
  short_name: string | null;
  address: string;
  gstin: string | null;
  contacts: Array<{ phone?: string; email?: string }> | null;
}

interface DepotMeta {
  id: string;
  code: string;
  name: string;
  address: string;
  gstin: string | null;
  pan: string | null;
  companyName: string;
  phone: string | null;
  email: string | null;
}

interface ReleaseLetterBuilderProps {
  depotId: string;
  depot: DepotMeta;
  settings: ReleaseLetterSettings;
  parties: PartyOption[];
  candidates: YardCandidateBox[];
  initialDraft?: ReleaseLetterRow | null;
  initialContainerNos?: string[];
  onClose: () => void;
  onIssuedOrSaved: (letterId?: string, number?: string | null) => void;
}

const TEMPLATE_TOKENS = ['{release_to}', '{charges_by}', '{line}', '{count}', '{depot}'];

export function ReleaseLetterBuilder({
  depotId,
  depot,
  settings,
  parties,
  candidates,
  initialDraft,
  initialContainerNos,
  onClose,
  onIssuedOrSaved,
}: ReleaseLetterBuilderProps) {
  const queryClient = useQueryClient();
  const todayIst = useMemo(() => istDateKey(new Date()), []);
  const linesOnly = useMemo(() => parties.filter((p) => p.kind === 'line'), [parties]);

  const candidateByVisit = useMemo(
    () => new Map(candidates.map((c) => [c.visitId, c])),
    [candidates]
  );
  const candidateByNo = useMemo(
    () => new Map(candidates.map((c) => [normalizeContainerNo(c.containerNo), c])),
    [candidates]
  );

  // Selected container visits (ordered)
  const [selectedVisitIds, setSelectedVisitIds] = useState<string[]>(() => {
    if (initialDraft?.lines?.length) {
      return initialDraft.lines.map((l) => l.visit_id);
    }
    if (initialContainerNos?.length) {
      const seen = new Set<string>();
      const ids: string[] = [];
      for (const raw of initialContainerNos) {
        const box = candidateByNo.get(normalizeContainerNo(raw));
        if (box && !seen.has(box.visitId) && !box.outAt && box.status !== 'On hold') {
          seen.add(box.visitId);
          ids.push(box.visitId);
        }
      }
      return ids;
    }
    return [];
  });

  const [letterId, setLetterId] = useState<string | null>(initialDraft?.id ?? null);
  const [issuedNo, setIssuedNo] = useState<string | null>(initialDraft?.number ?? null);
  const [letterheadKind, setLetterheadKind] = useState<LetterheadKind>(
    initialDraft?.letterhead_kind ?? settings.defaultLetterheadKind
  );
  const [lineId, setLineId] = useState<string>(initialDraft?.line_id ?? '');
  const [toName, setToName] = useState<string>(
    initialDraft?.to_name ?? (settings.defaultToName || depot.name.toUpperCase())
  );
  const [toAddress, setToAddress] = useState<string>(
    initialDraft?.to_address ?? (settings.defaultToAddress || depot.address)
  );
  const [releaseToPartyId, setReleaseToPartyId] = useState<string>(
    initialDraft?.release_to_party_id ?? ''
  );
  const [releaseToName, setReleaseToName] = useState<string>(initialDraft?.release_to_name ?? '');
  const [chargesByPartyId, setChargesByPartyId] = useState<string>(
    initialDraft?.charges_by_party_id ?? ''
  );
  const [chargesByName, setChargesByName] = useState<string>(initialDraft?.charges_by_name ?? '');
  const [chargesByTouched, setChargesByTouched] = useState<boolean>(
    Boolean(initialDraft?.charges_by_name && initialDraft.charges_by_name !== initialDraft.release_to_name)
  );
  const [moreOptionsOpen, setMoreOptionsOpen] = useState<boolean>(false);
  const [letterDate, setLetterDate] = useState<string>(initialDraft?.letter_date ?? todayIst);
  const [validTill, setValidTill] = useState<string>(
    initialDraft?.valid_till ??
      (settings.defaultValidityDays > 0 ? addIstDays(todayIst, settings.defaultValidityDays) : '')
  );
  const [subject, setSubject] = useState<string>(initialDraft?.subject ?? '');
  const [subjectTouched, setSubjectTouched] = useState<boolean>(Boolean(initialDraft?.subject));
  const [body, setBody] = useState<string>(initialDraft?.body ?? '');
  const [bodyTouched, setBodyTouched] = useState<boolean>(Boolean(initialDraft?.body));
  const [closing, setClosing] = useState<string>(initialDraft?.closing ?? settings.closingText);
  const [signatoryName, setSignatoryName] = useState<string>(
    initialDraft?.signatory_name ?? settings.signatoryName
  );
  const [signatoryDesignation, setSignatoryDesignation] = useState<string>(
    initialDraft?.signatory_designation ?? settings.signatoryDesignation
  );
  const [showLocation, setShowLocation] = useState<boolean>(
    initialDraft?.show_location ?? settings.showLocationDefault
  );
  const [createRo, setCreateRo] = useState<boolean>(
    initialDraft?.create_ro ?? settings.createReleaseOrderDefault
  );
  const [moveAllocated, setMoveAllocated] = useState(false);

  // Picker modal & Paste drawer
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState('');
  const [pickerLine, setPickerLine] = useState('');
  const [pickerGrade, setPickerGrade] = useState('');
  const [pickerBlock, setPickerBlock] = useState('');
  const [pickerDraftIds, setPickerDraftIds] = useState<Set<string>>(new Set());

  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [pasteRejected, setPasteRejected] = useState<RejectedPasteItem[]>([]);
  const [pasteAcceptedCount, setPasteAcceptedCount] = useState<number | null>(null);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const selectedBoxes = useMemo(() => {
    return selectedVisitIds
      .map((vid) => candidateByVisit.get(vid))
      .filter((b): b is YardCandidateBox => Boolean(b));
  }, [selectedVisitIds, candidateByVisit]);

  const activeLine = useMemo(
    () => linesOnly.find((p) => p.id === lineId) ?? null,
    [linesOnly, lineId]
  );

  // Auto-suggest line from first selected box if not yet picked
  useEffect(() => {
    if (!lineId && selectedBoxes.length > 0 && selectedBoxes[0]?.lineId) {
      setLineId(selectedBoxes[0].lineId);
    }
  }, [lineId, selectedBoxes]);

  // Auto-update Subject until user manually edits
  useEffect(() => {
    if (!subjectTouched) {
      setSubject(buildReleaseLetterSubject(releaseToName));
    }
  }, [releaseToName, subjectTouched]);

  // Auto-render template body until user manually edits
  useEffect(() => {
    if (!bodyTouched) {
      setBody(
        renderReleaseLetterBody(settings.bodyTemplate, {
          release_to: releaseToName,
          charges_by: chargesByName || releaseToName,
          line: activeLine?.short_name ?? activeLine?.name ?? '',
          count: selectedBoxes.length,
          depot: depot.name,
        })
      );
    }
  }, [
    bodyTouched,
    settings.bodyTemplate,
    releaseToName,
    chargesByName,
    activeLine,
    selectedBoxes.length,
    depot.name,
  ]);

  // Mixed-line grouping & warning
  const lineGroups = useMemo(() => {
    const map = new Map<string, { lineId: string | null; lineName: string; boxes: YardCandidateBox[] }>();
    for (const b of selectedBoxes) {
      const displayName = formatLineDisplayName(b.lineName);
      const key = b.lineId || displayName;
      const cur = map.get(key) ?? { lineId: b.lineId, lineName: displayName === '—' ? 'Unknown' : displayName, boxes: [] };
      cur.boxes.push(b);
      map.set(key, cur);
    }
    return Array.from(map.values());
  }, [selectedBoxes]);

  const lineMixWarning = useMemo(() => {
    if (lineGroups.length < 2) return null;
    const summary = lineGroups.map((g) => `${g.lineName} (${g.boxes.length})`).join(', ');
    return `Selected boxes belong to ${lineGroups.length} lines: ${summary}.`;
  }, [lineGroups]);

  // Keep Charges borne by in sync with Release to unless manually customized
  useEffect(() => {
    if (!chargesByTouched) {
      setChargesByPartyId(releaseToPartyId);
      setChargesByName(releaseToName);
    }
  }, [chargesByTouched, releaseToPartyId, releaseToName]);

  // Auto-suggest line only when all boxes share one shipping line; otherwise keep Mixed (null)
  useEffect(() => {
    if (lineGroups.length === 1 && lineGroups[0]?.lineId && !lineId) {
      setLineId(lineGroups[0].lineId);
    } else if (lineGroups.length > 1 && letterheadKind === 'company' && lineId) {
      setLineId('');
    }
  }, [lineGroups, letterheadKind, lineId]);

  // Warn about any prefilled container numbers that couldn't be added
  const prefillSkipped = useMemo(() => {
    if (!initialContainerNos?.length || initialDraft) return [];
    return parseAndValidatePastedContainers(initialContainerNos.join('\n'), candidateByNo, {
      currentLetterId: letterId,
      moveAllocated,
      allowDamaged: settings.allowDamagedBoxes,
    }).rejected;
  }, [initialContainerNos, initialDraft, candidateByNo, letterId, moveAllocated, settings.allowDamagedBoxes]);

  const previewLines = useMemo(
    () =>
      selectedBoxes.map((b) => ({
        containerNo: b.containerNo,
        typeCode: mapContainerTypeToShortCode(b.isoCode, settings.typeCodeMap, b.sizeFt),
        slotCode: b.slotCode ? `${b.slotCode}-${b.tier ?? 1}` : null,
        depotName: depot.name.toUpperCase(),
      })),
    [selectedBoxes, settings.typeCodeMap, depot.name]
  );

  const pickerBlocks = useMemo(
    () => Array.from(new Set(candidates.map((c) => c.blockCode).filter(Boolean))).sort() as string[],
    [candidates]
  );

  const eligiblePickerBoxes = useMemo(() => {
    const q = pickerSearch.trim().toUpperCase().replace(/\s+/g, '');
    return candidates.filter((b) => {
      if (b.outAt || ['Out', 'Cancelled', 'Missed gate-out'].includes(b.status)) {
        return false;
      }
      if (isBoxWaitingAtGate(b)) return false;
      if (b.status === 'On hold' || b.hasActiveHoldFlag) return false;
      if (
        !settings.allowDamagedBoxes &&
        ['Awaiting estimate', 'Estimate sent', 'Under repair', 'Awaiting re-inspection'].includes(b.status)
      ) {
        return false;
      }
      if (b.activeLetterId && b.activeLetterId !== letterId) return false;
      if (b.allocatedRoId && !moveAllocated) return false;
      if (pickerLine && b.lineId !== pickerLine) return false;
      if (pickerGrade && b.grade !== pickerGrade) return false;
      if (pickerBlock && b.blockCode !== pickerBlock) return false;
      if (q) {
        const hay = `${b.containerNo} ${b.slotCode ?? ''} ${b.lineName ?? ''} ${b.isoCode ?? ''}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [candidates, settings.allowDamagedBoxes, letterId, moveAllocated, pickerLine, pickerGrade, pickerBlock, pickerSearch]);

  const emptyPickerReason = useMemo(
    () =>
      summarizeEmptyPickerReason(candidates, {
        currentLetterId: letterId,
        moveAllocated,
        allowDamaged: settings.allowDamagedBoxes,
      }),
    [candidates, letterId, moveAllocated, settings.allowDamagedBoxes]
  );

  function openPicker() {
    setPickerDraftIds(new Set(selectedVisitIds));
    setPickerOpen(true);
  }

  function applyPickerSelection() {
    setSelectedVisitIds(Array.from(pickerDraftIds));
    setPickerOpen(false);
  }

  function handleMoveRow(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= selectedVisitIds.length) return;
    const copy = selectedVisitIds.slice();
    const tmp = copy[idx]!;
    copy[idx] = copy[target]!;
    copy[target] = tmp;
    setSelectedVisitIds(copy);
  }

  function handleRemoveRow(vid: string) {
    setSelectedVisitIds((prev) => prev.filter((id) => id !== vid));
  }

  function handleApplyPaste() {
    const existingNos = new Set(selectedBoxes.map((b) => normalizeContainerNo(b.containerNo)));
    const parsed = parseAndValidatePastedContainers(pasteText, candidateByNo, {
      currentLetterId: letterId,
      moveAllocated,
      allowDamaged: settings.allowDamagedBoxes,
      existingNumbers: existingNos,
    });
    setPasteRejected(parsed.rejected);
    setPasteAcceptedCount(parsed.accepted.length);
    if (parsed.accepted.length > 0) {
      setSelectedVisitIds((prev) => {
        const set = new Set(prev);
        for (const box of parsed.accepted) set.add(box.visitId);
        return Array.from(set);
      });
    }
  }

  function buildCommandPayload() {
    return {
      letter_id: letterId,
      letterhead_kind: letterheadKind,
      line_id: lineId || null,
      to_name: toName.trim(),
      to_address: toAddress.trim(),
      release_to_party_id: releaseToPartyId || null,
      release_to_name: releaseToName.trim(),
      charges_by_party_id: chargesByPartyId || null,
      charges_by_name: chargesByName.trim(),
      letter_date: letterDate,
      valid_till: validTill || null,
      subject: subject.trim(),
      body: body.trim(),
      closing: closing.trim(),
      signatory_name: signatoryName.trim(),
      signatory_designation: signatoryDesignation.trim(),
      show_location: showLocation,
      create_ro: createRo,
      move_allocated: moveAllocated,
      visit_ids: selectedVisitIds,
    };
  }

  async function handleSaveDraft() {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await sendAndWaitForCommand('letter.save_draft', buildCommandPayload(), { depotId });
      if (res.result?.status === 'rejected') {
        setErrorMsg(`${res.result.code ?? 'REJECTED'}: ${res.result.message ?? 'Could not save draft.'}`);
        return;
      }
      const nextId = typeof res.result?.letter_id === 'string' ? res.result.letter_id : letterId;
      if (nextId) setLetterId(nextId);
      await queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] });
      setStatusMsg(
        res.queued
          ? 'Draft saved locally and queued to sync.'
          : 'Draft saved in Supabase.'
      );
      onIssuedOrSaved(nextId ?? undefined, null);
    } finally {
      setBusy(false);
    }
  }

  async function handleIssueLetter() {
    if (selectedVisitIds.length === 0) {
      setErrorMsg('NO_CONTAINERS: Select at least one Empty In container before issuing.');
      return;
    }
    const effectiveChargesBy = chargesByName.trim() || releaseToName.trim();
    if (!releaseToName.trim() || !effectiveChargesBy) {
      setErrorMsg('MISSING_PARTY: Enter "Release to" before issuing.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const payload = {
        ...buildCommandPayload(),
        charges_by_name: effectiveChargesBy,
        charges_by_party_id: chargesByPartyId || releaseToPartyId || null,
        line_id: lineGroups.length > 1 && letterheadKind === 'company' ? null : lineId || null,
      };
      const res = await sendAndWaitForCommand('letter.issue', payload, { depotId });
      if (res.result?.status === 'rejected') {
        setErrorMsg(`${res.result.code ?? 'REJECTED'}: ${res.result.message ?? 'Could not issue letter.'}`);
        return;
      }
      if (res.queued) {
        setStatusMsg('Release letter queued locally — it will receive its RL number once synced.');
        return;
      }
      const newId = typeof res.result?.letter_id === 'string' ? res.result.letter_id : letterId;
      const newNo = typeof res.result?.number === 'string' ? res.result.number : null;
      setLetterId(newId);
      setIssuedNo(newNo);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['empty-in-candidates', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] }),
      ]);
      if (newId) {
        void fetch(`/api/docs/release-letter/${encodeURIComponent(newId)}`).catch(() => undefined);
      }
      setStatusMsg(`Issued ${newNo ?? 'Release Letter'} and froze contents.`);
      onIssuedOrSaved(newId ?? undefined, newNo);
    } finally {
      setBusy(false);
    }
  }

  async function handleSplitByLine() {
    if (lineGroups.length < 2) return;
    const effectiveChargesBy = chargesByName.trim() || releaseToName.trim();
    if (!releaseToName.trim()) {
      setErrorMsg('MISSING_PARTY: Enter "Release to" before splitting and issuing letters.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const issuedNumbers: string[] = [];
    try {
      for (const grp of lineGroups) {
        const grpBody = bodyTouched
          ? body.trim()
          : renderReleaseLetterBody(settings.bodyTemplate, {
              release_to: releaseToName.trim(),
              charges_by: effectiveChargesBy,
              line: grp.lineName,
              count: grp.boxes.length,
              depot: depot.name,
            });
        const res = await sendAndWaitForCommand(
          'letter.issue',
          {
            ...buildCommandPayload(),
            letter_id: null,
            line_id: grp.lineId,
            charges_by_name: effectiveChargesBy,
            charges_by_party_id: chargesByPartyId || releaseToPartyId || null,
            body: grpBody,
            create_ro: createRo,
            visit_ids: grp.boxes.map((b) => b.visitId),
          },
          { depotId }
        );
        if (res.result?.status === 'rejected') {
          setErrorMsg(
            `${grp.lineName}: ${res.result.code ?? 'REJECTED'} — ${res.result.message ?? 'Could not issue letter.'}`
          );
          return;
        }
        const no = typeof res.result?.number === 'string' ? res.result.number : grp.lineName;
        issuedNumbers.push(no);
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['empty-in-candidates', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] }),
      ]);
      setStatusMsg(`Split and issued ${issuedNumbers.length} letters: ${issuedNumbers.join(', ')}.`);
      onIssuedOrSaved(undefined, issuedNumbers[0] ?? null);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  const isIssuedNow = Boolean(issuedNo);
  const firstLineContact = Array.isArray(activeLine?.contacts) ? activeLine.contacts[0] : null;

  return (
    <div className="space-y-4">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E2DBD0] bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E2DBD0] px-2.5 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>
          <div>
            <h2 className="font-display text-base font-bold text-[#0A1628] dark:text-white">
              {issuedNo ? `Issued ${issuedNo}` : letterId ? 'Edit Release Letter Draft' : 'New Release Letter'}
            </h2>
            <p className="text-[11px] text-slate-500">
              {selectedBoxes.length} Empty In box(es) selected · live A4 preview updates as you type
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isIssuedNow && letterId ? (
            <>
              <a
                href={`/api/docs/release-letter/${encodeURIComponent(letterId)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0A1628] px-3.5 text-xs font-semibold text-white"
              >
                <Printer className="h-3.5 w-3.5" /> Print PDF
              </a>
              <a
                href={`/api/docs/release-letter/${encodeURIComponent(letterId)}?download=1`}
                download={buildReleaseLetterFilename(issuedNo, releaseToName)}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 text-xs font-semibold text-[#0A1628]"
              >
                <Download className="h-3.5 w-3.5" /> Download PDF
              </a>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSaveDraft()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-3.5 text-xs font-semibold hover:border-[#E88B2A] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800"
              >
                <Save className="h-3.5 w-3.5" /> Save Draft
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleIssueLetter()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] hover:opacity-95 disabled:opacity-50"
              >
                <FileCheck2 className="h-3.5 w-3.5" />
                {busy ? 'Issuing…' : 'Issue Release Letter'}
              </button>
            </>
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-800">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
          {statusMsg}
        </div>
      )}
      {prefillSkipped.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <div className="font-semibold">Some pre-selected containers were skipped:</div>
          <ul className="mt-1 list-inside list-disc space-y-0.5 text-[11px]">
            {prefillSkipped.map((r) => (
              <li key={`${r.normalized}-${r.code}`}>
                <span className="font-mono-code font-semibold">{r.normalized}</span>: {r.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Split Screen: Simple Form Left (5 cols) | Live A4 Preview Right (7 cols) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          {/* Step 1: Release to (one search box: saved party or free text) */}
          <div className="space-y-2 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
            <label className="block text-sm font-semibold text-[#0A1628] dark:text-white">
              Release to *
            </label>
            <input
              disabled={isIssuedNow}
              list="rl-release-to-parties"
              value={releaseToName}
              onChange={(e) => {
                const val = e.target.value;
                setReleaseToName(val);
                const match = parties.find((p) => p.name.toLowerCase() === val.trim().toLowerCase());
                setReleaseToPartyId(match?.id ?? '');
              }}
              placeholder="Search saved party or type name…"
              className="h-10 w-full rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <datalist id="rl-release-to-parties">
              {parties.map((p) => (
                <option key={p.id} value={p.name}>
                  {p.kind}
                </option>
              ))}
            </datalist>
            <p className="text-[11px] text-slate-500">
              Defaults: Date today · Company letterhead · To {depot.name} · Charges by {chargesByName || releaseToName || 'Release to'}
            </p>
          </div>

          {/* Containers Picker & List */}
          <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs dark:border-slate-800 dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold">
                Containers ({selectedBoxes.length})
              </div>
              {!isIssuedNow && (
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPasteOpen((v) => !v)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E2DBD0] px-2.5 text-[11px] font-semibold hover:border-[#E88B2A] dark:border-slate-700"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" /> Paste numbers
                  </button>
                  <button
                    type="button"
                    onClick={openPicker}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0A1628] px-2.5 text-[11px] font-semibold text-white"
                  >
                    <Plus className="h-3.5 w-3.5" /> Pick Empty In
                  </button>
                </div>
              )}
            </div>

            {lineMixWarning && (
              <div className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                  <span>{lineMixWarning} Keep one letter with <strong>Line = Mixed</strong>, or split by line.</span>
                </div>
                {!isIssuedNow && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleSplitByLine()}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0A1628] px-3 text-[11px] font-semibold text-white hover:opacity-95 disabled:opacity-50"
                  >
                    Split into {lineGroups.length} letters (1 RO per line)
                  </button>
                )}
              </div>
            )}

            {!isIssuedNow && (
              <label className="flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={moveAllocated}
                  onChange={(e) => setMoveAllocated(e.target.checked)}
                />
                Allow moving boxes already allocated to another release order
              </label>
            )}

            {/* Paste Drawer */}
            {pasteOpen && !isIssuedNow && (
              <div className="space-y-2 rounded-lg border border-[#E2DBD0] bg-[#F9F7F3] p-3 dark:border-slate-700 dark:bg-slate-800/70">
                <textarea
                  rows={4}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder="Paste container numbers separated by commas, spaces, or new lines…"
                  className="font-mono-code w-full rounded-lg border border-[#E2DBD0] bg-white p-2 text-xs dark:border-slate-600 dark:bg-slate-900"
                />
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPasteOpen(false);
                      setPasteRejected([]);
                      setPasteAcceptedCount(null);
                    }}
                    className="text-[11px] text-slate-500 hover:underline"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyPaste}
                    className="rounded-lg bg-[#E88B2A] px-3 py-1.5 text-[11px] font-semibold text-[#0A1628]"
                  >
                    Validate & Add
                  </button>
                </div>
                {pasteAcceptedCount !== null && (
                  <div className="text-[11px] font-medium text-emerald-700">
                    Added {pasteAcceptedCount} valid container(s).
                  </div>
                )}
                {pasteRejected.length > 0 && (
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded border border-red-200 bg-red-50 p-2 text-[11px] text-red-800">
                    <div className="font-semibold">Refused ({pasteRejected.length}):</div>
                    {pasteRejected.map((item, idx) => (
                      <div key={`${item.normalized}-${idx}`} className="flex items-center justify-between gap-2">
                        <span className="font-mono-code font-semibold">{item.normalized || item.raw}</span>
                        <span className="text-right text-[10px]">
                          <strong className="mr-1">{item.code}</strong>
                          {item.reason}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Selected Rows */}
            {selectedBoxes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 px-3 py-6 text-center text-[11px] text-slate-500 dark:border-slate-700">
                No containers added yet. Click <strong>Pick Empty In</strong> or <strong>Paste numbers</strong>.
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto rounded-lg border border-[#E2DBD0] dark:border-slate-700">
                <table className="w-full text-left text-[11px]">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800">
                    <tr>
                      <th className="px-2 py-1.5 font-semibold">#</th>
                      <th className="px-2 py-1.5 font-semibold">Equipment No.</th>
                      <th className="px-2 py-1.5 font-semibold">Type</th>
                      <th className="px-2 py-1.5 font-semibold">Loc</th>
                      {!isIssuedNow && <th className="px-2 py-1.5 text-right font-semibold">Order</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {selectedBoxes.map((b, idx) => (
                      <tr key={b.visitId}>
                        <td className="font-mono-code px-2 py-1.5 text-slate-500">{idx + 1}</td>
                        <td className="px-2 py-1.5">
                          <div className="font-mono-code font-semibold">{formatContainerNo(b.containerNo)}</div>
                          <div className="text-[10px] text-slate-500">{b.lineName ?? '—'} · Gr {b.grade ?? '—'}</div>
                        </td>
                        <td className="font-mono-code px-2 py-1.5">
                          {mapContainerTypeToShortCode(b.isoCode, settings.typeCodeMap, b.sizeFt)}
                        </td>
                        <td className="font-mono-code px-2 py-1.5 text-slate-500">
                          {b.slotCode ? `${b.slotCode}-${b.tier ?? 1}` : '—'}
                        </td>
                        {!isIssuedNow && (
                          <td className="px-2 py-1.5 text-right">
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveRow(idx, -1)}
                                className="rounded p-1 hover:bg-slate-100 disabled:opacity-30"
                                title="Move up"
                              >
                                <ArrowUp className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === selectedBoxes.length - 1}
                                onClick={() => handleMoveRow(idx, 1)}
                                className="rounded p-1 hover:bg-slate-100 disabled:opacity-30"
                                title="Move down"
                              >
                                <ArrowDown className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveRow(b.visitId)}
                                className="rounded p-1 text-red-600 hover:bg-red-50"
                                title="Remove"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Collapsed More Options */}
          <div className="rounded-xl border border-[#E2DBD0] bg-white text-xs dark:border-slate-800 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setMoreOptionsOpen((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800/60"
            >
              <span>More options (letterhead, dates, wording, signatory)</span>
              <span className="text-[11px] text-[#E88B2A]">{moreOptionsOpen ? 'Hide' : 'Show'}</span>
            </button>
            {moreOptionsOpen && (
              <div className="space-y-3 border-t border-[#E2DBD0] p-4 dark:border-slate-800">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isIssuedNow}
                    onClick={() => setLetterheadKind('company')}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                      letterheadKind === 'company'
                        ? 'border-[#0A1628] bg-[#0A1628] text-white'
                        : 'border-[#E2DBD0] bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    Company Letterhead
                  </button>
                  <button
                    type="button"
                    disabled={isIssuedNow}
                    onClick={() => setLetterheadKind('line')}
                    className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                      letterheadKind === 'line'
                        ? 'border-[#0A1628] bg-[#0A1628] text-white'
                        : 'border-[#E2DBD0] bg-white text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    Shipping Line Letterhead
                  </button>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500">Shipping Line</label>
                  <select
                    disabled={isIssuedNow}
                    value={lineId}
                    onChange={(e) => setLineId(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="">{lineGroups.length > 1 ? 'Mixed' : 'Auto from selected boxes'}</option>
                    {linesOnly.map((l) => (
                      <option key={l.id} value={l.id}>
                        {formatLineDisplayName(l)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">Letter Date (IST)</label>
                    <input
                      disabled={isIssuedNow}
                      type="date"
                      value={letterDate}
                      onChange={(e) => setLetterDate(e.target.value)}
                      className="font-mono-code h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-500">Valid Till (optional)</label>
                    <input
                      disabled={isIssuedNow}
                      type="date"
                      value={validTill}
                      onChange={(e) => setValidTill(e.target.value)}
                      className="font-mono-code h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500">To (Depot / Recipient)</label>
                  <input
                    disabled={isIssuedNow}
                    value={toName}
                    onChange={(e) => setToName(e.target.value)}
                    className="h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                  <textarea
                    disabled={isIssuedNow}
                    rows={2}
                    value={toAddress}
                    onChange={(e) => setToAddress(e.target.value)}
                    placeholder="Recipient address (optional)"
                    className="mt-1.5 w-full rounded-lg border border-[#E2DBD0] px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500">Charges Borne By</label>
                  <input
                    disabled={isIssuedNow}
                    list="rl-release-to-parties"
                    value={chargesByName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setChargesByTouched(true);
                      setChargesByName(val);
                      const match = parties.find((p) => p.name.toLowerCase() === val.trim().toLowerCase());
                      setChargesByPartyId(match?.id ?? '');
                    }}
                    placeholder="Defaults to Release to"
                    className="h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] font-semibold text-slate-500">Letter Wording</span>
                  {!isIssuedNow && (
                    <button
                      type="button"
                      onClick={() => {
                        setBodyTouched(false);
                        setSubjectTouched(false);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E88B2A] hover:underline"
                    >
                      <RotateCcw className="h-3 w-3" /> Reset template
                    </button>
                  )}
                </div>

                <input
                  disabled={isIssuedNow}
                  value={subject}
                  onChange={(e) => {
                    setSubjectTouched(true);
                    setSubject(e.target.value);
                  }}
                  placeholder="Subject"
                  className="h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />

                <div>
                  <div className="mb-1 flex flex-wrap gap-1">
                    {!isIssuedNow &&
                      TEMPLATE_TOKENS.map((tok) => (
                        <button
                          key={tok}
                          type="button"
                          onClick={() => {
                            setBodyTouched(true);
                            setBody((prev) => `${prev}${prev ? ' ' : ''}${tok}`);
                          }}
                          className="font-mono-code rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                        >
                          {tok}
                        </button>
                      ))}
                  </div>
                  <textarea
                    disabled={isIssuedNow}
                    rows={4}
                    value={body}
                    onChange={(e) => {
                      setBodyTouched(true);
                      setBody(e.target.value);
                    }}
                    className="w-full rounded-lg border border-[#E2DBD0] px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <input
                  disabled={isIssuedNow}
                  value={closing}
                  onChange={(e) => setClosing(e.target.value)}
                  placeholder="Closing line"
                  className="h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                />

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    disabled={isIssuedNow}
                    value={signatoryName}
                    onChange={(e) => setSignatoryName(e.target.value)}
                    placeholder="Signatory name (optional)"
                    className="h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    disabled={isIssuedNow}
                    value={signatoryDesignation}
                    onChange={(e) => setSignatoryDesignation(e.target.value)}
                    placeholder="Designation"
                    className="h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
                  />
                </div>

                <div className="space-y-1.5 border-t border-[#E2DBD0] pt-2.5 dark:border-slate-800">
                  <label className="flex items-center gap-2">
                    <input
                      disabled={isIssuedNow}
                      type="checkbox"
                      checked={createRo}
                      onChange={(e) => setCreateRo(e.target.checked)}
                    />
                    Create / link Release Order with these exact boxes on issue
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      disabled={isIssuedNow}
                      type="checkbox"
                      checked={showLocation}
                      onChange={(e) => setShowLocation(e.target.checked)}
                    />
                    Include yard location column in equipment table
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: Live A4 Preview */}
        <div className="lg:col-span-7">
          <div className="sticky top-4 rounded-xl border border-[#E2DBD0] bg-[#ECE7DD]/70 p-4 dark:border-slate-800 dark:bg-slate-900/60">
            <ReleaseLetterDocumentPreview
              data={{
                number: issuedNo,
                status: isIssuedNow ? 'issued' : 'draft',
                letterheadKind,
                companyName: depot.companyName,
                depotName: depot.name,
                depotCode: depot.code,
                companyAddress: depot.address,
                companyPhone: depot.phone,
                companyEmail: depot.email,
                companyGstin: depot.gstin,
                lineName: activeLine?.name ?? null,
                lineShortName: activeLine?.short_name ?? null,
                lineAddress: activeLine?.address ?? null,
                linePhone: cleanOptionalText(firstLineContact?.phone) || null,
                lineEmail: cleanOptionalText(firstLineContact?.email) || null,
                lineGstin: activeLine?.gstin ?? null,
                printRefLine: settings.printRefLine,
                toName,
                toAddress,
                releaseToName,
                letterDate,
                validTill: validTill || null,
                subject,
                body,
                closing,
                signatoryName,
                signatoryDesignation,
                stampDataUrl: letterheadKind === 'company' ? settings.stampDataUrl : null,
                signatureDataUrl: letterheadKind === 'company' ? settings.signatureDataUrl : null,
                showLocation,
                lines: previewLines,
              }}
            />
          </div>
        </div>
      </div>

      {/* Empty-In Container Picker Modal */}
      {pickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-[#E2DBD0] px-5 py-3.5 dark:border-slate-800">
              <div>
                <h3 className="font-display text-base font-bold">Pick Empty In Containers</h3>
                <p className="text-[11px] text-slate-500">
                  Showing {eligiblePickerBoxes.length} eligible box(es) currently in yard
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPickerOpen(false)}
                className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2 border-b border-[#E2DBD0] bg-[#F9F7F3] px-5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-800/50">
              <div className="flex min-w-[180px] flex-1 items-center gap-1.5 rounded-lg border border-[#E2DBD0] bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900">
                <Search className="h-3.5 w-3.5 text-slate-400" />
                <input
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="Container no, slot, ISO…"
                  className="w-full bg-transparent text-xs outline-none"
                />
              </div>
              <select
                value={pickerLine}
                onChange={(e) => setPickerLine(e.target.value)}
                className="rounded-lg border border-[#E2DBD0] bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">All Lines</option>
                {linesOnly.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.short_name ?? l.name}
                  </option>
                ))}
              </select>
              <select
                value={pickerGrade}
                onChange={(e) => setPickerGrade(e.target.value)}
                className="rounded-lg border border-[#E2DBD0] bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">All Grades</option>
                <option value="A">Grade A</option>
                <option value="B">Grade B</option>
                <option value="C">Grade C</option>
              </select>
              <select
                value={pickerBlock}
                onChange={(e) => setPickerBlock(e.target.value)}
                className="rounded-lg border border-[#E2DBD0] bg-white px-2 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
              >
                <option value="">All Blocks</option>
                {pickerBlocks.map((bl) => (
                  <option key={bl} value={bl}>
                    Block {bl}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 overflow-y-auto">
              {eligiblePickerBoxes.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500">
                  {pickerSearch || pickerLine || pickerGrade || pickerBlock
                    ? 'No eligible Empty In containers match your filters.'
                    : emptyPickerReason}
                </div>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800">
                    <tr>
                      <th className="w-10 px-3 py-2">
                        <input
                          type="checkbox"
                          checked={
                            eligiblePickerBoxes.length > 0 &&
                            eligiblePickerBoxes.every((b) => pickerDraftIds.has(b.visitId))
                          }
                          onChange={(e) => {
                            const next = new Set(pickerDraftIds);
                            for (const b of eligiblePickerBoxes) {
                              if (e.target.checked) next.add(b.visitId);
                              else next.delete(b.visitId);
                            }
                            setPickerDraftIds(next);
                          }}
                        />
                      </th>
                      <th className="px-3 py-2 font-semibold">Container</th>
                      <th className="px-3 py-2 font-semibold">Type</th>
                      <th className="px-3 py-2 font-semibold">Line</th>
                      <th className="px-3 py-2 font-semibold">Grade</th>
                      <th className="px-3 py-2 font-semibold">Location</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {eligiblePickerBoxes.map((b) => {
                      const checked = pickerDraftIds.has(b.visitId);
                      return (
                        <tr
                          key={b.visitId}
                          onClick={() => {
                            const next = new Set(pickerDraftIds);
                            if (checked) next.delete(b.visitId);
                            else next.add(b.visitId);
                            setPickerDraftIds(next);
                          }}
                          className={`cursor-pointer hover:bg-amber-50/40 dark:hover:bg-slate-800/40 ${
                            checked ? 'bg-amber-50/70 dark:bg-amber-950/20' : ''
                          }`}
                        >
                          <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                const next = new Set(pickerDraftIds);
                                if (checked) next.delete(b.visitId);
                                else next.add(b.visitId);
                                setPickerDraftIds(next);
                              }}
                            />
                          </td>
                          <td className="font-mono-code px-3 py-2 font-semibold">
                            {formatContainerNo(b.containerNo)}
                          </td>
                          <td className="font-mono-code px-3 py-2">
                            {mapContainerTypeToShortCode(b.isoCode, settings.typeCodeMap, b.sizeFt)}
                          </td>
                          <td className="px-3 py-2">{b.lineName ?? '—'}</td>
                          <td className="px-3 py-2">{b.grade ?? '—'}</td>
                          <td className="font-mono-code px-3 py-2">
                            {b.slotCode ? `${b.slotCode}-${b.tier ?? 1}` : '—'}
                          </td>
                          <td className="px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                            {b.allocatedRoNo ? `RO ${b.allocatedRoNo}` : b.status}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-[#E2DBD0] bg-[#F9F7F3] px-5 py-3 text-xs dark:border-slate-800 dark:bg-slate-800/60">
              <span className="font-medium">{pickerDraftIds.size} selected</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setPickerOpen(false)}
                  className="rounded-lg border border-[#E2DBD0] bg-white px-3.5 py-1.5 font-semibold dark:border-slate-700 dark:bg-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={applyPickerSelection}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 py-1.5 font-semibold text-[#0A1628]"
                >
                  <Check className="h-3.5 w-3.5" /> Apply Selection
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
