import { liveList } from "@/lib/liveQueries";
import { useState } from "react";
import { trpc } from "@/providers/trpc";
import { reportPeriod, formatDateTime } from "@/lib/terminal";
import { Button } from "@/components/ui/button";
import { PeriodFields } from "@/components/PeriodFields";
import { useReportRange } from "@/hooks/useReportRange";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const ACTION_LABELS: Record<string, string> = {
  login: "Вход",
  logout: "Выход",
  owner_setup: "Настройка создателя",
  pin_changed: "Смена PIN",
  registration_approved: "Одобрение заявки",
  registration_rejected: "Отклонение заявки",
  issue: "Выдача",
  return: "Возврат",
  replace: "Замена",
  repair: "В ремонт",
  repair_complete: "Из ремонта",
  register: "Регистрация",
  retire: "Списание",
  device_update: "Изменение",
  device_operation: "Операция",
  operator_create: "Создание сотрудника",
  operator_reset_pin: "Сброс PIN",
  operator_disable: "Отключение",
  operator_enable: "Включение",
  terminal_rename: "Переименование поста",
  backup_create: "Создание копии",
  backup_download: "Скачивание копии",
  backup_delete: "Удаление копии",
  report_export: "Экспорт отчёта",
  debts_export: "Экспорт должников",
  fleet_export: "Экспорт парка",
  print_act: "Печать акта",
};

function formatAuditDetails(details: unknown): string {
  if (!details || typeof details !== "object") return "";
  const record = details as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof record.serial === "string" && record.serial) parts.push(`№ ${record.serial}`);
  if (Array.isArray(record.serials) && record.serials.length) parts.push(`№ ${record.serials.join(", ")}`);
  if (typeof record.employeeId === "string" && record.employeeId) parts.push(`ID ${record.employeeId}`);
  if (typeof record.label === "string" && record.label) parts.push(`«${record.label}»`);
  if (typeof record.name === "string" && record.name) parts.push(record.name);
  if (typeof record.rows === "number") parts.push(`строк: ${record.rows}`);
  if (typeof record.from === "string" && typeof record.to === "string") {
    parts.push(`${record.from.slice(0, 10)} → ${record.to.slice(0, 10)}`);
  }
  if (parts.length > 0) return parts.join(" · ");
  return JSON.stringify(details);
}

export default function Audit() {
  const [range, setRange, liveRange] = useReportRange();
  const { from, to } = range;
  const [employee, setEmployee] = useState("");
  const [pages, setPages] = useState<number[]>([]);

  const cursor = pages[pages.length - 1];
  const period = reportPeriod(from, to);
  const query = trpc.reports.audit.useQuery({
    from: period.from ?? "",
    to: period.to ?? "",
    employeeId: employee.trim() || undefined,
    before: cursor,
    limit: 100,
  }, { ...liveList, enabled: !period.error, refetchInterval: cursor ? false : liveList.refetchInterval });

  const rows = query.data ?? [];
  const lastId = rows.length > 0 ? rows[rows.length - 1].id : undefined;

  return (
    <div className="space-y-4" data-update-busy={!liveRange || !!cursor}>
      <div className="period-bar flex flex-wrap items-end gap-3">
        <PeriodFields range={range} onChange={(value, live) => { setRange(value, live); setPages([]); }} />
        <div className="space-y-1.5">
          <Label htmlFor="employee" className="micro-label">Сотрудник</Label>
          <Input
            id="employee"
            value={employee}
            onChange={(e) => { setEmployee(e.target.value.toUpperCase()); setPages([]); }}
            placeholder="Все"
            className="h-11 w-44 font-mono uppercase"
          />
        </div>
      </div>

      {period.error && <p role="status" className="text-sm">{period.error}</p>}
      <div className="overflow-auto border border-border">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-card">
            <tr className="text-left">
              <th className="micro-label border-b border-border px-3 py-2">Время</th>
              <th className="micro-label border-b border-border px-3 py-2">Сотрудник</th>
              <th className="micro-label border-b border-border px-3 py-2">Действие</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 lg:table-cell">Детали</th>
              <th className="micro-label border-b border-border px-3 py-2">Итог</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className="border-b border-border/50 align-top">
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">
                  {formatDateTime(e.capturedAt ?? e.occurredAt)}
                </td>
                <td className="px-3 py-2">
                  <div>{e.operatorName || "—"}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">{e.operatorEmployeeId ?? ""}</div>
                </td>
                <td className="px-3 py-2">{ACTION_LABELS[e.action] ?? e.action}</td>
                <td className="hidden max-w-md px-3 py-2 lg:table-cell">
                  <span className="line-clamp-2 break-all font-mono text-[11px] text-muted-foreground">
                    {formatAuditDetails(e.details)}
                  </span>
                </td>
                <td className="px-3 py-2">
                  {e.outcome === "ok" ? (
                    <span className="text-[hsl(var(--st-free))]">ок</span>
                  ) : (
                    <span className="text-[hsl(var(--st-debt))]">{e.outcome}</span>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-3 py-10 text-center text-sm text-muted-foreground">
                  {period.error ? "Проверьте границы периода." : query.isError || query.isPaused ? "Не удалось загрузить журнал." :
                    query.isLoading ? "Загрузка…" : "Событий за период нет."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex gap-2">
        {pages.length > 0 && (
          <Button variant="secondary" onClick={() => setPages((p) => p.slice(0, -1))} className="h-11">Назад</Button>
        )}
        {rows.length === 100 && lastId && (
          <Button variant="secondary" onClick={() => setPages((p) => [...p, lastId])} className="h-11">Ещё 100</Button>
        )}
      </div>
    </div>
  );
}
