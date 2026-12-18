import React, {useMemo, useState} from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Edit3,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Percent,
  Plus,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {useAdminData} from '../context/AdminDataContext';
import {
  computeDiscountPercent,
  getOfferStatusLabel,
  uploadOfferImageToStorage,
  validateOfferDraft,
} from '../lib/offers';
import type {DailyOffer} from '../types';

interface OfferFormState {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  storagePath: string;
  regularPricePkr: string;
  discountedPricePkr: string;
  startAt: string;
  expiresAt: string;
  available: boolean;
  published: boolean;
  terms: string;
  categoryLabel: string;
}

function toLocalDateTimeInput(iso?: string): string {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function createBlankForm(): OfferFormState {
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  return {
    id: `offer_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: '',
    description: '',
    imageUrl: '',
    storagePath: '',
    regularPricePkr: '',
    discountedPricePkr: '',
    startAt: toLocalDateTimeInput(now.toISOString()),
    expiresAt: toLocalDateTimeInput(tomorrow.toISOString()),
    available: true,
    published: true,
    terms: 'Valid for dine-in, takeaway & online orders. Cannot be combined with other promotions.',
    categoryLabel: 'Daily Special',
  };
}

export function OffersManagerView({compact = false}: {compact?: boolean}) {
  const {
    dailyOffers,
    canManageOffers,
    isAuthorizedAdmin,
    saveDailyOffer,
    deleteDailyOffer,
    toggleDailyOfferPublished,
    isOnline,
    pushToast,
  } = useAdminData();

  const [filter, setFilter] = useState<'all' | 'active' | 'draft' | 'expired'>('all');
  const [editing, setEditing] = useState<OfferFormState | null>(null);
  const [isNew, setIsNew] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [previewOffer, setPreviewOffer] = useState<DailyOffer | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const canEdit = isAuthorizedAdmin || canManageOffers;

  const filteredOffers = useMemo(() => {
    const now = Date.now();
    return dailyOffers.filter((offer) => {
      const st = getOfferStatusLabel(offer, now);
      if (filter === 'all') return true;
      if (filter === 'active') return st === 'active' || st === 'scheduled';
      if (filter === 'draft') return st === 'draft' || st === 'unavailable';
      return st === 'expired';
    });
  }, [dailyOffers, filter]);

  const counts = useMemo(() => {
    const now = Date.now();
    let active = 0;
    let draft = 0;
    let expired = 0;
    for (const o of dailyOffers) {
      const st = getOfferStatusLabel(o, now);
      if (st === 'active' || st === 'scheduled') active++;
      else if (st === 'expired') expired++;
      else draft++;
    }
    return {total: dailyOffers.length, active, draft, expired};
  }, [dailyOffers]);

  const openNew = () => {
    setFormError(null);
    setIsNew(true);
    setEditing(createBlankForm());
  };

  const openEdit = (offer: DailyOffer) => {
    setFormError(null);
    setIsNew(false);
    setEditing({
      id: offer.id,
      title: offer.title,
      description: offer.description,
      imageUrl: offer.imageUrl || '',
      storagePath: offer.storagePath || '',
      regularPricePkr: String(offer.regularPricePkr),
      discountedPricePkr: String(offer.discountedPricePkr),
      startAt: toLocalDateTimeInput(offer.startAt),
      expiresAt: toLocalDateTimeInput(offer.expiresAt),
      available: offer.available,
      published: offer.published,
      terms: offer.terms || '',
      categoryLabel: offer.categoryLabel || 'Daily Special',
    });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editing) return;
    if (!isOnline) {
      setFormError('Image upload requires an internet connection.');
      return;
    }
    setUploadingImage(true);
    setFormError(null);
    try {
      const uploaded = await uploadOfferImageToStorage(file, editing.id);
      setEditing((prev) =>
        prev ? {...prev, imageUrl: uploaded.imageUrl, storagePath: uploaded.storagePath} : prev,
      );
      pushToast('success', 'Offer image uploaded to Firebase Storage.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to upload offer image.');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !canEdit) return;
    const reg = Number(editing.regularPricePkr);
    const disc = Number(editing.discountedPricePkr);
    const startIso = new Date(editing.startAt).toISOString();
    const expIso = new Date(editing.expiresAt).toISOString();

    const err = validateOfferDraft({
      title: editing.title,
      description: editing.description,
      regularPricePkr: reg,
      discountedPricePkr: disc,
      startAt: startIso,
      expiresAt: expIso,
    });
    if (err) {
      setFormError(err);
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await saveDailyOffer({
        id: editing.id,
        title: editing.title.trim(),
        description: editing.description.trim(),
        imageUrl: editing.imageUrl.trim() || undefined,
        storagePath: editing.storagePath.trim() || undefined,
        regularPricePkr: Math.round(reg),
        discountedPricePkr: Math.round(disc),
        discountPercent: computeDiscountPercent(reg, disc),
        startAt: startIso,
        expiresAt: expIso,
        available: editing.available,
        published: editing.published,
        terms: editing.terms.trim() || undefined,
        categoryLabel: editing.categoryLabel.trim() || 'Daily Special',
      });
      setEditing(null);
    } catch (saveErr) {
      setFormError(saveErr instanceof Error ? saveErr.message : 'Unable to save offer.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (offer: DailyOffer) => {
    if (!canEdit) return;
    if (!window.confirm(`Delete offer "${offer.title}"? This removes it from Customer & Counter apps immediately.`)) {
      return;
    }
    try {
      await deleteDailyOffer(offer.id);
    } catch (err) {
      pushToast('error', err instanceof Error ? err.message : 'Failed to delete offer.');
    }
  };

  const livePercent = editing
    ? computeDiscountPercent(Number(editing.regularPricePkr), Number(editing.discountedPricePkr))
    : 0;

  return (
    <div className={compact ? 'space-y-4' : 'space-y-6'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-500" />
            Daily Offers Management
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Real-time promotions synced across Customer App, Counter POS, and Admin Control Center.
          </p>
        </div>
        {canEdit ? (
          <button
            type="button"
            onClick={openNew}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold shadow-sm cursor-pointer transition"
          >
            <Plus className="w-4 h-4" />
            Create Daily Offer
          </button>
        ) : (
          <span className="text-xs px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-medium">
            Read-only view (Admin grants offer editing)
          </span>
        )}
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            {key: 'all', label: `All (${counts.total})`},
            {key: 'active', label: `Live & Scheduled (${counts.active})`},
            {key: 'draft', label: `Draft / Paused (${counts.draft})`},
            {key: 'expired', label: `Expired (${counts.expired})`},
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition cursor-pointer ${
              filter === tab.key
                ? 'bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Offer cards grid */}
      {filteredOffers.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-10 text-center">
          <Tag className="w-10 h-10 text-amber-500/70 mx-auto mb-3" />
          <h3 className="text-base font-bold text-slate-800 dark:text-slate-100">No Daily Offers Yet</h3>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            Create a promotional offer with regular & discounted PKR pricing, schedule dates, and an optional banner image. Published offers appear instantly in the Customer App and Counter POS.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredOffers.map((offer) => {
            const status = getOfferStatusLabel(offer);
            const badgeClass =
              status === 'active'
                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                : status === 'scheduled'
                  ? 'bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                  : status === 'expired'
                    ? 'bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
            return (
              <div
                key={offer.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-xs flex flex-col"
              >
                <div className="relative h-40 bg-gradient-to-br from-amber-900/90 via-stone-900 to-amber-950 flex items-center justify-center overflow-hidden">
                  {offer.imageUrl ? (
                    <img
                      src={offer.imageUrl}
                      alt={offer.title}
                      className="w-full h-full object-cover"
                      loading="lazy"
                    />
                  ) : (
                    <div className="text-center px-4">
                      <Sparkles className="w-8 h-8 text-amber-400 mx-auto mb-1" />
                      <span className="text-xs font-semibold uppercase tracking-wider text-amber-200">
                        {offer.categoryLabel || 'Dera Shanwari Special'}
                      </span>
                    </div>
                  )}
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-amber-500 text-slate-950 text-xs font-extrabold shadow">
                    {offer.discountPercent}% OFF
                  </span>
                  <span className={`absolute top-3 right-3 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase ${badgeClass}`}>
                    {status}
                  </span>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-slate-900 dark:text-white text-base leading-snug">
                      {offer.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                      {offer.description}
                    </p>
                    <div className="mt-3 flex items-baseline gap-2">
                      <span className="text-lg font-extrabold text-amber-600 dark:text-amber-400">
                        Rs. {offer.discountedPricePkr.toLocaleString()}
                      </span>
                      <span className="text-xs line-through text-slate-400">
                        Rs. {offer.regularPricePkr.toLocaleString()}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" />
                        {new Date(offer.startAt).toLocaleDateString()}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        Ends {new Date(offer.expiresAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setPreviewOffer(offer)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-amber-600 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Preview
                    </button>

                    {canEdit && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void toggleDailyOfferPublished(offer.id, !offer.published)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer ${
                            offer.published
                              ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                          title={offer.published ? 'Unpublish offer' : 'Publish offer'}
                        >
                          {offer.published ? <EyeOff className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                          {offer.published ? 'Unpublish' : 'Publish'}
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(offer)}
                          className="p-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-amber-100 hover:text-amber-800 cursor-pointer"
                          title="Edit offer"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(offer)}
                          className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300 hover:bg-rose-100 cursor-pointer"
                          title="Delete offer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {isNew ? 'Create Daily Offer' : 'Edit Daily Offer'}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {formError && (
                <div role="alert" className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-200 text-xs font-medium">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Offer Title *
                  </label>
                  <input
                    type="text"
                    required
                    value={editing.title}
                    onChange={(e) => setEditing({...editing, title: e.target.value})}
                    placeholder="e.g. Family Mutton Karahi Combo Deal"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Description *
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={editing.description}
                    onChange={(e) => setEditing({...editing, description: e.target.value})}
                    placeholder="Full Mutton Shinwari Karahi + 4 Roghni Naan + 1.5L Cold Drink"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Regular Price (PKR) *
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={editing.regularPricePkr}
                    onChange={(e) => setEditing({...editing, regularPricePkr: e.target.value})}
                    placeholder="3200"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Discounted Price (PKR) *{' '}
                    {livePercent > 0 && (
                      <span className="ml-1 inline-flex items-center gap-0.5 text-amber-600 font-bold">
                        <Percent className="w-3 h-3" /> {livePercent}% OFF
                      </span>
                    )}
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editing.discountedPricePkr}
                    onChange={(e) => setEditing({...editing, discountedPricePkr: e.target.value})}
                    placeholder="2499"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Start Date & Time *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={editing.startAt}
                    onChange={(e) => setEditing({...editing, startAt: e.target.value})}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Expiry Date & Time *
                  </label>
                  <input
                    type="datetime-local"
                    required
                    value={editing.expiresAt}
                    onChange={(e) => setEditing({...editing, expiresAt: e.target.value})}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Offer Banner Image (Firebase Storage)
                  </label>
                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-xs font-semibold cursor-pointer hover:bg-slate-100">
                      <Upload className="w-4 h-4 text-amber-600" />
                      {uploadingImage ? 'Uploading...' : 'Upload Image'}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={uploadingImage}
                        onChange={handleImageUpload}
                        className="hidden"
                      />
                    </label>
                    <input
                      type="url"
                      value={editing.imageUrl}
                      onChange={(e) => setEditing({...editing, imageUrl: e.target.value})}
                      placeholder="Or paste image URL"
                      className="flex-1 min-w-[200px] px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                  {editing.imageUrl && (
                    <div className="mt-2 relative w-full h-32 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700">
                      <img src={editing.imageUrl} alt="Offer preview" className="w-full h-full object-cover" />
                    </div>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Terms & Conditions
                  </label>
                  <textarea
                    rows={2}
                    value={editing.terms}
                    onChange={(e) => setEditing({...editing, terms: e.target.value})}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.available}
                    onChange={(e) => setEditing({...editing, available: e.target.checked})}
                    className="rounded border-slate-300"
                  />
                  Currently Available (In Stock)
                </label>

                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editing.published}
                    onChange={(e) => setEditing({...editing, published: e.target.checked})}
                    className="rounded border-slate-300"
                  />
                  Publish to Customer & Counter Apps
                </label>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2 sticky bottom-0 bg-white dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || uploadingImage}
                className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {saving ? 'Saving...' : isNew ? 'Publish Offer' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Customer Preview Modal */}
      {previewOffer && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl max-w-sm w-full overflow-hidden shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="relative h-48 bg-gradient-to-br from-amber-800 to-stone-950 flex items-center justify-center">
              {previewOffer.imageUrl ? (
                <img src={previewOffer.imageUrl} alt={previewOffer.title} className="w-full h-full object-cover" />
              ) : (
                <ImageIcon className="w-10 h-10 text-amber-300" />
              )}
              <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-amber-500 text-slate-950 text-xs font-extrabold">
                SAVE {previewOffer.discountPercent}%
              </span>
              <button
                type="button"
                onClick={() => setPreviewOffer(null)}
                className="absolute top-3 right-3 p-1.5 rounded-full bg-black/50 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-600">
                Customer App Preview
              </span>
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">{previewOffer.title}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">{previewOffer.description}</p>
              <div className="flex items-baseline gap-2.5">
                <span className="text-2xl font-extrabold text-amber-600">
                  Rs. {previewOffer.discountedPricePkr.toLocaleString()}
                </span>
                <span className="text-sm line-through text-slate-400">
                  Rs. {previewOffer.regularPricePkr.toLocaleString()}
                </span>
              </div>
              {previewOffer.terms && (
                <p className="text-[11px] text-slate-500 border-t border-slate-100 dark:border-slate-800 pt-2">
                  {previewOffer.terms}
                </p>
              )}
              <button
                type="button"
                onClick={() => setPreviewOffer(null)}
                className="w-full py-2.5 rounded-xl bg-amber-600 text-white text-sm font-bold cursor-pointer"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
