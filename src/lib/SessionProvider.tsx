import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LAN_MODE, trpc } from "@/providers/trpc";
import { OperationQueueProvider } from "@/lib/operationQueue";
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
  return !!localStorage.getItem(TOKEN_KEY);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const cache = useQueryClient();
  const hasToken = useSyncExternalStore(subscribe, storedSession);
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
  const profile = hasToken && !unauthorized ? sessionQuery.data?.profile ?? null : null;
  const loading = hasToken && !unauthorized && !profile;
  const connectionRequired = loading && (!online || sessionQuery.isError);
  const clockOffset = sessionQuery.data ? Date.parse(sessionQuery.data.serverTime) - sessionQuery.dataUpdatedAt : 0;
  const serverNow = useCallback(() => new Date(Date.now() + clockOffset), [clockOffset]);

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
    localStorage.removeItem(TOKEN_KEY);
    window.dispatchEvent(new Event(sessionChanged));
    void cache.cancelQueries();
    cache.removeQueries();
  }, [cache]);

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
    if (!profile) return;
    const expires = Date.parse(profile.expiresAt);
    if (!Number.isFinite(expires)) return;
    let timer: number;
    const check = () => {
      window.clearTimeout(timer);
      const left = expires - serverNow().getTime();
      if (left <= 0) {
        clearSession();
        return;
      }
      timer = window.setTimeout(check, Math.min(left, 60_000));
    };
    check();
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [profile, serverNow, clearSession]);

  const value = useMemo(
    () => ({ profile, loading, connectionRequired, clockOffset, setAuth, logout, serverNow }),
    [profile, loading, connectionRequired, clockOffset, setAuth, logout, serverNow],
  );
  return <SessionContext.Provider value={value}>
    <OperationQueueProvider key={profile?.sessionId ?? "guest"} profile={profile} onSessionExpired={clearSession}>{children}</OperationQueueProvider>
  </SessionContext.Provider>;
}
