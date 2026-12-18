import { PAYMENT_METHODS, type AllowanceEntry, type Category, type Expense, type Wallet } from "@/lib/types";
import { cents } from "@/lib/format";
import { spentByCategory } from "@/lib/budget";

export type WalletStat = {
  wallet: Wallet;
  allowance: number;
  spent: number;
  remaining: number;
};

export type MonthStats = {
  totalAllowance: number;
  hasBase: boolean;
  totalSpent: number;
  remaining: number;
  pctSpent: number; // 0..∞ of total allowance
  wallets: WalletStat[];
  byCategory: Array<{ category: Category; spent: number }>;
};

export function computeMonthStats(
  categories: Category[],
  allowances: AllowanceEntry[],
  expenses: Expense[],
): MonthStats {
  const totalAllowance = cents(allowances.reduce((s, a) => s + Number(a.amount), 0));
  const hasBase = allowances.some((a) => a.kind === "base");
  const totalSpent = cents(expenses.reduce((s, e) => s + Number(e.amount), 0));
  const spent = spentByCategory(expenses);

  const wallets: WalletStat[] = PAYMENT_METHODS.map((wallet) => {
    const allowance = cents(
      allowances.filter((a) => a.wallet === wallet).reduce((s, a) => s + Number(a.amount), 0),
    );
    const walletSpent = cents(
      expenses.filter((e) => e.payment_method === wallet).reduce((s, e) => s + Number(e.amount), 0),
    );
    return { wallet, allowance, spent: walletSpent, remaining: cents(allowance - walletSpent) };
  });

  return {
    totalAllowance,
    hasBase,
    totalSpent,
    remaining: cents(totalAllowance - totalSpent),
    pctSpent: totalAllowance > 0 ? totalSpent / totalAllowance : totalSpent > 0 ? 1 : 0,
    wallets,
    byCategory: categories.map((category) => ({ category, spent: spent.get(category.id) ?? 0 })),
  };
}
