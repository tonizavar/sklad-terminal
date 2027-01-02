import { createContext, useContext } from "react";

export const FESTIVE_KEY = "sklad.festive";
export const THEME_KEY = "sklad.theme";
export const SOUND_KEY = "sklad.sound";
export type AppTheme = "studio" | "light";

export const AppearanceContext = createContext<{
  theme: AppTheme;
  festive: boolean;
  toggleTheme: () => void;
  toggleFestive: () => void;
} | null>(null);

export function useAppearance() {
  const value = useContext(AppearanceContext);
  if (!value) throw new Error("AppearanceContext is unavailable");
  return value;
}

export function readTheme(): AppTheme {
  return localStorage.getItem(THEME_KEY) === "light" ? "light" : "studio";
}

const DAY = 86_400_000;
const MOSCOW = 3 * 3600_000;

export function seasonAt(now: Date) {
  const time = now.getTime() + MOSCOW;
  const date = new Date(time);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const arrived = month === 0 && day <= 15;
  const before = month === 11 && day >= 20;
  const remaining = Math.ceil((Date.UTC(year + 1, 0, 1) - time) / 1000);
  return {
    active: arrived || before,
    arrived,
    year: arrived ? year : year + 1,
    untilMidnight: DAY - (time % DAY),
    days: Math.floor(remaining / 86400),
    hours: Math.floor(remaining / 3600) % 24,
    minutes: Math.floor(remaining / 60) % 60,
    seconds: remaining % 60,
  };
}

export function readFestive(now = new Date()) {
  const saved = localStorage.getItem(FESTIVE_KEY);
  return saved === "on" || (saved !== "off" && seasonAt(now).active);
}

export function paintAppearance(theme: AppTheme, festive: boolean) {
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.festive = festive ? "on" : "off";
  const color = theme === "light" ? (festive ? "#f0f7fc" : "#f4f6f9") : (festive ? "#081927" : "#0d1014");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
}
