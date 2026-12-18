"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff, Moon, ShieldCheck, Sun, Trash2, Upload } from "lucide-react";
import { Fold } from "@/components/Fold";
import { useTracker } from "@/lib/tracker-context";
import { getSupabase } from "@/lib/supabase/client";
import { PAYMENT_METHODS, type PaymentMethod } from "@/lib/types";
import { cents } from "@/lib/format";
import { parseCsv } from "@/lib/csv";
import { setPin, clearPin, hasPin, lock, checkPin } from "@/lib/pin";
import { notificationsSupported, notificationsGranted, requestNotifications } from "@/lib/notify";
import { profileLabel } from "@/lib/profiles";

/** Older exports and imports used these labels; map them to the current wallets. */
const LEGACY_PAYMENT: Record<string, PaymentMethod> = {
  "GCash / E-Wallet": "GCash",
  "Debit / Bank": "Bank",
};

const card = "glass space-y-3 rounded-3xl p-4";
const label = "text-xs font-semibold uppercase tracking-wide text-[#6B5F8A]";
const input = "h-11 w-full rounded-xl border border-white/60 bg-white/50 px-3 text-sm outline-none focus:border-[#8B5CF6]";


// ----------------------------------------------------------- PIN
export function PinSection() {
  const { activeProfile, pushToast } = useTracker();
  const [enabled, setEnabled] = useState(false);
  const [newPin, setNewPin] = useState("");
  const [current, setCurrent] = useState("");

  useEffect(() => setEnabled(hasPin(activeProfile)), [activeProfile]);

  const enable = async () => {
    if (!/^\d{4}$/.test(newPin)) return pushToast("PIN must be 4 digits", "error");
    await setPin(activeProfile, newPin);
    setNewPin("");
    setEnabled(true);
    pushToast(`${profileLabel(activeProfile)} is PIN protected`);
  };

  const disable = async () => {
    if (!(await checkPin(activeProfile, current))) return pushToast("Wrong PIN", "error");
    clearPin(activeProfile);
    setCurrent("");
    setEnabled(false);
    pushToast("PIN removed");
  };

  const lockNow = () => {
    lock(activeProfile);
    window.dispatchEvent(new Event("andigital-lock"));
  };

  return (
    <Fold title={<span className="flex items-center gap-2"><ShieldCheck size={16} /> PIN lock · {profileLabel(activeProfile)}</span>}>
      <p className="text-xs text-[#6B5F8A]">Keeps this profile hidden on a shared device. It is not real security: anyone with the link can still reach the data.</p>
      {enabled ? (
        <div className="space-y-2">
          <div className="flex gap-2">
            <input type="password" inputMode="numeric" maxLength={4} value={current} onChange={(e) => setCurrent(e.target.value.replace(/\D/g, ""))} placeholder="Current PIN" aria-label="Current PIN" className={input} />
            <button type="button" onClick={disable} className="min-h-[44px] shrink-0 rounded-xl bg-rose-500 px-4 text-sm font-semibold text-white">Remove</button>
          </div>
          <button type="button" onClick={lockNow} className="min-h-[44px] w-full rounded-xl bg-[#2E1065] text-sm font-semibold text-white active:scale-[0.98]">Lock now</button>
        </div>
      ) : (
        <div className="flex gap-2">
          <input type="password" inputMode="numeric" maxLength={4} value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))} placeholder="4-digit PIN" aria-label="New PIN" className={input} />
          <button type="button" onClick={enable} className="min-h-[44px] shrink-0 rounded-xl bg-[#8B5CF6] px-4 text-sm font-semibold text-white">Set PIN</button>
        </div>
      )}
    </Fold>
  );
}

// ----------------------------------------------------------- notifications
export function NotificationsSection() {
  const [supported] = useState(() => notificationsSupported());
  const [granted, setGranted] = useState(false);
  useEffect(() => setGranted(notificationsGranted()), []);

  const enable = async () => {
    const result = await requestNotifications();
    setGranted(result === "granted");
  };

  return (
    <Fold title={<span className="flex items-center gap-2">{granted ? <Bell size={16} /> : <BellOff size={16} />} Budget alerts</span>}>
      {!supported ? (
        <p className="text-xs text-[#6B5F8A]">This browser doesn&apos;t support notifications.</p>
      ) : granted ? (
        <p className="text-xs text-emerald-700">On. You&apos;ll get an alert when a category reaches its warning line while the app is open.</p>
      ) : (
        <>
          <p className="text-xs text-[#6B5F8A]">Get an alert when a category reaches 80% or goes over. Alerts show while the app is open.</p>
          <button type="button" onClick={enable} className="min-h-[44px] w-full rounded-xl bg-[#8B5CF6] text-sm font-semibold text-white active:scale-[0.98]">Turn on alerts</button>
        </>
      )}
    </Fold>
  );
}

