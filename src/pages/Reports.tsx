import { Link, useSearchParams } from "react-router";
import { ChartNoAxesCombined, UsersRound } from "lucide-react";
import { OperatorShift } from "@/components/OperatorShift";
import "../operator-shift.css";
import { liveList, liveSummary } from "@/lib/liveQueries";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { useSession } from "@/lib/session";
import { currentShift, DEBT_HOURS, reportPeriod, downloadText, formatDateTime, toCsv } from "@/lib/terminal";
import { Button } from "@/components/ui/button";
import { PeriodFields } from "@/components/PeriodFields";
import { useReportRange } from "@/hooks/useReportRange";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { STATUS_STYLE } from "@/lib/terminal";
import { cn } from "@/lib/utils";

export default function Reports() {
  const [params] = useSearchParams();
  const operators = params.get("view") === "operators";
  return (
    <>
      <nav className="report-tabs" aria-label="Виды отчётов">
        <Link to="/reports" aria-current={!operators ? "page" : undefined}><ChartNoAxesCombined size={17} />Общий отчёт</Link>
        <Link to="/reports?view=operators" aria-current={operators ? "page" : undefined}><UsersRound size={17} />Операторы по сменам</Link>
      </nav>
      {operators ? <OperatorShift /> : <GeneralReport />}
    </>
  );
}

