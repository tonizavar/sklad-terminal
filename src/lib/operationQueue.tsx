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

const ITEM_PREFIX = "sklad.operationOutbox.v2.";

function readQueue(employeeId: string): QueuedOperation[] {
  // Переносим существующую очередь до удаления её прежнего ключа.
  const legacy = localStorage.getItem(OUTBOX_KEY);
  if (legacy) {
    for (const item of JSON.parse(legacy) as QueuedOperation[]) {
      localStorage.setItem(ITEM_PREFIX + item.id, JSON.stringify(item));
    }
    localStorage.removeItem(OUTBOX_KEY);
  }
  const items: QueuedOperation[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(ITEM_PREFIX)) continue;
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    const item: QueuedOperation = JSON.parse(raw);
    if (item.employeeId === employeeId) items.push(item);
  }
  return items.sort((a, b) => a.queuedAt - b.queuedAt || a.id.localeCompare(b.id));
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
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const retryRef = useRef<number | null>(null);
  const flushRef = useRef<() => void>(() => {});
  const utils = trpc.useUtils();

  const reloadQueue = useCallback(() => {
    const next = employeeId ? readQueue(employeeId) : [];
    queueRef.current = next;
    setQueue(next);
  }, [employeeId]);

  const removeItem = useCallback((id: string) => {
    localStorage.removeItem(ITEM_PREFIX + id);
    reloadQueue();
  }, [reloadQueue]);

  useEffect(() => { reloadQueue(); }, [reloadQueue]);

  // Вторая вкладка того же поста видит ту же очередь. Даже одновременная отправка
  // безопасна: сервер возвращает прежний результат по id операции.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== OUTBOX_KEY && !event.key?.startsWith(ITEM_PREFIX)) return;
      reloadQueue();
      if (event.newValue === null && employeeId) void utils.devices.pull.invalidate();
      queueMicrotask(() => flushRef.current());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [reloadQueue, employeeId, utils]);

  const refresh = useCallback(async () => {
    await Promise.allSettled([
      utils.devices.pull.invalidate(),
      utils.devices.history.invalidate(),
      utils.reports.fleet.invalidate(),
      utils.reports.audit.invalidate(),
      utils.reports.modelPreferences.invalidate(),
      utils.reports.holderUsage.invalidate(),
      utils.reports.movements.invalidate(),
      utils.reports.debts.invalidate(),
      utils.reports.holderViolations.invalidate(),
      utils.reports.violationSummary.invalidate(),
    ]);
  }, [utils]);

  const flush = useCallback(async () => {
    if (!active.current) return;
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
      while (active.current && queueRef.current.length > 0) {
        const item = queueRef.current[0];
        try {
          const result = await utils.client.devices.applyOperation.mutate({
            id: item.id,
            terminalId: item.terminalId,
            changes: item.changes,
            employeeId: item.employeeId,
          });
          shouldRefresh = true;
          if (result.status === "conflict") {
            setRejectedId(item.id);
            const details = `${result.serials?.join(", ") ?? item.changes.map((c) => c.serial).join(", ")}. Реестр обновлён — повторите действие.`;
            setSyncError(`Операция отклонена: данные изменил другой пост. ${details}`);
            toast.warning("Операция отклонена: данные изменил другой пост", {
              description: details,
            });
            removeItem(item.id);
            await refresh();
          } else {
            // Не убираем оптимистичное изменение до прихода ревизии с сервера.
            setSettled((prev) => [...prev.filter((x) => x.id !== item.id), item]);
            removeItem(item.id);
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
          removeItem(item.id);
          toast.error("Операция не принята сервером", { description: errorMessage(error) });
          await refresh();
        }
      }
      if (shouldRefresh && !retryLater) await refresh();
    } finally {
      flushingRef.current = false;
      setSyncing(false);
      if (active.current && retryLater && employeeId) {
        retryRef.current = window.setTimeout(() => flushRef.current(), 5000);
      } else if (queueRef.current.length > 0) {
        // Операция могла попасть в очередь, пока обновлялись данные после отправки.
        queueMicrotask(() => flushRef.current());
      }
    }
  }, [employeeId, refresh, removeItem, utils]);
  flushRef.current = () => void flush();

  const enqueue = useCallback((changes: DeviceChange[]) => {
    if (!profile) throw new Error("Нет активной сессии");
    const item: QueuedOperation = {
      id: crypto.randomUUID(),
      employeeId: profile.employeeId,
      terminalId: profile.terminalId,
      changes,
      queuedAt: Math.max(Date.now(), (queueRef.current.at(-1)?.queuedAt ?? 0) + 1),
    };
    // Сначала постоянное хранилище: только после него интерфейс показывает успех.
    localStorage.setItem(ITEM_PREFIX + item.id, JSON.stringify(item));
    reloadQueue();
    queueMicrotask(() => flushRef.current());
    return item.id;
  }, [profile, reloadQueue]);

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
    setSettled((prev) => {
      const versions = new Map(rows.map((row) => [row.serial, row.version]));
      const remaining: QueuedOperation[] = [];
      // Более поздняя подтверждённая версия покрывает цепочку предыдущих изменений.
      for (const item of [...prev].reverse()) {
        const changes = item.changes.filter((change) => {
          if (versions.get(change.serial) !== `${item.id}:${change.serial}`) return true;
          if (change.before) versions.set(change.serial, change.before.version);
          return false;
        });
        if (changes.length) remaining.push(changes.length === item.changes.length ? item : { ...item, changes });
      }
      return remaining.reverse();
    });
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
