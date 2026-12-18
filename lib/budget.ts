import type { Expense } from "@/lib/types";
import { cents } from "@/lib/format";

export function spentByCategory(expenses: Expense[]) {
  const map = new Map<string, number>();
  for (const e of expenses) {
    map.set(e.category_id, cents((map.get(e.category_id) ?? 0) + Number(e.amount)));
  }
  return map;
}
