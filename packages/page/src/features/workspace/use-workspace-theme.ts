import { useEffect, useLayoutEffect, useState } from "react";
import type { Theme } from "@excalidraw/excalidraw/element/types";

const STORAGE_KEY = "excali-editor-theme";
export type ThemePreference = Theme | "system";

function storedPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "light" || value === "dark" || value === "system") return value;
  } catch { /* Storage unavailable: follow the system. */ }
  return "system";
}

const systemTheme = (): Theme => matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";

/**
 * Light, dark or system theme for the workspace. The resolved theme drives the
 * Excalidraw `theme` prop and the `.dark` class used by workspace surfaces; a
 * "system" preference tracks operating-system changes while the app is open.
 */
export function useWorkspaceTheme() {
  const [preference, setPreference] = useState<ThemePreference>(storedPreference);
  const [system, setSystem] = useState<Theme>(systemTheme);
  useEffect(() => {
    const query = matchMedia("(prefers-color-scheme: dark)");
    const update = () => setSystem(query.matches ? "dark" : "light");
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  const theme = preference === "system" ? system : preference;
  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
  }, [theme]);
  const change = (next: ThemePreference) => {
    setPreference(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* Preference only. */ }
  };
  return { theme, preference, change };
}
