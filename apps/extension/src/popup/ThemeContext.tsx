import { useEffect, useState, type ReactNode } from "react";
import { browser } from "wxt/browser";

export type ExtensionTheme = "dark" | "light";

const THEME_STORAGE_KEY = "subsslayer:extension_theme_v1";

interface ThemeProviderProps {
  children: (ctx: { theme: ExtensionTheme; toggleTheme: () => void }) => ReactNode;
}

export function ExtensionThemeProvider({ children }: ThemeProviderProps) {
  const [theme, setTheme] = useState<ExtensionTheme>("dark");

  useEffect(() => {
    let active = true;
    async function loadTheme() {
      try {
        const stored = await browser.storage.local.get(THEME_STORAGE_KEY);
        const raw = stored[THEME_STORAGE_KEY];
        if (active && (raw === "light" || raw === "dark")) {
          setTheme(raw);
        }
      } catch {
        // Fallback to dark theme outside browser storage context.
      }
    }
    void loadTheme();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(theme);
    root.style.colorScheme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const next: ExtensionTheme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      void browser.storage.local.set({ [THEME_STORAGE_KEY]: next });
    } catch {
      // Ignore storage persistence errors in isolated tests.
    }
  };

  return <>{children({ theme, toggleTheme })}</>;
}
