import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import type { DeviceChange } from "@contracts/types";
import type { SessionProfile } from "@contracts/types";

const OUTBOX_KEY = "sklad.operationOutbox.v1";

export interface QueuedOperation {
  id: string;
  employeeId: string;
  terminalId: string;
  changes: DeviceChange[];
  queuedAt: number;
}

interface OperationQueueState {
  /** Сохраняет операцию на этом посту и сразу возвращает её идентификатор. */
  enqueue: (changes: DeviceChange[]) => string;
  /** Подтверждённые сервером изменения остаются поверх старого снимка до ближайшего pull. */
  overlays: QueuedOperation[];
  pendingCount: number;
  pendingIds: ReadonlySet<string>;
  rejectedId: string | null;
  pendingSerials: ReadonlySet<string>;
  syncing: boolean;
  offline: boolean;
  syncError: string | null;
  clearSyncError: () => void;
  acknowledge: (rows: { serial: string; version: string }[]) => void;
}

const OperationQueueContext = createContext<OperationQueueState | null>(null);

function readAll(): QueuedOperation[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAll(items: QueuedOperation[]) {
  if (items.length) localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  else localStorage.removeItem(OUTBOX_KEY);
}

function httpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const data = (error as { data?: { httpStatus?: unknown } }).data;
  return typeof data?.httpStatus === "number" ? data.httpStatus : undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Ошибка связи с сервером";
}

/**
 * Общая для всех страниц очередь операций. Записи переживают перезагрузку,
 * отправляются строго по одной; уникальный id делает повторную отправку безопасной.
 */
