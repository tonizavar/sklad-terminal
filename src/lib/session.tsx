import { createContext, useContext } from "react";
import type { SessionProfile } from "@contracts/types";

export const TOKEN_KEY = "sklad.session";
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

export const SessionContext = createContext<SessionState | null>(null);

export function useSession(): SessionState {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}
