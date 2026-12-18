"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

/** Icon button in the header that switches between light and dark mode. */
export function ThemeToggle() {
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
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      className="grid h-11 w-11 place-items-center rounded-full text-[#6B5F8A] active:bg-[#EDE9FE]"
    >
      {dark ? <Sun size={20} /> : <Moon size={20} />}
    </button>
  );
}