function GeneralReport() {
  const { serverNow } = useSession();
  const [range, setRange, liveRange] = useReportRange();
  const { from, to } = range;
  const [serialFilter, setSerialFilter] = useState("");
  const [now, setNow] = useState(() => serverNow().getTime());

  useEffect(() => {
    const update = () => setNow(serverNow().getTime());
    update();
    const timer = window.setInterval(update, 30_000);
    return () => window.clearInterval(timer);
  }, [serverNow]);

  const period = reportPeriod(from, to);
  const query = trpc.reports.movements.useQuery({
    from: period.from ?? "",
    to: period.to ?? "",
    serial: serialFilter.trim() || undefined,
    limit: 1000,
  }, { ...liveList, enabled: !period.error });
  const fleet = trpc.reports.fleet.useQuery(undefined, liveSummary);
  const preferences = trpc.reports.modelPreferences.useQuery(undefined, liveSummary);
  const holderUsage = trpc.reports.holderUsage.useQuery(undefined, liveSummary);
  const [holderSearch, setHolderSearch] = useState("");
  const [preferenceSearch, setPreferenceSearch] = useState("");
  const record = trpc.reports.recordAction.useMutation();

  const rows = useMemo(() => query.data ?? [], [query.data]);
  const analytics = useMemo(() => {
    const issues = rows.filter((m) => m.action.startsWith("Выдача") || m.action.startsWith("Замена: выдан"));
    const issued = (fleet.data ?? []).filter((d) => d.status === "issued" && d.issuedAt);
    const averageHours = issued.length
      ? issued.reduce((sum, d) => sum + Math.max(0, now - new Date(d.issuedAt!).getTime()) / 3600000, 0) / issued.length
      : 0;
    const debtors = issued
      .filter((d) => now - new Date(d.issuedAt!).getTime() > DEBT_HOURS * 3600000)
      .sort((a, b) => new Date(a.issuedAt!).getTime() - new Date(b.issuedAt!).getTime())
      .slice(0, 5);
    const repairs = new Map<string, number>();
    for (const m of rows.filter((m) => m.action.startsWith("В ремонт"))) {
      repairs.set(m.serial, (repairs.get(m.serial) ?? 0) + 1);
    }
    const day = issues.filter((m) => {
      if (m.action.endsWith("· День")) return true;
      if (m.action.endsWith("· Ночь")) return false;
      // Строки замены и старые движения не содержат названия смены.
      return currentShift(new Date(m.occurredAt)) === "День";
    }).length;
    return {
      day,
      night: issues.length - day,
      averageHours,
      debtorCount: issued.filter((d) => now - new Date(d.issuedAt!).getTime() > DEBT_HOURS * 3600000).length,
      debtors,
      repairs: [...repairs.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
    };
  }, [rows, fleet.data, now]);
  const preferenceRows = useMemo(() => {
    const query = preferenceSearch.trim().toLowerCase();
    return (preferences.data ?? []).filter((row) => !query || row.holder.toLowerCase().includes(query));
  }, [preferences.data, preferenceSearch]);
  const holderRows = useMemo(() => {
    const q = holderSearch.trim().toLowerCase();
    return (holderUsage.data ?? []).filter(
      (row) => !q || row.displayName.toLowerCase().includes(q) || row.employeeId.toLowerCase().includes(q),
    );
  }, [holderUsage.data, holderSearch]);
  const unavailable = !!period.error || query.isError || query.isPaused;
  const fleetUnavailable = fleet.isError || fleet.isPaused;
  const neverIssued = holderUsage.data?.filter((row) => row.issues === 0);

  function exportCsv() {
    const csv = toCsv([
      ["Время", "Серийный №", "Действие", "Получатель", "Оператор", "Пост"],
      ...rows.map((m) => [
        formatDateTime(m.occurredAt),
        m.serial,
        m.action,
        m.worker,
        m.operatorName || m.operatorEmployeeId || "",
        m.terminalId ?? "",
      ]),
    ]);
    downloadText(`otchet-${from.slice(0, 10)}_${to.slice(0, 10)}.csv`, csv);
    record.mutate({ action: "report_export", details: { from, to, rows: rows.length } });
    toast.success(`Отчёт сохранён: ${rows.length} строк`);
  }

  function exportFleet() {
    if (!fleet.data) return;
    const csv = toCsv([
      ["Серийный №", "Модель", "Статус", "Получатель", "Смена", "Выдан", "Дефект"],
      ...fleet.data.map((d) => [
        d.serial,
        d.model,
        STATUS_STYLE[d.status].label,
        d.holder,
        d.status === "issued" ? d.shift : "",
        d.issuedAt ? formatDateTime(d.issuedAt) : "",
        d.defect,
      ]),
    ]);
    downloadText(`park-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    record.mutate({ action: "fleet_export", details: { rows: fleet.data.length } });
    toast.success(`Парк сохранён: ${fleet.data.length} устройств`);
  }

  return (
    <div className="space-y-4" data-update-busy={!liveRange}>
      <div className="period-bar flex flex-wrap items-end gap-3">
        <PeriodFields range={range} onChange={setRange} />
        <div className="space-y-1.5">
          <Label htmlFor="serialFilter" className="micro-label">Серийный №</Label>
          <Input
            id="serialFilter"
            value={serialFilter}
            onChange={(e) => setSerialFilter(e.target.value.toUpperCase())}
            placeholder="Все"
            className="h-11 w-44 font-mono uppercase"
          />
        </div>
        <Button onClick={exportCsv} disabled={rows.length === 0 || unavailable} className="h-11">Экспорт CSV</Button>
        <Button onClick={exportFleet} variant="secondary" disabled={!fleet.data || fleetUnavailable || fleet.data.length === 0} className="h-11">
          Парк в CSV
        </Button>
        {rows.length === 1000 && <p className="text-sm">Показаны последние 1000 движений. Для полного экспорта сократите период.</p>}
        {period.error && <p role="status" className="text-sm">{period.error}</p>}
        {(query.isError || query.isPaused) && <p className="load-warning" role="alert">Не удалось загрузить движения за период.</p>}
      </div>

      <section aria-label="Краткая аналитика" className="report-kpi-strip">
        <div className="report-kpi">
          <div className="micro-label">Выдачи за период</div>
          <div className="report-kpi-value">{unavailable || !query.data ? "—" : analytics.day + analytics.night}</div>
          {!unavailable && query.data && <p className="report-kpi-sub">День {analytics.day} · Ночь {analytics.night}</p>}
        </div>
        <div className="report-kpi">
          <div className="micro-label">Среднее время на руках</div>
          <div className="report-kpi-value">{fleetUnavailable || !fleet.data ? "—" : `${analytics.averageHours.toFixed(1)} ч`}</div>
          <p className="report-kpi-sub">По текущим выданным сканерам</p>
        </div>
        <div className="report-kpi">
          <div className="micro-label">Должники сейчас</div>
          <div className="report-kpi-value text-[hsl(var(--st-debt))]">{fleetUnavailable || !fleet.data ? "—" : analytics.debtorCount}</div>
          <p className="report-kpi-sub">Больше 14 часов на руках</p>
        </div>
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-xl border border-border bg-card p-4" aria-label="Текущие должники">
          <h2 className="font-semibold">Дольше всех на руках</h2>
          <div className="mt-3 space-y-2 text-sm">
            {analytics.debtors.map((d) => (
              <div key={d.serial} className="flex justify-between gap-3">
                <span className="min-w-0 truncate">{d.holder}</span>
                <span className="shrink-0 font-mono text-xs text-muted-foreground">{d.serial}</span>
              </div>
            ))}
            {analytics.debtors.length === 0 && <p className="text-muted-foreground">{fleetUnavailable ? "Не удалось загрузить парк." : fleet.isLoading ? "Загрузка…" : "Просроченных сканеров нет."}</p>}
          </div>
        </section>
        <section className="rounded-xl border border-border bg-card p-4" aria-label="Частые ремонты">
          <h2 className="font-semibold">Частые ремонты за период</h2>
          <div className="mt-3 space-y-2 text-sm">
            {analytics.repairs.map(([serial, count]) => (
              <div key={serial} className="flex justify-between gap-3">
                <span className="font-mono text-xs">{serial}</span>
                <span className="font-semibold">{count}</span>
              </div>
            ))}
            {analytics.repairs.length === 0 && <p className="text-muted-foreground">{unavailable ? "Данные недоступны." : query.isLoading ? "Загрузка…" : "За выбранный период ремонтов нет."}</p>}
          </div>
        </section>
      </div>

      <div className="report-movements overflow-auto border border-border" role="region" aria-label="Движения за период" tabIndex={0}>
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-card">
            <tr className="text-left">
              <th className="micro-label border-b border-border px-3 py-2">Время</th>
              <th className="micro-label border-b border-border px-3 py-2">Серийный №</th>
              <th className="micro-label border-b border-border px-3 py-2">Действие</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 md:table-cell">Получатель</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 md:table-cell">Оператор</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id} className="border-b border-border/50">
                <td className="px-3 py-2 font-mono text-xs text-muted-foreground">{formatDateTime(m.occurredAt)}</td>
                <td className="px-3 py-2 font-mono">{m.serial}</td>
                <td className="px-3 py-2">{m.action}</td>
                <td className="hidden px-3 py-2 md:table-cell">{m.worker || "—"}</td>
                <td className="hidden px-3 py-2 text-muted-foreground md:table-cell">
                  {m.operatorName || m.operatorEmployeeId || "—"}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className={cn("px-3 py-10 text-center text-sm text-muted-foreground")}>
                  {unavailable ? "Данные за период недоступны." : query.isLoading ? "Загрузка…" : "За выбранный период операций нет."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <section aria-label="Статистика по сотрудникам" className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <h2 className="font-semibold">Кто сколько раз брал оборудование</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Всего сотрудников: {holderUsage.data?.length ?? "…"} · Не брали ничего: {neverIssued?.length ?? "…"}
            </p>
          </div>
          <Input
            value={holderSearch}
            onChange={(event) => setHolderSearch(event.target.value)}
            placeholder="Найти сотрудника"
            aria-label="Поиск в статистике выдач"
            className="h-10 w-full sm:max-w-64"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left">
                <th className="micro-label border-b border-border px-4 py-3">Сотрудник</th>
                <th className="micro-label border-b border-border px-3 py-3 text-right">Выдач</th>
                <th className="micro-label hidden border-b border-border px-3 py-3 md:table-cell">Статус</th>
                <th className="micro-label hidden border-b border-border px-3 py-3 md:table-cell">Последний раз</th>
              </tr>
            </thead>
            <tbody>
              {holderRows.map((row) => (
                <tr key={row.employeeId} className={cn("border-b border-border/50 last:border-0", row.issues === 0 && "bg-[hsl(var(--st-debt)/0.04)]")}>
                  <td className="px-4 py-3">
                    <div className="font-medium">{row.displayName}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">{row.employeeId}</div>
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-base font-semibold">{row.issues}</td>
                  <td className="hidden px-3 py-3 md:table-cell">
                    {row.issues === 0 ? (
                      <span className="text-[hsl(var(--st-debt))]">Не брал(а) оборудование</span>
                    ) : row.active ? (
                      <span className="text-[hsl(var(--st-free))]">Активен</span>
                    ) : (
                      <span className="text-muted-foreground">Отключён</span>
                    )}
                  </td>
                  <td className="hidden px-3 py-3 font-mono text-xs text-muted-foreground md:table-cell">
                    {row.lastIssueAt ? formatDateTime(row.lastIssueAt) : "—"}
                  </td>
                </tr>
              ))}
              {holderRows.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-sm text-muted-foreground">
                    {holderUsage.isLoading ? "Считаю статистику…" : holderUsage.isError || holderUsage.isPaused ? "Не удалось получить статистику." : "Сотрудники не найдены."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-border bg-card" aria-labelledby="model-preferences-title">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border p-4">
          <div>
            <h2 id="model-preferences-title" className="font-semibold">Что чаще берут сотрудники</h2>
            <p className="mt-1 text-xs text-muted-foreground">
              Вся история выдач и замен. Отменённые выдачи не учитываются.
            </p>
          </div>
          <Input
            value={preferenceSearch}
            onChange={(event) => setPreferenceSearch(event.target.value)}
            placeholder="Найти сотрудника"
            aria-label="Поиск в статистике моделей"
            className="h-10 w-full sm:max-w-64"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="text-left">
                <th className="micro-label border-b border-border px-4 py-3">Сотрудник</th>
                <th className="micro-label border-b border-border px-3 py-3 text-right">Zebra</th>
                <th className="micro-label border-b border-border px-3 py-3 text-right">Point</th>
                <th className="micro-label border-b border-border px-3 py-3 text-right">Meferi</th>
                <th className="micro-label border-b border-border px-3 py-3">Чаще берёт</th>
                <th className="micro-label hidden border-b border-border px-3 py-3 md:table-cell">Последняя выдача</th>
              </tr>
            </thead>
            <tbody>
              {preferenceRows.map((row) => (
                <tr key={row.holder.toUpperCase()} className="border-b border-border/50 last:border-0">
                  <td className="px-4 py-3">
                    <div className="font-medium">{row.holder}</div>
                    <div className="text-xs text-muted-foreground">Всего выдач: {row.total}</div>
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-base font-semibold">{row.zebra}</td>
                  <td className="px-3 py-3 text-right font-mono text-base font-semibold">{row.point}</td>
                  <td className="px-3 py-3 text-right font-mono text-base font-semibold">{(row as { meferi?: number }).meferi ?? 0}</td>
                  <td className="px-3 py-3">
                    <span className={cn(
                      "inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold",
                      row.preferred === "Zebra" && "border-[hsl(var(--st-issued)/0.4)] text-[hsl(var(--st-issued))]",
                      row.preferred === "Point" && "border-[hsl(var(--st-free)/0.4)] text-[hsl(var(--st-free))]",
                      row.preferred === "Meferi" && "border-[hsl(var(--st-repair)/0.4)] text-[hsl(var(--st-repair))]",
                    )}>
                      {row.preferred}
                    </span>
                  </td>
                  <td className="hidden px-3 py-3 font-mono text-xs text-muted-foreground md:table-cell">
                    {row.lastIssuedAt ? formatDateTime(row.lastIssuedAt) : "—"}
                  </td>
                </tr>
              ))}
              {preferenceRows.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-sm text-muted-foreground">
                    {preferences.isLoading ? "Считаю статистику…" : preferences.isError || preferences.isPaused ? "Не удалось получить статистику." : preferenceSearch ? "Сотрудник не найден." : "Выдач пока нет."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

    </div>
  );
}
