"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getSupabase } from "@/lib/supabase/client";
import {
  PAYMENT_METHODS,
  type AllowanceEntry,
  type AllowanceKind,
  type Category,
  type Expense,
  type PaymentMethod,
  type Wallet,
} from "@/lib/types";
import { monthKey, monthRange } from "@/lib/format";
import {
  PROFILE_IDS,
  getActiveProfile,
  otherProfile,
  profileLabel,
  setActiveProfile as persistActiveProfile,
  type ProfileId,
} from "@/lib/profiles";

type ProfileUser = { id: string };

type Toast = { id: number; message: string; tone: "ok" | "error" | "warn" };

type TrackerState = {
  user: ProfileUser | null;
  ready: boolean;
  currentMonth: string; // real current month, YYYY-MM
  selectedMonth: string; // month being viewed, YYYY-MM
  setSelectedMonth: (m: string) => void;
  categories: Category[];
  allowances: AllowanceEntry[]; // entries for selectedMonth
  expenses: Expense[]; // expenses for selectedMonth
  refreshAll: () => Promise<void>;
  toasts: Toast[];
  pushToast: (message: string, tone?: Toast["tone"]) => void;
  // Mutations (all optimistic where it matters)
  addExpense: (input: {
    category_id: string;
    amount: number;
    payment_method: PaymentMethod;
    note: string;
    spent_on: string;
    over_budget_override: boolean;
  }) => Promise<string | false>; // returns the new expense id (or a temp id when saved offline)
  pendingCount: number;
  updateExpense: (id: string, patch: Partial<Expense>) => Promise<boolean>;
  deleteExpense: (id: string) => Promise<boolean>;
  /** Sets the starting allowance for every wallet this month (missing wallets are left as they are). */
  setBaseAllowances: (amounts: Record<Wallet, number>) => Promise<boolean>;
  addAllowanceEntry: (wallet: Wallet, amount: number, kind: Exclude<AllowanceKind, "base">, note: string) => Promise<boolean>;
  saveCategory: (input: Partial<Category> & { name: string }) => Promise<boolean>;
  deleteCategory: (id: string, reassignTo: string) => Promise<boolean>;
  reorderCategories: (orderedIds: string[]) => Promise<boolean>;
  activeProfile: ProfileId;
  switchProfile: () => Promise<void>;
};

const TrackerContext = createContext<TrackerState | null>(null);

type QueuedExpense = {
  tempId: string;
  payload: {
    category_id: string;
    amount: number;
    payment_method: PaymentMethod;
    note: string;
    spent_on: string;
    over_budget_override: boolean;
  };
};

const queueKey = (uid: string) => `andigital.queue.${uid}`;

function readQueue(uid: string): QueuedExpense[] {
  try {
    return JSON.parse(window.localStorage.getItem(queueKey(uid)) || "[]") as QueuedExpense[];
  } catch {
    return [];
  }
}

function writeQueue(uid: string, items: QueuedExpense[]) {
  try {
    if (items.length) window.localStorage.setItem(queueKey(uid), JSON.stringify(items));
    else window.localStorage.removeItem(queueKey(uid));
  } catch {
    /* storage full or blocked: the expense stays visible but may not sync */
  }
}

function errMsg(e: unknown) {
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return "Something went wrong.";
}

