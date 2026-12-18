"use client";

import { DuckMascot } from "@/components/DuckMascot";
import { InsightsPanel } from "@/components/InsightsPanel";

export default function InsightsPage() {
  return (
    <div className="space-y-5">
      <header className="pt-2">
        <div className="flex items-center gap-2">
          <DuckMascot mood="idle" size={36} />
          <h1 className="text-xl font-extrabold text-[#2E1065]">Insights</h1>
        </div>
      </header>

      <InsightsPanel />
    </div>
  );
}
