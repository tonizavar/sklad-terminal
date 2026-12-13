import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { operatorShiftStart, SHIFT_MS } from "@/lib/operatorShift";
import { LAN_MODE, revokeAtShiftEnd, trpc } from "@/providers/trpc";
import { OperationQueueProvider } from "@/lib/OperationQueueProvider";
import { SessionContext, TOKEN_KEY } from "@/lib/session";
import type { SessionProfile } from "@contracts/types";

// Вкладки получают штатное событие storage. Вкладка-автор уведомляет
// подписчиков сама, не дублируя состояние сеанса в локальном useState.
const sessionChanged = "sklad:session-changed";
function subscribe(callback: () => void) {
  window.addEventListener(sessionChanged, callback);
  return () => window.removeEventListener(sessionChanged, callback);
}
function storedSession() {
  return localStorage.getItem(TOKEN_KEY);
}

// Сервер выдаёт фиксированные 12 часов с момента входа. Не отсчитываем их
// заново от перезагрузки приложения или очередной проверки сессии.
function sessionDeadline(session: SessionProfile, serverTime: number) {
  const expires = Date.parse(session.expiresAt);
  if (!Number.isFinite(expires) || !Number.isFinite(serverTime)) return 0;
  if (session.role !== "operator") return expires;
  const opened = Math.min(serverTime, expires - SHIFT_MS);
  return Math.min(expires, operatorShiftStart(opened) + SHIFT_MS);
}

function calibratedClock(offset: number) {
  const wall = Date.now();
  const monotonic = performance.now();
  return () => new Date(offset + Math.max(Date.now(), wall + performance.now() - monotonic));
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const cache = useQueryClient();
  const token = useSyncExternalStore(subscribe, storedSession);
  const hasToken = !!token;
  const [online, setOnline] = useState(() => navigator.onLine);
  const sessionQuery = trpc.auth.session.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: "always",
    refetchOnMount: "always",
    staleTime: 0,
    enabled: online && hasToken,
    refetchInterval: (query) => !query.state.data && query.state.status === "error" ? 5000 : false,
  });
  const { mutateAsync: revokeSession } = trpc.auth.logout.useMutation({ networkMode: "always" });
  // Сбой повторной проверки не должен прерывать работу уже открытого поста.
  // После перезапуска, напротив, доступ возможен только после проверки сеанса.
  const unauthorized = sessionQuery.error?.data?.httpStatus === 401;
  const session = hasToken && !unauthorized ? sessionQuery.data?.profile ?? null : null;
  const serverTime = sessionQuery.data ? Date.parse(sessionQuery.data.serverTime) : 0;
  const deadline = session ? sessionDeadline(session, serverTime) : 0;
  // Прежняя смена не должна даже на мгновение открыть реестр или отправить очередь.
  const profile = session && deadline > serverTime ? session : null;
  const loading = hasToken && !unauthorized && !profile;
  const connectionRequired = loading && (!online || sessionQuery.isError);
  const clockOffset = sessionQuery.data ? Date.parse(sessionQuery.data.serverTime) - sessionQuery.dataUpdatedAt : 0;
  const serverNow = useMemo(() => calibratedClock(clockOffset), [clockOffset]);
  const isCurrent = useCallback(() => !!token && storedSession() === token && serverNow().getTime() < deadline,
    [token, serverNow, deadline]);

  useEffect(() => {
    const onNetworkChange = () => setOnline(navigator.onLine);
    window.addEventListener("online", onNetworkChange);
    window.addEventListener("offline", onNetworkChange);
    return () => {
      window.removeEventListener("online", onNetworkChange);
      window.removeEventListener("offline", onNetworkChange);
    };
  }, []);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === TOKEN_KEY && event.newValue !== event.oldValue) window.location.reload();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const setAuth = useCallback((token: string, next: SessionProfile, serverTime?: string) => {
    localStorage.setItem(TOKEN_KEY, LAN_MODE ? next.sessionId : token);
    cache.setQueryData([["auth", "session"], { type: "query" }], {
      profile: next, serverTime: serverTime ?? serverNow().toISOString(),
    });
    window.dispatchEvent(new Event(sessionChanged));
  }, [cache, serverNow]);

  const clearSession = useCallback(() => {
    if (storedSession() !== token) return;
    localStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent(new Event(sessionChanged));
    void cache.cancelQueries();
    cache.removeQueries();
  }, [cache, token]);

  useEffect(() => {
    if (unauthorized) clearSession();
  }, [unauthorized, clearSession]);

  // Не ждём восстановления сети на общем посту. Очередь привязана к автору
  // и останется до его следующего входа.
  const logout = useCallback(async () => {
    const activeToken = localStorage.getItem(TOKEN_KEY);
    try {
      if (navigator.onLine) await revokeSession();
    } catch {
      // Сеть недоступна — локальный выход всё равно завершает смену.
    }
    if (localStorage.getItem(TOKEN_KEY) === activeToken) clearSession();
  }, [revokeSession, clearSession]);

  useEffect(() => {
    if (!session || !token) return;
    let timer: number;
    function expired() {
      if (isCurrent()) return false;
      window.clearTimeout(timer);
      if (storedSession() === token) {
        clearSession();
        if (navigator.onLine && session?.role === "operator" && token) {
          void revokeAtShiftEnd(token).catch(() => {});
        }
      }
      return true;
    }
    const check = () => {
      window.clearTimeout(timer);
      if (!expired()) timer = window.setTimeout(check, Math.min(60_000, Math.max(1, deadline - serverNow().getTime())));
    };
    // После сна браузер может доставить действие раньше отложенного таймера.
    const guard = (event: Event) => {
      if (expired()) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    const wake = ["pageshow", "visibilitychange", "focus", "resume", "online"];
    const actions = ["pointerdown", "click", "keydown", "beforeinput", "submit"];
    check();
    for (const type of wake) window.addEventListener(type, check, true);
    for (const type of actions) window.addEventListener(type, guard, true);
    return () => {
      window.clearTimeout(timer);
      for (const type of wake) window.removeEventListener(type, check, true);
      for (const type of actions) window.removeEventListener(type, guard, true);
    };
  }, [session, token, deadline, serverNow, isCurrent, clearSession]);

  const value = useMemo(
    () => ({ profile, loading, connectionRequired, clockOffset, setAuth, logout, serverNow }),
    [profile, loading, connectionRequired, clockOffset, setAuth, logout, serverNow],
  );
  return <SessionContext.Provider value={value}>
    <OperationQueueProvider key={profile?.sessionId ?? "guest"} profile={profile} isCurrent={isCurrent} onSessionExpired={clearSession}>{children}</OperationQueueProvider>
  </SessionContext.Provider>;
}
