import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useOperationQueue } from "@/lib/operationQueue";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

declare const __APP_BUILD_ID__: string;
const base = import.meta.env.BASE_URL;
const lastAttempt = "sklad.lastAutoUpdate";
const idleMs = 30_000;
const focusDebounceMs = 5_000;

function hasDraft() {
  if (document.querySelector('[data-update-busy="true"], [role="dialog"], [role="alertdialog"], [role="menu"]')) return true;
  return Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")).some((field) =>
    !["checkbox", "radio", "hidden", "button", "submit", "datetime-local"].includes(field.type) && field.value !== "",
  );
}

// При неполной публикации build-id уже может быть новым, а HTML — ещё старым.
// Контролирующий service worker отдаёт index.html из установленного кэша.
async function shellReady(version: string, signal: AbortSignal) {
  const options = { cache: "no-store", signal } as const;
  const [page, current] = await Promise.all([
    fetch(base + "index.html", options),
    fetch(base + "build-id.txt", options),
  ]);
  if (!page.ok || !current.ok || (await current.text()).trim() !== version) return false;
  const html = new DOMParser().parseFromString(await page.text(), "text/html");
  return html.querySelector('meta[name="terminal-build"]')?.getAttribute("content") === version;
}

export function UpdateNotice() {
  const { pendingCount, syncing, syncError } = useOperationQueue();
  const client = useQueryClient();
  const blocked = pendingCount > 0 || syncing || !!syncError;
  const [available, setAvailable] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (!import.meta.env.PROD) return;
    let active = true;
    let request: AbortController | undefined;
    let prepared = "";
    let lastCheckedAt = 0;
    async function check(force = false) {
      if (request || !navigator.onLine || document.hidden) return;
      const now = Date.now();
      if (!force && now - lastCheckedAt < focusDebounceMs) return;
      lastCheckedAt = now;
      const controller = new AbortController();
      request = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch(base + "build-id.txt", { cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const id = (await response.text()).trim();
        if (!active || !/^[a-zA-Z0-9._-]{1,100}$/.test(id)) return;
        const target = id === __APP_BUILD_ID__ ? "" : id;
        setAvailable(target);
        if (target && prepared !== target) {
          prepared = target;
          void navigator.serviceWorker?.getRegistration().then((reg) => reg?.update()).catch(() => {
            prepared = "";
          });
        }
        if (!target) prepared = "";
      } catch {
        // Пропуск проверки не должен прерывать работу поста.
      } finally {
        window.clearTimeout(timeout);
        request = undefined;
      }
    }
    const onWake = () => { void check(false); };
    const onInterval = () => { void check(true); };
    void check(true);
    const timer = window.setInterval(onInterval, 15_000);
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("focus", onWake);
    return () => {
      active = false;
      request?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("focus", onWake);
    };
  }, []);

  useEffect(() => {
    if (!available || blocked) return;
    let timer: number;
    let pending: AbortController | undefined;
    let stopped = false;
    function schedule() {
      pending?.abort();
      window.clearTimeout(timer);
      if (!stopped) timer = window.setTimeout(install, idleMs);
    }
    function safe() {
      return !stopped && !document.hidden && navigator.onLine && !hasDraft() && !client.isMutating() &&
        !client.isFetching({ predicate: (query) => query.state.data === undefined });
    }
    async function install() {
      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      try {
        if (!safe()) return;
        const [target, time] = (sessionStorage.getItem(lastAttempt) ?? "").split(":");
        if (target === available && Date.now() - Number(time) < 300_000) return;
        const ready = await shellReady(available, controller.signal);
        if (!ready) {
          void navigator.serviceWorker?.getRegistration().then((reg) => reg?.update()).catch(() => {});
          return;
        }
        if (controller.signal.aborted || !safe()) return;
        sessionStorage.setItem(lastAttempt, available + ":" + Date.now());
        stopped = true;
        window.location.reload();
      } catch {
        // При сбое сети или хранилища оставляем доступным ручное обновление.
      } finally {
        window.clearTimeout(timeout);
        if (pending === controller) {
          pending = undefined;
          if (!stopped) schedule();
        }
      }
    }
    const events = ["keydown", "input", "pointerdown", "wheel", "focus", "online", "offline", "visibilitychange"];
    for (const event of events) window.addEventListener(event, schedule, true);
    schedule();
    return () => {
      stopped = true;
      pending?.abort();
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, schedule, true);
    };
  }, [available, blocked, client]);

  if (!available) return null;
  return (
    <>
      <aside className="terminal-update" aria-label="Обновление терминала">
        <span role="status">Доступна новая версия. Терминал обновится автоматически через 30 секунд без действий, когда ввод и синхронизация завершены.</span>
        <button type="button" disabled={blocked} onClick={() => setConfirmOpen(true)}>
          {syncError ? "Сначала сверьте операции" : blocked ? "Сначала дождитесь записи операций" : "Обновить"}
        </button>
      </aside>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Обновить терминал сейчас?</AlertDialogTitle>
            <AlertDialogDescription>
              Незавершённый ввод в формах будет сброшен.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => window.location.reload()}>Обновить</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
