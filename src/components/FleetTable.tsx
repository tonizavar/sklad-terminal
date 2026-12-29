import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { FleetDevice } from "@/hooks/useFleet";
import { elapsedLabel, formatTime, fromRussianKeyboardLayout, isDebt, normalizeShift, STATUS_STYLE } from "@/lib/terminal";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ArrowDownUp, Boxes, ChevronDown, CircleCheck, ClockAlert, Moon, ScanBarcode, Search, Sun, Wrench, X } from "lucide-react";

type StatusFilter = "all" | "free" | "issued" | "repair" | "debt";

const FILTERS = [
  { id: "all", label: "Весь парк", icon: Boxes },
  { id: "free", label: "Свободны", icon: CircleCheck },
  { id: "issued", label: "Выданы", icon: ScanBarcode },
  { id: "repair", label: "В ремонте", icon: Wrench },
  { id: "debt", label: "Просрочены", icon: ClockAlert },
] as const;

export function FleetTable({
  devices,
  now,
  onSelect,
  actionsDisabled,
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
  actionsDisabled: boolean;
  /** Быстрое действие из строки: выдать / принять / вернуть в строй. */
  onQuickAction?: (device: FleetDevice, action: "issue" | "return" | "repair_done") => void;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [sort, setSort] = useState<"time" | "serial">("time");
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const counts = useMemo(() => {
    const result = { all: devices.length, free: 0, issued: 0, repair: 0, debt: 0, day: 0, night: 0 };
    for (const device of devices) {
      result[device.status]++;
      if (device.status !== "issued") continue;
      if (isDebt(device, now)) result.debt++;
      const shift = normalizeShift(device.shift);
      if (shift === "День") result.day++;
      if (shift === "Ночь") result.night++;
    }
    return result;
  }, [devices, now]);

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.key !== "F3" || event.ctrlKey ||
          event.shiftKey || event.altKey || event.metaKey || actionsDisabled ||
          document.querySelector('[aria-modal="true"], [data-slot="sheet-content"], [role="menu"]')) return;
      event.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [actionsDisabled]);

  const hasFilters = search.trim().length > 0 || status !== "all";

  useEffect(() => {
    if (tableWrapRef.current) tableWrapRef.current.scrollTop = 0;
  }, [search, status, sort]);

  const rows = useMemo(() => {
    const q = search.trim().toUpperCase();
    const latin = fromRussianKeyboardLayout(q);
    return devices
      .filter((d) => {
        if (status === "debt" && !isDebt(d, now)) return false;
        if (status !== "all" && status !== "debt" && d.status !== status) return false;
        if (!q) return true;
        return (
          d.serial.toUpperCase().includes(latin) ||
          d.holder.toUpperCase().includes(latin) ||
          d.holder.toUpperCase().includes(q) ||
          d.model.toUpperCase().includes(latin)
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
  }, [devices, search, status, sort, now]);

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
      <div role="group" aria-label="Фильтр по статусу" className="fleet-stats">
        {FILTERS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" className="stat-filter" data-filter={id}
            aria-pressed={status === id} onClick={() => setStatus(status === id ? "all" : id)}
            title={id === "debt" ? "На руках дольше 14 часов" : label}>
            <Icon size={20} aria-hidden />
            <span>{label}</span>
            <strong>{loaded ? counts[id] : "—"}</strong>
          </button>
        ))}
      </div>
      <div className="fleet-toolbar">
        <div className="fleet-heading">
          <h2>Реестр сканеров</h2>
          {hasFilters ? (
            <button type="button" className="filter-reset" aria-label="Сбросить фильтры" onClick={() => { setSearch(""); setStatus("all"); }}>
              <span aria-live="polite">{rows.length} из {devices.length}</span> <X size={14} aria-hidden />
            </button>
          ) : loaded && (
            <span className="shift-mix" title="Выдано в дневную и ночную смену">
              <span><Sun size={15} aria-hidden />День {counts.day}</span>
              <span><Moon size={14} aria-hidden />Ночь {counts.night}</span>
            </span>
          )}
        </div>
        <div className="fleet-search">
          <Search size={17} aria-hidden />
          <Input id="fleet-search" ref={searchRef} value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setSearch(""); } }}
            placeholder="Номер, ФИО или модель" autoComplete="off"
            aria-keyshortcuts="F3" aria-label="Поиск по реестру" />
          {search ? <button type="button" aria-label="Очистить поиск" onClick={() => { setSearch(""); searchRef.current?.focus(); }}>
            <X size={16} aria-hidden />
          </button> : <kbd aria-hidden>F3</kbd>}
        </div>
        <label className="fleet-sort">
          <ArrowDownUp size={16} aria-hidden />
          <select aria-label="Сортировка" value={sort} onChange={(e) => setSort(e.target.value === "serial" ? "serial" : "time")}>
            <option value="time">По времени</option>
            <option value="serial">По номеру</option>
          </select>
          <ChevronDown size={14} aria-hidden />
        </label>
      </div>

      <div ref={tableWrapRef} className="fleet-table-wrap">
        <table className="fleet-table w-full border-collapse text-sm" aria-label="Сканеры">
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
                <th className="micro-label hidden border-b border-border px-2 py-2 text-right font-semibold lg:table-cell">Действие</th>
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
                  onKeyDown={(e) => {
                    if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onSelect(d);
                    }
                  }}
                  tabIndex={0}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                    transform: `translateY(${virtualRow.start}px)`,
                    display: "grid",
                  }}
                  className={cn(
                    "cursor-pointer border-b border-border/50 hover:bg-card focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                    debt && "fleet-row-debt",
                  )}
                >
                  <td className="fleet-identity font-mono" title={d.serial}>
                    <span>{d.serial}</span>
                    <span className="fleet-mobile-detail">{[d.model, d.holder].filter(Boolean).join(" · ")}</span>
                  </td>
                  <td className="fleet-model-column px-3 py-2.5 text-muted-foreground">{d.model || "—"}</td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {debt ? (
                        <span className="status-badge text-[hsl(var(--st-debt))]" data-status="debt">
                          <ClockAlert size={13} aria-hidden />
                          Просрочен
                        </span>
                      ) : (
                        <span className={cn("status-badge", st.className)} data-status={d.status}>
                          {st.label}
                        </span>
                      )}
                      {pendingSerials?.has(d.serial) && (
                        <span className="device-pending-badge" title="Операция сохранена на посту и ещё не подтверждена сервером">на посту</span>
                      )}
                    </div>
                  </td>
                  <td className="hidden px-3 py-2.5 md:table-cell" title={d.holder}>{d.holder || "—"}</td>
                  <td className="hidden px-3 py-2.5 lg:table-cell">{d.status === "issued" ? d.shift : "—"}</td>
                  <td className="hidden px-3 py-2.5 font-mono text-xs text-muted-foreground md:table-cell">
                    {d.status === "issued" ? formatTime(d.issuedAt) : "—"}
                  </td>
                  <td className={cn("px-3 py-2.5 text-right font-mono text-xs", debt ? "font-bold text-[hsl(var(--st-debt))]" : "text-muted-foreground")}>
                    {d.status === "issued" ? elapsedLabel(d.issuedAt, now) : "—"}
                  </td>
                  {onQuickAction && (
                    <td className="hidden px-2 py-1.5 text-right lg:table-cell">
                      {(d.status !== "repair" || isOwner) && <button
                        type="button"
                        disabled={actionsDisabled}
                        title={actionsDisabled ? "Завершите или отмените текущую операцию" : undefined}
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
                      </button>}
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
                    status === "debt" && !search.trim() ? "Просроченных сканеров нет." : "По этим условиям ничего не найдено."}</span>
                  {loaded && hasFilters && (
                    <button type="button" className="ml-2 min-h-11 px-2 font-semibold text-primary underline underline-offset-2" aria-label="Показать весь парк"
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