export function OperationQueueProvider({ profile, children }: { profile: SessionProfile | null; children: ReactNode }) {
  const employeeId = profile?.employeeId ?? null;
  const [queue, setQueue] = useState<QueuedOperation[]>([]);
  const [settled, setSettled] = useState<QueuedOperation[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [rejectedId, setRejectedId] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const queueRef = useRef<QueuedOperation[]>([]);
  const flushingRef = useRef(false);
  const retryRef = useRef<number | null>(null);
  const flushRef = useRef<() => void>(() => {});
  const utils = trpc.useUtils();

  const replaceQueue = useCallback((next: QueuedOperation[]) => {
    if (!employeeId) return;
    // Другие учётные записи на этом браузере имеют независимые незавершённые операции.
    const others = readAll().filter((item) => item.employeeId !== employeeId);
    writeAll([...others, ...next]);
    queueRef.current = next;
    setQueue(next);
  }, [employeeId]);

  useEffect(() => {
    const next = employeeId ? readAll().filter((item) => item.employeeId === employeeId) : [];
    queueRef.current = next;
    setQueue(next);
    setSettled([]);
    setRejectedId(null);
    setSyncError(null);
  }, [employeeId]);

  // Вторая вкладка того же поста видит ту же очередь. Даже одновременная отправка
  // безопасна: сервер возвращает прежний результат по id операции.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== OUTBOX_KEY || !employeeId) return;
      const next = readAll().filter((item) => item.employeeId === employeeId);
      queueRef.current = next;
      setQueue(next);
      queueMicrotask(() => flushRef.current());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [employeeId]);

  const refresh = useCallback(async () => {
    await Promise.allSettled([
      utils.devices.pull.invalidate(),
      utils.reports.movements.invalidate(),
      utils.reports.debts.invalidate(),
      utils.reports.holderViolations.invalidate(),
      utils.reports.violationSummary.invalidate(),
    ]);
  }, [utils]);

  const flush = useCallback(async () => {
    if (!employeeId || flushingRef.current || !navigator.onLine) {
      setOffline(!navigator.onLine);
      return;
    }
    if (retryRef.current !== null) {
      window.clearTimeout(retryRef.current);
      retryRef.current = null;
    }
    flushingRef.current = true;
    setSyncing(true);
    setOffline(false);
    let shouldRefresh = false;
    let retryLater = false;

    try {
      while (queueRef.current.length > 0) {
        const item = queueRef.current[0];
        try {
          const result = await utils.client.devices.applyOperation.mutate({
            id: item.id,
            terminalId: item.terminalId,
            changes: item.changes,
          });
          shouldRefresh = true;
          if (result.status === "conflict") {
            setRejectedId(item.id);
            const details = `${result.serials?.join(", ") ?? item.changes.map((c) => c.serial).join(", ")}. Реестр обновлён — повторите действие.`;
            setSyncError(`Операция отклонена: данные изменил другой пост. ${details}`);
            toast.warning("Операция отклонена: данные изменил другой пост", {
              description: details,
            });
            replaceQueue(queueRef.current.filter((queued) => queued.id !== item.id));
            await refresh();
          } else {
            // Не убираем оптимистичное изменение до прихода ревизии с сервера.
            setSettled((prev) => [...prev.filter((x) => x.id !== item.id), item]);
            replaceQueue(queueRef.current.filter((queued) => queued.id !== item.id));
          }
        } catch (error) {
          const status = httpStatus(error);
          // Только окончательные бизнес-отказы снимаются с очереди. Ошибки входа,
          // недоступный маршрут и сбой сервера сохраняют операцию до повторной попытки.
          const permanent = status !== undefined && [400, 403, 409, 413, 422].includes(status);
          if (!permanent) {
            setOffline(true);
            retryLater = true;
            break;
          }
          shouldRefresh = true;
          setRejectedId(item.id);
          setSyncError(`Операция не принята сервером: ${errorMessage(error)}`);
          replaceQueue(queueRef.current.filter((queued) => queued.id !== item.id));
          toast.error("Операция не принята сервером", { description: errorMessage(error) });
          await refresh();
        }
      }
      if (shouldRefresh && !retryLater) await refresh();
    } finally {
      flushingRef.current = false;
      setSyncing(false);
      if (retryLater && employeeId) {
        retryRef.current = window.setTimeout(() => flushRef.current(), 5000);
      } else if (queueRef.current.length > 0) {
        // Операция могла попасть в очередь, пока обновлялись данные после отправки.
        queueMicrotask(() => flushRef.current());
      }
    }
  }, [employeeId, refresh, replaceQueue, utils]);
  flushRef.current = () => void flush();

  const enqueue = useCallback((changes: DeviceChange[]) => {
    if (!profile) throw new Error("Нет активной сессии");
    const item: QueuedOperation = {
      id: crypto.randomUUID(),
      employeeId: profile.employeeId,
      terminalId: profile.terminalId,
      changes,
      queuedAt: Date.now(),
    };
    // Сначала постоянное хранилище: только после него интерфейс показывает успех.
    const next = [...queueRef.current, item];
    replaceQueue(next);
    queueMicrotask(() => flushRef.current());
    return item.id;
  }, [profile, replaceQueue]);

  useEffect(() => {
    if (employeeId && queue.length) queueMicrotask(() => flushRef.current());
  }, [employeeId, queue.length]);

  useEffect(() => {
    const onOnline = () => {
      setOffline(false);
      void flush();
    };
    const onOffline = () => setOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      if (retryRef.current !== null) window.clearTimeout(retryRef.current);
    };
  }, [flush]);

  const acknowledge = useCallback((rows: { serial: string; version: string }[]) => {
    if (!rows.length) return;
    const versions = new Map(rows.map((row) => [row.serial, row.version]));
    setSettled((prev) => prev.filter((item) => !item.changes.every((change) => (
      versions.get(change.serial) === `${item.id}:${change.serial}`
    ))));
  }, []);

  const clearSyncError = useCallback(() => setSyncError(null), []);
  const pendingSerials = useMemo(() => new Set(
    queue.flatMap((item) => item.changes.map((change) => change.serial)),
  ), [queue]);

  const pendingIds = useMemo(() => new Set(queue.map((item) => item.id)), [queue]);

  const value = useMemo<OperationQueueState>(() => ({
    enqueue,
    overlays: [...settled, ...queue],
    pendingCount: queue.length,
    pendingIds,
    rejectedId,
    pendingSerials,
    syncing,
    offline,
    syncError,
    clearSyncError,
    acknowledge,
  }), [enqueue, settled, queue, pendingIds, rejectedId, pendingSerials, syncing, offline, syncError, clearSyncError, acknowledge]);

  return <OperationQueueContext.Provider value={value}>{children}</OperationQueueContext.Provider>;
}

export function useOperationQueue(): OperationQueueState {
  const context = useContext(OperationQueueContext);
  if (!context) throw new Error("useOperationQueue outside OperationQueueProvider");
  return context;
}
