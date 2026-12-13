// Время работы операторов не совпадает с периодами выдачи оборудования.
export const SHIFT_MS = 12 * 3600_000;
const dayAnchor = 5 * 3600_000; // 08:00 МСК
export function operatorShiftStart(time: number) {
  return Math.floor((time - dayAnchor) / SHIFT_MS) * SHIFT_MS + dayAnchor;
}

export type Movement = {
  id: number;
  serial: string;
  operatorEmployeeId: string | null;
  operatorName: string | null;
  occurredAt: string | Date;
  action: string;
  worker: string;
};
type Account = { employeeId: string; displayName: string; active: boolean; role: string; createdAt: string | Date };

// API отдаёт максимум 1000 строк, без курсора. Полные интервалы делим
// на непересекающиеся части. Не выдаём неполный результат за весь отчёт.
export async function readShift(start: number, read: (from: string, to: string) => Promise<Movement[]>) {
  let requests = 0;
  async function part(from: number, to: number): Promise<Movement[]> {
    if (++requests > 63) throw new Error("SHIFT_LIMIT");
    const rows = await read(new Date(from).toISOString(), new Date(to).toISOString());
    if (rows.length < 1000) return rows;
    if (to - from <= 1) throw new Error("SHIFT_LIMIT");
    const mid = Math.floor((from + to) / 2);
    return [...await part(from, mid), ...await part(mid, to)];
  }
  // Оператор может отменить действие в течение 12 секунд, в том числе за границей смены.
  return part(start, start + SHIFT_MS + 15_000);
}

const normalize = (value: string) => value.normalize("NFKC").trim().replace(/\s+/gu, " ").toLocaleUpperCase("ru-RU");
const counts = () => ({ issue: 0, returned: 0, exchange: 0 });
function category(action: string) {
  if (action.startsWith("Выдача")) return "issue";
  if (action.startsWith("Возврат") || action.startsWith("Приём от") || action.startsWith("Прием от")) return "returned";
  // Вторая запись пары «Замена: сдан» не добавляет ещё одно обслуживание.
  if (action.startsWith("Замена: выдан")) return "exchange";
  return null;
}

function person(name: string, at: number) {
  return { name, first: at, last: at, ...counts() };
}

function operator(id: string, name: string) {
  return { id, name, people: new Map<string, ReturnType<typeof person>>(), ...counts(), first: Infinity, last: -Infinity };
}

export function summarizeShift(rows: Movement[], accounts: Account[], start: number, now: number) {
  const end = start + SHIFT_MS;
  const roster = new Map(accounts.map((a) => [normalize(a.employeeId), a]));
  const operators = new Map<string, ReturnType<typeof operator>>();
  const visitors = new Set<string>();
  const totals = counts();
  const valid = new Map<number, Movement>();
  const byKey = new Map<string, number[]>();
  let missingOperator = 0;
  let missingHolder = 0;
  let undone = 0;

  const unique = [...new Map(rows.map((m) => [m.id, m])).values()];
  unique.sort((a, b) => +new Date(a.occurredAt) - +new Date(b.occurredAt) || a.id - b.id);
  for (const m of unique) {
    const at = +new Date(m.occurredAt);
    if (!Number.isFinite(at) || at < start || at > now) continue;
    const action = m.action.replace(/^Отмена:\s*/i, "");
    if (!category(action)) continue;
    const key = JSON.stringify([m.operatorEmployeeId, m.serial, action, normalize(m.worker || "")]);
    if (action !== m.action) {
      const match = byKey.get(key)?.pop();
      if (match !== undefined && valid.delete(match)) undone++;
    } else if (at < end) {
      const stack = byKey.get(key) ?? [];
      stack.push(m.id);
      byKey.set(key, stack);
      valid.set(m.id, m);
    }
  }

  for (const m of valid.values()) {
    const kind = category(m.action)!;
    const id = normalize(m.operatorEmployeeId || "");
    if (!id) { missingOperator++; continue; }
    const at = +new Date(m.occurredAt);
    const op = operators.get(id) ?? operator(id, roster.get(id)?.displayName || m.operatorName || id);
    operators.set(id, op);
    op.first = Math.min(at, op.first);
    op.last = Math.max(at, op.last);
    op[kind]++;
    totals[kind]++;
    const key = normalize(m.worker || "");
    if (!key || /^[-—–]+$/.test(key)) { missingHolder++; continue; }
    visitors.add(key);
    const worker = op.people.get(key) ?? person(m.worker.trim(), at);
    worker[kind]++;
    worker.last = at;
    op.people.set(key, worker);
  }

  const sorted = [...operators.values()].sort((a, b) => b.people.size - a.people.size ||
    (b.issue + b.returned + b.exchange) - (a.issue + a.returned + a.exchange) || a.name.localeCompare(b.name, "ru"));
  const absent = accounts.filter((a) => a.active && a.role === "operator" && !operators.has(normalize(a.employeeId)) &&
    (!a.createdAt || +new Date(a.createdAt) < end));
  return { sorted, absent, visitors: visitors.size, totals, missingOperator, missingHolder, undone };
}
