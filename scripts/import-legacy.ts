/**
 * Одноразовый импорт данных из бэкапа Supabase-проекта sklad-terminal.
 * Запуск: npx tsx scripts/import-legacy.ts /path/to/backup.json
 * Идемпотентен: повторный запуск пропускает уже импортированные строки.
 */
import "dotenv/config";
import { readFileSync } from "fs";
import { createHash, randomBytes, scryptSync } from "crypto";
import { drizzle } from "drizzle-orm/mysql2";
import { sql } from "drizzle-orm";
import * as schema from "../db/schema";

const file = process.argv[2];
if (!file) {
  console.error("Укажите путь к backup.json");
  process.exit(1);
}
const backup = JSON.parse(readFileSync(file, "utf8"));
const db = drizzle(process.env.DATABASE_URL!, { mode: "planetscale", schema });

function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 32).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

const parseTs = (v: unknown): Date | null => {
  if (!v) return null;
  const d = new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};

async function ensureCounter(name: string, atLeast: number) {
  await db
    .insert(schema.counters)
    .values({ id: name, value: atLeast })
    .onDuplicateKeyUpdate({
      set: { value: sql`GREATEST(${schema.counters.value}, ${atLeast})` },
    });
}

async function nextRevision(tx: any): Promise<number> {
  await tx
    .insert(schema.counters)
    .values({ id: "device_revision", value: 1 })
    .onDuplicateKeyUpdate({ set: { value: sql`${schema.counters.value} + 1` } });
  const [row] = await tx
    .select({ value: schema.counters.value })
    .from(schema.counters)
    .where(sql`${schema.counters.id} = 'device_revision'`);
  return row.value;
}

async function main() {
  // 1. Операторы. Временный PIN всем, кроме создателя (его задаст мигратор).
  const ownerPin = process.env.OWNER_PIN;
  if (!ownerPin) {
    console.error("Задайте OWNER_PIN=<pin создателя> в окружении.");
    process.exit(1);
  }
  const tempPin = String(Math.floor(100000 + Math.random() * 900000));
  console.log(`Временный PIN операторов: ${tempPin} (передайте сотрудникам или сбросьте индивидуально)`);
  for (const op of backup.operators ?? []) {
    const pin = op.role === "owner" ? ownerPin : tempPin;
    await db
      .insert(schema.operators)
      .values({
        employeeId: op.employee_id,
        displayName: op.display_name ?? "",
        pinHash: hashPin(pin),
        role: op.role,
        active: op.active ?? true,
      })
      .onDuplicateKeyUpdate({ set: { displayName: op.display_name ?? "", active: op.active ?? true } });
  }
  console.log(`operators: ${backup.operators?.length ?? 0}`);

  // 2. Устройства — сохраняем исходные версии и время последнего движения.
  let devCount = 0;
  for (const d of backup.devices ?? []) {
    const revision = await nextRevision(db);
    await db
      .insert(schema.devices)
      .values({
        serial: d.serial,
        model: d.model ?? "",
        status: d.status ?? "free",
        holder: d.holder ?? "",
        shift: d.shift ?? "—",
        issuedAt: parseTs(d.issued_at),
        lastMove: parseTs(d.last_move),
        defect: d.defect ?? "",
        version: d.version ?? "legacy",
        deletedAt: parseTs(d.deleted_at),
        revision,
      })
      .onDuplicateKeyUpdate({
        set: {
          model: d.model ?? "",
          status: d.status ?? "free",
          holder: d.holder ?? "",
          shift: d.shift ?? "—",
          issuedAt: parseTs(d.issued_at),
          lastMove: parseTs(d.last_move),
          defect: d.defect ?? "",
          version: d.version ?? "legacy",
          deletedAt: parseTs(d.deleted_at),
        },
      });
    devCount++;
  }
  console.log(`devices: ${devCount}`);

  // 3. История движений — сохраняем исходные id, пропускаем дубликаты.
  const CHUNK = 200;
  let movCount = 0;
  const movs = backup.movements ?? [];
  for (let i = 0; i < movs.length; i += CHUNK) {
    const batch = movs.slice(i, i + CHUNK).map((m: any) => ({
      id: m.id,
      eventId: m.event_id ?? `legacy:${m.id}`,
      serial: m.serial,
      action: m.action ?? "",
      worker: m.worker ?? "",
      occurredAt: parseTs(m.occurred_at) ?? parseTs(m.created_at) ?? new Date(),
      operatorEmployeeId: m.operator_employee_id ?? null,
      operatorSessionId: m.operator_session_id ?? null,
      terminalId: m.terminal_id ?? null,
      createdAt: parseTs(m.received_at) ?? new Date(),
    }));
    if (batch.length === 0) continue;
    await db.insert(schema.movements).values(batch).onDuplicateKeyUpdate({ set: { id: sql`${schema.movements.id}` } });
    movCount += batch.length;
  }
  console.log(`movements: ${movCount}`);

  // 4. Аудит — сохраняем исходные id и ключи.
  let audCount = 0;
  const events = backup.audit_events ?? [];
  for (let i = 0; i < events.length; i += CHUNK) {
    const batch = events.slice(i, i + CHUNK).map((a: any) => ({
      id: a.id,
      eventKey: a.event_key ?? null,
      operatorEmployeeId: a.operator_employee_id ?? null,
      operatorSessionId: a.operator_session_id ?? null,
      terminalId: a.terminal_id ?? null,
      action: a.action ?? "legacy",
      outcome: a.outcome ?? "ok",
      details: a.details ?? null,
      occurredAt: parseTs(a.occurred_at) ?? new Date(),
      capturedAt: parseTs(a.captured_at),
    }));
    if (batch.length === 0) continue;
    await db.insert(schema.auditEvents).values(batch).onDuplicateKeyUpdate({ set: { id: sql`${schema.auditEvents.id}` } });
    audCount += batch.length;
  }
  console.log(`audit_events: ${audCount}`);

  // 5. AUTO_INCREMENT за пределы импортированных id.
  const maxMov = Math.max(0, ...movs.map((m: any) => m.id ?? 0));
  const maxAud = Math.max(0, ...events.map((a: any) => a.id ?? 0));
  await db.execute(sql.raw(`ALTER TABLE movements AUTO_INCREMENT = ${maxMov + 1}`));
  await db.execute(sql.raw(`ALTER TABLE audit_events AUTO_INCREMENT = ${maxAud + 1}`));
  console.log(`auto_increment: movements=${maxMov + 1}, audit=${maxAud + 1}`);
  console.log("Импорт завершён.");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
