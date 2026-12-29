import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { keepPreviousData } from "@tanstack/react-query";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { useFleet, type FleetDevice } from "@/hooks/useFleet";
import { useSession } from "@/lib/session";
import { useOperationQueue } from "@/lib/operationQueue";
import { beep, currentShift, elapsedLabel, formatTime, fromRussianKeyboardLayout, isDebt } from "@/lib/terminal";
import { SOUND_KEY } from "@/App";
import { FleetTable } from "@/components/FleetTable";
import { DeviceDrawer, type DrawerAction } from "@/components/DeviceDrawer";
import { HolderInput } from "@/components/HolderInput";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Activity, ArrowDownToLine, ArrowUpRight, ArrowRight, Check, Clock3, Moon, ScanBarcode, Search, Snowflake, Sun, TreePine, X, Zap } from "lucide-react";
import { newYearCountdownLabel } from "@/components/FestiveLayer";
import { isArchivedBadge, scannerModelForSerial, scannerSerialError, type DeviceChange, type DeviceState, type ScannerModel } from "@contracts/types";

type WorkMode = "issue" | "return";

type Mode =
  | { kind: "idle" }
  | { kind: "issue"; device: FleetDevice }
  | { kind: "return"; device: FleetDevice }
  | { kind: "repair"; device: FleetDevice }
  | { kind: "repair_done"; device: FleetDevice }
  | { kind: "register"; serial: string; model: ScannerModel }
  | { kind: "replace_new"; device: FleetDevice }
  | { kind: "replace_confirm"; oldDevice: FleetDevice; newDevice: FleetDevice }
  | { kind: "retire"; device: FleetDevice };

function toState(d: FleetDevice): DeviceState {
  return {
    serial: d.serial,
    model: d.model,
    status: d.status,
    holder: d.holder,
    shift: d.shift,
    issuedAt: d.issuedAt,
    lastMove: d.lastMove,
    defect: d.defect,
    version: d.version,
    deletedAt: d.deletedAt,
  };
}

function normalizeScan(raw: string): string {
  return fromRussianKeyboardLayout(raw).trim().toUpperCase();
}

