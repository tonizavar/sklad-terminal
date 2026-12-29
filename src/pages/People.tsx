import { liveList } from "@/lib/liveQueries";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { formatDateTime } from "@/lib/terminal";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export default function People() {
  const utils = trpc.useUtils();
  const list = trpc.operators.list.useQuery(undefined, liveList);
  const requests = trpc.registration.pending.useQuery(undefined, liveList);
  const review = trpc.registration.review.useMutation();
  const terminals = trpc.operators.terminals.useQuery(undefined, liveList);
  const create = trpc.operators.create.useMutation();
  const resetPin = trpc.operators.resetPin.useMutation();
  const setActive = trpc.operators.setActive.useMutation();
  const rename = trpc.operators.renameTerminal.useMutation();

  const [employeeId, setEmployeeId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [pin, setPin] = useState("");
  const [pinTarget, setPinTarget] = useState<string | null>(null);
  const [resetCode, setResetCode] = useState<{ employeeId: string; code: string } | null>(null);
  const [approveTarget, setApproveTarget] = useState<{ employeeId: string; displayName: string } | null>(null);
  const [renameTarget, setRenameTarget] = useState<{ terminalId: string; label: string } | null>(null);

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await create.mutateAsync({ employeeId, displayName, pin });
      toast.success(`Сотрудник ${employeeId} создан`);
      setEmployeeId("");
      setDisplayName("");
      setPin("");
      void utils.operators.list.invalidate();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      toast.error(msg.includes("OPERATOR_EXISTS") ? "Такой ID уже занят" : "Не удалось создать сотрудника", {
        description: msg.includes("OPERATOR_EXISTS") ? undefined : msg,
      });
    }
  }

  async function submitReset(e: FormEvent) {
    e.preventDefault();
    if (!pinTarget) return;
    try {
      const result = await resetPin.mutateAsync({ employeeId: pinTarget });
      setResetCode({ employeeId: pinTarget, code: result.temporaryPin });
      setPinTarget(null);
      resetPin.reset();
    } catch (err) {
      toast.error("Не удалось сбросить PIN", { description: err instanceof Error ? err.message : undefined });
    }
  }

  async function reviewRequest(id: string, approve: boolean) {
    try {
      await review.mutateAsync({ employeeId: id, approve });
      setApproveTarget(null);
      await Promise.all([utils.registration.pending.invalidate(), utils.operators.list.invalidate()]);
      toast.success(approve ? "Доступ сотруднику открыт" : "Заявка отклонена");
    } catch (err) {
      setApproveTarget(null);
      toast.error(err instanceof Error ? err.message : "Не удалось обработать заявку");
      void utils.registration.pending.invalidate();
    }
  }

  async function toggleOperator(id: string, nextActive: boolean) {
    try {
      await setActive.mutateAsync({ employeeId: id, active: nextActive });
      toast.success(nextActive ? `Сотрудник ${id} включён` : `Сотрудник ${id} отключён`);
      void utils.operators.list.invalidate();
    } catch (err) {
      toast.error("Не удалось обновить статус сотрудника", {
        description: err instanceof Error ? err.message : "Проверьте подключение к сети",
      });
    }
  }

  async function submitRename(e: FormEvent) {
    e.preventDefault();
    if (!renameTarget) return;
    try {
      await rename.mutateAsync({ terminalId: renameTarget.terminalId, label: renameTarget.label.trim() });
      toast.success("Название поста сохранено");
      setRenameTarget(null);
      void utils.operators.terminals.invalidate();
    } catch (err) {
      toast.error("Не удалось переименовать пост", {
        description: err instanceof Error ? err.message : "Проверьте подключение к сети",
      });
    }
  }

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2" data-update-busy={!!(pinTarget || resetCode || approveTarget || renameTarget)}>
      <section className="min-w-0 space-y-4">
        <div className="border border-border bg-card p-4">
          <h2 className="micro-label mb-2">Заявки на регистрацию</h2>
          <p className="text-sm text-muted-foreground">Сверяйте ID и личность перед допуском. Заявка доступна 48 часов.</p>
          {requests.isError ? <p role="alert" className="mt-2 text-sm">Не удалось загрузить заявки.</p>
            : requests.data?.length === 0 ? <p className="mt-2 text-sm">Новых заявок нет.</p> : null}
          {requests.data?.map((row) => <div key={row.employeeId} className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
            <div className="min-w-0 break-words"><span className="font-medium">{row.displayName}</span> <code>{row.employeeId}</code></div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={review.isPending} onClick={() => setApproveTarget({ employeeId: row.employeeId, displayName: row.displayName })}>Подтвердить</Button>
              <Button type="button" variant="outline" disabled={review.isPending} onClick={() => void reviewRequest(row.employeeId, false)}>Отклонить</Button>
            </div>
          </div>)}
        </div>
        <div className="border border-border bg-card p-4">
          <h2 className="micro-label mb-3">Новый сотрудник</h2>
          <form onSubmit={submitCreate} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="newId" className="micro-label">ID</Label>
                <Input
                  id="newId"
                  value={employeeId}
                  onChange={(e) => setEmployeeId(e.target.value.toUpperCase())}
                  className="h-11 font-mono uppercase"
                  placeholder="PETROV"
                  required
                  minLength={2}
                  maxLength={45}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="newName" className="micro-label">Имя</Label>
                <Input
                  id="newName"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="h-11"
                  placeholder="Петров Иван"
                  maxLength={100}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="newPin" className="micro-label">PIN (6–12 цифр)</Label>
              <Input
                id="newPin"
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
                className="h-11 font-mono tracking-[0.3em]"
                inputMode="numeric"
                required
                minLength={6}
                maxLength={12}
              />
            </div>
            <Button type="submit" disabled={create.isPending} className="h-11">Создать</Button>
          </form>
        </div>

        <div className="overflow-x-auto border border-border">
          <h2 className="micro-label border-b border-border bg-card px-4 py-3">Сотрудники</h2>
          <table className="w-full border-collapse text-sm">
            <tbody>
              {list.data?.map((o) => (
                <tr key={o.employeeId} className="border-b border-border/50">
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{o.displayName || "—"}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">{o.employeeId}</div>
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{o.role === "owner" ? "создатель" : "оператор"}</td>
                  <td className="px-4 py-2.5">
                    {o.active ? (
                      <span className="text-[hsl(var(--st-free))]">активен</span>
                    ) : (
                      <span className="text-[hsl(var(--st-debt))]">отключён</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="flex justify-end gap-1">
                      {o.role !== "owner" && <Button variant="ghost" size="sm" onClick={() => { setResetCode(null); setPinTarget(o.employeeId); }} className="h-9">
                        Сбросить PIN
                      </Button>}
                      {o.role !== "owner" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-9"
                          disabled={setActive.isPending}
                          onClick={() => void toggleOperator(o.employeeId, !o.active)}
                        >
                          {o.active ? "Отключить" : "Включить"}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {pinTarget && (
          <form onSubmit={submitReset} className="border border-[hsl(var(--st-issued)/0.5)] bg-card p-4">
            <h3 className="micro-label mb-2">Сброс PIN для {pinTarget}</h3>
            <p className="mb-3 text-sm text-muted-foreground">
              Старый PIN и действующие сеансы будут отозваны. Терминал покажет временный код для сотрудника.
            </p>
            <div className="flex gap-2">
              <Button type="submit" disabled={resetPin.isPending} className="h-11">Сбросить</Button>
              <Button type="button" variant="ghost" onClick={() => setPinTarget(null)} className="h-11">Отмена</Button>
            </div>
          </form>
        )}
        {resetCode && <div className="border border-border bg-card p-4">
          <h3 className="micro-label mb-2">Временный код для {resetCode.employeeId}</h3>
          <code className="block text-xl tracking-widest">{resetCode.code}</code>
          <p className="my-2 text-sm text-muted-foreground">Передайте лично. Сотрудник войдёт с этим кодом и задаст новый PIN.</p>
          <Button type="button" variant="outline" onClick={() => setResetCode(null)}>Скрыть код</Button>
        </div>}
      </section>

      <section className="min-w-0 self-start overflow-x-auto border border-border">
        <h2 className="micro-label border-b border-border bg-card px-4 py-3">Рабочие посты</h2>
        <table className="w-full border-collapse text-sm">
          <tbody>
            {terminals.data?.map((t) => (
              <tr key={t.terminalId} className="border-b border-border/50">
                <td className="px-4 py-2.5">
                  <div className="font-mono text-xs">{t.label || t.terminalId}</div>
                  <div className="font-mono text-[11px] text-muted-foreground">
                    {t.label ? `${t.terminalId.slice(0, 18)}… · ` : ""}
                    {t.lastEmployeeId ?? ""}
                  </div>
                </td>
                <td className="px-4 py-2.5 text-right font-mono text-xs text-muted-foreground">
                  {formatDateTime(t.lastSeenAt)}
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9"
                    onClick={() => setRenameTarget({ terminalId: t.terminalId, label: t.label ?? "" })}
                  >
                    Переименовать
                  </Button>
                </td>
              </tr>
            ))}
            {terminals.data?.length === 0 && (
              <tr>
                <td className="px-4 py-10 text-center text-sm text-muted-foreground">Посты появятся после первых входов.</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <AlertDialog open={!!approveTarget} onOpenChange={(open) => { if (!open && !review.isPending) setApproveTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Подтвердить заявку?</AlertDialogTitle>
            <AlertDialogDescription>
              Вы сверили ID <span className="font-mono text-foreground">{approveTarget?.employeeId}</span> и личность сотрудника{" "}
              <strong className="text-foreground">{approveTarget?.displayName}</strong>?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={review.isPending}>Отмена</AlertDialogCancel>
            <AlertDialogAction
              disabled={review.isPending}
              onClick={(event) => {
                event.preventDefault();
                if (approveTarget) void reviewRequest(approveTarget.employeeId, true);
              }}
            >
              {review.isPending ? "Сохранение…" : "Подтвердить"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog open={!!renameTarget} onOpenChange={(open) => { if (!open && !rename.isPending) setRenameTarget(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Переименовать пост</DialogTitle>
            <DialogDescription>
              Укажите понятное название для терминала <span className="font-mono">{renameTarget?.terminalId.slice(0, 18)}</span>.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={submitRename} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="terminalLabel" className="micro-label">Название поста</Label>
              <Input
                id="terminalLabel"
                value={renameTarget?.label ?? ""}
                onChange={(e) => setRenameTarget((prev) => prev ? { ...prev, label: e.target.value } : null)}
                placeholder="Например, Пост выдачи №1"
                maxLength={100}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={rename.isPending} onClick={() => setRenameTarget(null)}>
                Отмена
              </Button>
              <Button type="submit" disabled={rename.isPending}>
                {rename.isPending ? "Сохранение…" : "Сохранить"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
