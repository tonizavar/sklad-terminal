import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { DEBT_HOURS, downloadText, elapsedLabel, formatDateTime, toCsv } from "@/lib/terminal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useSession } from "@/lib/session";
import { useOperationQueue } from "@/lib/operationQueue";
import { useFleet, type FleetDevice } from "@/hooks/useFleet";
import type { DeviceState } from "@contracts/types";

/** Реестр должников: кто держит сканер дольше порога. Обновляется каждые 30 секунд. */
export default function Debts() {
  const { profile, serverNow } = useSession();
  const [search, setSearch] = useState("");
  const fleet = useFleet(true);
  const debts = trpc.reports.debts.useQuery(undefined, {
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
  const violations = trpc.reports.violationSummary.useQuery(undefined, {
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });
  const record = trpc.reports.recordAction.useMutation();
  const operationQueue = useOperationQueue();
  const [returning, setReturning] = useState<string | null>(null);
  // Перерисовка раз в 30 секунд, чтобы «На руках» и порог шли вперёд между обновлениями.
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  // Серверное время идёт и между опросами, пока нет нового ответа.
  const elapsedNow = useMemo(() => {
    if (!debts.data?.serverTime) return serverNow();
    const sinceSync = Math.max(0, clock - debts.dataUpdatedAt);
    return new Date(Date.parse(debts.data.serverTime) + sinceSync);
  }, [debts.data, debts.dataUpdatedAt, serverNow, clock]);
  const unavailable = debts.isError || debts.isPaused || operationQueue.offline;
  const rows = useMemo(() => {
    const q = search.trim().toUpperCase();
    return (debts.data?.rows ?? []).flatMap((record) => {
      // Для поиска, вывода, выгрузки и приёмки берём одну и ту же выдачу.
      const local = fleet.bySerial.get(record.serial);
      if (local && (local.status !== "issued" || local.deletedAt)) return [];
      const row = local ?? record;
      if (!row.issuedAt || elapsedNow.getTime() - new Date(row.issuedAt).getTime() <= DEBT_HOURS * 3600000) return [];
      if (q && !row.serial.toUpperCase().includes(q) && !row.holder.toUpperCase().includes(q)) return [];
      return [{ ...row, issuedAt: new Date(row.issuedAt).toISOString() }];
    });
  }, [debts.data, search, elapsedNow, fleet.bySerial]);

  const violationRows = useMemo(() => {
    const q = search.trim().toUpperCase();
    return (violations.data ?? []).filter((row) => !q || row.holder.toUpperCase().includes(q) || row.latest?.serial.toUpperCase().includes(q));
  }, [violations.data, search]);

  function exportCsv() {
    if (rows.length === 0) return;
    const csv = toCsv([
      ["Серийный №", "Модель", "Получатель", "Смена", "Выдан", "На руках"],
      ...rows.map((d) => [
        d.serial,
        d.model ?? "",
        d.holder,
        d.shift,
        d.issuedAt ? formatDateTime(d.issuedAt) : "",
        elapsedLabel(d.issuedAt ? String(d.issuedAt) : null, elapsedNow),
      ]),
    ]);
    downloadText(`dolzhniki-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    record.mutate({ action: "debts_export", details: { rows: rows.length } });
    toast.success(`Реестр сохранён: ${rows.length} должников`);
  }

  function returnDevice(device: FleetDevice) {
    if (returning || !profile) return;
    setReturning(device.serial);
    const before: DeviceState = {
      serial: device.serial,
      model: device.model,
      status: device.status,
      holder: device.holder,
      shift: device.shift,
      issuedAt: device.issuedAt,
      lastMove: device.lastMove,
      defect: device.defect,
      version: device.version,
      deletedAt: device.deletedAt,
    };
    const after: DeviceState = { ...before, status: "free", holder: "", shift: "—", issuedAt: null, defect: "" };
    const ts = serverNow().toISOString();
    try {
      operationQueue.enqueue([
        { serial: device.serial, before, after, action: `Возврат от ${before.holder}`, worker: before.holder, ts },
      ]);
      toast.success(`${device.serial} — приёмка сохранена на посту`);
    } catch (error) {
      toast.error("Не удалось сохранить операцию на этом посту", { description: error instanceof Error ? error.message : "Ошибка хранилища" });
    } finally {
      setReturning(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="debts-toolbar">
        <div>
          <h1>Реестр должников
            <span className="debt-count" data-alert={!unavailable && rows.length > 0}>
              {debts.data ? rows.length : "—"}
            </span>
          </h1>
          <p className="text-sm text-muted-foreground">
            Сканеры на руках дольше {DEBT_HOURS} часов. Обновление каждые 30 секунд.
          </p>
        </div>
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Номер или получатель"
          className="h-11 max-w-xs"
          aria-label="Поиск по должникам"
        />
        {profile?.role === "owner" && (
          <Button onClick={exportCsv} variant="secondary" disabled={rows.length === 0} className="h-11">
            Выгрузить CSV
          </Button>
        )}
      </div>

      {unavailable && <div role="alert" className="load-warning">
        <span>Не удалось обновить список должников.{debts.data && " Показаны последние доступные данные."}</span>
        <Button type="button" variant="outline" onClick={() => void debts.refetch()}>Повторить</Button>
      </div>}
      <div className="overflow-auto border border-border debt-table">
        <table className="w-full border-collapse text-sm">
          <thead className="sticky top-0 bg-card">
            <tr className="text-left">
              <th className="micro-label border-b border-border px-3 py-2">Серийный №</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 md:table-cell">Модель</th>
              <th className="micro-label border-b border-border px-3 py-2">Получатель</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 sm:table-cell">Смена</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 md:table-cell">Выдан</th>
              <th className="micro-label border-b border-border px-3 py-2 text-right">На руках</th>
              <th className="micro-label border-b border-border px-3 py-2 text-right">Действие</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((d) => (
              <tr key={d.serial} className="border-b border-border/50">
                <td className="px-3 py-2.5 font-mono font-medium">{d.serial}</td>
                <td className="hidden px-3 py-2.5 text-muted-foreground md:table-cell">{d.model || "—"}</td>
                <td className="px-3 py-2.5 font-semibold">
                  {d.holder}
                  <span className="debt-serial-mobile">{d.serial}</span>
                </td>
                <td className="hidden px-3 py-2.5 sm:table-cell">{d.shift}</td>
                <td className="hidden px-3 py-2.5 font-mono text-xs text-muted-foreground md:table-cell">
                  {d.issuedAt ? formatDateTime(d.issuedAt) : "—"}
                </td>
                <td className="px-3 py-2.5 text-right font-mono text-xs font-bold text-[hsl(var(--st-debt))]">
                  {elapsedLabel(d.issuedAt ? String(d.issuedAt) : null, elapsedNow)}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 min-w-24 debt-return-btn"
                    disabled={returning !== null || !fleet.loaded || !fleet.bySerial.has(d.serial)}
                    onClick={() => {
                      const device = fleet.bySerial.get(d.serial);
                      if (device?.status === "issued" && !device.deletedAt && device.holder === d.holder) returnDevice(device);
                      else {
                        toast.warning("Обновляю данные сканера");
                        void fleet.refetch();
                      }
                    }}
                  >
                    {returning === d.serial ? "Приём…" : "Принять"}
                  </Button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="px-3 py-10 text-center text-sm text-muted-foreground">
                  {unavailable ? "Проверьте подключение к сети." : debts.isLoading ? "Загрузка…" :
                    search.trim() ? "По вашему запросу ничего не найдено." : "Просроченных выдач нет."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <section className="violation-history" aria-label="История нарушений">
        <div className="flex flex-wrap items-end justify-between gap-2 border-b border-border px-3 py-3">
          <div>
            <h2 className="text-base font-bold">История нарушений</h2>
            <p className="text-sm text-muted-foreground">Сколько раз сотрудник не сдал сканер в течение {DEBT_HOURS} часов.</p>
          </div>
          <span className="text-sm text-muted-foreground">Сотрудников: {violationRows.length}</span>
        </div>
        <div className="overflow-auto">
          <table className="w-full border-collapse text-sm">
            <thead className="bg-card">
              <tr className="text-left">
                <th className="micro-label border-b border-border px-3 py-2">Сотрудник</th>
                <th className="micro-label border-b border-border px-3 py-2 text-right">Просрочек</th>
                <th className="micro-label hidden border-b border-border px-3 py-2 sm:table-cell">Последний сканер</th>
                <th className="micro-label hidden border-b border-border px-3 py-2 md:table-cell">Выдан</th>
                <th className="micro-label border-b border-border px-3 py-2 text-right">Просрочка</th>
              </tr>
            </thead>
            <tbody>
              {violationRows.map((row) => (
                <tr key={row.holder.toUpperCase()} className="border-b border-border/50 last:border-0">
                  <td className="px-3 py-2.5 font-semibold">{row.holder}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-base font-bold text-[hsl(var(--st-debt))]">{row.count}</td>
                  <td className="hidden px-3 py-2.5 font-mono text-xs text-muted-foreground sm:table-cell">{row.latest?.serial ?? "—"}</td>
                  <td className="hidden px-3 py-2.5 font-mono text-xs text-muted-foreground md:table-cell">{row.latest ? formatDateTime(row.latest.issuedAt) : "—"}</td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs text-muted-foreground">{row.latest ? `${row.latest.overdueHours} ч` : "—"}</td>
                </tr>
              ))}
              {violationRows.length === 0 && (
                <tr><td colSpan={5} className="px-3 py-8 text-center text-sm text-muted-foreground">
                  {violations.isLoading ? "Загрузка…" : violations.isError || violations.isPaused ? "Не удалось загрузить историю. Проверьте подключение." : search ? "По запросу нарушений не найдено." : "Нарушений пока не зафиксировано."}
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
