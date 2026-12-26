'use client';

import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import {
  DEFAULT_TYPE_SHORT_CODE_MAP,
  RL_TYPE_KEYS,
  normalizeReleaseLetterSettings,
  type LetterheadKind,
  type ReleaseLetterSettings,
} from '@/lib/domain/release-letter';
import { syncSend } from '@/lib/sync';

const TOKENS = ['{release_to}', '{charges_by}', '{line}', '{count}', '{depot}'];

function resizeImageToPngDataUrl(file: File, maxDim = 260): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result ?? '');
    };
    reader.readAsDataURL(file);
  });
}

export function ReleaseLetterSettingsCard({
  depotId,
  initialRaw,
  onSaved,
}: {
  depotId: string;
  initialRaw: unknown;
  onSaved: (msg: string) => void;
}) {
  const [form, setForm] = useState<ReleaseLetterSettings>(() =>
    normalizeReleaseLetterSettings(initialRaw)
  );
  const [imgError, setImgError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(normalizeReleaseLetterSettings(initialRaw));
  }, [initialRaw]);

  async function handleImagePick(
    e: ChangeEvent<HTMLInputElement>,
    field: 'stampDataUrl' | 'signatureDataUrl'
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImgError(null);
    try {
      const dataUrl = await resizeImageToPngDataUrl(file, field === 'stampDataUrl' ? 240 : 280);
      if (dataUrl.length > 120_000) {
        setImgError('Image is too large even after resizing. Choose a simpler PNG/JPG.');
        return;
      }
      setForm((prev) => ({ ...prev, [field]: dataUrl }));
    } catch (err) {
      setImgError(err instanceof Error ? err.message : 'Failed to load image.');
    } finally {
      e.target.value = '';
    }
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setImgError(null);
    try {
      await syncSend(
        'letter.settings_update',
        {
          settings: {
            default_letterhead_kind: form.defaultLetterheadKind,
            default_to_name: form.defaultToName.trim(),
            default_to_address: form.defaultToAddress.trim(),
            body_template: form.bodyTemplate.trim(),
            closing_text: form.closingText.trim(),
            signatory_name: form.signatoryName.trim(),
            signatory_designation: form.signatoryDesignation.trim(),
            stamp_data_url: form.stampDataUrl,
            signature_data_url: form.signatureDataUrl,
            show_location_default: form.showLocationDefault,
            create_release_order_default: form.createReleaseOrderDefault,
            print_ref_line: form.printRefLine,
            allow_damaged_boxes: form.allowDamagedBoxes,
            default_validity_days: form.defaultValidityDays,
            type_code_map: form.typeCodeMap,
          },
        },
        { depotId }
      );
      onSaved('Release Letter settings queued to save in Supabase.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={handleSave}
      className="space-y-5 rounded-xl border border-[#E2DBD0] bg-white p-5 text-xs dark:border-slate-800 dark:bg-slate-900"
    >
      <div>
        <h2 className="text-sm font-semibold">Release Letter Settings</h2>
        <p className="mt-0.5 text-[11px] text-slate-500">
          Configure letterhead defaults, body template placeholders, optional stamp/signature images (never required), and container type short codes.
        </p>
      </div>

      {imgError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-700">
          {imgError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Default Letterhead</label>
          <select
            value={form.defaultLetterheadKind}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                defaultLetterheadKind: e.target.value as LetterheadKind,
              }))
            }
            className="h-10 w-full rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="company">Company Letterhead</option>
            <option value="line">Shipping Line Letterhead</option>
          </select>
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Default Validity (days)</label>
          <input
            type="number"
            min={0}
            max={90}
            value={form.defaultValidityDays}
            onChange={(e) =>
              setForm((prev) => ({
                ...prev,
                defaultValidityDays: Math.max(0, Math.min(90, Number(e.target.value) || 0)),
              }))
            }
            className="font-mono-code h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Default &ldquo;To&rdquo; Name</label>
          <input
            value={form.defaultToName}
            onChange={(e) => setForm((prev) => ({ ...prev, defaultToName: e.target.value }))}
            placeholder="Defaults to depot name"
            className="h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-3">
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Default &ldquo;To&rdquo; Address</label>
          <textarea
            rows={2}
            value={form.defaultToAddress}
            onChange={(e) => setForm((prev) => ({ ...prev, defaultToAddress: e.target.value }))}
            placeholder="Leave blank to use depot address"
            className="w-full rounded-lg border border-[#E2DBD0] px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-3">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
            <label className="text-[11px] font-medium text-slate-500">Body Template</label>
            <div className="flex flex-wrap gap-1">
              {TOKENS.map((tok) => (
                <button
                  key={tok}
                  type="button"
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      bodyTemplate: `${prev.bodyTemplate}${prev.bodyTemplate ? ' ' : ''}${tok}`,
                    }))
                  }
                  className="font-mono-code rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
                >
                  {tok}
                </button>
              ))}
            </div>
          </div>
          <textarea
            rows={3}
            value={form.bodyTemplate}
            onChange={(e) => setForm((prev) => ({ ...prev, bodyTemplate: e.target.value }))}
            className="w-full rounded-lg border border-[#E2DBD0] px-2.5 py-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>

        <div className="sm:col-span-2 lg:col-span-3">
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Closing Line</label>
          <input
            value={form.closingText}
            onChange={(e) => setForm((prev) => ({ ...prev, closingText: e.target.value }))}
            className="h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>

        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Default Signatory Name</label>
          <input
            value={form.signatoryName}
            onChange={(e) => setForm((prev) => ({ ...prev, signatoryName: e.target.value }))}
            placeholder="Optional"
            className="h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Default Designation</label>
          <input
            value={form.signatoryDesignation}
            onChange={(e) => setForm((prev) => ({ ...prev, signatoryDesignation: e.target.value }))}
            placeholder="Authorised Signatory"
            className="h-10 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
      </div>

      {/* Optional Stamp & Signature Images */}
      <div className="grid grid-cols-1 gap-3 border-t border-[#E2DBD0] pt-4 sm:grid-cols-2 dark:border-slate-800">
        {([
          { field: 'stampDataUrl', label: 'Company Stamp (optional PNG/JPG)' },
          { field: 'signatureDataUrl', label: 'Authorised Signature (optional PNG/JPG)' },
        ] as const).map(({ field, label }) => {
          const val = form[field];
          return (
            <div
              key={field}
              className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-[#E2DBD0] bg-[#F9F7F3] p-3 dark:border-slate-700 dark:bg-slate-800/50"
            >
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-16 items-center justify-center overflow-hidden rounded border border-slate-200 bg-white">
                  {val ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={val} alt={label} className="max-h-11 max-w-15 object-contain" />
                  ) : (
                    <span className="text-[10px] text-slate-400">Empty</span>
                  )}
                </div>
                <div>
                  <div className="font-medium text-slate-800 dark:text-slate-200">{label}</div>
                  <div className="text-[10px] text-slate-500">
                    If omitted, prints a clean 40 × 25 mm blank space.
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-[11px] font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900">
                  <Upload className="h-3 w-3" /> Upload
                  <input
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    onChange={(e) => void handleImagePick(e, field)}
                  />
                </label>
                {val && (
                  <button
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, [field]: null }))}
                    className="rounded-lg border border-red-200 p-1.5 text-red-600 hover:bg-red-50"
                    title="Remove image"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Container Type Short-Code Mapping */}
      <div className="space-y-2 border-t border-[#E2DBD0] pt-4 dark:border-slate-800">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-semibold">Container Type Short-Code Mapping</div>
            <div className="text-[10px] text-slate-500">
              Printed in the Type column (e.g. 20GP → 20DC, 40GP → 40DC).
            </div>
          </div>
          <button
            type="button"
            onClick={() =>
              setForm((prev) => ({ ...prev, typeCodeMap: { ...DEFAULT_TYPE_SHORT_CODE_MAP } }))
            }
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E88B2A] hover:underline"
          >
            <RotateCcw className="h-3 w-3" /> Reset defaults
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {RL_TYPE_KEYS.map((key) => (
            <div key={key} className="space-y-0.5">
              <label className="font-mono-code block text-[10px] text-slate-500">{key} →</label>
              <input
                value={form.typeCodeMap[key] ?? DEFAULT_TYPE_SHORT_CODE_MAP[key] ?? ''}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    typeCodeMap: {
                      ...prev.typeCodeMap,
                      [key]: e.target.value.toUpperCase(),
                    },
                  }))
                }
                className="font-mono-code h-8 w-full rounded border border-[#E2DBD0] px-2 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Boolean Defaults */}
      <div className="grid grid-cols-1 gap-2 border-t border-[#E2DBD0] pt-4 sm:grid-cols-2 dark:border-slate-800">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.createReleaseOrderDefault}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, createReleaseOrderDefault: e.target.checked }))
            }
          />
          Create / link Release Order on issue by default
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.showLocationDefault}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, showLocationDefault: e.target.checked }))
            }
          />
          Include yard location column by default
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.printRefLine}
            onChange={(e) => setForm((prev) => ({ ...prev, printRefLine: e.target.checked }))}
          />
          Print Ref: RL-YYMM-NNNN line on letter
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={form.allowDamagedBoxes}
            onChange={(e) => setForm((prev) => ({ ...prev, allowDamagedBoxes: e.target.checked }))}
          />
          Allow selecting M&amp;R / damaged boxes
        </label>
      </div>

      <div className="flex justify-end border-t border-[#E2DBD0] pt-3 dark:border-slate-800">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-5 text-xs font-semibold text-[#0A1628] disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? 'Saving…' : 'Save Release Letter Settings'}
        </button>
      </div>
    </form>
  );
}
