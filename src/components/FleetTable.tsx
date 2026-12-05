import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { FleetDevice } from "@/hooks/useFleet";
import { elapsedLabel, formatTime, isDebt, STATUS_STYLE } from "@/lib/terminal";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Search } from "lucide-react";

type StatusFilter = "all" | "free" | "issued" | "repair" | "debt";

const FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "Все" },
  { id: "free", label: "Свободны" },
  { id: "issued", label: "Выданы" },
  { id: "repair", label: "Ремонт" },
  { id: "debt", label: "Просрочены" },
];

export function FleetTable({
  devices,
  now,
  onSelect,
  externalFilter,
  onQuickAction,
  isOwner = false,
  pendingSerials,
  loaded,
  unavailable,
}: {
  devices: FleetDevice[];
  loaded: boolean;
  unavailable: boolean;
  pendingSerials?: ReadonlySet<string>;
  now: Date;
  onSelect: (device: FleetDevice) => void;
  isOwner?: boolean;
  externalFilter?: { search: string; status: StatusFilter };
  /** Быстрое действие из строки: выдать / принять / вернуть в строй. */
  onQuickAction?: (device: FleetDevice, action: "issue" | "return" | "repair_done") => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<"time" | "serial">("time");
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const activeSearch = externalFilter?.search ?? search;
  const activeStatus = externalFilter?.status ?? status;

  const hasFilters = activeSearch.trim().length > 0 || activeStatus !== "all";

  useEffect(() => {
    if (tableWrapRef.current) tableWrapRef.current.scrollTop = 0;
  }, [activeSearch, activeStatus, sort]);

  const rows = useMemo(() => {
    const q = activeSearch.trim().toUpperCase();
    return devices
      .filter((d) => {
        if (activeStatus === "debt" && !isDebt(d, now)) return false;
        if (activeStatus !== "all" && activeStatus !== "debt" && d.status !== activeStatus) return false;
        if (!q) return true;
        return (
          d.serial.toUpperCase().includes(q) ||
          d.holder.toUpperCase().includes(q) ||
          d.model.toUpperCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sort === "serial") return a.serial.localeCompare(b.serial);
        // По времени: выданные — самые долгие на руках сверху, остальные по номеру.
        const aT = a.status === "issued" && a.issuedAt ? new Date(a.issuedAt).getTime() : null;
        const bT = b.status === "issued" && b.issuedAt ? new Date(b.issuedAt).getTime() : null;
        if (aT !== null && bT !== null) return aT - bT;
        if (aT !== null) return -1;
        if (bT !== null) return 1;
        return a.serial.localeCompare(b.serial);
      });
  }, [devices, activeSearch, activeStatus, sort, now]);

  // Виртуализация: рисуем только видимые строки — таблица не тормозит при большом парке.
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => tableWrapRef.current,
    estimateSize: () => 49,
    overscan: 10,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const totalHeight = rowVirtualizer.getTotalSize();

  return (
    <section aria-label="Реестр сканеров" className="fleet-panel flex min-h-0 flex-col">
      <div className="fleet-heading">
        <div>
          <span className="micro-label">Парк оборудования</span>
          <h2>Реестр сканеров</h2>
        </div>
        <span className="fleet-count" aria-live="polite">{rows.length} <span>из {devices.length}</span></span>
      </div>
      <div className="fleet-toolbar mb-3 flex flex-wrap items-center gap-2">
        <div className="fleet-search">
          <Search size={16} aria-hidden />
          <Input
            id="fleet-search"
            value={activeSearch}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Серийный, получатель или модель"
            className="h-11 font-mono"
            aria-label="Поиск по реестру"
          />
        </div>
        <div className="flex flex-wrap gap-1" role="group" aria-label="Фильтр по статусу">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={activeStatus === f.id}
              onClick={() => setStatus(f.id)}
              className={cn(
                "filter-button h-11 border px-3 text-sm font-medium transition-colors",
                activeStatus === f.id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex gap-1" role="group" aria-label="Сортировка">
          {(
            [
              { id: "time", label: "По времени" },
              { id: "serial", label: "По номеру" },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSort(s.id)}
              aria-pressed={sort === s.id}
              className={cn(
                "sort-button h-11 border px-2.5 text-xs font-medium transition-colors",
                sort === s.id
                  ? "border-primary text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div ref={tableWrapRef} className="fleet-table-wrap min-h-0 flex-1 overflow-auto border border-border" style={{ maxHeight: "calc(100dvh - 250px)" }}>
        <table className="fleet-table w-full border-collapse text-sm" style={{ tableLayout: "fixed" }}>
          <colgroup>
            <col className="w-[22%] md:w-[20%] lg:w-[18%]" />
            <col className="w-[12%] md:w-[10%] lg:w-[8%]" />
            <col className="w-[16%] md:w-[14%] lg:w-[12%]" />
            <col className="hidden md:table-column md:w-[18%] lg:w-[16%]" />
            <col className="hidden lg:table-column lg:w-[8%]" />
            <col className="hidden md:table-column md:w-[12%] lg:w-[12%]" />
            <col className="w-[18%] md:w-[14%] lg:w-[14%]" />
            {onQuickAction && <col className="hidden lg:table-column lg:w-[8%]" />}
          </colgroup>
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="text-left">
              <th className="micro-label border-b border-border px-3 py-2 font-semibold">Серийный №</th>
              <th className="fleet-model-column micro-label border-b border-border px-3 py-2 font-semibold">Модель</th>
              <th className="micro-label border-b border-border px-3 py-2 font-semibold">Статус</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 font-semibold md:table-cell">Получатель</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 font-semibold lg:table-cell">Смена</th>
              <th className="micro-label hidden border-b border-border px-3 py-2 font-semibold md:table-cell">Выдан</th>
              <th className="micro-label border-b border-border px-3 py-2 text-right font-semibold">На руках</th>
              {onQuickAction && (
                <th className="micro-label hidden border-b border-border px-2 py-2 text-right font-semibold lg:table-cell" aria-label="Быстрое действие" />
              )}
            </tr>
          </thead>
          <tbody style={{ height: `${totalHeight}px`, position: "relative" }}>
            {virtualRows.map((virtualRow) => {
              const d = rows[virtualRow.index];
              const debt = isDebt(d, now);
              const st = STATUS_STYLE[d.status];
              return (
                <tr
                  key={d.serial}
                  data-index={virtualRow.index}
                  ref={rowVirtualizer.measureElement}
                  onClick={() => onSelect(d)}
                  onKeyDown={(e) => e.key === "Enter" && onSelect(d)}
                  tabIndex={0}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${virtualRow.start}px)`,
                    display: "table",
                    tableLayout: "fixed",
                  }}
                  className={cn(
                    "cursor-pointer border-b border-border/50 hover:bg-card focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                    debt && "bg-[hsl(var(--st-debt)/0.06)]",
                  )}
                >
                  <td className="fleet-identity px-3 py-2.5 font-mono font-medium">
                    <span>{d.serial}</span>
                    <span className="fleet-mobile-detail">{[d.model, d.holder].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="fleet-model-column px-3 py-2.5 text-muted-foreground">{d.model || "—"}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={cn("status-badge inline-flex items-center gap-1.5 border px-1.5 py-0.5 text-xs font-semibold", st.className)}>
                        {st.label}
                        {debt && <span className="text-[hsl(var(--st-debt))]">!</span>}
                      </span>
                      {pendingSerials?.has(d.serial) && (
                        <span className="device-pending-badge" title="Операция сохранена на посту и ещё не подтверждена сервером">на посту</span>
                      )}
                    </div>
                  </td>
                  <td className="hidden px-3 py-2.5 md:table-cell">{d.holder || "—"}</td>
                  <td className="hidden px-3 py-2.5 lg:table-cell">{d.status === "issued" ? d.shift : "—"}</td>
                  <td className="hidden px-3 py-2.5 font-mono text-xs text-muted-foreground md:table-cell">
                    {d.status === "issued" ? formatTime(d.issuedAt) : "—"}
                  </td>
                  <td className={cn("px-3 py-2.5 text-right font-mono text-xs", debt ? "font-bold text-[hsl(var(--st-debt))]" : "text-muted-foreground")}>
                    {d.status === "issued" ? elapsedLabel(d.issuedAt, now) : "—"}
                  </td>
                  {onQuickAction && (d.status !== "repair" || isOwner) && (
                    <td className="hidden px-2 py-1.5 text-right lg:table-cell">
                      <button
                        type="button"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          onQuickAction(d, d.status === "free" ? "issue" : d.status === "issued" ? "return" : "repair_done");
                        }}
                        className="quick-action border border-border px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary"
                      >
                        {d.status === "free" ? "Выдать" : d.status === "issued" ? "Принять" : "В строй"}
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={onQuickAction ? 8 : 7} className="px-3 py-10 text-center text-sm text-muted-foreground">
                  <span>{!loaded ? (unavailable ? "Реестр недоступен. Проверьте подключение." : "Загружаем реестр…") :
                    devices.length === 0 ? "Парк пока пуст." :
                    activeStatus === "debt" && !activeSearch.trim() ? "Просроченных сканеров нет." : "По этим условиям ничего не найдено."}</span>
                  {loaded && hasFilters && !externalFilter && (
                    <button type="button" className="ml-2 min-h-11 px-2 font-semibold text-primary underline underline-offset-2"
                      onClick={() => { setSearch(""); setStatus("all"); }}>
                      Сбросить фильтры
                    </button>
                  )}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
