import { useMemo, useState, type FormEvent } from "react";
import { Plus, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { scannerModelForSerial, scannerSerialError, MAX_DEVICE_OPERATION_SIZE, STATUS_LABELS, type DeviceChange, type DeviceState, type ScannerModel } from "@contracts/types";
import { useOperationQueue } from "@/lib/operationQueue";
import { useFleet, type FleetDevice } from "@/hooks/useFleet";
import { useSession } from "@/lib/session";
import { fromRussianKeyboardLayout, STATUS_STYLE } from "@/lib/terminal";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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
  const { serial, model, status, holder, shift, issuedAt, lastMove, defect, version, deletedAt } = device;
  return { serial, model, status, holder, shift, issuedAt, lastMove, defect, version, deletedAt };
}

function registrationChange(serial: string, model: ScannerModel, ts: string): DeviceChange {
  return {
    serial,
    before: null,
    after: {
      serial, model, status: "free", holder: "", shift: "—", issuedAt: null,
      lastMove: ts, defect: "", version: "initial", deletedAt: null,
    },
    action: `Регистрация · ${model}`,
    worker: "",
    ts,
  };
}

export default function Equipment() {
  const { serverNow } = useSession();
  const fleet = useFleet(true);
  const operationQueue = useOperationQueue();
  const [serial, setSerial] = useState("");
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkSerials, setBulkSerials] = useState("");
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

  const preview = useMemo(() => {
    const tokens = bulkSerials.trim().split(/[\s,;]+/, MAX_DEVICE_OPERATION_SIZE + 1).filter(Boolean);
    const tooMany = tokens.length > MAX_DEVICE_OPERATION_SIZE;
    const duplicates = new Set<string>();
    const existing = new Set<string>();
    const invalid = new Set<string>();
    const valid: { serial: string; model: ScannerModel }[] = [];
    const seen = new Set<string>();
    for (const token of tokens) {
      const serial = fromRussianKeyboardLayout(token).toUpperCase();
      if (seen.has(serial)) {
        duplicates.add(serial);
        continue;
      }
      seen.add(serial);
      const model = scannerModelForSerial(serial);
      if (fleet.bySerial.has(serial)) existing.add(serial);
      else if (!model) invalid.add(serial);
      else valid.push({ serial, model });
    }
    return { tooMany, valid, duplicates: [...duplicates], existing: [...existing], invalid: [...invalid] };
  }, [bulkSerials, fleet.bySerial]);

  function send(changes: DeviceChange[], successText: string): boolean {
    try {
      operationQueue.enqueue(changes);
      toast.success(successText, { description: "Сохранено на посту и будет отправлено в общую базу." });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ошибка хранилища";
      toast.error("Операция не сохранена", { description: message });
      return false;
    }
  }

  function addDevice(event: FormEvent) {
    event.preventDefault();
    if (!model) {
      toast.error(scannerSerialError(normalizedSerial) ?? "Неверный формат сканера", {
        description: "Сканер не записан в базу. Проверьте номер и отсканируйте его ещё раз.",
      });
      return;
    }
    if (!fleet.loaded || fleet.bySerial.has(normalizedSerial)) return;
    const ok = send(
      [registrationChange(normalizedSerial, model, serverNow().toISOString())],
      `${normalizedSerial} поставлен в очередь`,
    );
    if (ok) setSerial("");
  }

  function addDevices(event: FormEvent) {
    event.preventDefault();
    if (!canAddBulk) return;
    const ts = serverNow().toISOString();
    const changes = preview.valid.map(({ serial, model }) => registrationChange(serial, model, ts));
    const ok = send(changes, `Сканеров в очереди: ${changes.length}`);
    if (ok) setBulkSerials(preview.invalid.join("\n"));
  }

  function deleteDevice() {
    if (!deleteTarget) return;
    const device = fleet.bySerial.get(deleteTarget.serial);
    if (!device || device.deletedAt || device.status !== "free" || device.version !== deleteTarget.version) {
      toast.warning("Данные сканера изменились. Проверьте его состояние.");
      setDeleteTarget(null);
      return;
    }
    const ok = send(
      [{
        serial: device.serial,
        before: deviceState(device),
        after: null,
        action: "Удаление из парка",
        worker: "",
        ts: serverNow().toISOString(),
      }],
      `${device.serial} поставлен в очередь на удаление`,
    );
    if (ok) setDeleteTarget(null);
  }

  const canAddBulk = fleet.loaded && !preview.tooMany && preview.valid.length > 0;
  const skipped = [
    { label: "Уже в базе", serials: preview.existing },
    { label: "Повторы в списке", serials: preview.duplicates },
    { label: "Неверный формат", serials: preview.invalid },
  ].filter(({ serials }) => serials.length > 0);

  return (
    <div className="equipment-page min-w-0" data-update-busy={!!(serial || bulkSerials || deleteTarget)}>
      {fleet.error && <p className="load-warning" role="alert">Не удалось обновить парк оборудования. Проверьте подключение.</p>}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="micro-label mb-2">Управление владельца</div>
          <h1>База оборудования</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Добавляйте и удаляйте сканеры. Все изменения сохраняются в общей истории.
          </p>
        </div>
        <span className="rounded-full bg-secondary/60 px-3 py-1.5 text-sm font-semibold">
          {fleet.loaded ? `${fleet.devices.length} в базе` : "Загрузка…"}
        </span>
      </div>

      <div className="equipment-layout grid min-w-0 gap-5 xl:grid-cols-[340px_minmax(0,1fr)]">
        <section className="h-fit rounded-2xl border border-border/70 bg-secondary/20 p-4" aria-labelledby="add-device-title">
          <h2 id="add-device-title" className="font-semibold">Добавить сканеры</h2>
          <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Способ добавления">
            <Button type="button" variant={bulkMode ? "outline" : "secondary"}
              aria-pressed={!bulkMode} onClick={() => setBulkMode(false)}>По одному</Button>
            <Button type="button" variant={bulkMode ? "secondary" : "outline"}
              aria-pressed={bulkMode} onClick={() => setBulkMode(true)}>Списком</Button>
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Модель определится автоматически по серийному номеру.
          </p>
          {bulkMode ? (
          <form onSubmit={addDevices} className="mt-5 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="bulk-equipment-serials" className="micro-label">Серийные номера</Label>
              <Textarea id="bulk-equipment-serials" rows={7} value={bulkSerials} autoFocus
                onChange={(event) => setBulkSerials(event.target.value)}
                placeholder="Вставьте столбец из Excel или сканируйте по одному в строку"
                aria-describedby="bulk-equipment-hint" className="max-h-64 min-h-36 resize-y font-mono" />
              <p id="bulk-equipment-hint" className="text-xs text-muted-foreground">
                До {MAX_DEVICE_OPERATION_SIZE} номеров за раз. Разделители — строки, пробелы, запятые или точки с запятой.
              </p>
            </div>
            {preview.tooMany ? (
              <p role="status" className="text-sm text-destructive">Разделите список на несколько частей.</p>
            ) : bulkSerials.trim() && (
              <div className="space-y-2 text-sm" role="status">
                {fleet.loaded ? <p>Готово к добавлению: {preview.valid.length}</p> : <p>Проверяем список по базе…</p>}
                {skipped.length > 0 && (
                  <ul className="max-h-36 space-y-1 overflow-auto rounded-lg border border-border p-2 text-xs">
                    {skipped.map(({ label, serials }) => (
                      <li key={label} className="break-all">
                        <span className="font-semibold">{label} ({serials.length})</span>
                        <span className="text-muted-foreground"> — {serials.join(", ")}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
            <Button type="submit" className="min-h-11 w-full" disabled={!canAddBulk}>
              <Plus size={17} aria-hidden />
              {`Добавить в базу (${preview.tooMany ? 0 : preview.valid.length})`}
            </Button>
          </form>
          ) : (
          <form onSubmit={addDevice} className="mt-5 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="equipment-serial" className="micro-label">Серийный номер</Label>
              <Input
                id="equipment-serial"
                value={serial}
                onChange={(event) => setSerial(fromRussianKeyboardLayout(event.target.value).toUpperCase())}
                className="h-12 font-mono uppercase"
                placeholder="Номер сканера"
                autoComplete="off"
                required
                maxLength={20}
              />
              <p className={cn("min-h-5 text-xs", normalizedSerial && !model ? "text-[hsl(var(--st-debt))]" : "text-muted-foreground")}>
                {fleet.bySerial.has(normalizedSerial) ? fleet.bySerial.get(normalizedSerial)?.deletedAt
                  ? "Сканер списан. Проверьте его историю." : "Этот сканер уже в базе." :
                  model ? `Модель: ${model}` : normalizedSerial ? "Такой формат не разрешён" : "Zebra — 14 цифр, Point — 10 цифр, Meferi — MEK4CS + 12 цифр"}
              </p>
            </div>
            <Button type="submit" className="h-11 w-full" disabled={!model || !fleet.loaded || fleet.bySerial.has(normalizedSerial)}>
              <Plus size={17} aria-hidden /> Добавить в базу
            </Button>
          </form>
          )}
        </section>

        <section className="min-w-0" aria-labelledby="equipment-list-title">
          <div className="equipment-search mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 id="equipment-list-title" className="font-semibold">Активный парк</h2>
            <div className="relative min-w-0 flex-1 sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-3 text-muted-foreground" size={16} aria-hidden />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-10 pl-9"
                placeholder="Номер, модель или ФИО"
                aria-label="Поиск по базе оборудования"
              />
            </div>
          </div>
          <div className="max-h-[65vh] overflow-auto rounded-xl border border-border">
            <table className="equipment-table w-full border-collapse text-sm">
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
                    <td className="max-w-36 truncate px-3 py-3 text-muted-foreground" title={device.holder}>{device.holder || "—"}</td>
                    <td className="px-3 py-3 text-right">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-9 text-[hsl(var(--st-debt))]"
                        disabled={device.status !== "free" || operationQueue.pendingSerials.has(device.serial)}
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
            {fleet.loaded && !fleet.error && rows.length === 0 && (
              <p className="px-4 py-10 text-center text-sm text-muted-foreground">Ничего не найдено.</p>
            )}
            {!fleet.loaded && !fleet.error && <p className="px-4 py-10 text-center text-sm text-muted-foreground">Загрузка…</p>}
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
              className="bg-destructive text-white hover:bg-destructive/90"
              onClick={(event) => {
                event.preventDefault();
                void deleteDevice();
              }}
            >
              Удалить
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
