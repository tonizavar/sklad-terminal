import { useEffect, useState } from "react";
import { trpc } from "@/providers/trpc";
import { useOperationQueue } from "@/lib/operationQueue";
import { DEBT_HOURS } from "@/lib/terminal";

/**
 * Число должников (на руках дольше порога) по серверному времени ответа.
 * issued_at старых записей записан часами постов и может быть «в будущем»,
 * поэтому порог считаем на клиенте от serverTime, а не в SQL.
 * Обновляется и при возврате вкладки/окна — чтобы счётчик не замирал
 * на заблокированном или свёрнутом компьютере.
 */
export function useDebtCount(enabled: boolean) {
  const utils = trpc.useUtils();
  const { overlays } = useOperationQueue();
  const debts = trpc.reports.debts.useQuery(undefined, {
    enabled,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });
  const [count, setCount] = useState(0);
  useEffect(() => {
    const compute = () => {
      const data = debts.data;
      if (!data) return;
      const now = new Date(data.serverTime).getTime() + (Date.now() - debts.dataUpdatedAt);
      const issued = new Map(data.rows.map((d) => [d.serial, d.issuedAt ? new Date(d.issuedAt).getTime() : 0]));
      for (const operation of overlays) {
        for (const { serial, after } of operation.changes) {
          if (after?.status === "issued" && after.issuedAt) issued.set(serial, Date.parse(after.issuedAt));
          else issued.delete(serial);
        }
      }
      setCount([...issued.values()].filter((time) => time && now - time > DEBT_HOURS * 3600 * 1000).length);
    };
    compute();
    const t = setInterval(compute, 30000);
    return () => clearInterval(t);
  }, [debts.data, debts.dataUpdatedAt, overlays]);
  useEffect(() => {
    if (!enabled) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        void utils.reports.debts.invalidate();
        void utils.reports.violationSummary.invalidate();
      }
    };
    const onFocus = () => {
      void utils.reports.debts.invalidate();
      void utils.reports.violationSummary.invalidate();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
    };
  }, [enabled, utils]);
  return count;
}
