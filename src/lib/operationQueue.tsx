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
  rejectedIds: ReadonlySet<string>;
  pendingSerials: ReadonlySet<string>;
  syncing: boolean;
  offline: boolean;
  syncError: string | null;
  rejectedSerials: string[];
  clearSyncError: () => void;
  acknowledge: (rows: { serial: string; version: string }[]) => void;
}

const OperationQueueContext = createContext<OperationQueueState | null>(null);

const ITEM_PREFIX = "sklad.operationOutbox.v2.";
const REJECTED_PREFIX = "sklad.operationRejected.v1.";

interface Rejection {
  item: QueuedOperation;
  message: string;
}

function parseStored<T>(raw: string | null): T | undefined {
  try {
    return raw ? JSON.parse(raw) as T : undefined;
  } catch {
    return undefined;
  }
}

function readQueue(employeeId: string): QueuedOperation[] {
  // Переносим существующую очередь до удаления её прежнего ключа.
  const legacy = parseStored<QueuedOperation[]>(localStorage.getItem(OUTBOX_KEY));
  if (Array.isArray(legacy)) {
    for (const item of legacy) {
      localStorage.setItem(ITEM_PREFIX + item.id, JSON.stringify(item));
    }
    localStorage.removeItem(OUTBOX_KEY);
  }
  const items: QueuedOperation[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(ITEM_PREFIX)) continue;
    const item = parseStored<QueuedOperation>(localStorage.getItem(key));
    if (item?.employeeId === employeeId && !localStorage.getItem(REJECTED_PREFIX + item.id)) items.push(item);
  }
  return items.sort((a, b) => a.queuedAt - b.queuedAt || a.id.localeCompare(b.id));
}