export function TrackerProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [ready, setReady] = useState(false);
  const [activeProfile, setActiveProfileState] = useState<ProfileId>(1);
  const currentMonth = monthKey();
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [categories, setCategories] = useState<Category[]>([]);
  const [allowances, setAllowances] = useState<AllowanceEntry[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const pushToast = useCallback((message: string, tone: Toast["tone"] = "ok") => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3200);
  }, []);

  // ---- Loading ------------------------------------------------------------
  // uidRef = the account currently on screen. Responses for an account that is
  // no longer active (after a profile switch) are dropped.
  const uidRef = useRef<string | null>(null);
  const activeRef = useRef<ProfileId>(1);

  const loadMonthData = useCallback(async (month: string) => {
    const uid = uidRef.current;
    const sb = getSupabase();
    const { from, to } = monthRange(month);
    const [allow, exp] = await Promise.all([
      sb.from("monthly_allowances").select("*").eq("user_id", uid).eq("month", month).order("created_at"),
      sb
        .from("expenses")
        .select("*")
        .eq("user_id", uid)
        .gte("spent_on", from)
        .lt("spent_on", to)
        .order("spent_on", { ascending: false })
        .order("created_at", { ascending: false }),
    ]);
    if (allow.error) throw allow.error;
    if (exp.error) throw exp.error;
    if (uidRef.current !== uid) return;
    setAllowances((allow.data ?? []) as AllowanceEntry[]);
    setExpenses((exp.data ?? []) as Expense[]);
  }, []);

  const loadStatic = useCallback(async () => {
    const uid = uidRef.current;
    const sb = getSupabase();
    const cats = await sb.from("categories").select("*").eq("user_id", uid).order("sort_order");
    if (cats.error) throw cats.error;
    if (uidRef.current !== uid) return;
    setCategories((cats.data ?? []) as Category[]);
  }, []);

  const refreshAll = useCallback(async () => {
    try {
      await Promise.all([loadStatic(), loadMonthData(selectedMonth)]);
    } catch (e) {
      pushToast(errMsg(e), "error");
    }
  }, [loadStatic, loadMonthData, selectedMonth, pushToast]);

  // ---- Profiles & session lifecycle ---------------------------------------
  const clearData = useCallback(() => {
    setCategories([]);
    setAllowances([]);
    setExpenses([]);
  }, []);

  // ---- Offline queue: expenses logged without signal, synced when back online.
  const selectedRef = useRef(selectedMonth);
  selectedRef.current = selectedMonth;

  const flushQueue = useCallback(async () => {
    const uid = uidRef.current;
    if (!uid || (typeof navigator !== "undefined" && !navigator.onLine)) return;
    const queue = readQueue(uid);
    if (queue.length === 0) return;
    const sb = getSupabase();
    const remaining: QueuedExpense[] = [];
    let synced = 0;
    for (const item of queue) {
      const { error } = await sb.from("expenses").insert({ user_id: uid, ...item.payload });
      if (error) remaining.push(item);
      else synced++;
    }
    writeQueue(uid, remaining);
    setPendingCount(remaining.length);
    if (synced > 0) {
      pushToast(`Synced ${synced} offline expense${synced > 1 ? "s" : ""}`);
      if (uidRef.current === uid) await loadMonthData(selectedRef.current).catch(() => {});
    }
  }, [loadMonthData, pushToast]);

  /** Loads everything for one profile and makes it the active one on screen. */
  const loadProfile = useCallback(
    async (profile: ProfileId) => {
      const uid = PROFILE_IDS[profile];
      uidRef.current = uid;
      clearData();
      setUser({ id: uid });
      setPendingCount(readQueue(uid).length);
      try {
        await loadStatic();
      } catch (e) {
        pushToast(errMsg(e), "error");
      } finally {
        if (uidRef.current === uid) setReady(true);
      }
      void flushQueue();
    },
    [clearData, flushQueue, loadStatic, pushToast],
  );

  // Open the profile this device last used.
  useEffect(() => {
    const initial = getActiveProfile();
    activeRef.current = initial;
    setActiveProfileState(initial);
    void loadProfile(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const switchProfile = useCallback(async () => {
    const next = otherProfile(activeRef.current);
    activeRef.current = next;
    setActiveProfileState(next);
    persistActiveProfile(next);
    setReady(false);
    await loadProfile(next);
    pushToast(`Switched to ${profileLabel(next)}`);
  }, [loadProfile, pushToast]);

  useEffect(() => {
    if (!user) return;
    loadMonthData(selectedMonth).catch((e) => pushToast(errMsg(e), "error"));
  }, [user, selectedMonth, loadMonthData, pushToast]);

  // ---- Mutations -----------------------------------------------------------
  const addExpense: TrackerState["addExpense"] = async (input) => {
    const uid = uidRef.current;
    if (!uid) return false;
    const payload = {
      category_id: input.category_id,
      amount: input.amount,
      payment_method: input.payment_method,
      note: input.note,
      spent_on: input.spent_on,
      over_budget_override: input.over_budget_override,
    };
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const optimistic: Expense = {
      ...payload,
      id: tempId,
      user_id: uid,
      receipt_path: null,
      created_at: new Date().toISOString(),
    };
    if (input.spent_on.slice(0, 7) === selectedRef.current) {
      setExpenses((list) => [optimistic, ...list]);
    }

    const offline = typeof navigator !== "undefined" && !navigator.onLine;
    if (!offline) {
      const { data, error } = await getSupabase().from("expenses").insert({ user_id: uid, ...payload }).select().single();
      if (!error && data) {
        setExpenses((list) => list.map((e) => (e.id === tempId ? (data as Expense) : e)));
        return (data as Expense).id;
      }
      const msg = errMsg(error);
      if (!/fetch|network|failed/i.test(msg)) {
        setExpenses((list) => list.filter((e) => e.id !== tempId));
        pushToast(msg, "error");
        return false;
      }
    }
    // No connection: keep it on this device and sync when back online.
    writeQueue(uid, [...readQueue(uid), { tempId, payload }]);
    setPendingCount(readQueue(uid).length);
    pushToast("Saved offline. It will sync when you're back online.", "warn");
    return tempId;
  };

  const updateExpense: TrackerState["updateExpense"] = async (id, patch) => {
    const before = expenses.find((e) => e.id === id);
    if (!before) return false;
    setExpenses((list) => list.map((e) => (e.id === id ? { ...e, ...patch } : e)));
    const { id: _id, user_id: _u, created_at: _c, ...dbPatch } = patch;
    void _id; void _u; void _c;
    const { error } = await getSupabase().from("expenses").update(dbPatch).eq("id", id);
    if (error) {
      setExpenses((list) => list.map((e) => (e.id === id ? before : e)));
      pushToast(errMsg(error), "error");
      return false;
    }
    return true;
  };

  const deleteExpense: TrackerState["deleteExpense"] = async (id) => {
    const before = expenses;
    setExpenses((list) => list.filter((e) => e.id !== id));
    const { error } = await getSupabase().from("expenses").delete().eq("id", id);
    if (error) {
      setExpenses(before);
      pushToast(errMsg(error), "error");
      return false;
    }
    pushToast("Expense deleted");
    return true;
  };

  const setBaseAllowances: TrackerState["setBaseAllowances"] = async (amounts) => {
    if (!user) return false;
    const sb = getSupabase();
    const writes = PAYMENT_METHODS.map((wallet) => {
      const amount = amounts[wallet];
      const existing = allowances.find((a) => a.kind === "base" && a.wallet === wallet);
      if (existing) return sb.from("monthly_allowances").update({ amount }).eq("id", existing.id);
      if (amount === 0) return null;
      return sb
        .from("monthly_allowances")
        .insert({ user_id: user.id, month: selectedMonth, wallet, amount, kind: "base" });
    }).filter((w): w is NonNullable<typeof w> => w !== null);

    const results = await Promise.all(writes);
    // Reload the month so the screen shows exactly what was saved.
    await loadMonthData(selectedMonth).catch(() => {});
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      pushToast(errMsg(failed.error), "error");
      return false;
    }
    pushToast("Allowance saved 🦆");
    return true;
  };

  const addAllowanceEntry: TrackerState["addAllowanceEntry"] = async (wallet, amount, kind, note) => {
    if (!user) return false;
    const { data, error } = await getSupabase()
      .from("monthly_allowances")
      .insert({ user_id: user.id, month: selectedMonth, wallet, amount, kind, note: note || null })
      .select()
      .single();
    if (error) {
      pushToast(errMsg(error), "error");
      return false;
    }
    setAllowances((list) => [...list, data as AllowanceEntry]);
    pushToast(`Added to ${wallet}`);
    return true;
  };

  const saveCategory: TrackerState["saveCategory"] = async (input) => {
    if (!user) return false;
    const sb = getSupabase();
    const payload = {
      name: input.name.trim(),
      icon: input.icon ?? "circle",
      color: input.color ?? "#8B5CF6",
      monthly_limit: input.monthly_limit ?? null,
      limit_mode: input.limit_mode ?? "soft_warn",
    };
    if (input.id) {
      const prev = categories;
      setCategories((list) => list.map((c) => (c.id === input.id ? { ...c, ...payload } : c)));
      const { error } = await sb.from("categories").update(payload).eq("id", input.id);
      if (error) {
        setCategories(prev);
        pushToast(errMsg(error), "error");
        return false;
      }
    } else {
      const sort_order = categories.length ? Math.max(...categories.map((c) => c.sort_order)) + 1 : 1;
      const { data, error } = await sb
        .from("categories")
        .insert({ ...payload, user_id: user.id, sort_order })
        .select()
        .single();
      if (error) {
        pushToast(errMsg(error), "error");
        return false;
      }
      setCategories((list) => [...list, data as Category]);
    }
    pushToast("Category saved");
    return true;
  };

  const deleteCategory: TrackerState["deleteCategory"] = async (id, reassignTo) => {
    const sb = getSupabase();
    // Move existing expenses first (category_id is RESTRICT on delete).
    const { error: moveErr } = await sb.from("expenses").update({ category_id: reassignTo }).eq("category_id", id);
    if (moveErr) {
      pushToast(errMsg(moveErr), "error");
      return false;
    }
    const { error } = await sb.from("categories").delete().eq("id", id);
    if (error) {
      pushToast(errMsg(error), "error");
      return false;
    }
    setCategories((list) => list.filter((c) => c.id !== id));
    setExpenses((list) => list.map((e) => (e.category_id === id ? { ...e, category_id: reassignTo } : e)));
    pushToast("Category deleted");
    return true;
  };

  const reorderCategories: TrackerState["reorderCategories"] = async (orderedIds) => {
    const prev = categories;
    setCategories((list) =>
      orderedIds
        .map((id, idx) => {
          const c = list.find((x) => x.id === id);
          return c ? { ...c, sort_order: idx + 1 } : null;
        })
        .filter((x): x is Category => x !== null),
    );
    const sb = getSupabase();
    const results = await Promise.all(
      orderedIds.map((id, idx) => sb.from("categories").update({ sort_order: idx + 1 }).eq("id", id)),
    );
    const failed = results.find((r) => r.error);
    if (failed?.error) {
      setCategories(prev);
      pushToast(errMsg(failed.error), "error");
      return false;
    }
    return true;
  };

  // Sync queued offline expenses when the connection comes back.
  useEffect(() => {
    const onOnline = () => void flushQueue();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [flushQueue]);

  const value: TrackerState = {
    user,
    ready,
    currentMonth,
    selectedMonth,
    setSelectedMonth,
    categories,
    allowances,
    expenses,
    refreshAll,
    toasts,
    pushToast,
    addExpense,
    updateExpense,
    deleteExpense,
    setBaseAllowances,
    addAllowanceEntry,
    saveCategory,
    deleteCategory,
    reorderCategories,
    activeProfile,
    switchProfile,
    pendingCount,
  };

  return <TrackerContext.Provider value={value}>{children}</TrackerContext.Provider>;
}

export function useTracker() {
  const ctx = useContext(TrackerContext);
  if (!ctx) throw new Error("useTracker must be used inside <TrackerProvider>");
  return ctx;
}
