import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { toast } from "sonner";
import { ScanLine } from "lucide-react";
import { trpc } from "@/providers/trpc";
import { useSession } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Принудительная смена PIN после сброса владельцем. */
export default function ChangePin() {
  const navigate = useNavigate();
  const { profile, setAuth } = useSession();
  const changePin = trpc.auth.changePin.useMutation();

  const [newPin, setNewPin] = useState("");
  const [pinRepeat, setPinRepeat] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    if (newPin !== pinRepeat) {
      setMessage("PIN не совпадает. Введите одинаковый код дважды.");
      return;
    }
    try {
      await changePin.mutateAsync({ newPin });
      if (profile) {
        setAuth(localStorage.getItem("sklad.session") ?? "", { ...profile, mustChangePin: false });
      }
      toast.success("PIN обновлён");
      navigate("/", { replace: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      setMessage(msg || "Не удалось сменить PIN. Проверьте сеть.");
    }
  }

  return (
    <div className="login-page flex min-h-dvh items-center justify-center bg-background p-4">
      <div className="login-card w-full max-w-sm">
        <div className="login-brand">
          <ScanLine size={26} strokeWidth={1.7} aria-hidden />
          <span><strong>Склад</strong><small>Терминал сканеров</small></span>
        </div>
        <div className="mb-6">
          <div className="micro-label mb-2">Безопасность</div>
          <h1 className="text-2xl font-bold tracking-tight">Придумайте новый PIN</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Вы вошли с временным кодом. Задайте свой PIN — от 6 до 12 цифр.
          </p>
        </div>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="newPin" className="micro-label">Новый PIN</Label>
            <Input
              id="newPin"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
              placeholder="6–12 цифр"
              className="h-12 font-mono text-lg tracking-[0.3em]"
              required
              minLength={6}
              maxLength={12}
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pinRepeat" className="micro-label">Повторите PIN</Label>
            <Input
              id="pinRepeat"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={pinRepeat}
              onChange={(e) => setPinRepeat(e.target.value.replace(/\D/g, "").slice(0, 12))}
              className="h-12 font-mono text-lg tracking-[0.3em]"
              required
              minLength={6}
              maxLength={12}
            />
          </div>
          {message && (
            <p className="border border-[hsl(var(--st-debt)/0.4)] bg-[hsl(var(--st-debt)/0.08)] px-3 py-2 text-sm text-[hsl(var(--st-debt))]">
              {message}
            </p>
          )}
          <Button type="submit" disabled={changePin.isPending} className="h-12 w-full text-base font-semibold">
            {changePin.isPending ? "Сохранение…" : "Сохранить и войти"}
          </Button>
        </form>
      </div>
    </div>
  );
}