function readRejections(employeeId: string): Rejection[] {
  const result: Rejection[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index);
    if (!key?.startsWith(REJECTED_PREFIX)) continue;
    const rejection = parseStored<Rejection>(localStorage.getItem(key));
    if (rejection?.item.employeeId === employeeId) result.push(rejection);
  }
  return result.sort((a, b) => a.item.queuedAt - b.item.queuedAt);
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
export function OperationQueueProvider({ profile, children, onSessionExpired }: {
  profile: SessionProfile | null;
  children: ReactNode;
  onSessionExpired: () => void;
}) {
  const employeeId = profile?.employeeId ?? null;
  const [queue, setQueue] = useState<QueuedOperation[]>([]);
  const [settled, setSettled] = useState<QueuedOperation[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [rejections, setRejections] = useState<Rejection[]>([]);
  const [reviewedIds, setReviewedIds] = useState<string[]>([]);
  const queueRef = useRef<QueuedOperation[]>([]);
  const flushingRef = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const retryRef = useRef<number | null>(null);
  const wakeDuringSend = useRef(false);
  const inFlight = useRef<{ controller: AbortController; startedAt: number } | null>(null);
  const flushRef = useRef<() => void>(() => {});
  const utils = trpc.useUtils();

  const reloadQueue = useCallback(() => {
    const next = employeeId ? readQueue(employeeId) : [];
    queueRef.current = next;
    setQueue(next);
    setRejections(employeeId ? readRejections(employeeId) : []);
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
      if (event.key !== OUTBOX_KEY && !event.key?.startsWith(ITEM_PREFIX) && !event.key?.startsWith(REJECTED_PREFIX)) return;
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

  const reject = useCallback((item: QueuedOperation, message: string) => {
    localStorage.setItem(REJECTED_PREFIX + item.id, JSON.stringify({ item, message }));
    removeItem(item.id);
  }, [removeItem]);

  const flush = useCallback(async () => {
    if (!active.current) return;
    if (!employeeId || flushingRef.current) return;
    if (!navigator.onLine) {
      setOffline(true);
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
    let needsLogin = false;

    try {
      while (active.current && queueRef.current.length > 0) {
        const item = queueRef.current[0];
        const controller = new AbortController();
        inFlight.current = { controller, startedAt: Date.now() };
        const timeout = window.setTimeout(() => controller.abort(), 15000);
        try {
          const result = await utils.client.devices.applyOperation.mutate({
            id: item.id,
            terminalId: item.terminalId,
            changes: item.changes,
            employeeId: item.employeeId,
          }, { signal: controller.signal });
          shouldRefresh = true;
          if (result.status === "conflict") {
            const details = `${result.serials?.join(", ") ?? item.changes.map((c) => c.serial).join(", ")}. Реестр обновлён — повторите действие.`;
            reject(item, `Другой пост изменил данные. ${details}`);
            toast.warning("Операция отклонена: данные изменил другой пост", {
              description: details,
            });
            await refresh();
          } else {
            // Не убираем оптимистичное изменение до прихода ревизии с сервера.
            setSettled((prev) => [...prev.filter((x) => x.id !== item.id), item]);
            removeItem(item.id);
          }
        } catch (error) {
          const status = httpStatus(error);
          if (status === 401 || (status === 403 && errorMessage(error) === "PIN_CHANGE_REQUIRED")) {
            needsLogin = true;
            if (active.current) {
              toast.info("Войдите снова, чтобы отправить сохранённые операции.");
              onSessionExpired();
            }
            break;
          }
          // Только окончательные бизнес-отказы снимаются с очереди. Ошибки входа,
          // недоступный маршрут и сбой сервера сохраняют операцию до повторной попытки.
          const permanent = status !== undefined && [400, 403, 409, 413, 422].includes(status)
            && errorMessage(error) !== "Повторите операцию: состояние склада изменилось.";
          if (!permanent) {
            setOffline(true);
            retryLater = true;
            break;
          }
          shouldRefresh = true;
          try {
            reject(item, `Операция не принята сервером: ${errorMessage(error)}`);
          } catch {
            retryLater = true;
            break;
          }
          toast.error("Операция не принята сервером", { description: errorMessage(error) });
          await refresh();
        } finally {
          window.clearTimeout(timeout);
          inFlight.current = null;
        }
      }
      if (shouldRefresh && !needsLogin) void refresh();
    } finally {
      flushingRef.current = false;
      setSyncing(false);
      const retryDelay = wakeDuringSend.current ? 0 : 5000;
      wakeDuringSend.current = false;
      if (active.current && retryLater && employeeId) {
        retryRef.current = window.setTimeout(() => flushRef.current(), retryDelay);
      } else if (active.current && !needsLogin && queueRef.current.length > 0) {
        // Операция могла попасть в очередь, пока обновлялись данные после отправки.
        queueMicrotask(() => flushRef.current());
      }
    }
  }, [employeeId, onSessionExpired, refresh, reject, removeItem, utils]);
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
    if (!employeeId) return;
    let lastWake = 0;
    let lastTick = Date.now();
    const wake = () => {
      const now = Date.now();
      if (now - lastWake < 700) return;
      lastWake = now;
      reloadQueue();
      if (flushingRef.current) wakeDuringSend.current = true;
      const request = inFlight.current;
      if (request && now - request.startedAt > 15000) request.controller.abort();
      void flush();
      if (navigator.onLine) {
        void utils.devices.pull.invalidate();
        void utils.reports.debts.invalidate();
      }
    };
    const onVisible = () => { if (document.visibilityState === "visible") wake(); };
    const onOffline = () => setOffline(true);
    const heartbeat = window.setInterval(() => {
      const now = Date.now();
      if (now - lastTick > 10000 && document.visibilityState === "visible") wake();
      lastTick = now;
    }, 5000);
    const onResume = () => { lastWake = 0; wake(); };
    window.addEventListener("online", onResume);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", onVisible);
    window.addEventListener("pageshow", wake);
    document.addEventListener("visibilitychange", onVisible);
    document.addEventListener("resume", onResume);
    return () => {
      window.removeEventListener("online", onResume);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("pageshow", wake);
      document.removeEventListener("visibilitychange", onVisible);
      document.removeEventListener("resume", onResume);
      window.clearInterval(heartbeat);
      if (retryRef.current !== null) window.clearTimeout(retryRef.current);
    };
  }, [employeeId, flush, reloadQueue, utils]);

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

  const firstRejection = rejections[0];
  const clearSyncError = useCallback(() => {
    if (!firstRejection) return;
    localStorage.removeItem(ITEM_PREFIX + firstRejection.item.id);
    localStorage.removeItem(REJECTED_PREFIX + firstRejection.item.id);
    setReviewedIds((previous) => [...previous, firstRejection.item.id]);
    reloadQueue();
  }, [firstRejection, reloadQueue]);
  const rejectedIds = useMemo(() => new Set([...reviewedIds, ...rejections.map(({ item }) => item.id)]), [rejections, reviewedIds]);
  const rejectedSerials = useMemo(() => firstRejection?.item.changes.map(({ serial }) => serial) ?? [], [firstRejection]);
  const syncError = firstRejection ? `${firstRejection.message} (${rejections.length} требуют сверки)` : null;
  const pendingSerials = useMemo(() => new Set(
    queue.flatMap((item) => item.changes.map((change) => change.serial)),
  ), [queue]);

  const pendingIds = useMemo(() => new Set(queue.map((item) => item.id)), [queue]);

  const value = useMemo<OperationQueueState>(() => ({
    enqueue,
    overlays: [...settled, ...queue],
    pendingCount: queue.length,
    pendingIds,
    rejectedIds,
    pendingSerials,
    syncing,
    offline,
    syncError,
    rejectedSerials,
    clearSyncError,
    acknowledge,
  }), [enqueue, settled, queue, pendingIds, rejectedIds, pendingSerials, syncing, offline, syncError, rejectedSerials, clearSyncError, acknowledge]);

  return <OperationQueueContext.Provider value={value}>{children}</OperationQueueContext.Provider>;
}

export function useOperationQueue(): OperationQueueState {
  const context = useContext(OperationQueueContext);
  if (!context) throw new Error("useOperationQueue outside OperationQueueProvider");
  return context;
}
