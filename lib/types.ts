export const PAYMENT_METHODS = ["Cash", "GCash", "Bank"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** A wallet is a payment method: each one has its own allowance. */
export type Wallet = PaymentMethod;

export type LimitMode = "soft_warn" | "hard_block";

export type Category = {
  id: string;
  user_id: string;
  name: string;
  icon: string;
  color: string;
  monthly_limit: number | null;
  limit_mode: LimitMode;
  sort_order: number;
};

export type Expense = {
  id: string;
  user_id: string;
  category_id: string;
  amount: number;
  payment_method: PaymentMethod;
  note: string;
  spent_on: string; // YYYY-MM-DD
  over_budget_override: boolean;
  receipt_path: string | null;
  created_at: string;
};

export type AllowanceKind = "base" | "topup" | "adjustment";

export type AllowanceEntry = {
  id: string;
  user_id: string;
  month: string; // YYYY-MM
  wallet: Wallet;
  amount: number;
  kind: AllowanceKind;
  note: string | null;
  created_at: string;
};
