import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { getTerminalId, useSession } from "@/lib/session";
import { fromRussianKeyboardLayout } from "@/lib/terminal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowRight, ScanLine } from "lucide-react";

export default function Login() {
  const navigate = useNavigate();
  const { setAuth } = useSession();
  const login = trpc.auth.login.useMutation();

  const [employeeId, setEmployeeId] = useState("");
  const [pin, setPin] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const terminalId = getTerminalId();
    try {
      const res = await login.mutateAsync({ employeeId, pin, terminalId });
      if (res.status === "locked") {
        setMessage("Слишком много неверных попыток. Подождите 15 минут.");
        return;
      }
      if (res.status === "invalid") {
        setMessage("Неверный ID или PIN.");
        return;
      }
      setAuth(res.token ?? "", res.profile, res.serverTime);
      navigate("/", { replace: true });
    } catch {
      setMessage("Нет связи с сервером. Проверьте сеть.");
    }
  }

  return (
    <div className="login-page depot-login">
      <div className="depot-cover">
        <p className="depot-title">Складской<br /><em>терминал</em></p>
      </div>
      <div className="login-card">
        <div className="login-brand">
          <ScanLine size={26} strokeWidth={1.7} aria-hidden />
          <span><strong>Рабочий пост</strong></span>
        </div>
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight">Кто работает за постом?</h1>
          <p className="mt-1 text-sm text-muted-foreground">Отсканируйте бейдж или введите ID сотрудника и PIN.</p>
        </div>

        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="employeeId" className="micro-label">ID сотрудника</Label>
            <Input
              id="employeeId"
              value={employeeId}
              onChange={(e) => setEmployeeId(fromRussianKeyboardLayout(e.target.value).toUpperCase())}
              autoFocus
              autoComplete="username"
              placeholder="Например, IVANOV"
              className="h-12 font-mono text-lg uppercase"
              required
              minLength={2}
              maxLength={45}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pin" className="micro-label">PIN</Label>
            <Input
              id="pin"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
              placeholder="6–12 цифр"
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
          <Button type="submit" disabled={login.isPending} className="h-12 w-full text-base font-semibold">
            {login.isPending ? "Проверка…" : "Войти"}
            <ArrowRight size={18} aria-hidden />
          </Button>
        </form>
        <Link to="/register" className="mt-4 inline-block text-sm underline">Регистрация</Link>
        <p className="mt-2 text-sm text-muted-foreground">Забыли PIN? Администратор выдаст временный код.</p>
        <p className="mt-6 text-xs text-muted-foreground">
          Сессия действует 12 часов. Пост: <span className="font-mono">{getTerminalId().slice(0, 13)}…</span>
        </p>
      </div>
    </div>
  );
}
