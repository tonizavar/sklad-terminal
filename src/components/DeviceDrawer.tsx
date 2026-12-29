import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { trpc } from "@/providers/trpc";
import type { FleetDevice } from "@/hooks/useFleet";
import { elapsedLabel, formatDateTime, isDebt, STATUS_STYLE } from "@/lib/terminal";
import { cn } from "@/lib/utils";

export type DrawerAction = "issue" | "return" | "replace" | "repair" | "repair_done" | "retire";

export function DeviceDrawer({
  device,
  now,
  isOwner,
  onClose,
  onAction,
  actionsDisabled,
}: {
  device: FleetDevice | null;
  now: Date;
  isOwner: boolean;
  onClose: () => void;
  actionsDisabled: boolean;
  onAction: (device: FleetDevice, action: DrawerAction) => void;
}) {
  const history = trpc.devices.history.useQuery(
    { serial: device?.serial ?? "", limit: 30 },
    { enabled: !!device },
  );
  if (!device) return null;
  const debt = isDebt(device, now);
  const st = STATUS_STYLE[device.status];

  return (
    <Sheet open={!!device} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="device-drawer w-full overflow-y-auto sm:max-w-md">
        <SheetHeader className="device-drawer-header">
          <SheetTitle className="font-mono text-xl">{device.serial}</SheetTitle>
          <SheetDescription>Карточка сканера, действия и история операций.</SheetDescription>
        </SheetHeader>

        <dl className="mt-4 space-y-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Модель</dt>
            <dd>{device.model || "—"}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Статус</dt>
            <dd>
              <span
                className={cn("status-badge", debt ? "text-[hsl(var(--st-debt))]" : st.className)}
                data-status={debt ? "debt" : device.status}
              >
                {debt ? "Просрочен" : st.label}
              </span>
            </dd>
          </div>
          {device.status === "issued" && (
            <>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Получатель</dt>
                <dd className="text-right font-medium">{device.holder}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Смена</dt>
                <dd>{device.shift}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Выдан</dt>
                <dd className="font-mono text-xs">{formatDateTime(device.issuedAt)}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">На руках</dt>
                <dd className={cn("font-mono text-xs", debt && "font-bold text-[hsl(var(--st-debt))]")}>
                  {elapsedLabel(device.issuedAt, now)}
                </dd>
              </div>
            </>
          )}
          {device.status === "repair" && device.defect && (
            <div className="flex justify-between gap-4">
              <dt className="text-muted-foreground">Дефект</dt>
              <dd className="text-right">{device.defect}</dd>
            </div>
          )}
        </dl>

        {actionsDisabled ? <p className="operation-warning" role="status">Для нового действия завершите или отмените текущую операцию на посту.</p> :
        <div className="mt-5 grid grid-cols-2 gap-2">
          {device.status === "free" && (
            <>
              <Button onClick={() => onAction(device, "issue")} className="h-11">Выдать</Button>
              {isOwner && <Button variant="secondary" onClick={() => onAction(device, "repair")} className="h-11">В ремонт</Button>}
            </>
          )}
          {device.status === "issued" && (
            <>
              <Button onClick={() => onAction(device, "return")} className="h-11">Принять</Button>
              {isOwner && <Button variant="secondary" onClick={() => onAction(device, "replace")} className="h-11">Заменить</Button>}
            </>
          )}
          {isOwner && device.status === "repair" && (
            <Button onClick={() => onAction(device, "repair_done")} className="col-span-2 h-11">Вернуть из ремонта</Button>
          )}
          {isOwner && device.status === "free" && (
            <Button
              variant="outline"
              onClick={() => onAction(device, "retire")}
              className="col-span-2 h-11 border-[hsl(var(--st-debt)/0.5)] text-[hsl(var(--st-debt))] hover:bg-[hsl(var(--st-debt)/0.1)]"
            >
              Удалить из базы
            </Button>
          )}
          {isOwner && device.status !== "free" && (
            <p className="col-span-2 text-center text-xs text-muted-foreground">
              Удалить можно только свободный сканер.
            </p>
          )}
        </div>}

        <h3 className="micro-label mb-2 mt-6">История устройства</h3>
        {history.isLoading && <p className="text-sm text-muted-foreground">Загрузка…</p>}
        {(history.isError || history.isPaused) && (
          <p role="status" className="text-sm text-muted-foreground">История недоступна. Проверьте подключение.</p>
        )}
        {!history.isError && !history.isPaused && history.data?.length === 0 && (
          <p className="text-sm text-muted-foreground">Операций ещё не было.</p>
        )}
        <ol className="space-y-2">
          {history.data?.map((m) => (
            <li key={m.id} className="border-l-2 border-border pl-3 text-sm">
              <div>{m.action}</div>
              <div className="font-mono text-[11px] text-muted-foreground">
                {formatDateTime(m.occurredAt)}
                {m.operatorEmployeeId ? ` · ${m.operatorEmployeeId}` : ""}
              </div>
            </li>
          ))}
        </ol>
      </SheetContent>
    </Sheet>
  );
}
