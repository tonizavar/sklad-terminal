import type { DeviceState, DeviceStatus } from "@contracts/types";

/** Сканер считается просроченным через 14 часов после выдачи. */
export const DEBT_HOURS = 14;

const RUSSIAN_KEYBOARD: Record<string, string> = {
  "ё": "`", "й": "q", "ц": "w", "у": "e", "к": "r", "е": "t", "н": "y", "г": "u", "ш": "i", "щ": "o", "з": "p", "х": "[", "ъ": "]",
  "ф": "a", "ы": "s", "в": "d", "а": "f", "п": "g", "р": "h", "о": "j", "л": "k", "д": "l", "ж": ";", "э": "'",
  "я": "z", "ч": "x", "с": "c", "м": "v", "и": "b", "т": "n", "ь": "m", "б": ",", "ю": ".",
};

/** Переводит ввод латинского кода, набранный при включённой русской раскладке. */
export function fromRussianKeyboardLayout(value: string): string {
  return [...value].map((char) => {
    const lower = char.toLowerCase();
    const mapped = RUSSIAN_KEYBOARD[lower];
    if (!mapped) return char;
    return char === lower ? mapped : mapped.toUpperCase();
  }).join("");
}

export function isDebt(device: Pick<DeviceState, "status" | "issuedAt">, now: Date = new Date()): boolean {
  if (device.status !== "issued" || !device.issuedAt) return false;
  return now.getTime() - new Date(device.issuedAt).getTime() > DEBT_HOURS * 3600 * 1000;
}

export function elapsedLabel(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "—";
  const ms = now.getTime() - new Date(iso).getTime();
  if (ms < 0) return "0 мин";
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days} д ${hours % 24} ч`;
  if (hours > 0) return `${hours} ч ${minutes % 60} мин`;
  return `${minutes} мин`;
}

export function formatTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ru-RU", { timeZone: "Europe/Moscow", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export function formatDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return "—";
  const d = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ru-RU", {
    timeZone: "Europe/Moscow",
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export const STATUS_STYLE: Record<DeviceStatus, { label: string; className: string }> = {
  free: { label: "Свободен", className: "text-[hsl(var(--st-free))] border-[hsl(var(--st-free)/0.4)]" },
  issued: { label: "Выдан", className: "text-[hsl(var(--st-issued))] border-[hsl(var(--st-issued)/0.4)]" },
  repair: { label: "Ремонт", className: "text-[hsl(var(--st-repair))] border-[hsl(var(--st-repair)/0.4)]" },
};

/** Автоматическая смена по МСК: день с 04:00 до 15:59, ночь с 16:00 до 03:59. */
export function currentShift(now: Date): "День" | "Ночь" {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  return hour >= 4 && hour < 16 ? "День" : "Ночь";
}

/** Приводит смену к «День»/«Ночь» — старые записи хранили «Дневная»/«Ночная». */
export function normalizeShift(s: string): "День" | "Ночь" | null {
  const v = s.trim().toLowerCase();
  if (v.startsWith("ден") || v.startsWith("днев") || v === "day") return "День";
  if (v.startsWith("ноч") || v === "night") return "Ночь";
  return null;
}

/** Короткий звуковой сигнал результата операции. */
let audioCtx: AudioContext | null = null;
export function beep(kind: "ok" | "warn" | "error", enabled: boolean) {
  if (!enabled) return;
  try {
    audioCtx ??= new AudioContext();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.frequency.value = kind === "ok" ? 880 : kind === "warn" ? 520 : 220;
    osc.type = "square";
    gain.gain.setValueAtTime(0.08, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.18);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.2);
  } catch {
    // Звук недоступен — не критично.
  }
}

/** CSV с BOM и точкой с запятой — открывается в русском Excel. */
export function toCsv(rows: string[][]): string {
  const escape = (value: string) => {
    const cell = /^[\s]*[=+@-]/.test(value) ? "'" + value : value;
    return /[";\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
  };
  return "﻿" + rows.map((r) => r.map(escape).join(";")).join("\n");
}

export function downloadText(filename: string, content: string, mime = "text/csv;charset=utf-8") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Часы в полях datetime-local соответствуют сменам поста (МСК, UTC+3). */
export function moscowInput(time: number) {
  return new Date(time + 3 * 3600000).toISOString().slice(0, 16);
}

export function shiftPeriod(now: Date, previous: boolean) {
  // 04:00 и 16:00 МСК соответствуют 01:00 и 13:00 UTC.
  const length = 12 * 3600000;
  const start = Math.floor((now.getTime() - 3600000) / length) * length + 3600000;
  return previous
    ? { from: moscowInput(start - length), to: moscowInput(start) }
    : { from: moscowInput(start), to: moscowInput(now.getTime() + 60000) };
}

export function reportPeriod(from: string, to: string) {
  const start = new Date(from + ":00+03:00");
  const end = new Date(to + ":00+03:00");
  const duration = end.getTime() - start.getTime();
  if (!Number.isFinite(duration)) return { error: "Укажите начало и конец периода." };
  if (duration <= 0) return { error: "Конец периода должен быть позже начала." };
  if (duration > 31 * 86400000) return { error: "Выберите период до 31 суток." };
  return { from: start.toISOString(), to: end.toISOString() };
}