// ----------------------------------------------------------- theme
export function ThemeSection() {
  const [dark, setDark] = useState(false);
  useEffect(() => setDark(document.documentElement.dataset.theme === "dark"), []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.dataset.theme = next ? "dark" : "light";
    try {
      window.localStorage.setItem("andigital.theme", next ? "dark" : "light");
    } catch {
      /* ignore */
    }
  };

  return (
    <Fold title={<span className="flex items-center gap-2">{dark ? <Moon size={16} /> : <Sun size={16} />} Appearance</span>}>
      <button type="button" onClick={toggle} className="flex min-h-[44px] w-full items-center justify-between rounded-xl glass px-4 text-sm font-semibold text-[#2E1065]">
        {dark ? "Dark mode" : "Light mode"}
        <span className="text-xs text-[#6B5F8A]">Tap to switch</span>
      </button>
    </Fold>
  );
}

// ----------------------------------------------------------- CSV import
export function ImportSection() {
  const { categories, refreshAll, pushToast, user } = useTracker();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string | null>(null);

  const onFile = async (file: File) => {
    if (!user) return;
    setBusy(true);
    setReport(null);
    try {
      const rows = parseCsv(await file.text());
      if (rows.length < 2) throw new Error("The file has no data rows.");
      const header = rows[0].map((h) => h.trim().toLowerCase());
      const col = (name: string) => header.indexOf(name);
      const dateI = col("date"), catI = col("category"), amtI = col("amount_php"), payI = col("payment_method"), noteI = col("note");
      if (dateI < 0 || catI < 0 || amtI < 0) throw new Error("Expected columns: date, category, amount_php (and optional payment_method, note).");

      const byName = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
      const fallback = byName.get("miscellaneous") ?? categories[0]?.id;
      const payload: Record<string, unknown>[] = [];
      let skipped = 0;
      for (const r of rows.slice(1)) {
        const date = (r[dateI] ?? "").trim();
        const amount = cents(Number((r[amtI] ?? "").replace(/,/g, "")));
        const categoryId = byName.get((r[catI] ?? "").trim().toLowerCase()) ?? fallback;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(amount > 0) || !categoryId) {
          skipped++;
          continue;
        }
        const pm = (payI >= 0 ? r[payI] : "")?.trim();
        payload.push({
          user_id: user.id,
          category_id: categoryId,
          amount,
          spent_on: date,
          payment_method: (PAYMENT_METHODS as readonly string[]).includes(pm)
            ? (pm as PaymentMethod)
            : (LEGACY_PAYMENT[pm] ?? "Cash"),
          note: (noteI >= 0 ? r[noteI] : "")?.slice(0, 200) ?? "",
        });
      }

      const sb = getSupabase();
      let inserted = 0;
      for (let i = 0; i < payload.length; i += 200) {
        const chunk = payload.slice(i, i + 200);
        const { error } = await sb.from("expenses").insert(chunk);
        if (error) throw error;
        inserted += chunk.length;
      }
      await refreshAll();
      setReport(`Imported ${inserted} expense${inserted === 1 ? "" : "s"}${skipped ? `, skipped ${skipped} invalid row${skipped === 1 ? "" : "s"}` : ""}.`);
      pushToast("Import finished");
    } catch (e) {
      pushToast(e instanceof Error ? e.message : "Import failed", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Fold title={<span className="flex items-center gap-2"><Upload size={16} /> Import expenses (CSV)</span>}>
      <p className="text-xs text-[#6B5F8A]">Use the same columns as the export: date (YYYY-MM-DD), category, amount_php, payment_method, note.</p>
      <label className="flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl glass text-sm font-semibold text-[#5B21B6] active:scale-[0.98]">
        {busy ? "Importing…" : "Choose CSV file"}
        <input type="file" accept=".csv,text/csv" className="sr-only" disabled={busy} onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      </label>
      {report && <p className="text-xs text-emerald-700">{report}</p>}
    </Fold>
  );
}

