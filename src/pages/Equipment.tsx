import { useMemo, useState, type FormEvent } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { scannerModelForSerial, scannerSerialError, STATUS_LABELS, type DeviceChange, type DeviceState } from "@contracts/types";
import { trpc } from "@/providers/trpc";
import { useFleet, type FleetDevice } from "@/hooks/useFleet";
import { useSession } from "@/lib/session";
import { fromRussianKeyboardLayout, STATUS_STYLE } from "@/lib/terminal";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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

function deviceState(device: FleetDevice): DeviceState {
  const { revision: _revision, ...state } = device;
  return state;
}

export default function Equipment() {
  const { profile, serverNow } = useSession();
  const fleet = useFleet(true);
  const apply = trpc.devices.applyOperation.useMutation();
  const [serial, setSerial] = useState("");
  const [search, setSearch] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<FleetDevice | null>(null);

  const normalizedSerial = serial.trim().toUpperCase();
  const model = scannerModelForSerial(normalizedSerial);
  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return fleet.devices
      .filter((device) => !query || `${device.serial} ${device.model} ${device.holder}`.toLowerCase().includes(query))
      .sort((a, b) => a.serial.localeCompare(b.serial, "ru", { numeric: true }));
  }, [fleet.devices, search]);

  async function send(change: DeviceChange, successText: string): Promise<boolean> {
    try {
      const result = await apply.mutateAsync({
        id: crypto.randomUUID(),
        terminalId: profile!.terminalId,
        changes: [change],
      });
      await fleet.refetch();
      if (result.status === "conflict") {
        toast.warning("База уже изменилась", {
          description: "Проверьте серийный номер и повторите действие.",
        });
        return false;
      }
      toast.success(successText);
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Не удалось изменить базу оборудования";
      toast.error("Операция не выполнена", { description: message });
      return false;
    }
  }

  async function addDevice(event: FormEvent) {
    event.preventDefault();
    if (!model) {
      toast.error(scannerSerialError(normalizedSerial) ?? "Неверный формат сканера", {
        description: "Сканер не записан в базу. Проверьте номер и отсканируйте его ещё раз.",
      });
      return;
    }
    const ts = serverNow().toISOString();
    const after: DeviceState = {
      serial: normalizedSerial,
      model,
      status: "free",
      holder: "",
      shift: "—",
      issuedAt: null,
      lastMove: ts,
      defect: "",
      version: "initial",
      deletedAt: null,
    };
    const ok = await send(
      {
        serial: normalizedSerial,
        before: null,
        after,
        action: `Регистрация · ${model}`,
        worker: "",
        ts,
      },
      `${normalizedSerial} добавлен в базу`,
    );
    if (ok) setSerial("");
  }

  async function deleteDevice() {
    if (!deleteTarget) return;
    const device = deleteTarget;
    const ok = await send(
      {
        serial: device.serial,
        before: deviceState(device),
        after: null,
        action: "Удаление из парка",
        worker: "",
        ts: serverNow().toISOString(),
      },
      `${device.serial} удалён из базы`,
    );
    if (ok) setDeleteTarget(null);
  }

  return (
    <div className="equipment-page min-w-0">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="micro-label mb-2">Управление владельца</div>
          <h1>База оборудования</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Добавляйте и удаляйте сканеры. Все изменения сохраняются в общей истории.
          </p>
        </div>
        <span className="rounded-full bg-secondary/60 px-3 py-1.5 text-sm font-semibold">
          {fleet.devices.length} в базе
        </span>
      </div>

      <div className="equipment-layout grid min-w-0 gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <section className="h-fit rounded-2xl border border-border/70 bg-secondary/20 p-4" aria-labelledby="add-device-title">
          <h2 id="add-device-title" className="font-semibold">Добавить сканер</h2>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Модель определится автоматически по серийному номеру.
          </p>
          <form onSubmit={addDevice} className="mt-5 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="equipment-serial" className="micro-label">Серийный номер</Label>
              <Input
                id="equipment-serial"
                value={serial}
                onChange={(event) => setSerial(fromRussianKeyboardLayout(event.target.value).toUpperCase())}
                className="h-12 font-mono uppercase"
                placeholder="Сканируйте или введите номер"
                autoComplete="off"
                required
                maxLength={20}
              />
              <p className={cn("min-h-5 text-xs", normalizedSerial && !model ? "text-[hsl(var(--st-debt))]" : "text-muted-foreground")}>
                {model ? `Модель: ${model}` : normalizedSerial ? "Такой формат не разрешён" : "Zebra — 14 цифр, Point — 10 цифр, Meferi — MEK4CS + 12 цифр"}
              </p>
            </div>
            <Button type="submit" className="h-11 w-full" disabled={apply.isPending || !model}>
              <Plus size={17} aria-hidden /> Добавить в базу
            </Button>
          </form>
        </section>

        <section className="min-w-0" aria-labelledby="equipment-list-title">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="equipment-list-title" className="font-semibold">Активный парк</h2>
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-3 text-muted-foreground" size={16} aria-hidden />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-10 pl-9"
                placeholder="Номер, модель или получатель"
                aria-label="Поиск по базе оборудования"
              />
            </div>
          </div>
          <div className="max-h-[65vh] overflow-auto rounded-xl border border-border">
            <table className="w-full border-collapse text-sm">
              <thead className="sticky top-0 z-10">
                <tr className="text-left">
                  <th className="micro-label px-3 py-3">Серийный №</th>
                  <th className="micro-label px-3 py-3">Модель</th>
                  <th className="micro-label px-3 py-3">Статус</th>
                  <th className="micro-label px-3 py-3">Получатель</th>
                  <th className="micro-label px-3 py-3 text-right">Действие</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((device) => (
                  <tr key={device.serial} className="border-t border-border/50">
                    <td className="px-3 py-3 font-mono text-xs font-semibold">{device.serial}</td>
                    <td className="px-3 py-3">{device.model}</td>
                    <td className="px-3 py-3">
                      <span className={cn("status-badge inline-flex items-center", STATUS_STYLE[device.status].className)}>
                        {STATUS_LABELS[device.status]}
                      </span>
                    </td>
                    <td className="max-w-36 truncate px-3 py-3 text-muted-foreground">{device.holder || "—"}</td>
                    <td className="px-3 py-3 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-9 text-[hsl(var(--st-debt))]"
                        disabled={device.status !== "free" || apply.isPending}
                        title={device.status === "free" ? "Удалить сканер" : "Сначала примите сканер или верните его из ремонта"}
                        onClick={() => setDeleteTarget(device)}
                      >
                        <Trash2 size={15} aria-hidden /> Удалить
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {fleet.loaded && rows.length === 0 && (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">Ничего не найдено.</p>
            )}
            {!fleet.loaded && <p className="px-4 py-10 text-center text-sm text-muted-foreground">Загрузка…</p>}
          </div>
        </section>
      </div>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить {deleteTarget?.serial}?</AlertDialogTitle>
            <AlertDialogDescription>
              Сканер исчезнет из активного парка. Его операции останутся в отчётах и журнале.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction
              className="bg-[hsl(var(--st-debt))] text-white hover:bg-[hsl(var(--st-debt)/0.85)]"
              disabled={apply.isPending}
              onClick={(event) => {
                event.preventDefault();
                void deleteDevice();
              }}
            >
              {apply.isPending ? "Удаление…" : "Удалить"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
