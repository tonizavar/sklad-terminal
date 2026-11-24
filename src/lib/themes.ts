export const THEME_KEY = "sklad.theme";

export interface ThemeDef {
  id: string;
  label: string;
  /** Цвета для свотчей в меню: фон / акцент / статус. */
  swatch: [string, string, string];
}

export const THEMES: ThemeDef[] = [
  { id: "terminal", label: "Терминал", swatch: ["#0e0e0e", "#fff705", "#26d07c"] },
  { id: "amber", label: "Янтарь", swatch: ["#1a130a", "#ffb300", "#3ec97e"] },
  { id: "signal", label: "Сигнал", swatch: ["#0b101c", "#00c8e0", "#22cc7a"] },
  { id: "brigade", label: "Бригада", swatch: ["#0a140c", "#9ae600", "#22cc7a"] },
  { id: "post", label: "Пост", swatch: ["#16171b", "#ff6a00", "#26b56e"] },
  { id: "quartz", label: "Кварц", swatch: ["#f3f1ec", "#1268c4", "#0e9e5f"] },
  { id: "gta", label: "GTA 6", swatch: ["#0b0b10", "#ff4fd8", "#00fdcf"] },
  { id: "arena", label: "Арена", swatch: ["#050810", "#22d3ee", "#b8f34a"] },
];

export function applyTheme(id: string) {
  const theme = THEMES.some((t) => t.id === id) ? id : "terminal";
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
}

export function currentTheme(): string {
  return localStorage.getItem(THEME_KEY) ?? "terminal";
}
