"use client";

import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Camera, Trash2, X } from "lucide-react";
import { BottomSheet } from "@/components/BottomSheet";
import { useTracker } from "@/lib/tracker-context";
import { useSheets } from "@/components/AppShell";
import { categoryIcon } from "@/lib/icons";
import { getSupabase } from "@/lib/supabase/client";
import { PAYMENT_METHODS, type Expense, type PaymentMethod } from "@/lib/types";
import { cents, peso, todayISO } from "@/lib/format";

type Props = {
  open: boolean;
  editing: Expense | null;
  onClose: () => void;
};

function parseAmount(raw: string) {
  const n = Number(raw.replace(/,/g, ""));
  return Number.isFinite(n) ? cents(n) : 0;
}

/** Shrinks a phone photo to a small JPEG so uploads stay fast on mobile data. */
async function compressImage(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not read that photo"));
      el.src = url;
    });
    const scale = Math.min(1, 1280 / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")?.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not compress photo"))), "image/jpeg", 0.8),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function AddExpenseSheet({ open, editing, onClose }: Props) {
  const { user, categories, expenses, addExpense, updateExpense, deleteExpense, selectedMonth, pushToast } = useTracker();
  const { notifyLogged } = useSheets();

  const [amountText, setAmountText] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [payment, setPayment] = useState<PaymentMethod>("Cash");
  const [note, setNote] = useState("");
  const [date, setDate] = useState(todayISO());
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null);

  // Reset the form each time the sheet opens (or switches between add and edit).
  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setSaving(false);
    setReceipt(null);
    if (editing) {
      setAmountText(String(editing.amount));
      setCategoryId(editing.category_id);
      setPayment(editing.payment_method);
      setNote(editing.note ?? "");
      setDate(editing.spent_on);
    } else {
      setAmountText("");
      setPayment("Cash");
      setNote("");
      setDate(todayISO());
      setCategoryId((prev) => (categories.some((c) => c.id === prev) ? prev : categories[0]?.id ?? ""));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  // Show the saved receipt when editing an expense that has one.
  useEffect(() => {
    setReceiptUrl(null);
    if (!open || !editing?.receipt_path) return;
    let cancelled = false;
    getSupabase()
      .storage.from("receipts")
      .createSignedUrl(editing.receipt_path, 600)
      .then(({ data }: { data: { signedUrl: string } | null }) => {
        if (!cancelled && data) setReceiptUrl(data.signedUrl);
      });
    return () => {
      cancelled = true;
    };
  }, [open, editing?.receipt_path]);

  const amount = parseAmount(amountText);
  const category = categories.find((c) => c.id === categoryId);

  const canSave = amount > 0 && !!categoryId && !!date && !saving;

  // Quick repeat: the most recent distinct expenses this month.
  const recent = useMemo(() => {
    if (editing) return [];
    const seen = new Set<string>();
    const out: Expense[] = [];
    for (const e of expenses) {
      const key = `${e.category_id}|${e.amount}|${e.note}|${e.payment_method}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(e);
      if (out.length === 5) break;
    }
    return out;
  }, [expenses, editing]);

  const applyRepeat = (e: Expense) => {
    setCategoryId(e.category_id);
    setAmountText(String(e.amount));
    setPayment(e.payment_method);
    setNote(e.note);
  };

  const submit = async () => {
    if (!canSave || !category) return;
    setSaving(true);
    const payload = {
      category_id: categoryId,
      amount,
      payment_method: payment,
      note: note.trim(),
      spent_on: date,
      over_budget_override: false,
    };

    let savedId: string | false;
    if (editing) {
      savedId = (await updateExpense(editing.id, payload)) ? editing.id : false;
    } else {
      savedId = await addExpense(payload);
    }

    // Attach a receipt photo (skipped for expenses still queued offline).
    if (savedId && receipt && user && !savedId.startsWith("temp-")) {
      try {
        const small = await compressImage(receipt);
        const path = `${user.id}/${savedId}-${Date.now()}.jpg`;
        const { error } = await getSupabase()
          .storage.from("receipts")
          .upload(path, small, { contentType: "image/jpeg", upsert: true });
        if (error) throw error;
        await updateExpense(savedId, { receipt_path: path });
      } catch (e) {
        pushToast(`Saved, but the receipt didn't upload${e instanceof Error ? `: ${e.message}` : ""}`, "warn");
      }
    }

    setSaving(false);
    if (savedId) {
      if (!editing) {
        notifyLogged();
      }
      onClose();
    }
  };

  const remove = async () => {
    if (!editing) return;
    setSaving(true);
    const ok = await deleteExpense(editing.id);
    setSaving(false);
    if (ok) onClose();
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={editing ? "Edit expense" : "Log expense"}
      footer={<div className="flex items-center gap-3">
        {editing &&
          (confirmDelete ? (
            <button
              type="button"
              onClick={remove}
              disabled={saving}
              className="min-h-[52px] flex-1 rounded-2xl bg-rose-500 px-4 font-semibold text-white active:scale-[0.98] disabled:opacity-60"
            >
              Tap again to delete
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              aria-label="Delete expense"
              className="grid h-[52px] w-[52px] place-items-center rounded-2xl border border-rose-200 text-rose-500 active:bg-rose-50"
            >
              <Trash2 size={20} />
            </button>
          ))}
        <button
          type="button"
          onClick={submit}
          disabled={!canSave}
          className="min-h-[52px] flex-1 rounded-2xl bg-gradient-to-r from-[#8B5CF6] to-[#7C3AED] px-4 font-semibold text-white shadow-lg shadow-violet-300/50 transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
        >
          {saving ? "Saving…" : editing ? "Save changes" : "Log expense"}
        </button>
      </div>}
    >
      <div className="space-y-5 pt-1">
        {/* Quick repeat chips */}
        {recent.length > 0 && (
          <div>
            <span className="text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]">Repeat</span>
            <div className="no-scrollbar mt-2 flex gap-2 overflow-x-auto pb-1">
              {recent.map((e) => {
                const cat = categories.find((c) => c.id === e.category_id);
                const Icon = categoryIcon(cat?.icon ?? "circle");
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => applyRepeat(e)}
                    className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-full glass px-3 text-xs font-semibold text-[#5B21B6] active:scale-95"
                  >
                    <Icon size={14} />
                    {(e.note || cat?.name || "Expense").slice(0, 14)} · {peso(Number(e.amount))}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 1. Amount */}
        <label className="block">
          <span className="text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]">Amount</span>
          <div className="mt-1 flex items-center gap-2 rounded-2xl border border-white/60 glass px-4 focus-within:border-[#8B5CF6] focus-within:ring-2 focus-within:ring-violet-200">
            <span className="text-3xl font-bold text-[#8B5CF6]">₱</span>
            <input
              autoFocus={!editing}
              inputMode="decimal"
              placeholder="0"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value.replace(/[^0-9.,]/g, ""))}
              className="tabular h-16 w-full bg-transparent text-4xl font-extrabold text-[#7C3AED] outline-none placeholder:text-[#DDD6FE]"
              aria-label="Amount in pesos"
            />
          </div>
        </label>

        {/* 2. Category pills */}
        <div>
          <span className="text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]">Category</span>
          <div className="no-scrollbar mt-2 grid grid-cols-2 gap-2">
            {categories.map((cat) => {
              const Icon = categoryIcon(cat.icon);
              const active = cat.id === categoryId;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategoryId(cat.id)}
                  aria-pressed={active}
                  className={`flex min-h-[52px] items-center gap-2 rounded-2xl border px-3 py-2 text-left transition ${
                    active
                      ? "border-[#8B5CF6] bg-[#8B5CF6] text-white shadow-md shadow-violet-200"
                      : "glass border-white/60 text-[#2E1065] active:bg-[#EDE9FE]"
                  }`}
                >
                  <Icon size={18} className="shrink-0" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{cat.name}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Payment method */}
        <div>
          <span className="text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]">Payment</span>
          <div className="mt-2 flex flex-wrap gap-2">
            {PAYMENT_METHODS.map((pm) => (
              <button
                key={pm}
                type="button"
                onClick={() => setPayment(pm)}
                aria-pressed={payment === pm}
                className={`min-h-[44px] rounded-full px-4 text-sm font-medium transition ${
                  payment === pm
                    ? "bg-[#DDD6FE] text-[#5B21B6] ring-2 ring-[#8B5CF6]"
                    : "glass text-[#6B5F8A] active:bg-[#EDE9FE]"
                }`}
              >
                {pm}
              </button>
            ))}
          </div>
        </div>

        {/* 4 & 5. Note + Date */}
        <div className="grid grid-cols-5 gap-3">
          <label className="col-span-3 block">
            <span className="text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]">Note</span>
            <input
              type="text"
              value={note}
              maxLength={200}
              placeholder="Optional"
              onChange={(e) => setNote(e.target.value)}
              className="mt-1 h-11 w-full rounded-xl border border-white/60 glass px-3 outline-none focus:border-[#8B5CF6] focus:ring-2 focus:ring-violet-200"
            />
          </label>
          <label className="col-span-2 block">
            <span className="text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]">Date</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value || todayISO())}
              className="mt-1 h-11 w-full rounded-xl border border-white/60 glass px-2 text-sm outline-none focus:border-[#8B5CF6]"
            />
          </label>
        </div>

        {/* Receipt photo */}
        <div>
          <span className="text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]">Receipt</span>
          <div className="mt-2 flex items-center gap-3">
            <label className="flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl glass px-3 text-sm font-medium text-[#5B21B6] active:scale-95">
              <Camera size={16} />
              {receipt ? "Change photo" : "Attach photo"}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                onChange={(e) => setReceipt(e.target.files?.[0] ?? null)}
              />
            </label>
            {receipt && (
              <>
                <span className="min-w-0 flex-1 truncate text-[11px] text-[#6B5F8A]">{receipt.name}</span>
                <button type="button" onClick={() => setReceipt(null)} className="grid h-11 w-11 place-items-center rounded-xl text-[#6B5F8A]" aria-label="Remove photo">
                  <X size={16} />
                </button>
              </>
            )}
            {!receipt && receiptUrl && (
              <a href={receiptUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-[#7C3AED] underline">
                View saved receipt
              </a>
            )}
          </div>
        </div>

      </div>
    </BottomSheet>
  );
}