export default function Terminal() {
  const { profile, serverNow, clockOffset } = useSession();
  const fleet = useFleet(true);
  const [now, setNow] = useState(serverNow());
  const [scans, setScans] = useState<Record<WorkMode, string>>({ issue: "", return: "" });
  const quickReturnKey = `sklad.quickReturn.${profile?.sessionId}`;
  const [quickReturn, setQuickReturn] = useState(() => sessionStorage.getItem(quickReturnKey) === "on");
  const [workMode, setWorkMode] = useState<WorkMode>("issue");
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [drawerSerial, setDrawerSerial] = useState<string | null>(null);
  const selected = drawerSerial ? fleet.bySerial.get(drawerSerial) : null;
  const drawer = selected && !selected.deletedAt ? selected : null;
  const [holder, setHolder] = useState("");
  const [defect, setDefect] = useState("");
  const [matchList, setMatchList] = useState<{ devices: FleetDevice[]; workMode: WorkMode; total: number } | null>(null);
  const [holderSearchOpen, setHolderSearchOpen] = useState(false);
  const [holderSearch, setHolderSearch] = useState("");
  const [receipt, setReceipt] = useState<{ id: string; text: string; operation?: WorkMode; undo?: DeviceChange[]; undoUntil?: number } | null>(null);

  const issueScanRef = useRef<HTMLInputElement>(null);
  const returnScanRef = useRef<HTMLInputElement>(null);
  const returnConfirmRef = useRef<HTMLButtonElement>(null);
  const holderRef = useRef<HTMLInputElement>(null);
  const lastScanRef = useRef<{ serial: string; mode: WorkMode; at: number } | null>(null);
  const waitingScan = useRef<HTMLFormElement | null>(null);
  const operationQueue = useOperationQueue();
  const actionRef = useRef<HTMLDivElement>(null);

  const offsetMinute = Math.floor(clockOffset / 60_000);
  const recentRange = useMemo(() => {
    const base = serverNow().getTime();
    return {
      from: new Date(base - 24 * 3600_000).toISOString(),
      to: new Date(base + 24 * 3600_000).toISOString(),
      limit: 30,
    };
    // Стабильное окно 48 ч: одна запись кэша вместо 720 за смену.
    // useFleet инвалидирует запрос при изменении ревизии.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offsetMinute]);
  const recent = trpc.reports.movements.useQuery(recentRange, {
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
  });
  const [lookupHolder, setLookupHolder] = useState("");
  useEffect(() => {
    if (mode.kind !== "issue") return;
    const timer = window.setTimeout(() => setLookupHolder(holder.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [holder, mode.kind]);
  const holderViolation = trpc.reports.holderViolations.useQuery(
    { holder: lookupHolder },
    { enabled: mode.kind === "issue" && lookupHolder === holder.trim() && lookupHolder.length >= 2, staleTime: 30000 },
  );

  // Недавние получатели за неделю — для подсказок при выдаче.
  const holdersInput = useMemo(() => {
    const nowMs = serverNow().getTime();
    return {
      from: new Date(nowMs - 7 * 24 * 3600 * 1000).toISOString(),
      to: new Date(nowMs + 60000).toISOString(),
      limit: 300,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const holdersQ = trpc.reports.movements.useQuery(holdersInput, { staleTime: 60000 });

  const holderOptions = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const push = (w: string | null | undefined) => {
      const v = w?.trim();
      if (v && !seen.has(v.toLowerCase())) {
        seen.add(v.toLowerCase());
        out.push(v);
      }
    };
    for (const m of recent.data ?? []) push(m.worker);
    for (const m of holdersQ.data ?? []) push(m.worker);
    for (const d of fleet.devices) if (d.status === "issued") push(d.holder);
    return out;
  }, [recent.data, holdersQ.data, fleet.devices]);

  useEffect(() => {
    const t = setInterval(() => setNow(serverNow()), 15000);
    return () => clearInterval(t);
  }, [serverNow]);

  useEffect(() => {
    if (mode.kind === "issue") holderRef.current?.focus();
    if (mode.kind === "return") returnConfirmRef.current?.focus();
    if (mode.kind === "replace_new") issueScanRef.current?.focus();
    if (mode.kind === "repair_done" || mode.kind === "retire") {
      const selector = mode.kind === "repair_done" ? "button[data-confirm]" : "button[data-cancel]";
      actionRef.current?.querySelector<HTMLButtonElement>(selector)?.focus();
    }
    if (mode.kind === "idle") {
      (workMode === "issue" ? issueScanRef : returnScanRef).current?.focus();
    }
  }, [mode.kind, workMode]);

  useEffect(() => {
    if (!fleet.loaded || !waitingScan.current) return;
    const form = waitingScan.current;
    waitingScan.current = null;
    form.requestSubmit();
  }, [fleet.loaded]);

  const clearScan = useCallback((value: WorkMode) => {
    setScans((prev) => prev[value] ? { ...prev, [value]: "" } : prev);
  }, []);

  const cancelOperation = useCallback(() => {
    waitingScan.current = null;
    lastScanRef.current = null;
    setMode({ kind: "idle" });
    setHolder("");
    setDefect("");
    setHolderSearchOpen(false);
    setHolderSearch("");
    setMatchList(null);
    clearScan(workMode);
  }, [clearScan, workMode]);

  useEffect(() => {
    if (!receipt) return;
    const delay = receipt.undoUntil ? Math.max(0, receipt.undoUntil - Date.now()) : 5000;
    const timer = window.setTimeout(() => setReceipt(null), delay);
    return () => window.clearTimeout(timer);
  }, [receipt]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || drawer || mode.kind === "replace_confirm") return;
      if (document.querySelector('[role="menu"]')) return;
      if (e.key === "Escape") {
        if (e.target instanceof Element && e.target.closest(".fleet-panel")) return;
        if (holderSearchOpen && mode.kind === "idle") {
          setHolderSearchOpen(false);
          setHolderSearch("");
          returnScanRef.current?.focus();
          return;
        }
        cancelOperation();
        if (mode.kind === "idle") (workMode === "issue" ? issueScanRef : returnScanRef).current?.focus();
        return;
      }
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || mode.kind !== "idle") return;
      const nextWorkMode: WorkMode | null = e.key === "F2" ? "issue" : e.key === "F8" ? "return" : null;
      if (!nextWorkMode) return;
      e.preventDefault();
      setMatchList(null);
      setHolderSearchOpen(false);
      setHolderSearch("");
      flushSync(() => setWorkMode(nextWorkMode));
      (nextWorkMode === "issue" ? issueScanRef : returnScanRef).current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cancelOperation, drawer, holderSearchOpen, mode.kind, workMode]);

  function signal(kind: "ok" | "warn" | "error") {
    beep(kind, localStorage.getItem(SOUND_KEY) !== "off");
  }

  function findHolderDevice(holderName: string, exceptSerial?: string) {
    const key = normalizeScan(holderName);
    if (!key) return undefined;
    return fleet.devices.find(
      (d) => d.status === "issued" && d.serial !== exceptSerial && normalizeScan(d.holder) === key,
    );
  }

  /** Мгновенно сохраняет в локальную очередь; сервер подтверждает операцию фоном. */
  function send(
    changes: DeviceChange[],
    okText: string,
    { allowUndo = true, operation }: { allowUndo?: boolean; operation?: WorkMode } = {},
  ): boolean {
    // Подтверждение может прийти уже после обновления реестра с другого поста.
    const stale = changes.find((change) => (fleet.bySerial.get(change.serial)?.version ?? null) !== (change.before?.version ?? null));
    if (stale) {
      signal("warn");
      toast.warning("Данные сканера изменились", { description: stale.serial + ". Проверьте реестр и отсканируйте заново." });
      setReceipt(null);
      cancelOperation();
      return false;
    }
    let operationId: string;
    try {
      operationId = operationQueue.enqueue(changes);
    } catch (error) {
      lastScanRef.current = null;
      setReceipt(null);
      signal("error");
      toast.error("Не удалось сохранить операцию на этом посту", {
        description: error instanceof Error ? error.message : "Проверьте свободное место в браузере",
      });
      return false;
    }

    const undoChanges: DeviceChange[] = changes.map((change) => ({
      serial: change.serial,
      before: {
        ...(change.after ?? change.before!),
        version: `${operationId}:${change.serial}`,
        deletedAt: change.after ? null : serverNow().toISOString(),
      },
      after: change.before,
      action: `Отмена: ${change.action}`,
      worker: change.worker,
      ts: serverNow().toISOString(),
    }));
    setReceipt({
      id: operationId,
      operation,
      text: okText,
      undo: allowUndo ? undoChanges : undefined,
      undoUntil: allowUndo ? Date.now() + (profile?.role === "operator" ? 3000 : 12000) : undefined,
    });
    signal("ok");
    setMode({ kind: "idle" });
    setMatchList(null);
    setHolder("");
    setDefect("");
    setHolderSearchOpen(false);
    setHolderSearch("");
    if (mode.kind === "idle") (workMode === "issue" ? issueScanRef : returnScanRef).current?.focus();
    return true;
  }

  /** Устройство найдено — замена или обычное действие. */
  function proceedWithDevice(device: FleetDevice, operationMode: WorkMode = workMode) {
    clearScan(operationMode);
    setMatchList(null);

    if (mode.kind === "replace_new") {
      if (device.serial === mode.device.serial) {
        signal("error");
        toast.error("Это тот же сканер. Отсканируйте исправный.");
        return;
      }
      if (device.status !== "free") {
        signal("error");
        toast.error(`${device.serial} не свободен`, { description: "Для замены нужен свободный сканер." });
        return;
      }
      setMode({ kind: "replace_confirm", oldDevice: mode.device, newDevice: device });
      return;
    }

    if (operationMode === "issue") {
      if (device.status !== "free") {
        signal("error");
        toast.error(device.status === "issued" ? `Сканер уже у ${device.holder}` : "Сканер в ремонте", {
          description: "Для возврата используйте поле «Приёмка».",
        });
        return;
      }
      setMode({ kind: "issue", device });
      return;
    }

    if (device.status !== "issued") {
      signal("error");
      toast.error(device.status === "free" ? "Сканер уже на складе" : "Сканер в ремонте", {
        description: "В режиме «Приёмка» можно принимать только выданные сканеры.",
      });
      return;
    }
    setMode({ kind: "return", device });
  }

  function handleScan(e: FormEvent, nextMode: WorkMode) {
    e.preventDefault();
    if (mode.kind !== "idle" && !(mode.kind === "replace_new" && nextMode === "issue")) return;
    setWorkMode(nextMode);
    setMatchList(null);
    const input = (nextMode === "issue" ? issueScanRef : returnScanRef).current;
    const serial = normalizeScan(input?.value ?? "");
    if (serial && !fleet.loaded) {
      waitingScan.current = e.currentTarget as HTMLFormElement;
      if (fleet.error) void fleet.refetch();
      return;
    }
    if (!serial) return;
    clearScan(nextMode);
    const nowMs = Date.now();
    if (lastScanRef.current?.serial === serial && lastScanRef.current.mode === nextMode && nowMs - lastScanRef.current.at < 2000) {
      toast.warning("Повторное сканирование пропущено", { description: serial, duration: 1500 });
      return;
    }
    lastScanRef.current = { serial, mode: nextMode, at: nowMs };

    // У действующего устройства всегда приоритет. Архивный ID ищем только среди получателей.
    const exact = fleet.bySerial.get(serial);
    const archivedBadge = exact && isArchivedBadge(exact);
    if (nextMode === "return" && (!exact || archivedBadge)) {
      const holderMatches = fleet.devices.filter(
        (d) => d.status === "issued" && normalizeScan(d.holder) === serial,
      );
      if (holderMatches.length === 1) {
        proceedWithDevice(holderMatches[0], nextMode);
        return;
      } else if (holderMatches.length > 1) {
        setMatchList({ devices: holderMatches.slice(0, 12), workMode: nextMode, total: holderMatches.length });
        return;
      }
    }

    // Не подменяем известный бейдж чужим устройством с похожим окончанием.
    if (archivedBadge) {
      signal("warn");
      toast.warning(nextMode === "return" ? "На этот бейдж ничего не выдано" : "Сначала отсканируйте сканер, затем бейдж");
      return;
    }
    if (exact?.deletedAt) {
      signal("error");
      toast.error("Этот сканер удалён из базы", { description: "История устройства сохранена в журнале." });
      return;
    }
    let device = exact;

    // Окончание ищем только по короткому цифровому вводу, не по полному серийнику.
    if (!device && /^[0-9]{3,9}$/.test(serial)) {
      const list = fleet.devices.filter((d) => d.serial.toUpperCase().endsWith(serial));
      if (list.length === 1) device = list[0];
      else if (list.length > 1) {
        setMatchList({ devices: list.slice(0, 12), workMode: nextMode, total: list.length });
        return;
      }
    }

    if (!device) {
      // В приёмке сначала проверяем, не ID ли это сотрудника без выданных сканеров.
      if (nextMode === "return") {
        const formatError = scannerSerialError(serial);
        if (formatError) {
          signal("error");
          toast.error("Сотрудник или сканер не найден", {
            description: "На этого сотрудника ничего не выдано. Проверьте ID или серийный номер сканера.",
          });
          return;
        }
      }
      // Ошибочный код отклоняем до удалённых записей и других действий: его нельзя записать снова.
      const formatError = scannerSerialError(serial);
      if (formatError) {
        signal("error");
        toast.error(formatError, {
          description: "Сканер не записан в базу. ID сотрудника и буквенно-цифровые коды регистрировать нельзя.",
        });
        return;
      }
      if (mode.kind === "replace_new") {
        signal("error");
        toast.error(`Сканер ${serial} не зарегистрирован`);
        return;
      }
      if (nextMode === "return") {
        signal("error");
        toast.error("Сотрудник или сканер не найден", { description: "На этого сотрудника ничего не выдано. Проверьте ID или серийный номер сканера." });
        return;
      }
      // Модель определяем по уже проверенному формату серийного номера.
      const scannerModel = scannerModelForSerial(serial)!;
      if (profile?.role === "owner") {
        setMode({ kind: "register", serial, model: scannerModel });
      } else {
        signal("error");
        toast.error(`Сканер ${serial} не найден`, { description: "Регистрация новых сканеров доступна создателю." });
      }
      return;
    }

    if (quickReturn && nextMode === "return" && exact?.serial === device.serial && device.status === "issued") {
      if (!returnDevice(device)) {
        // При переполненном хранилище оператор может сразу повторить Enter.
        setScans((prev) => ({ ...prev, return: serial }));
        input?.focus();
        input?.select();
      }
      return;
    }
    proceedWithDevice(device, nextMode);
  }

  function submitIssue(e?: FormEvent) {
    e?.preventDefault();
    if (mode.kind !== "issue" || !holder.trim()) return;
    const d = mode.device;
    const matchingDevice = fleet.bySerial.get(normalizeScan(holder));
    if (matchingDevice && !isArchivedBadge(matchingDevice)) {
      signal("warn");
      toast.warning("Это номер сканера. Отсканируйте бейдж сотрудника.");
      setHolder("");
      holderRef.current?.focus();
      return;
    }
    const assigned = findHolderDevice(holder, d.serial);
    if (assigned) {
      setMode({ kind: "replace_confirm", oldDevice: assigned, newDevice: d });
      return;
    }
    const before = toState(d);
    const issued = serverNow();
    const ts = issued.toISOString();
    const shift = currentShift(issued);
    const after: DeviceState = {
      ...before,
      status: "issued",
      holder: holder.trim(),
      shift,
      issuedAt: ts,
      defect: "",
    };
    send(
      [{ serial: d.serial, before, after, action: `Выдача → ${holder.trim()} · ${shift}`, worker: holder.trim(), ts }],
      `${d.serial} выдан: ${holder.trim()}`,
      { operation: "issue" },
    );
  }

  function submitReturn() {
    if (mode.kind === "return") returnDevice(mode.device);
  }

  function returnDevice(d: FleetDevice) {
    const before = toState(d);
    const ts = serverNow().toISOString();
    const after: DeviceState = { ...before, status: "free", holder: "", shift: "—", issuedAt: null, defect: "" };
    return send(
      [{ serial: d.serial, before, after, action: `Возврат от ${before.holder}`, worker: before.holder, ts }],
      `${d.serial} принят от ${d.holder}`,
      { operation: "return" },
    );
  }

  function submitRepair(e: FormEvent) {
    e.preventDefault();
    if (mode.kind !== "repair") return;
    const d = mode.device;
    const before = toState(d);
    const ts = serverNow().toISOString();
    const after: DeviceState = { ...before, status: "repair", holder: "", shift: "—", issuedAt: null, defect: defect.trim() };
    send(
      [{ serial: d.serial, before, after, action: `В ремонт${defect.trim() ? `: ${defect.trim()}` : ""}`, worker: "", ts }],
      `${d.serial} отправлен в ремонт`,
    );
  }

  function submitRepairDone() {
    if (mode.kind !== "repair_done") return;
    const d = mode.device;
    const before = toState(d);
    const ts = serverNow().toISOString();
    const after: DeviceState = { ...before, status: "free", defect: "" };
    send([{ serial: d.serial, before, after, action: "Ремонт завершён", worker: "", ts }], `${d.serial} снова в строю`);
  }

  function submitRegister(e: FormEvent) {
    e.preventDefault();
    if (mode.kind !== "register") return;
    const ts = serverNow().toISOString();
    const after: DeviceState = {
      serial: mode.serial,
      model: mode.model,
      status: "free",
      holder: "",
      shift: "—",
      issuedAt: null,
      lastMove: ts,
      defect: "",
      version: "initial",
      deletedAt: null,
    };
    send([{ serial: mode.serial, before: null, after, action: `Регистрация · ${mode.model}`, worker: "", ts }], `${mode.serial} зарегистрирован`);
  }

  function submitReplace() {
    if (mode.kind !== "replace_confirm") return;
    const { oldDevice, newDevice } = mode;
    const ts = serverNow().toISOString();
    const oldBefore = toState(oldDevice);
    const newBefore = toState(newDevice);
    const oldAfter: DeviceState = { ...oldBefore, status: "free", holder: "", shift: "—", issuedAt: null, defect: "" };
    const newAfter: DeviceState = {
      ...newBefore,
      status: "issued",
      holder: oldBefore.holder,
      shift: oldBefore.shift,
      issuedAt: ts,
      defect: "",
    };
    send(
      [
        { serial: oldDevice.serial, before: oldBefore, after: oldAfter, action: `Замена: сдан`, worker: oldBefore.holder, ts },
        { serial: newDevice.serial, before: newBefore, after: newAfter, action: `Замена: выдан вместо ${oldDevice.serial} → ${oldBefore.holder}`, worker: oldBefore.holder, ts },
      ],
      `Замена проведена: ${newDevice.serial} → ${oldBefore.holder}`,
    );
  }

  function submitRetire() {
    if (mode.kind !== "retire") return;
    const d = mode.device;
    const ts = serverNow().toISOString();
    send([{ serial: d.serial, before: toState(d), after: null, action: "Удаление из парка", worker: "", ts }], `${d.serial} удалён из базы`);
  }

  function onDrawerAction(device: FleetDevice, action: DrawerAction) {
    setDrawerSerial(null);
    if (mode.kind !== "idle") return;
    setMatchList(null);
    setHolderSearchOpen(false);
    setHolderSearch("");
    if (action === "issue") {
      setWorkMode("issue");
      setMode({ kind: "issue", device });
    } else if (action === "return") {
      setWorkMode("return");
      setMode({ kind: "return", device });
    }
    else if (action === "replace") {
      setWorkMode("issue");
      setMode({ kind: "replace_new", device });
    }
    else if (action === "repair") setMode({ kind: "repair", device });
    else if (action === "repair_done") setMode({ kind: "repair_done", device });
    else if (action === "retire") setMode({ kind: "retire", device });
  }

  /** Быстрое действие из строки таблицы — сразу в режим, минуя карточку. */
  function onQuickAction(d: FleetDevice, action: "issue" | "return" | "repair_done") {
    if (mode.kind !== "idle") return;
    if (action === "return" && quickReturn) {
      setWorkMode("return");
      returnDevice(d);
    } else {
      onDrawerAction(d, action);
    }
  }

  const isDay = currentShift(now) === "День";
  const ShiftIcon = isDay ? Sun : Moon;
  const countdown = newYearCountdownLabel(now);
  const holderDevice = mode.kind === "issue" ? findHolderDevice(holder, mode.device.serial) : undefined;
  const holderSearchResults = useMemo(() => {
    const query = normalizeScan(holderSearch);
    if (query.length < 2) return [];
    return fleet.devices
      .filter((d) => d.status === "issued" && normalizeScan(d.holder).includes(query))
      .slice(0, 6);
  }, [fleet.devices, holderSearch]);

  const issueOperation = mode.kind === "issue" && (
    <form onSubmit={submitIssue} className="operation-card operation-issue space-y-4">
      <div className="operation-card-head">
        <span className="operation-icon"><ArrowUpRight size={22} aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="micro-label text-[hsl(var(--st-issued))]">Выдача сотруднику</div>
          <div className="operation-serial mt-1 truncate font-mono font-semibold">{mode.device.serial}</div>
        </div>
        <Button type="button" variant="ghost" onClick={cancelOperation}>Отмена</Button>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="holder" className="micro-label">Получатель (ID или ФИО)</Label>
        <HolderInput id="holder" inputRef={holderRef} value={holder} onChange={setHolder} options={holderOptions} />
      </div>
      {holderDevice && (
        <div className="operation-warning" role="alert">
          <div className="font-semibold">Сканер уже выдан этому сотруднику</div>
          <div className="mt-1 text-xs">Сейчас: {holderDevice.serial}. Можно принять его и сразу выдать {mode.device.serial}.</div>
        </div>
      )}
      {lookupHolder === holder.trim() && holderViolation.data && holderViolation.data.count > 0 && (
        <div className="operation-warning operation-warning-debt" role="alert">
          <div className="font-semibold">Нарушитель: {holderViolation.data.count} {holderViolation.data.count === 1 ? "просрочка" : "просрочки"}</div>
          {holderViolation.data.latest && (
            <div className="mt-1 text-xs text-muted-foreground">Последняя: {holderViolation.data.latest.serial} · {formatTime(holderViolation.data.latest.issuedAt)} · {holderViolation.data.latest.overdueHours} ч на руках</div>
          )}
          <div className="mt-1 text-xs">Выдача разрешена. Напомните о сроке возврата — 14 часов.</div>
        </div>
      )}
      <div className="automatic-shift" aria-label="Смена определяется автоматически">
        <span>Смена: <strong>{currentShift(now)}</strong></span>
        <span>По МСК · день с 04:00, ночь с 16:00</span>
      </div>
      <Button type="submit" disabled={!holder.trim()} className="operation-submit-issue h-14 w-full text-base font-semibold">
        <ArrowUpRight size={19} aria-hidden /> {holderDevice ? "Заменить устройство" : "Подтвердить выдачу"}
      </Button>
    </form>
  );

  const returnOperation = mode.kind === "return" && (
    <div className="operation-card operation-return space-y-4">
      <div className="operation-card-head">
        <span className="operation-icon"><ArrowDownToLine size={22} aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <div className="micro-label text-[hsl(var(--st-free))]">Приёмка на склад</div>
          <div className="operation-serial mt-1 truncate font-mono font-semibold">{mode.device.serial}</div>
        </div>
        <Button type="button" variant="ghost" onClick={cancelOperation}>Отмена</Button>
      </div>
      <div className="return-holder">
        <span className="micro-label">Принять от сотрудника</span>
        <div className="mt-1 break-words text-xl font-semibold">{mode.device.holder}</div>
        <div className="mt-1 text-xs text-muted-foreground">
          {mode.device.shift} · выдан {formatTime(mode.device.issuedAt)}
          {isDebt(mode.device, now) && <span className="ml-2 font-semibold text-[hsl(var(--st-debt))]">Просрочен</span>}
        </div>
      </div>
      <Button ref={returnConfirmRef} onClick={submitReturn} className="operation-submit-return h-14 w-full text-base font-semibold">
        <ArrowDownToLine size={19} aria-hidden /> Принять на склад
      </Button>
      {profile?.role === "owner" && (
        <Button variant="ghost" onClick={() => setMode({ kind: "replace_new", device: mode.device })} className="h-9 w-full text-xs">Заменить сканер</Button>
      )}
      <p className="text-xs text-muted-foreground">Чтобы выдать другому, сначала примите, затем отсканируйте сканер ещё раз.</p>
    </div>
  );

  const receiptState = receipt && (
    operationQueue.rejectedIds.has(receipt.id) ? "rejected" :
      operationQueue.pendingIds.has(receipt.id) ? "pending" : "saved"
  );

  const queuedCount = operationQueue.pendingCount;
  const connectionAttention = !!operationQueue.syncError || (!operationQueue.offline && !!fleet.error);
  const connectionState = connectionAttention ? "attention" :
    operationQueue.offline || queuedCount > 0 || !fleet.loaded ? "pending" : "saved";
  const connectionText = connectionAttention
    ? queuedCount > 0 ? `Нужна сверка · в очереди: ${queuedCount}` : "Проверьте синхронизацию"
    : operationQueue.offline
      ? queuedCount > 0 ? `Нет сети · в очереди: ${queuedCount}` : "Нет сети"
      : queuedCount > 0
        ? `${operationQueue.syncing ? "Отправка" : "В очереди"}: ${queuedCount}`
        : fleet.loaded ? "База подключена" : "Загрузка реестра…";

  const ReceiptIcon = receiptState === "saved" ? Check : receiptState === "rejected" ? X :
    receipt?.operation === "issue" ? ArrowUpRight : receipt?.operation === "return" ? ArrowDownToLine : Clock3;

  return (
    <div className="terminal-layout" data-update-busy={
      mode.kind !== "idle" || !!receipt || !!matchList || holderSearchOpen || !!drawerSerial ||
      !!scans.issue || !!scans.return || !fleet.loaded || !!fleet.error
    }>
      <section className="scan-workspace" data-work-mode={workMode} aria-label="Сканирование">
          <div className="post-banner">
            <div className="post-heading">
              <h1>Рабочий пост</h1>
              <span className="shift-line">
                <ShiftIcon size={14} aria-hidden />
                <span>{isDay ? "Дневная смена" : "Ночная смена"}</span>
                <span className="shift-hours">· {isDay ? "04:00 – 16:00" : "16:00 – 04:00"}</span>
              </span>
              {document.documentElement.dataset.festive === "on" && (
                <span className="festive-year-pill" aria-hidden="true">
                  <TreePine size={13} />
                  <span className="festive-label-full">{countdown.full}</span>
                  <span className="festive-label-short">{countdown.short}</span>
                </span>
              )}
            </div>
            <span className="connection-badge" data-state={connectionState} role="status" aria-atomic="true"
              title="Связь с общей базой и очередь операций">
              <span className="pulse-dot" aria-hidden />
              {connectionText}
            </span>
          </div>

          <div className="mobile-scan-switch" role="group" aria-label="Режим сканирования">
            {(["issue", "return"] as const).map((value) => {
              const issue = value === "issue";
              const target = issue ? issueScanRef : returnScanRef;
              return (
                <button key={value} type="button" data-mode={value}
                  aria-controls={`scan-panel-${value}`}
                  aria-pressed={workMode === value}
                  disabled={mode.kind !== "idle" && !(mode.kind === "replace_new" && issue)}
                  onClick={() => {
                    flushSync(() => setWorkMode(value));
                    target.current?.focus({ preventScroll: true });
                  }}>
                  {issue ? <ArrowUpRight size={17} aria-hidden /> : <ArrowDownToLine size={17} aria-hidden />}
                  {issue ? "Выдача" : "Приёмка"}
                </button>
              );
            })}
          </div>

          <div className="dual-scan-grid">
            {(["issue", "return"] as const).map((value) => {
              const isIssue = value === "issue";
              const inputDisabled = mode.kind !== "idle" && !(mode.kind === "replace_new" && isIssue);
              return (
                <section
                  key={value}
                  id={`scan-panel-${value}`}
                  className={cn(
                    "scan-panel",
                    `scan-panel-${value}`,
                    (mode.kind === value || (mode.kind === "replace_new" && isIssue)) && "active",
                    mode.kind !== "idle" && mode.kind !== value && !(mode.kind === "replace_new" && isIssue) && "blocked",
                  )}
                  aria-label={isIssue ? "Окно выдачи" : "Окно приёмки"}
                >
                  <Snowflake className="panel-frost-mark" size={44} aria-hidden />
                  <div className="scan-pane-heading">
                    <span className="scan-pane-icon" aria-hidden>
                      {isIssue ? <ArrowUpRight size={23} /> : <ArrowDownToLine size={21} />}
                    </span>
                    <h2>{isIssue ? "Выдача" : "Приёмка"}</h2>
                    <button className="focus-key" type="button" disabled={inputDisabled}
                      aria-label={isIssue ? "Перейти к выдаче, F2" : "Перейти к приёмке, F8"}
                      onClick={() => (isIssue ? issueScanRef : returnScanRef).current?.focus()}>
                      <kbd>{isIssue ? "F2" : "F8"}</kbd>
                    </button>
                    {!isIssue && mode.kind === "idle" && (
                      <button type="button" className="quick-return-toggle" aria-pressed={quickReturn}
                        aria-describedby={quickReturn ? "quick-return-hint" : undefined}
                        title="Принимать по полному серийному номеру без подтверждения"
                        onClick={() => {
                          sessionStorage.setItem(quickReturnKey, quickReturn ? "off" : "on");
                          setQuickReturn(!quickReturn);
                          returnScanRef.current?.focus();
                        }}>
                        <Zap size={15} aria-hidden />
                        Быстрый приём
                        <span className="switch-track" aria-hidden />
                      </button>
                    )}
                  </div>

                  <form onSubmit={(e) => handleScan(e, value)} className="scan-form" hidden={mode.kind === value}>
                    <div className="scan-frame">
                      <ScanBarcode className="scan-input-icon" size={23} strokeWidth={1.7} aria-hidden />
                      <Input
                        id={`scanner-input-${value}`}
                        ref={isIssue ? issueScanRef : returnScanRef}
                        value={scans[value]}
                        onFocus={() => {
                          if (workMode !== value) {
                            waitingScan.current = null;
                            setMatchList(null);
                          }
                          setWorkMode(value);
                        }}
                        onChange={(e) => {
                          waitingScan.current = null;
                          setMatchList(null);
                          const text = fromRussianKeyboardLayout(e.target.value);
                          setScans((prev) => ({ ...prev, [value]: text }));
                        }}
                        placeholder={isIssue && mode.kind === "replace_new" ? "Номер исправного сканера"
                          : isIssue ? "Номер свободного сканера" : "Номер сканера или ID сотрудника"}
                        className="scan-input"
                        autoComplete="off"
                        spellCheck={false}
                        enterKeyHint="go"
                        aria-keyshortcuts={isIssue ? "F2" : "F8"}
                        disabled={inputDisabled}
                        aria-label={isIssue ? "Серийный номер свободного сканера" : "Серийный номер выданного сканера или ID сотрудника"}
                      />
                      <button type="submit" className="scan-submit" aria-label={isIssue ? "Найти для выдачи" : "Найти для приёмки"}
                        title="Продолжить · Enter" disabled={inputDisabled || !scans[value].trim()}>
                        <ArrowRight size={19} aria-hidden />
                      </button>
                    </div>
                  </form>

                  {isIssue && mode.kind === "idle" && (
                    <p className="scan-hint">Можно ввести последние 3–9 цифр номера</p>
                  )}
                  {!isIssue && quickReturn && mode.kind === "idle" && (
                    <p id="quick-return-hint" className="scan-hint">Полный номер сразу оформит возврат</p>
                  )}
                  {!isIssue && mode.kind === "idle" && (
                    <div className="holder-lookup">
                      {!holderSearchOpen ? (
                        <Button type="button" variant="ghost" className="holder-lookup-open" onClick={() => { setMatchList(null); setHolderSearchOpen(true); }}>
                          <Search size={15} aria-hidden /> Найти по фамилии или ID
                        </Button>
                      ) : (
                        <div className="holder-lookup-panel">
                          <div className="holder-lookup-search">
                            <Search size={17} aria-hidden />
                            <Input
                              type="search"
                              value={holderSearch}
                              onChange={(e) => setHolderSearch(e.target.value)}
                              placeholder="ID или фамилия сотрудника"
                              aria-label="Поиск сотрудника по ID или фамилии"
                              autoFocus
                            />
                            <button type="button" onClick={() => { setHolderSearchOpen(false); setHolderSearch(""); returnScanRef.current?.focus(); }} aria-label="Закрыть поиск сотрудника"><X size={18} /></button>
                          </div>
                          {holderSearch.trim().length >= 2 && holderSearchResults.length === 0 && (
                            <p className="holder-lookup-empty">Выданные сканеры не найдены.</p>
                          )}
                          <div className="holder-lookup-results">
                            {holderSearchResults.map((d) => (
                              <article key={d.serial} className="holder-result">
                                <div className="min-w-0 flex-1">
                                  <div className="holder-result-name">{d.holder}</div>
                                  <div className="holder-result-device">
                                    <span className="font-mono">{d.serial}</span> · {d.model}
                                  </div>
                                  <div className={cn("holder-result-time", isDebt(d, now) && "is-debt")}>
                                    Выдан {formatTime(d.issuedAt)} · на руках {elapsedLabel(d.issuedAt, now)}
                                    {isDebt(d, now) && " · просрочен"}
                                  </div>
                                </div>
                                <Button type="button" variant="outline" onClick={() => { setWorkMode("return"); setMode({ kind: "return", device: d }); }}>
                                  К приёмке
                                </Button>
                              </article>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  {mode.kind !== "idle" && mode.kind !== value && !(mode.kind === "replace_new" && isIssue) && (
                    <p className="pane-waiting">
                      {mode.kind === "issue" || mode.kind === "replace_new" || mode.kind === "replace_confirm"
                        ? "Завершите или отмените выдачу."
                        : mode.kind === "return"
                          ? "Завершите или отмените приёмку."
                          : "Сначала завершите текущую операцию."}
                    </p>
                  )}
                  {isIssue ? issueOperation : returnOperation}
                </section>
              );
            })}
          </div>

          <div className="receipt-slot" data-empty={!receipt || undefined} role="status" aria-atomic="true">
            {receipt ? (
              <div key={receipt.id} className="operation-receipt" data-state={receiptState} data-operation={receipt.operation}>
                <span className="receipt-check" aria-hidden>
                  <span key={receiptState} className="receipt-symbol"><ReceiptIcon size={18} /></span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold" title={receipt.text}>
                    {receiptState === "rejected" ? "Нужна сверка" : receipt.text}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {receiptState === "rejected" ? "Проверьте предупреждение и повторите действие" :
                      receiptState === "pending" ? "Сохранено на посту · ждёт связи с базой" : "Записано в общую базу"}
                  </p>
                </div>
                {receipt.undo && receiptState !== "rejected" && mode.kind === "idle" && (
                  <button type="button" className="receipt-undo" title={profile?.role === "operator" ? "Можно отменить в течение 3 секунд" : "Можно отменить в течение 12 секунд"} onClick={() => {
                    if (receipt.undoUntil && Date.now() < receipt.undoUntil) {
                      send(receipt.undo!, "Последняя операция отменена", { allowUndo: false });
                    }
                  }}>
                    Отменить
                  </button>
                )}
                <button type="button" className="receipt-close" onClick={() => setReceipt(null)} aria-label="Закрыть результат">
                  <X size={17} aria-hidden />
                </button>
              </div>
            ) : null}
          </div>

          {/* Выбор при нескольких совпадениях по окончанию серийного */}
          {matchList && (
            <div className="match-list" role="group" aria-label="Варианты сканеров">
              <div className="micro-label border-b border-border px-3 py-2 text-[hsl(var(--st-issued))]">
                Найдено {matchList.total}. {matchList.total > matchList.devices.length ? "Первые 12 совпадений. Введите больше цифр, чтобы уточнить поиск." : "Выберите сканер."}
              </div>
              <ul className="max-h-64 overflow-auto">
                {matchList.devices.map((d) => (
                  <li key={d.serial}>
                    <button
                      type="button"
                      onClick={() => proceedWithDevice(d, matchList.workMode)}
                      className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent"
                    >
                      <span className="font-mono font-medium">{d.serial}</span>
                      <span className="text-xs text-muted-foreground">
                        {d.status === "issued" ? `у ${d.holder}` : d.status === "repair" ? "в ремонте" : "свободен"}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Панель действия */}
          <div ref={actionRef} className="post-action">
            {mode.kind === "replace_new" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-lg font-semibold">{mode.device.serial}</div>
                    <div className="text-xs text-[hsl(var(--st-issued))]">Шаг 2: отсканируйте исправный свободный сканер</div>
                  </div>
                  <Button type="button" variant="ghost" onClick={cancelOperation}>Отмена</Button>
                </div>
              </div>
            )}

            {mode.kind === "repair" && (
              <form onSubmit={submitRepair} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-lg font-semibold">{mode.device.serial}</div>
                    <div className="text-xs text-muted-foreground">Отправка в ремонт</div>
                  </div>
                  <Button type="button" variant="ghost" onClick={cancelOperation}>Отмена</Button>
                </div>
                <Input
                  value={defect}
                  onChange={(e) => setDefect(e.target.value)}
                  aria-label="Описание дефекта"
                  placeholder="Дефект: не читает код, разбито стекло…"
                  className="h-12"
                  maxLength={2000}
                  autoFocus
                />
                <Button type="submit" className="h-12 w-full text-base font-semibold">
                  Отправить в ремонт
                </Button>
              </form>
            )}

            {mode.kind === "repair_done" && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-lg font-semibold">{mode.device.serial}</div>
                    <div className="text-xs text-muted-foreground">
                      В ремонте{mode.device.defect ? `: ${mode.device.defect}` : ""}
                    </div>
                  </div>
                  <Button type="button" variant="ghost" onClick={cancelOperation}>Отмена</Button>
                </div>
                <Button data-confirm onClick={submitRepairDone} className="h-12 w-full text-base font-semibold">
                  Вернуть из ремонта
                </Button>
                <p className="text-xs text-muted-foreground">Enter — вернуть сразу</p>
              </div>
            )}

            {mode.kind === "register" && (
              <form onSubmit={submitRegister} className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-lg font-semibold">{mode.serial}</div>
                    <div className="text-xs text-[hsl(var(--st-issued))]">Новый сканер · регистрация</div>
                  </div>
                  <Button type="button" variant="ghost" onClick={cancelOperation}>Отмена</Button>
                </div>
                <div className="flex items-center justify-between border border-border bg-background px-3 py-3">
                  <span className="text-sm text-muted-foreground">Модель определена автоматически</span>
                  <span className="font-semibold">{mode.model}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {mode.model === "Zebra"
                    ? "Формат Zebra: 14 цифр, допускается буква S в начале."
                    : mode.model === "Point"
                      ? "Формат Point: ровно 10 цифр."
                      : "Формат Meferi: MEK4CS и 12 цифр."}
                </p>
                <Button type="submit" className="h-12 w-full text-base font-semibold" autoFocus>
                  {`Добавить ${mode.model} в базу`}
                </Button>
              </form>
            )}

            {mode.kind === "retire" && (
              <div className="space-y-3">
                <div className="text-sm">
                  Удалить <span className="font-mono font-semibold">{mode.device.serial}</span> из активной базы?
                  Сканер исчезнет из реестра, а его история сохранится в журнале.
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <Button onClick={submitRetire} variant="destructive" className="h-12 text-base font-semibold">
                    Удалить
                  </Button>
                  <Button data-cancel type="button" variant="ghost" onClick={cancelOperation} className="h-12">Отмена</Button>
                </div>
              </div>
            )}
          </div>
      </section>

      <div className="fleet-column">
        <FleetTable devices={fleet.devices} now={now}
          onSelect={(device) => setDrawerSerial(device.serial)}
          onQuickAction={onQuickAction} isOwner={profile?.role === "owner"} actionsDisabled={mode.kind !== "idle"}
          pendingSerials={operationQueue.pendingSerials} loaded={fleet.loaded}
          unavailable={!!fleet.error || operationQueue.offline} />

        {/* Лента поста — последние операции внизу страницы */}
        <section className="recent-panel border border-border bg-card p-4" aria-label="Последние операции">
          <div className="recent-heading">
            <div>
              <span className="micro-label">Лента поста</span>
              <h2>Последние операции</h2>
            </div>
            <span className="recent-period"><Activity size={13} aria-hidden /> 24 часа</span>
          </div>
          {recent.isError && <p role="status" className="text-sm text-muted-foreground">Не удалось обновить ленту операций.</p>}
          {!recent.isError && recent.data && recent.data.length === 0 && (
            <p className="text-sm text-muted-foreground">За последние 24 часа операций не было.</p>
          )}
          <ol className="recent-list" tabIndex={0} aria-label="Лента последних операций">
            {recent.data?.map((m) => (
              <li key={m.id} className="recent-item">
                <span className="font-mono text-[11px] text-muted-foreground">{formatTime(m.occurredAt)}</span>
                <span className="recent-action">
                  <span className="font-mono text-xs text-muted-foreground">{m.serial}</span>{" "}
                  {m.action}
                </span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <AlertDialog
        open={mode.kind === "replace_confirm"}
        onOpenChange={(open) => {
          if (!open) cancelOperation();
        }}
      >
        {mode.kind === "replace_confirm" && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Заменить устройство?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-3 text-left">
                  <p>Сканер уже записан на сотрудника <strong className="text-foreground">{mode.oldDevice.holder}</strong>.</p>
                  <div className="swap-devices grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl border border-border bg-card p-3 font-mono text-sm">
                    <div><span className="block text-xs text-muted-foreground">Принять</span>{mode.oldDevice.serial}</div>
                    <span aria-hidden>→</span>
                    <div><span className="block text-xs text-muted-foreground">Выдать</span>{mode.newDevice.serial}</div>
                  </div>
                  <p>Старый сканер автоматически вернётся на склад, новый будет выдан тому же сотруднику. Отдельно ничего принимать не нужно.</p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="h-11">Отмена</AlertDialogCancel>
              <Button onClick={submitReplace} className="operation-submit-issue h-11">
                {"Да, заменить"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>

      <DeviceDrawer
        device={drawer}
        now={now}
        isOwner={profile?.role === "owner"}
        onClose={() => setDrawerSerial(null)}
        actionsDisabled={mode.kind !== "idle"}
        onAction={onDrawerAction}
      />
    </div>
  );
}
