export * from "./errors";

// --- Общие типы терминала (фронтенд ↔ бэкенд) -------------------------------

export type DeviceStatus = "free" | "issued" | "repair";

export interface DeviceState {
  serial: string;
  model: string;
  status: DeviceStatus;
  holder: string;
  shift: string;
  issuedAt: string | null;
  lastMove: string | null;
  defect: string;
  version: string;
  deletedAt: string | null;
}

/** Одно изменение устройства внутри атомарной операции. */
export interface DeviceChange {
  serial: string;
  /** Снимок «до» (null — устройства нет в базе). */
  before: DeviceState | null;
  /** Снимок «после» (null — списание). */
  after: DeviceState | null;
  action: string;
  worker: string;
  ts: string;
}

export interface ApplyResult {
  status: "applied" | "conflict";
  serials?: string[];
}

export interface SessionProfile {
  employeeId: string;
  displayName: string;
  role: "owner" | "operator";
  sessionId: string;
  terminalId: string;
  expiresAt: string;
  /** Сотрудник должен сменить PIN (после сброса владельцем). */
  mustChangePin?: boolean;
}

export const STATUS_LABELS: Record<DeviceStatus, string> = {
  free: "Свободен",
  issued: "Выдан",
  repair: "В ремонте",
};

export const EMPLOYEE_ID_PATTERN = /^[A-Z0-9_.-]{2,45}$/;
export const MAX_DEVICE_OPERATION_SIZE = 500;

/** Общий формат нужен для чтения старых записей и истории. */
export const SERIAL_PATTERN = /^(SN;)?[A-Z0-9_.-]{2,60}$/;
export const PIN_PATTERN = /^[0-9]{6,12}$/;

export type ScannerModel = "Zebra" | "Point" | "Meferi";

/** Zebra — 14 цифр; у части существующего парка перед ними стоит S. */
export const ZEBRA_SERIAL_PATTERN = /^S?[0-9]{14}$/;
/** Point — ровно 10 цифр. */
export const POINT_SERIAL_PATTERN = /^[0-9]{10}$/;
/** Meferi — префикс MEK4CS и 12 цифр (например, MEK4CS125228011141). */
export const MEFERI_SERIAL_PATTERN = /^MEK4CS[0-9]{12}$/;

/**
 * Короткие ID раньше могли попасть в реестр как устройства. После списания
 * такой записи её номер снова доступен для бейджа. Полные серийные номера
 * и все действующие устройства по-прежнему защищены от повторного скана.
 */
export function isArchivedBadge(row: { serial: string; deletedAt: Date | string | null }): boolean {
  return row.deletedAt != null && /^[0-9]{2,9}$/.test(row.serial);
}

/**
 * Модель нового сканера определяется только серийным номером.
 * Старые нестандартные записи остаются доступными для обычных операций,
 * но зарегистрировать новый сканер с таким номером нельзя.
 */
export function scannerModelForSerial(serial: string): ScannerModel | null {
  const value = serial.trim().toUpperCase();
  if (ZEBRA_SERIAL_PATTERN.test(value)) return "Zebra";
  if (POINT_SERIAL_PATTERN.test(value)) return "Point";
  if (MEFERI_SERIAL_PATTERN.test(value)) return "Meferi";
  return null;
}

/**
 * Понятная ошибка для кода, который сканер иногда считывает вместо серийника.
 * Двенадцатизначный буквенно-цифровой код (например, 88BCAC027328) — не сканер.
 */
export function scannerSerialError(serial: string): string | null {
  const value = serial.trim().toUpperCase();
  if (scannerModelForSerial(value)) return null;
  if (/^[0-9A-F]{12}$/.test(value) && /[A-F]/.test(value)) {
    return "Ошибка сканирования: такой код не является серийным номером сканера";
  }
  return "Неверный формат: Zebra — 14 цифр (можно с S), Point — 10 цифр, Meferi — MEK4CS и 12 цифр";
}
