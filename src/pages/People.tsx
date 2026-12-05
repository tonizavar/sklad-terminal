import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/providers/trpc";
import { formatDateTime } from "@/lib/terminal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function People() {
  const utils = trpc.useUtils();
  const list = trpc.operators.list.useQuery();
  const terminals = trpc.operators.terminals.useQuery();
  const create = trpc.operators.create.useMutation();
  const resetPin = trpc.operators.resetPin.useMutation();
  const setActive = trpc.operators.setActive.useMutation();
  const rename = trpc.operators.renameTerminal.useMutation();

  const [employeeId, setEmployeeId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [pin, setPin] = useState("");
  const [pinTarget, setPinTarget] = useState<string | null>(null);
  const [temporaryPin, setTemporaryPin] = useState("");

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    try {
      await create.mutateAsync({ employeeId, displayName, pin });
      toast.success(`Сотрудник ${employeeId} создан`);
      setEmployeeId("");
      setDisplayName("");
      setPin("");
      utils.operators.list.invalidate();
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
      await resetPin.mutateAsync({ employeeId: pinTarget, temporaryPin });
      setTemporaryPin("");
      toast.success(`PIN для ${pinTarget} сброшен. Сотрудник задаст новый при входе.`);
      setPinTarget(null);
    } catch (err) {
      toast.error("Не удалось сбросить PIN", { description: err instanceof Error ? err.message : undefined });
    }
  }

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <section className="min-w-0 space-y-4">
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
                      <Button variant="ghost" size="sm" onClick={() => { setTemporaryPin(""); setPinTarget(o.employeeId); }} className="h-9">
                        Сбросить PIN
                      </Button>
                      {o.role !== "owner" && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-9"
                          onClick={async () => {
                            await setActive.mutateAsync({ employeeId: o.employeeId, active: !o.active });
                            utils.operators.list.invalidate();
                          }}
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
              Задайте временный PIN и передайте его сотруднику лично. Старый PIN и сессии больше не действуют.
            </p>
            <Label htmlFor="temporaryPin">Временный PIN (6–12 цифр)</Label>
            <Input id="temporaryPin" type="password" inputMode="numeric" autoComplete="new-password"
              value={temporaryPin} onChange={(e) => setTemporaryPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
              required minLength={6} maxLength={12} className="mb-3" />
            <div className="flex gap-2">
              <Button type="submit" disabled={resetPin.isPending} className="h-11">Сбросить</Button>
              <Button type="button" variant="ghost" onClick={() => { setTemporaryPin(""); setPinTarget(null); }} className="h-11">Отмена</Button>
            </div>
          </form>
        )}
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
                    onClick={async () => {
                      const label = window.prompt("Название поста", t.label);
                      if (label === null) return;
                      await rename.mutateAsync({ terminalId: t.terminalId, label });
                      utils.operators.terminals.invalidate();
                    }}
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
    </div>
  );
}
