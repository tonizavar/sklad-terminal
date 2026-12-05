import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { keepPreviousData } from "@tanstack/react-query";
import { Link } from "react-router";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { useFleet, type FleetDevice } from "@/hooks/useFleet";
import { useSession } from "@/lib/session";
import { useOperationQueue } from "@/lib/operationQueue";
import { beep, currentShift, elapsedLabel, formatTime, fromRussianKeyboardLayout, isDebt, normalizeShift } from "@/lib/terminal";
import { useDebtCount } from "@/lib/debts";
import { SOUND_KEY } from "@/App";
import { FleetTable } from "@/components/FleetTable";
import { DeviceDrawer, type DrawerAction } from "@/components/DeviceDrawer";
import { HolderInput } from "@/components/HolderInput";
import { Button } from "@/components/ui/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { Activity, ArrowDownToLine, ArrowUpRight, Check, Clock3, ScanLine, Search, X, Zap } from "lucide-react";
import { scannerModelForSerial, scannerSerialError, type DeviceChange, type DeviceState, type ScannerModel } from "@contracts/types";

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
  const { profile, serverNow } = useSession();
  const fleet = useFleet(true);
  const [now, setNow] = useState(serverNow());
  const [scans, setScans] = useState<Record<WorkMode, string>>({ issue: "", return: "" });
  const quickReturnKey = `sklad.quickReturn.${profile?.sessionId}`;
  const [quickReturn, setQuickReturn] = useState(() => sessionStorage.getItem(quickReturnKey) === "on");
  const [workMode, setWorkMode] = useState<WorkMode>("issue");
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [drawer, setDrawer] = useState<FleetDevice | null>(null);
  const [holder, setHolder] = useState("");
  const [defect, setDefect] = useState("");
  const [matchList, setMatchList] = useState<{ devices: FleetDevice[]; workMode: WorkMode } | null>(null);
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

  const minute = Math.floor(now.getTime() / 60_000);
  const recent = trpc.reports.movements.useQuery({
    from: new Date(minute * 60_000 - 24 * 3600_000).toISOString(),
    to: new Date((minute + 1) * 60_000).toISOString(),
    limit: 30,
  }, { placeholderData: keepPreviousData });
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

  function cancelOperation() {
    waitingScan.current = null;
    lastScanRef.current = null;
    setMode({ kind: "idle" });
    setHolder("");
    setDefect("");
    setScans({ issue: "", return: "" });
  }

  function clearScans() {
    setScans({ issue: "", return: "" });
  }

  useEffect(() => {
    if (!receipt) return;
    const delay = receipt.undoUntil ? Math.max(0, receipt.undoUntil - Date.now()) : 5000;
    const timer = window.setTimeout(() => setReceipt(null), delay);
    return () => window.clearTimeout(timer);
  }, [receipt]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing) return;
      if (e.key === "Escape") {
        cancelOperation();
        setMatchList(null);
        setHolderSearchOpen(false);
        setHolderSearch("");
        if (mode.kind === "idle" && holderSearchOpen) returnScanRef.current?.focus();
      }
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || drawer || mode.kind !== "idle") return;
      const target = e.key === "F2" ? issueScanRef : e.key === "F8" ? returnScanRef : null;
      if (!target) return;
      e.preventDefault();
      setMatchList(null);
      setHolderSearchOpen(false);
      setHolderSearch("");
      target.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer, holderSearchOpen, mode.kind]);

  const stats = useMemo(() => {
    const s = { total: 0, issued: 0, day: 0, night: 0, free: 0, repair: 0, debt: 0 };
    for (const d of fleet.devices) {
      s.total++;
      if (d.status === "issued") {
        s.issued++;
        if (normalizeShift(d.shift) === "День") s.day++;
        else s.night++;
        if (isDebt(d, now)) s.debt++;
      } else if (d.status === "free") s.free++;
      else s.repair++;
    }
    return s;
  }, [fleet.devices, now]);

  // Должники — по серверному времени (та же выборка, что и в разделе «Должники»).
  const debtsCount = useDebtCount(true);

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
    let operationId: string;
    try {
      operationId = operationQueue.enqueue(changes);
    } catch (error) {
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
    clearScans();
    setHolder("");
    setDefect("");
    setHolderSearchOpen(false);
    setHolderSearch("");
    if (mode.kind === "idle") (workMode === "issue" ? issueScanRef : returnScanRef).current?.focus();
    return true;
  }

  /** Устройство найдено — замена или обычное действие. */
  function proceedWithDevice(device: FleetDevice, operationMode: WorkMode = workMode) {
    clearScans();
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
        clearScans();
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
      clearScans();
      return;
    }
    setMode({ kind: "return", device });
  }

  /** Enter на пустом поле — подтвердить текущее действие. */
  function confirmByEnter() {
    switch (mode.kind) {
      case "return":
        submitReturn();
        break;
      case "repair_done":
        submitRepairDone();
        break;
      case "replace_confirm":
        submitReplace();
        break;
      case "retire":
        submitRetire();
        break;
      case "issue":
        if (holder.trim()) submitIssue();
        break;
      case "idle":
        break;
    }
  }

  function handleScan(e: FormEvent, nextMode: WorkMode) {
    e.preventDefault();
    setWorkMode(nextMode);
    setMatchList(null);
    const input = (nextMode === "issue" ? issueScanRef : returnScanRef).current;
    const serial = normalizeScan(input?.value ?? "");
    if (serial && !fleet.loaded) {
      waitingScan.current = e.currentTarget as HTMLFormElement;
      if (fleet.error) void fleet.refetch();
      return;
    }
    if (!serial) {
      confirmByEnter();
      return;
    }
    const nowMs = Date.now();
    if (lastScanRef.current?.serial === serial && lastScanRef.current.mode === nextMode && nowMs - lastScanRef.current.at < 2000) {
      toast.warning("Повторное сканирование пропущено", { description: serial, duration: 1500 });
      clearScans();
      return;
    }
    lastScanRef.current = { serial, mode: nextMode, at: nowMs };

    // 1. Точное совпадение серийного среди активных устройств.
    const exact = fleet.bySerial.get(serial);
    let device = exact && !exact.deletedAt ? exact : undefined;

    // 2. Бейдж / ID сотрудника используется только в режиме приёмки.
    if (!device && nextMode === "return") {
      const holderMatches = fleet.devices.filter(
        (d) => d.status === "issued" && normalizeScan(d.holder) === serial,
      );
      if (holderMatches.length === 1) {
        clearScans();
        proceedWithDevice(holderMatches[0], nextMode);
        return;
      } else if (holderMatches.length > 1) {
        setMatchList({ devices: holderMatches.slice(0, 8), workMode: nextMode });
        clearScans();
        return;
      }
    }

    // 3. Поиск по окончанию серийного (последние цифры).
    if (!device && serial.length >= 3) {
      const list = fleet.devices.filter((d) => d.serial.toUpperCase().endsWith(serial));
      if (list.length === 1) device = list[0];
      else if (list.length > 1) {
        setMatchList({ devices: list.slice(0, 8), workMode: nextMode });
        clearScans();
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
          clearScans();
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
        clearScans();
        return;
      }
      if (mode.kind === "replace_new") {
        signal("error");
        toast.error(`Сканер ${serial} не зарегистрирован`);
        return;
      }
      if (exact?.deletedAt) {
        signal("error");
        toast.error("Этот сканер удалён из базы", { description: "История устройства сохранена в журнале." });
        clearScans();
        return;
      }

      if (nextMode === "return") {
        signal("error");
        toast.error("Сотрудник или сканер не найден", { description: "На этого сотрудника ничего не выдано. Проверьте ID или серийный номер сканера." });
        clearScans();
        return;
      }
      // Новый сканер — только строгого формата Zebra или Point (проверен выше).
      const scannerModel = scannerModelForSerial(serial)!;
      if (profile?.role === "owner") {
        setMode({ kind: "register", serial, model: scannerModel });
        clearScans();
      } else {
        signal("error");
        toast.error(`Сканер ${serial} не найден`, { description: "Регистрация новых сканеров доступна создателю." });
        clearScans();
      }
      return;
    }

    if (quickReturn && nextMode === "return" && exact?.serial === device.serial && device.status === "issued") {
      clearScans();
      returnDevice(device);
      return;
    }
    proceedWithDevice(device, nextMode);
  }

  function submitIssue(e?: FormEvent) {
    e?.preventDefault();
    if (mode.kind !== "issue" || !holder.trim()) return;
    const d = mode.device;
    if (fleet.bySerial.has(normalizeScan(holder))) {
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
    const ts = serverNow().toISOString();
    const shift = currentShift(serverNow());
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
    if (mode.kind === "return") void returnDevice(mode.device);
  }

  function returnDevice(d: FleetDevice) {
    const before = toState(d);
    const ts = serverNow().toISOString();
    const after: DeviceState = { ...before, status: "free", holder: "", shift: "—", issuedAt: null, defect: "" };
    send(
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
    setDrawer(null);
    if (action === "issue") {
      setWorkMode("issue");
      setMode({ kind: "issue", device });
    } else if (action === "return") {
      setWorkMode("return");
      setMode({ kind: "return", device });
    }
    else if (action === "replace") setMode({ kind: "replace_new", device });
    else if (action === "repair") setMode({ kind: "repair", device });
    else if (action === "repair_done") setMode({ kind: "repair_done", device });
    else if (action === "retire") setMode({ kind: "retire", device });
  }

  /** Быстрое действие из строки таблицы — сразу в режим, минуя карточку. */
  function onQuickAction(d: FleetDevice, action: "issue" | "return" | "repair_done") {
    if (action === "issue") {
      setWorkMode("issue");
      setMode({ kind: "issue", device: d });
      signal("ok");
    } else if (action === "return") {
      // Принять сразу, без промежуточной панели.
      returnDevice(d);
    } else {
      setMode({ kind: "repair_done", device: d });
      signal("ok");
    }
  }

  // Фоновая синхронизация не блокирует следующий скан.
  const busy = false;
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
      <Button type="submit" disabled={busy || !holder.trim()} className="operation-submit-issue h-14 w-full text-base font-semibold">
        <ArrowUpRight size={19} aria-hidden /> {busy ? "Запись…" : holderDevice ? "Заменить устройство" : "Подтвердить выдачу"}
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
      <Button ref={returnConfirmRef} onClick={submitReturn} disabled={busy} className="operation-submit-return h-14 w-full text-base font-semibold">
        <ArrowDownToLine size={19} aria-hidden /> {busy ? "Запись…" : "Принять на склад"}
      </Button>
      {profile?.role === "owner" && (
        <Button variant="ghost" onClick={() => setMode({ kind: "replace_new", device: mode.device })} disabled={busy} className="h-9 w-full text-xs">Заменить сканер</Button>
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
    <div className="terminal-layout grid gap-4 lg:grid-cols-12">
      {/* Два постоянных окна вместо переключателя режимов */}
      <div className="scan-column min-w-0 space-y-4 lg:col-span-12">
        <section className="scan-workspace" data-work-mode={workMode} aria-label="Сканирование">
          <div className="scan-workspace-header">
            <div className="scan-heading">
              <span className="scan-kicker"><ScanLine size={15} aria-hidden /> Рабочий терминал</span>
              <h1>Выдача и приёмка</h1>
              <p>Сканируйте в нужном поле. Переключать режим не нужно.</p>
            </div>
            <div className="scan-controls flex items-center gap-2">
              <span
                className="connection-badge flex items-center gap-1.5 text-xs"
                data-state={connectionState}
                role="status"
                aria-atomic="true"
                title="Связь с общей базой и очередь операций"
              >
                <span className="pulse-dot inline-block h-2 w-2 rounded-full" aria-hidden />
                {connectionText}
              </span>
            </div>
          </div>

          <div className="mobile-scan-switch" role="group" aria-label="Режим сканирования">
            {(["issue", "return"] as const).map((value) => {
              const issue = value === "issue";
              const target = issue ? issueScanRef : returnScanRef;
              return (
                <button key={value} type="button" data-mode={value}
                  aria-controls={`scan-panel-${value}`}
                  aria-pressed={workMode === value}
                  disabled={busy || (mode.kind !== "idle" && !(mode.kind === "replace_new" && issue))}
                  onClick={() => {
                    target.current?.focus({ preventScroll: true });
                    window.requestAnimationFrame(() => target.current?.scrollIntoView({ block: "nearest" }));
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
              const inputDisabled = busy || (mode.kind !== "idle" && !(mode.kind === "replace_new" && isIssue));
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
                  <div className="scan-pane-heading">
                    <span className="scan-pane-icon" aria-hidden>
                      {isIssue ? <ArrowUpRight size={25} /> : <ArrowDownToLine size={25} />}
                    </span>
                    <div>
                      <h2>{isIssue ? "Выдача" : "Приёмка"}</h2>
                      <p>{isIssue ? "Склад → сотрудник" : "Сотрудник → склад"}</p>
                    </div>
                  </div>

                  <form onSubmit={(e) => handleScan(e, value)} className="scan-form">
                    <label htmlFor={`scanner-input-${value}`} className="scan-input-label">
                      {isIssue ? "Серийный номер или последние цифры" : "Серийный номер, ID сотрудника или последние цифры"}
                    </label>
                    <div className="scan-frame">
                      <ScanLine className="scan-input-icon" size={22} strokeWidth={1.7} aria-hidden />
                      <Input
                        id={`scanner-input-${value}`}
                        ref={isIssue ? issueScanRef : returnScanRef}
                        value={scans[value]}
                        onFocus={() => { if (workMode !== value) waitingScan.current = null; setWorkMode(value); }}
                        onChange={(e) => {
                          waitingScan.current = null;
                          const text = fromRussianKeyboardLayout(e.target.value);
                          setScans((prev) => ({ ...prev, [value]: text }));
                        }}
                        placeholder={
                          isIssue && mode.kind === "replace_new"
                            ? "Отсканируйте ИСПРАВНЫЙ сканер…"
                            : isIssue
                              ? "Сканируйте СВОБОДНЫЙ сканер…"
                              : "Сканируйте ВЫДАННЫЙ сканер или ID…"
                        }
                        className="scan-input h-14 bg-background px-4 font-mono text-base uppercase tracking-wide md:text-xl"
                        autoComplete="off"
                        aria-keyshortcuts={isIssue ? "F2" : "F8"}
                        disabled={inputDisabled}
                        aria-label={isIssue ? "Серийный номер свободного сканера" : "Серийный номер выданного сканера или ID сотрудника"}
                      />
                      <span className="scan-sweep" aria-hidden />
                    </div>
                    <div className="scan-hints" aria-hidden>
                      <span><kbd>{isIssue ? "F2" : "F8"}</kbd> перейти к полю</span>
                      <span><kbd>Enter</kbd> подтвердить</span>
                      <span><kbd>Esc</kbd> отмена</span>
                    </div>
                  </form>

                  {mode.kind === "idle" && (
                    <p className="idle-help">
                      {isIssue
                        ? "Свободный сканер → получатель."
                        : "Сканер или бейдж → проверка выдачи."}
                    </p>
                  )}
                  {!isIssue && mode.kind === "idle" && (
                    <div className="return-tools">
                      <button
                        type="button"
                        className="quick-return-toggle"
                        aria-pressed={quickReturn}
                        aria-describedby={quickReturn ? "quick-return-hint" : undefined}
                        onClick={() => {
                          sessionStorage.setItem(quickReturnKey, quickReturn ? "off" : "on");
                          setQuickReturn(!quickReturn);
                          returnScanRef.current?.focus();
                        }}
                      >
                        <Zap size={16} aria-hidden /> Быстрый приём
                        <span aria-hidden>{quickReturn ? "Вкл." : "Выкл."}</span>
                      </button>
                      {quickReturn && <p id="quick-return-hint">Точный серийный номер — приём сразу.</p>}
                    </div>
                  )}
                  {!isIssue && mode.kind === "idle" && (
                    <div className="holder-lookup">
                      {!holderSearchOpen ? (
                        <Button type="button" variant="ghost" className="holder-lookup-open" onClick={() => setHolderSearchOpen(true)}>
                          <Search size={16} aria-hidden /> Найти сотрудника без сканера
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
                            <button type="button" onClick={() => { setHolderSearchOpen(false); setHolderSearch(""); }} aria-label="Закрыть поиск сотрудника">×</button>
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
                  {mode.kind === value && (
                    <p className="pane-active">Сканер найден — подтвердите действие ниже.</p>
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
                {receipt.undo && receiptState !== "rejected" && (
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
            <div className="mt-3 border border-[hsl(var(--st-issued)/0.5)]" role="group" aria-label="Варианты сканеров">
              <div className="micro-label border-b border-border px-3 py-2 text-[hsl(var(--st-issued))]">
                Найдено несколько — выберите:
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
          <div className="mt-4">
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
                  placeholder="Дефект: не читает код, разбито стекло…"
                  className="h-12"
                  maxLength={2000}
                  autoFocus
                />
                <Button type="submit" disabled={busy} className="h-12 w-full text-base font-semibold">
                  {busy ? "Запись…" : "Отправить в ремонт"}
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
                <Button onClick={submitRepairDone} disabled={busy} className="h-12 w-full text-base font-semibold">
                  {busy ? "Запись…" : "Вернуть из ремонта"}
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
                <Button type="submit" disabled={busy} className="h-12 w-full text-base font-semibold" autoFocus>
                  {busy ? "Запись…" : `Добавить ${mode.model} в базу`}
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
                  <Button onClick={submitRetire} disabled={busy} variant="destructive" className="h-12 text-base font-semibold">
                    {busy ? "Запись…" : "Удалить"}
                  </Button>
                  <Button type="button" variant="ghost" onClick={cancelOperation} className="h-12">Отмена</Button>
                </div>
              </div>
            )}
          </div>
        </section>

      </div>

      {/* Показатели и реестр */}
      <div className="fleet-column flex min-h-0 min-w-0 flex-col gap-4 lg:col-span-12">
        {debtsCount > 0 && (
          <Link
            to="/debts"
            className="debt-banner flex items-center justify-between border border-[hsl(var(--st-debt)/0.5)] bg-[hsl(var(--st-debt)/0.08)] px-4 py-2.5 text-left text-sm"
          >
            <span>
              <span className="font-semibold text-[hsl(var(--st-debt))]">Должники: {debtsCount}</span>
              <span className="text-muted-foreground"> — сканеры на руках дольше 14 часов</span>
            </span>
            <span className="debt-link text-xs text-muted-foreground">открыть реестр <ArrowUpRight size={14} aria-hidden /></span>
          </Link>
        )}

        <section className="stats-strip grid grid-cols-3 gap-px border border-border bg-border sm:grid-cols-6" aria-label="Показатели">
          {[
            { label: "Всего", value: stats.total },
            { label: "Выдано", value: stats.issued, accent: "issued" },
            { label: "День", value: stats.day, accent: "day" },
            { label: "Ночь", value: stats.night, accent: "night" },
            { label: "Свободно", value: stats.free, accent: "free" },
            { label: "Ремонт", value: stats.repair, accent: "repair" },
          ].map((m) => (
            <div key={m.label} className="stat-card bg-card px-3 py-3" data-accent={m.accent ?? "total"}>
              <div className="micro-label">{m.label}</div>
              <div
                className={cn(
                  "stat-value font-semibold tabular-nums",
                  m.accent === "issued" && "text-[hsl(var(--st-issued))]",
                  m.accent === "free" && "text-[hsl(var(--st-free))]",
                  m.accent === "repair" && "text-[hsl(var(--st-repair))]",
                )}
              >
                {m.value}
              </div>
            </div>
          ))}
        </section>

        <FleetTable devices={fleet.devices} now={now} onSelect={setDrawer} onQuickAction={onQuickAction} isOwner={profile?.role === "owner"} pendingSerials={operationQueue.pendingSerials} loaded={fleet.loaded} unavailable={!!fleet.error || operationQueue.offline} />

        {/* Лента поста — последние операции внизу страницы */}
        <section className="recent-panel border border-border bg-card p-4" aria-label="Последние операции">
          <div className="recent-heading">
            <div>
              <span className="micro-label">Лента поста</span>
              <h2>Последние операции</h2>
            </div>
            <span className="recent-period"><Activity size={13} aria-hidden /> 24 часа</span>
          </div>
          {recent.data && recent.data.length === 0 && (
            <p className="text-sm text-muted-foreground">Сегодня операций ещё не было.</p>
          )}
          <ol className="recent-list" aria-label="Лента последних операций">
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
          if (!open && !busy) cancelOperation();
        }}
      >
        {mode.kind === "replace_confirm" && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Заменить устройство?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-3 text-left">
                  <p>Сканер уже записан на сотрудника <strong className="text-foreground">{mode.oldDevice.holder}</strong>.</p>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-xl border border-border bg-card p-3 font-mono text-sm">
                    <div><span className="block text-xs text-muted-foreground">Принять</span>{mode.oldDevice.serial}</div>
                    <span aria-hidden>→</span>
                    <div><span className="block text-xs text-muted-foreground">Выдать</span>{mode.newDevice.serial}</div>
                  </div>
                  <p>Старый сканер автоматически вернётся на склад, новый будет выдан тому же сотруднику. Отдельно ничего принимать не нужно.</p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy} className="h-11">Отмена</AlertDialogCancel>
              <Button onClick={submitReplace} disabled={busy} className="operation-submit-issue h-11">
                {busy ? "Запись…" : "Да, заменить"}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>

      <DeviceDrawer
        device={drawer}
        now={now}
        isOwner={profile?.role === "owner"}
        onClose={() => setDrawer(null)}
        onAction={onDrawerAction}
      />
    </div>
  );
}
