import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { LAN_MODE, trpc } from "@/providers/trpc";
import { OperationQueueProvider } from "@/lib/operationQueue";
import type { SessionProfile } from "@contracts/types";

const TOKEN_KEY = "sklad.session";
const TERMINAL_KEY = "sklad.terminal";

/** Стабильный идентификатор поста (8+ символов), сохраняется в браузере. */
export function getTerminalId(): string {
  let id = localStorage.getItem(TERMINAL_KEY);
  if (!id) {
    id = `post-${crypto.randomUUID()}`;
    localStorage.setItem(TERMINAL_KEY, id);
  }
  return id;
}

interface SessionState {
  profile: SessionProfile | null;
  loading: boolean;
  connectionRequired: boolean;
  /** Смещение серверных часов, мс (serverTime - clientTime). */
  clockOffset: number;
  setAuth: (token: string, profile: SessionProfile, serverTime?: string) => void;
  logout: () => Promise<void>;
  serverNow: () => Date;
}

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const cache = useQueryClient();
  const [profile, setProfile] = useState<SessionProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [clockOffset, setClockOffset] = useState(0);
  const offsetRef = useRef(0);
  const sessionQuery = trpc.auth.session.useQuery(undefined, {
    retry: false,
    refetchOnWindowFocus: true,
    refetchOnReconnect: "always",
    refetchOnMount: "always",
    staleTime: 0,
    enabled: online && !!localStorage.getItem(TOKEN_KEY),
    refetchInterval: (query) => !profile && query.state.status === "error" ? 5000 : false,
  });
  const logoutMutation = trpc.auth.logout.useMutation();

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

  useEffect(() => {
    if (!localStorage.getItem(TOKEN_KEY)) {
      setLoading(false);
      return;
    }
    if (sessionQuery.isSuccess) {
      setProfile(sessionQuery.data.profile);
      const offset = new Date(sessionQuery.data.serverTime).getTime() - Date.now();
      offsetRef.current = offset;
      setClockOffset(offset);
      setLoading(false);
    } else if (sessionQuery.isError) {
      if (sessionQuery.error.data?.httpStatus === 401) {
        localStorage.removeItem(TOKEN_KEY);
        setProfile(null);
        void cache.cancelQueries();
        cache.removeQueries();
      }
      setLoading(false);
    }
  }, [sessionQuery.isSuccess, sessionQuery.isError, sessionQuery.error, sessionQuery.data, cache]);

  const setAuth = useCallback((token: string, next: SessionProfile, serverTime?: string) => {
    localStorage.setItem(TOKEN_KEY, LAN_MODE ? next.sessionId : token);
    if (serverTime) {
      const offset = new Date(serverTime).getTime() - Date.now();
      offsetRef.current = offset;
      setClockOffset(offset);
    }
    setProfile(next);
    cache.setQueryData([["auth", "session"], { type: "query" }], {
      profile: next, serverTime: serverTime ?? new Date(Date.now() + offsetRef.current).toISOString(),
    });
  }, [cache]);

  const clearSession = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    setProfile(null);
    void cache.cancelQueries();
    cache.removeQueries();
  }, [cache]);

  const logout = useCallback(async () => {
    try {
      await logoutMutation.mutateAsync();
    } catch {
      // Сеть недоступна — локальный выход всё равно завершает смену.
    }
    clearSession();
  }, [logoutMutation, clearSession]);

  const serverNow = useCallback(() => new Date(Date.now() + offsetRef.current), []);

  const connectionRequired = !!localStorage.getItem(TOKEN_KEY) && !profile && (!online || sessionQuery.isError);
  const value = useMemo(
    () => ({ profile, loading: loading || connectionRequired, connectionRequired, clockOffset, setAuth, logout, serverNow }),
    [profile, loading, connectionRequired, clockOffset, setAuth, logout, serverNow],
  );
  return <SessionContext.Provider value={value}>
    <OperationQueueProvider key={profile?.sessionId ?? "guest"} profile={profile} onSessionExpired={clearSession}>{children}</OperationQueueProvider>
  </SessionContext.Provider>;
}

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}
