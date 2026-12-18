"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, SlidersHorizontal } from "lucide-react";
import { BottomSheet } from "@/components/BottomSheet";
import { PickerField } from "@/components/PickerField";
import { useTracker } from "@/lib/tracker-context";
import { cents, monthLabel, peso } from "@/lib/format";
import { PAYMENT_METHODS, type Wallet } from "@/lib/types";

type Props = { open: boolean; onClose: () => void };

const label = "text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]";
const input = "h-11 w-full rounded-xl border border-white/60 bg-white/50 px-3 text-sm outline-none focus:border-[#8B5CF6]";

/** Starting amounts per wallet and mid-month top-ups, for the month being viewed. */
export function AllowanceSheet({ open, onClose }: Props) {
  const { allowances, selectedMonth, setBaseAllowances, addAllowanceEntry } = useTracker();
  const [walletText, setWalletText] = useState<Record<Wallet, string>>({ Cash: "", GCash: "", Bank: "" });
  const [topText, setTopText] = useState("");
  const [topNote, setTopNote] = useState("");
  const [topKind, setTopKind] = useState<"topup" | "adjustment">("topup");
  const [topWallet, setTopWallet] = useState<Wallet>("Cash");
  const [saving, setSaving] = useState(false);

  // Each time the sheet opens, fill the boxes from the saved starting amounts.
  useEffect(() => {
    if (!open) return;
    const next: Record<Wallet, string> = { Cash: "", GCash: "", Bank: "" };
    for (const a of allowances) if (a.kind === "base") next[a.wallet] = String(a.amount);
    setWalletText(next);
    setTopText("");
    setTopNote("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, selectedMonth]);

  const walletAmount = (w: Wallet) => cents(Number((walletText[w] || "0").replace(/,/g, "")));
  const total = useMemo(() => cents(PAYMENT_METHODS.reduce((s, w) => s + walletAmount(w), 0)), [walletText]);
  const hasBase = allowances.some((a) => a.kind === "base");

  const saveStarting = async () => {
    setSaving(true);
    const ok = await setBaseAllowances({ Cash: walletAmount("Cash"), GCash: walletAmount("GCash"), Bank: walletAmount("Bank") });
    setSaving(false);
    if (ok) onClose();
  };

  const addTop = async () => {
    const n = cents(Number(topText.replace(/,/g, "")));
    if (!(n > 0)) return;
    setSaving(true);
    const ok = await addAllowanceEntry(topWallet, n, topKind, topNote.trim());
    setSaving(false);
    if (ok) {
      setTopText("");
      setTopNote("");
    }
  };

  return (
    <BottomSheet open={open} onClose={onClose} title={`Allowance · ${monthLabel(selectedMonth)}`}>
      <div className="space-y-5 pt-1">
        <section className="space-y-3">
          <p className={label}>{hasBase ? "Starting amounts" : "Set this month's starting amounts"}</p>
          {PAYMENT_METHODS.map((w) => (
            <label key={w} className="block">
              <span className="text-xs font-semibold text-[#2E1065]">{w}</span>
              <div className="mt-1 flex items-center gap-2 rounded-2xl border border-[#EDE9FE] bg-white/40 px-3 focus-within:border-[#8B5CF6]">
                <span className="text-xl font-bold text-[#8B5CF6]">₱</span>
                <input
                  inputMode="decimal"
                  value={walletText[w]}
                  placeholder="0"
                  aria-label={`${w} starting amount`}
                  onChange={(e) => setWalletText((t) => ({ ...t, [w]: e.target.value.replace(/[^0-9.,]/g, "") }))}
                  className="tabular h-12 w-full bg-transparent text-xl font-bold text-[#7C3AED] outline-none"
                />
              </div>
            </label>
          ))}
          <p className="tabular text-sm text-[#6B5F8A]">
            Total <span className="font-bold text-[#2E1065]">{peso(total)}</span>
          </p>
          <button
            type="button"
            onClick={saveStarting}
            disabled={saving}
            className="min-h-[48px] w-full rounded-2xl bg-gradient-to-r from-[#8B5CF6] to-[#7C3AED] font-semibold text-white active:scale-[0.98] disabled:opacity-40"
          >
            Save starting amounts
          </button>
        </section>

        <section className="space-y-3 border-t border-[#EDE9FE] pt-4">
          <p className={label}>Add top-up or adjustment</p>
          <div className="grid grid-cols-5 gap-2">
            <input
              inputMode="decimal"
              value={topText}
              placeholder="₱ amount"
              aria-label="Top-up amount"
              onChange={(e) => setTopText(e.target.value.replace(/[^0-9.,]/g, ""))}
              className={`${input} col-span-2`}
            />
            <div className="col-span-3">
              <PickerField
                title="Entry type"
                value={topKind}
                onChange={(v) => setTopKind(v)}
                options={[
                  { value: "topup", label: "Top-up (+)", Icon: Plus },
                  { value: "adjustment", label: "Adjustment (±)", Icon: SlidersHorizontal },
                ]}
              />
            </div>
            <div className="col-span-5">
              <PickerField
                title="Wallet"
                value={topWallet}
                onChange={(v) => setTopWallet(v)}
                options={PAYMENT_METHODS.map((p) => ({ value: p, label: p }))}
              />
            </div>
            <input
              value={topNote}
              maxLength={120}
              placeholder="Note (optional)"
              aria-label="Top-up note"
              onChange={(e) => setTopNote(e.target.value)}
              className={`${input} col-span-5`}
            />
          </div>
          <button
            type="button"
            onClick={addTop}
            disabled={saving || !(cents(Number(topText.replace(/,/g, ""))) > 0)}
            className="min-h-[44px] w-full rounded-2xl bg-[#DDD6FE] font-semibold text-[#5B21B6] active:scale-[0.98] disabled:opacity-40"
          >
            Add to {topWallet}
          </button>
        </section>
      </div>
    </BottomSheet>
  );
}
