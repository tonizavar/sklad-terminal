import { useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useNavigate } from "react-router";
import { Toaster } from "@/components/ui/sonner";
import { SessionProvider, useSession } from "@/lib/session";
import { useOperationQueue } from "@/lib/operationQueue";
import { trpc } from "@/providers/trpc";
import Login from "@/pages/Login";
import Register from "@/pages/Register";
import Terminal from "@/pages/Terminal";
import Reports from "@/pages/Reports";
import Debts from "@/pages/Debts";
import Audit from "@/pages/Audit";
import People from "@/pages/People";
import ChangePin from "@/pages/ChangePin";
import Backups from "@/pages/Backups";
import Equipment from "@/pages/Equipment";
import { useDebtCount } from "@/lib/debts";
import {
  AlertTriangle,
  ChartNoAxesCombined,
  DatabaseBackup,
  LayoutDashboard,
  LogOut,
  Package,
  ScanLine,
  ScrollText,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
export const SOUND_KEY = "sklad.sound";

declare const __APP_BUILD_ID__: string;

/** Проверяет версию опубликованных файлов независимо от версии API. */
function UpdateNotice() {
  const { pendingCount } = useOperationQueue();
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!import.meta.env.PROD) return;
    const controller = new AbortController();
    let checking = false;

    async function checkVersion() {
      if (checking) return;
      checking = true;
      try {
        const response = await fetch(import.meta.env.BASE_URL + "build-id.txt", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const version = (await response.text()).trim();
        if (/^[a-zA-Z0-9._-]{1,100}$/.test(version) && !controller.signal.aborted) {
          setAvailable(version !== __APP_BUILD_ID__);
        }
      } catch {
        // При потере сети оставляем текущий рабочий экран.
      } finally {
        checking = false;
      }
    }

    void checkVersion();
    const timer = window.setInterval(checkVersion, 15000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void checkVersion();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);

  if (!available) return null;
  return (
    <aside className="terminal-update" aria-label="Обновление терминала">
      <span role="status">Доступна новая версия. Завершите текущую операцию перед обновлением.</span>
      <button type="button" disabled={pendingCount > 0} onClick={() => {
        if (window.confirm("Обновить терминал сейчас? Незавершённый ввод в формах будет сброшен.")) {
          window.location.reload();
        }
      }}>
        {pendingCount > 0 ? "Сначала дождитесь записи операций" : "Обновить"}
      </button>
    </aside>
  );
}

function Clock() {
  const { serverNow } = useSession();
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(t);
  }, [serverNow]);
  return (
    <span className="clock-chip font-mono text-sm tabular-nums text-muted-foreground">
      <span className="clock-label">Время поста</span>
      {now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
    </span>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { profile, logout } = useSession();
  const navigate = useNavigate();
  const [sound, setSound] = useState(() => localStorage.getItem(SOUND_KEY) !== "off");
  const heartbeat = trpc.auth.heartbeat.useMutation();
  const debtCount = useDebtCount(!!profile);
  const { pendingCount, offline, syncError, rejectedSerials, clearSyncError } = useOperationQueue();

  useEffect(() => {
    heartbeat.mutate();
    const t = setInterval(() => heartbeat.mutate(), 60 * 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!profile) return <Navigate to="/login" replace />;
  const owner = profile.role === "owner";

  const nav = [
    { to: "/", label: "Пост", end: true, icon: LayoutDashboard },
    { to: "/debts", label: debtCount > 0 ? `Должники · ${debtCount}` : "Должники", alert: debtCount > 0, icon: AlertTriangle },
    ...(owner ? [{ to: "/reports", label: "Отчёты", icon: ChartNoAxesCombined }] : []),
    ...(owner ? [{ to: "/equipment", label: "Оборудование", icon: Package }] : []),
    ...(owner ? [{ to: "/audit", label: "Журнал", icon: ScrollText }] : []),
    ...(owner ? [{ to: "/people", label: "Сотрудники", icon: Users }] : []),
    ...(owner ? [{ to: "/backups", label: "Копии", icon: DatabaseBackup }] : []),
  ];

  return (
    <div className="app-shell flex min-h-dvh flex-col bg-background">
      <header className="shell-header sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur">
        <div className="shell-header-inner mx-auto flex min-h-14 max-w-[1600px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
          <div className="shell-brand flex items-center gap-2.5">
            <span className="brand-mark" aria-hidden><ScanLine size={24} strokeWidth={1.8} /></span>
            <span className="brand-copy">
              <span className="brand-title">Склад</span>
              <span className="brand-subtitle">Терминал</span>
            </span>
          </div>
          <nav className="shell-nav order-3 -mx-1 flex w-full items-center gap-1 overflow-x-auto sm:order-none sm:ml-2 sm:w-auto">
            {nav.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `nav-link ${isActive ? "active" : ""} ${"alert" in item && item.alert ? "alert" : ""}`
                  }
                >
                  <Icon size={15} strokeWidth={1.9} aria-hidden />
                  <span>{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
          <div className="shell-tools ml-auto flex items-center gap-2">
            <Clock />
            <button
              type="button"
              onClick={() => {
                const next = !sound;
                setSound(next);
                localStorage.setItem(SOUND_KEY, next ? "on" : "off");
              }}
              className="tool-button flex h-10 w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
              aria-label={sound ? "Выключить звук" : "Включить звук"}
            >
              {sound ? <Volume2 size={18} /> : <VolumeX size={18} />}
            </button>
            <div className="operator-meta hidden text-right sm:block">
              <div className="text-sm font-semibold leading-tight">{profile.displayName || profile.employeeId}</div>
              <div className="font-mono text-[11px] text-muted-foreground">
                {profile.employeeId} · {owner ? "создатель" : "оператор"}
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate("/login", { replace: true });
              }}
              className="tool-button flex h-10 w-10 items-center justify-center text-muted-foreground transition-colors hover:text-[hsl(var(--st-debt))]"
              aria-label="Выйти"
            >
              <LogOut size={18} />
            </button>
          </div>
        </div>
      </header>
      <main className="shell-main mx-auto w-full max-w-[1600px] flex-1 px-4 py-4">
        {pendingCount > 0 && (
          <p role="status" className="mb-2 text-xs text-muted-foreground">
            На посту сохранено операций: {pendingCount}. {offline ? "Ждём связи с сервером." : "Отправляем в общую базу."}
          </p>
        )}
        {syncError && (
          <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/60 px-3 py-2 text-sm">
            <div className="min-w-0 break-words">
              <p>{syncError}</p>
              {rejectedSerials.length > 1 && (
                <details className="mt-1 text-xs">
                  <summary>Серийные номера операции ({rejectedSerials.length})</summary>
                  <p className="max-h-36 overflow-auto break-all font-mono">{rejectedSerials.join(", ")}</p>
                </details>
              )}
            </div>
            <button className="underline" type="button" onClick={clearSyncError}>Сверено</button>
          </div>
        )}
        {children}
      </main>
    </div>
  );
}

function Boot() {
  const { connectionRequired } = useSession();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background">
      <div className="flex items-center gap-3 text-muted-foreground">
        <span className="pulse-dot inline-block h-2.5 w-2.5 bg-primary" aria-hidden />
        <span role="status" className="max-w-xs text-sm">{connectionRequired
          ? "Нет связи для проверки сеанса. Операции останутся на посту. Терминал продолжит работу после подключения."
          : "Загрузка терминала…"}</span>
      </div>
    </div>
  );
}

function Guard({ children }: { children: React.ReactNode }) {
  const { profile, loading } = useSession();
  if (loading) return <Boot />;
  if (!profile) return <Navigate to="/login" replace />;
  if (profile.mustChangePin) return <Navigate to="/change-pin" replace />;
  return <Shell>{children}</Shell>;
}

function OwnerGuard({ children }: { children: React.ReactNode }) {
  const { profile, loading } = useSession();
  if (loading) return <Boot />;
  if (!profile) return <Navigate to="/login" replace />;
  if (profile.mustChangePin) return <Navigate to="/change-pin" replace />;
  if (profile.role !== "owner") return <Navigate to="/" replace />;
  return <Shell>{children}</Shell>;
}

function LoginGate({ register = false }: { register?: boolean }) {
  const { profile, loading } = useSession();
  if (loading) return <Boot />;
  if (profile) return <Navigate to="/" replace />;
  return register ? <Register /> : <Login />;
}

function ChangePinRoute() {
  const { profile, loading } = useSession();
  if (loading) return <Boot />;
  if (!profile) return <Navigate to="/login" replace />;
  if (!profile.mustChangePin) return <Navigate to="/" replace />;
  return <ChangePin />;
}

export default function App() {
  return (
    <SessionProvider>
      <UpdateNotice />
      <Routes>
        <Route path="/login" element={<LoginGate />} />
        <Route path="/register" element={<LoginGate register />} />
        <Route path="/change-pin" element={<ChangePinRoute />} />
        <Route path="/" element={<Guard><Terminal /></Guard>} />
        <Route path="/debts" element={<Guard><Debts /></Guard>} />
        <Route path="/reports" element={<OwnerGuard><Reports /></OwnerGuard>} />
        <Route path="/equipment" element={<OwnerGuard><Equipment /></OwnerGuard>} />
        <Route path="/audit" element={<OwnerGuard><Audit /></OwnerGuard>} />
        <Route path="/people" element={<OwnerGuard><People /></OwnerGuard>} />
        <Route path="/backups" element={<OwnerGuard><Backups /></OwnerGuard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster position="top-center" />
    </SessionProvider>
  );
}
