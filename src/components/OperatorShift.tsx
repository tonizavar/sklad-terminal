import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download, Moon, Sun, ChevronDown } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useSession } from "@/lib/session";
import { downloadText, moscowInput, toCsv } from "@/lib/terminal";
import { operatorShiftStart, readShift, SHIFT_MS, summarizeShift } from "@/lib/operatorShift";
import { liveSummary } from "@/lib/liveQueries";

const time = (at: number) => moscowInput(at).slice(-5);
const shortDate = (at: number) => moscowInput(at).slice(5, 10).split("-").reverse().join(".");
const when = (at: number) => shortDate(at) + " · " + time(at);

export function OperatorShift() {
  const { profile, serverNow, clockOffset } = useSession();
  const [now, setNow] = useState(() => serverNow().getTime());
  const [selected, select] = useState<number | null>(null);
  const [expanded, expand] = useState("");
  const current = operatorShiftStart(now);
  const start = selected ?? current;
  const end = start + SHIFT_MS;
  const date = moscowInput(start).slice(0, 10);
  const isNight = time(start) === "20:00";
  const api = trpc.useUtils().client;
  const record = trpc.reports.recordAction.useMutation();
  const owner = profile?.role === "owner";
  const roster = trpc.operators.list.useQuery(undefined, { ...liveSummary, enabled: owner });
  const movements = useQuery({
    queryKey: ["operator-shift", profile?.sessionId, start],
    enabled: owner,
    queryFn: ({ signal }) => readShift(start, (from, to) =>
      api.reports.movements.query({ from, to, limit: 1000 }, { signal })),
    refetchInterval: start === current ? 15_000 : 60_000,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    gcTime: 0,
    retry: false,
  });

  useEffect(() => {
    const update = () => setNow(serverNow().getTime());
    const timer = window.setInterval(update, 5000);
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [serverNow]);

  const summary = useMemo(() => summarizeShift(movements.data ?? [], roster.data ?? [], start, now),
    [movements.data, roster.data, start, now]);
  const { sorted, absent, totals, visitors, undone, missingOperator, missingHolder } = summary;
  const failed = movements.isError || roster.isError || movements.isPaused || roster.isPaused;
  const loaded = !!movements.data && !!roster.data && !failed;
  const peak = sorted[0]?.people.size || 1;
  const updateAt = movements.dataUpdatedAt;
  const choose = (at: number) => {
    if (!Number.isFinite(at) || at > current) return;
    select(at === current ? null : at);
    expand("");
  };

  function exportRows() {
    if (!loaded || !sorted.length) return;
    const table = sorted.map((op) => [
      date, isNight ? "Ночь" : "День", op.id, op.name, String(op.people.size), String(op.issue),
      String(op.returned), String(op.exchange), when(op.first), when(op.last),
    ]);
    const csv = toCsv([
      ["Дата начала МСК", "Смена", "ID", "Оператор", "Людей", "Выдачи", "Возвраты", "Замены", "Первая операция", "Последняя операция"],
      ...table,
    ]);
    downloadText("operators-" + date + "-" + time(start).slice(0, 2) + ".csv", csv);
    record.mutate({ action: "report_export", details: {
      report: "operator_shift", from: new Date(start).toISOString(), to: new Date(end).toISOString(), rows: table.length,
    } });
  }

  return (
    <section className="ops-shift" aria-label="Работа операторов" data-update-busy={!!expanded || selected !== null}>
      <div className="ops-tools">
        <div className="ops-date">
          <button type="button" aria-label="На смену назад" onClick={() => choose(start - SHIFT_MS)}><ChevronLeft size={18} /></button>
          <input type="date" aria-label="Дата начала смены" value={date} max={moscowInput(now).slice(0, 10)}
            onChange={(e) => {
              const day = Date.parse(e.target.value + "T08:00:00+03:00");
              choose(Math.min(current, day + (isNight ? SHIFT_MS : 0)));
            }} />
          <button type="button" aria-label="На смену вперёд" disabled={start >= current} onClick={() => choose(end)}><ChevronRight size={18} /></button>
        </div>
        <div className="ops-toggle" role="group" aria-label="Смена оператора">
          <button type="button" aria-pressed={!isNight} onClick={() => choose(isNight ? start - SHIFT_MS : start)}><Sun size={16}/>08:00–20:00</button>
          <button type="button" aria-pressed={isNight} disabled={!isNight && end > current} onClick={() => choose(isNight ? start : end)}><Moon size={16}/>20:00–08:00</button>
        </div>
        <button type="button" className="ops-now" onClick={() => choose(current)}>Сейчас</button>
        <button type="button" className="ops-export" onClick={exportRows} disabled={!loaded || !sorted.length}><Download size={16}/>Скачать CSV</button>
      </div>
      <header className="ops-overview">
        <div className="ops-period">
          <div className="ops-caption">{start === current ? "Идёт смена" : "Смена завершена"} · МСК</div>
          <h2>{isNight ? "Ночная смена" : "Дневная смена"}</h2>
          <p>{when(start)} — {when(end)}</p>
        </div>
        {[
          ["Людей за смену", visitors], ["Выдачи", totals.issue],
          ["Возвраты", totals.returned], ["Замены", totals.exchange],
        ].map(([label, count]) => (
          <div key={label} className="ops-metric"><span>{label}</span><strong>{loaded ? count : "—"}</strong></div>
        ))}
      </header>
      {failed ? (
        <div role="alert" className="load-warning">
          {movements.error?.message === "SHIFT_LIMIT" ? "Слишком много записей. Сводка неполная, подсчёт остановлен." :
            "Не удалось загрузить всю смену. Проверьте соединение."}
          <button type="button" onClick={() => { void movements.refetch(); void roster.refetch(); }}>Повторить</button>
        </div>
      ) : !loaded ? <p role="status">Загружаем смену…</p> : (
        <>
          <div className="ops-title">
            <h3>По операторам</h3><span>Обновлено в {time(updateAt + clockOffset)} МСК</span>
          </div>
          <div className="ops-list">
            <div className="ops-grid ops-labels" aria-hidden="true">
              <span>Оператор</span><span>Людей</span><span>Выдачи</span><span>Возвраты</span><span>Замены</span><span>Первая / последняя</span>
            </div>
            {sorted.map((op) => {
              const open = expanded === op.id;
              return (
                <div key={op.id} className="ops-entry">
                  <button type="button" className="ops-grid ops-row" aria-expanded={open} onClick={() => expand(open ? "" : op.id)}>
                    <span className="ops-name"><b>{op.name}</b><small>{op.id}</small></span>
                    <span className="ops-count"><small>Людей</small><b>{op.people.size}</b>
                      <span className="ops-track"><i style={{ width: (100 * op.people.size / peak) + "%" }}/></span>
                    </span>
                    <span><small>Выдачи</small>{op.issue}</span>
                    <span><small>Возвраты</small>{op.returned}</span>
                    <span><small>Замены</small>{op.exchange}</span>
                    <span className="ops-times"><small>Первая / последняя</small>{time(op.first)} – {time(op.last)}</span>
                    <ChevronDown size={17} aria-hidden />
                  </button>
                  {open && <div className="ops-people">
                    {[...op.people.values()].map((p) => <div key={p.name}>
                      <strong>{p.name}</strong>
                      <span>{[p.issue && "Выдачи · " + p.issue, p.returned && "Возвраты · " + p.returned, p.exchange && "Замены · " + p.exchange].filter(Boolean).join("   /   ")}</span>
                      <time>{time(p.first)}{p.first !== p.last ? " – " + time(p.last) : ""}</time>
                    </div>)}
                    {!op.people.size && <p>Получатели в журнале не указаны.</p>}
                  </div>}
                </div>
              );
            })}
            {!sorted.length && <p className="ops-empty">За эту смену пока нет подтверждённых обслуживаний с ID оператора.</p>}
          </div>
          <div className="ops-note">
            <p>Один получатель учитывается один раз у каждого оператора и один раз в итоге смены. Нажмите на оператора, чтобы увидеть получателей.</p>
            <p>Считаем по ID или имени из журнала без учёта регистра и лишних пробелов. Замена считается один раз. Отменено операций — {undone}.</p>
            {!!missingOperator && <p>Без ID оператора — {missingOperator}. Эти операции не входят в сводку.</p>}
            {!!missingHolder && <p>Без получателя — {missingHolder}. Они учтены только в количестве операций.</p>}
          </div>
          {absent.length > 0 && <details className="ops-absent">
            <summary>Операторы без записанных обслуживаний · {absent.length}</summary>
            <p>Активные учётные записи. У терминала нет графика выходов и данных о перерывах.</p>
            <ul>{absent.map((a) => <li key={a.employeeId}>{a.displayName || a.employeeId} · {a.employeeId}</li>)}</ul>
          </details>}
        </>
      )}
    </section>
  );
}
