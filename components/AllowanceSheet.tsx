"use client";

import { useEffect, useMemo, useState } from "react";
import { BottomSheet } from "@/components/BottomSheet";
import { useTracker } from "@/lib/tracker-context";
import { cents, monthLabel, peso } from "@/lib/format";
import { PAYMENT_METHODS, type Wallet } from "@/lib/types";

const label = "text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]";

/** One box per wallet showing its allowance for the month. Typing a new amount and saving sets it. */
export function AllowanceForm({ onSaved }: { onSaved?: () => void }) {
  const { allowances, selectedMonth, setBaseAllowances } = useTracker();
  const totals = useMemo(() => {
    const t: Record<Wallet, number> = { Cash: 0, GCash: 0, Bank: 0 };
    for (const a of allowances) t[a.wallet] = cents(t[a.wallet] + Number(a.amount));
    return t;
  }, [allowances]);

  const [text, setText] = useState<Record<Wallet, string>>({ Cash: "", GCash: "", Bank: "" });
  const [saving, setSaving] = useState(false);

  // Show the saved amounts whenever they change (other month, or after a save).
  const key = `${selectedMonth}|${PAYMENT_METHODS.map((w) => totals[w]).join("|")}`;
  useEffect(() => {
    setText({ Cash: String(totals.Cash), GCash: String(totals.GCash), Bank: String(totals.Bank) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const amount = (w: Wallet) => cents(Number((text[w] || "0").replace(/,/g, "")));
  const total = cents(PAYMENT_METHODS.reduce((s, w) => s + amount(w), 0));
  const changed = PAYMENT_METHODS.some((w) => amount(w) !== totals[w]);

  const save = async () => {
    setSaving(true);
    const ok = await setBaseAllowances({ Cash: amount("Cash"), GCash: amount("GCash"), Bank: amount("Bank") });
    setSaving(false);
    if (ok) onSaved?.();
  };

  return (
    <div className="space-y-3">
      {PAYMENT_METHODS.map((w) => (
        <label key={w} className="block">
          <span className="text-xs font-semibold text-[#2E1065]">{w}</span>
          <div className="mt-1 flex items-center gap-2 rounded-2xl border border-[#EDE9FE] bg-white/40 px-3 focus-within:border-[#8B5CF6]">
            <span className="text-xl font-bold text-[#8B5CF6]">₱</span>
            <input
              inputMode="decimal"
              value={text[w]}
              placeholder="0"
              aria-label={`${w} allowance`}
              onChange={(e) => setText((t) => ({ ...t, [w]: e.target.value.replace(/[^0-9.,]/g, "") }))}
              className="tabular h-12 w-full bg-transparent text-xl font-bold text-[#7C3AED] outline-none"
            />
          </div>
        </label>
      ))}
      <p className={`tabular text-sm ${label}`}>
        Total <span className="font-bold normal-case text-[#2E1065]">{peso(total)}</span>
      </p>
      <button
        type="button"
        onClick={save}
        disabled={saving || !changed}
        className="min-h-[48px] w-full rounded-2xl bg-gradient-to-r from-[#8B5CF6] to-[#7C3AED] font-semibold text-white active:scale-[0.98] disabled:opacity-40"
      >
        {saving ? "Saving…" : "Save allowance"}
      </button>
    </div>
  );
}

type Props = { open: boolean; onClose: () => void };

export function AllowanceSheet({ open, onClose }: Props) {
  const { selectedMonth } = useTracker();
  return (
    <BottomSheet open={open} onClose={onClose} title={`Allowance · ${monthLabel(selectedMonth)}`}>
      <div className="pt-1">{open && <AllowanceForm onSaved={onClose} />}</div>
    </BottomSheet>
  );
}
