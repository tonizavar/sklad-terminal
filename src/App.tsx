import { useEffect, useState } from "react";
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { UpdateNotice } from "@/components/UpdateNotice";
import { Brand } from "@/components/Brand";
import { FESTIVE_KEY, FestiveGarland, FestiveSnow, readInitialFestive } from "@/components/FestiveLayer";
import { Toaster } from "@/components/ui/sonner";
import { SessionProvider } from "@/lib/SessionProvider";
import { useSession } from "@/lib/session";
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
  ChevronDown,
  DatabaseBackup,
  LayoutDashboard,
  LogOut,
  Moon,
  Package,
  Snowflake,
  Sun,
  TimerReset,
  ScrollText,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
export const SOUND_KEY = "sklad.sound";
export const THEME_KEY = "sklad.theme";
type AppTheme = "studio" | "light";

function readInitialTheme(): AppTheme {
  return localStorage.getItem(THEME_KEY) === "light" ? "light" : "studio";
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
      {now.toLocaleTimeString("ru-RU", { timeZone: "Europe/Moscow", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
      <span className="clock-label">МСК</span>
    </span>
  );
}

function Shell({
  children,
  theme,
  onToggleTheme,
  festive,
  onToggleFestive,
}: {
  children: React.ReactNode;
  theme: AppTheme;
  onToggleTheme: () => void;
  festive: boolean;
  onToggleFestive: () => void;
}) {
  const { profile, logout } = useSession();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [sound, setSound] = useState(() => localStorage.getItem(SOUND_KEY) !== "off");
  const heartbeat = trpc.auth.heartbeat.useMutation();
  const debtCount = useDebtCount(!!profile);
  const { pendingCount, offline, syncError, rejectedSerials, clearSyncError } = useOperationQueue();

  useEffect(() => {
    const send = () => {
      if (navigator.onLine && !document.hidden) heartbeat.mutate(undefined, { onError: () => {} });
    };
    send();
    const t = setInterval(send, 60 * 1000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  if (!profile) return <Navigate to="/login" replace />;
  const owner = profile.role === "owner";

  const nav = [
    { to: "/", label: "Пост", end: true, icon: LayoutDashboard },
    { to: "/debts", label: "Должники", count: debtCount, icon: TimerReset },
    ...(owner ? [{ to: "/reports", label: "Отчёты", icon: ChartNoAxesCombined }] : []),
    ...(owner ? [{ to: "/equipment", label: "Оборудование", icon: Package }] : []),
    ...(owner ? [{ to: "/audit", label: "Журнал", icon: ScrollText }] : []),
    ...(owner ? [{ to: "/people", label: "Сотрудники", icon: Users }] : []),
    ...(owner ? [{ to: "/backups", label: "Копии", icon: DatabaseBackup }] : []),
  ];

  const pageTitle = nav.find((item) => item.to === pathname)?.label;
  const showHeading = !["/", "/equipment", "/debts"].includes(pathname);
  const initials = (profile.displayName || profile.employeeId).trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase();

  return (
    <div className="app-shell">
      <header className="shell-header">
        {festive && <div className="candy-stripe" aria-hidden="true" />}
        <div className="shell-header-inner">
          <NavLink to="/" end className="shell-brand" aria-label="Склад, рабочий пост"><Brand /></NavLink>
          <nav className="shell-nav" aria-label="Разделы терминала">
            {nav.map((item, index) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  data-extra={index > 1 || undefined}
                  end={item.end}
                  className={({ isActive }) =>
                    `nav-link ${isActive ? "active" : ""}`
                  }
                >
                  <Icon size={15} strokeWidth={1.9} aria-hidden />
                  <span>{item.label}</span>
                  {"count" in item && !!item.count && <span className="nav-count">{item.count}</span>}
                </NavLink>
              );
            })}
            {owner && (
              <DropdownMenu>
                <DropdownMenuTrigger className={`nav-link nav-more ${nav.slice(2).some((item) => item.to === pathname) ? "active" : ""}`}>
                  Ещё <ChevronDown size={16} aria-hidden />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" sideOffset={6} className="nav-menu">
                  {nav.slice(2).map((item) => (
                    <DropdownMenuItem key={item.to} asChild>
                      <NavLink to={item.to}><item.icon size={16} aria-hidden />{item.label}</NavLink>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </nav>
          <div className="shell-tools">
            <Clock />
            <button
              type="button"
              onClick={onToggleFestive}
              aria-pressed={festive}
              className="tool-button festive-toggle flex h-10 w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
              aria-label="Новогоднее оформление"
              title={festive ? "Выключить новогоднее оформление" : "Включить новогоднее оформление"}
            >
              <Snowflake size={17} />
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              className="tool-button flex h-10 w-10 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
              aria-label="Переключить тему"
              title={theme === "light" ? "Тёмная тема" : "Светлая тема"}
            >
              {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
            </button>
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
            <span className="operator-avatar" title={profile.displayName || profile.employeeId} aria-label={profile.displayName || profile.employeeId}>{initials}</span>
            <div className="operator-meta">
              <div className="text-sm font-semibold leading-tight">{profile.displayName || profile.employeeId}</div>
              <div className="font-mono text-[11px] text-muted-foreground">
                {owner ? "Владелец" : "Оператор"} · {profile.employeeId}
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
        {festive && <FestiveGarland />}
      </header>
      <main className="shell-main" data-section={pathname.slice(1) || "post"}>
        {showHeading && <h1 className="section-title">{pageTitle}</h1>}
        {pendingCount > 0 && (
          <p role="status" className="pending-summary">
            На посту сохранено операций: {pendingCount}. {offline ? "Ждём связи с сервером." : "Отправляем в общую базу."}
          </p>
        )}
        {syncError && (
          <div role="alert" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/60 px-3 py-2 text-sm">
            <AlertTriangle size={18} aria-hidden />
            <div className="min-w-0 flex-1 break-words">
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
  const { connectionRequired, logout } = useSession();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background">
      <div className="flex flex-col items-center gap-4 px-5 text-center text-muted-foreground">
        <span className="pulse-dot inline-block h-2.5 w-2.5 bg-primary" aria-hidden />
        <span role="status" className="max-w-xs text-sm">{connectionRequired
          ? "Нет связи для проверки сеанса. Операции останутся на посту. Терминал продолжит работу после подключения."
          : "Загрузка терминала…"}</span>
        {connectionRequired && <button className="min-h-11 px-4 font-medium text-primary underline" onClick={() => void logout()}>Выйти с поста</button>}
      </div>
    </div>
  );
}

function Guard({
  children,
  theme,
  onToggleTheme,
  festive,
  onToggleFestive,
}: {
  children: React.ReactNode;
  theme: AppTheme;
  onToggleTheme: () => void;
  festive: boolean;
  onToggleFestive: () => void;
}) {
  const { profile, loading } = useSession();
  if (loading) return <Boot />;
  if (!profile) return <Navigate to="/login" replace />;
  if (profile.mustChangePin) return <Navigate to="/change-pin" replace />;
  return <Shell theme={theme} onToggleTheme={onToggleTheme} festive={festive} onToggleFestive={onToggleFestive}>{children}</Shell>;
}

function OwnerGuard({
  children,
  theme,
  onToggleTheme,
  festive,
  onToggleFestive,
}: {
  children: React.ReactNode;
  theme: AppTheme;
  onToggleTheme: () => void;
  festive: boolean;
  onToggleFestive: () => void;
}) {
  const { profile, loading } = useSession();
  if (loading) return <Boot />;
  if (!profile) return <Navigate to="/login" replace />;
  if (profile.mustChangePin) return <Navigate to="/change-pin" replace />;
  if (profile.role !== "owner") return <Navigate to="/" replace />;
  return <Shell theme={theme} onToggleTheme={onToggleTheme} festive={festive} onToggleFestive={onToggleFestive}>{children}</Shell>;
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
  const [theme, setTheme] = useState<AppTheme>(readInitialTheme);
  const [festive, setFestive] = useState<boolean>(readInitialFestive);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", theme === "light" ? "#f4f6f9" : "#0d1014");
  }, [theme]);
  useEffect(() => {
    document.documentElement.dataset.festive = festive ? "on" : "off";
  }, [festive]);

  const toggleTheme = () => {
    setTheme((prev) => {
      const next: AppTheme = prev === "light" ? "studio" : "light";
      localStorage.setItem(THEME_KEY, next);
      return next;
    });
  };
  const toggleFestive = () => {
    setFestive((prev) => {
      const next = !prev;
      localStorage.setItem(FESTIVE_KEY, next ? "on" : "off");
      document.documentElement.dataset.festive = next ? "on" : "off";
      return next;
    });
  };

  return (
    <SessionProvider>
      {festive && <FestiveSnow />}
      <UpdateNotice />
      <Routes>
        <Route path="/login" element={<LoginGate />} />
        <Route path="/register" element={<LoginGate register />} />
        <Route path="/change-pin" element={<ChangePinRoute />} />
        <Route path="/" element={<Guard theme={theme} onToggleTheme={toggleTheme} festive={festive} onToggleFestive={toggleFestive}><Terminal /></Guard>} />
        <Route path="/debts" element={<Guard theme={theme} onToggleTheme={toggleTheme} festive={festive} onToggleFestive={toggleFestive}><Debts /></Guard>} />
        <Route path="/reports" element={<OwnerGuard theme={theme} onToggleTheme={toggleTheme} festive={festive} onToggleFestive={toggleFestive}><Reports /></OwnerGuard>} />
        <Route path="/equipment" element={<OwnerGuard theme={theme} onToggleTheme={toggleTheme} festive={festive} onToggleFestive={toggleFestive}><Equipment /></OwnerGuard>} />
        <Route path="/audit" element={<OwnerGuard theme={theme} onToggleTheme={toggleTheme} festive={festive} onToggleFestive={toggleFestive}><Audit /></OwnerGuard>} />
        <Route path="/people" element={<OwnerGuard theme={theme} onToggleTheme={toggleTheme} festive={festive} onToggleFestive={toggleFestive}><People /></OwnerGuard>} />
        <Route path="/backups" element={<OwnerGuard theme={theme} onToggleTheme={toggleTheme} festive={festive} onToggleFestive={toggleFestive}><Backups /></OwnerGuard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster position="top-center" theme={theme === "light" ? "light" : "dark"} />
    </SessionProvider>
  );
}
