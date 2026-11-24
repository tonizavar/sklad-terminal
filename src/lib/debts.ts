import { useEffect, useState } from "react";
import { trpc } from "@/providers/trpc";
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
  const debts = trpc.reports.debts.useQuery(undefined, {
    enabled,
    refetchInterval: 60000,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: true,
  });
  const [count, setCount] = useState(0);
  useEffect(() => {
    const compute = () => {
      const data = debts.data;
      if (!data) return;
      const now = new Date(data.serverTime).getTime() + (Date.now() - debts.dataUpdatedAt);
      setCount(
        data.rows.filter(
          (d) => d.issuedAt && now - new Date(d.issuedAt).getTime() > DEBT_HOURS * 3600 * 1000,
        ).length,
      );
    };
    compute();
    const t = setInterval(compute, 30000);
    return () => clearInterval(t);
  }, [debts.data, debts.dataUpdatedAt]);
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
