import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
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
  const status = trpc.auth.status.useQuery();
  const setup = trpc.auth.setup.useMutation();
  const login = trpc.auth.login.useMutation();
  const register = trpc.auth.register.useMutation();

  const [entryMode, setEntryMode] = useState<"login" | "register">("login");
  const [employeeId, setEmployeeId] = useState("");
  const [pin, setPin] = useState("");
  const [pinRepeat, setPinRepeat] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [message, setMessage] = useState<string | null>(null);

  const configured = status.data?.configured;
  const registration = configured === false || entryMode === "register";
  const busy = login.isPending || setup.isPending || register.isPending;

  function switchMode(next: "login" | "register") {
    setEntryMode(next);
    setMessage(null);
    setPin("");
    setPinRepeat("");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const terminalId = getTerminalId();
    if (registration) {
      if (pin !== pinRepeat) {
        setMessage("PIN не совпадает. Введите одинаковый код дважды.");
        return;
      }
      try {
        const res = configured === false
          ? await setup.mutateAsync({ employeeId, pin, displayName, terminalId })
          : await register.mutateAsync({ employeeId, pin, displayName, terminalId });
        setAuth(res.token, res.profile, res.serverTime);
        navigate("/", { replace: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        setMessage(
          msg.includes("OPERATOR_EXISTS")
            ? "Этот ID уже зарегистрирован. Перейдите во «Вход» и введите свой PIN."
            : configured === false
              ? "Не удалось создать создателя"
              : "Не удалось завершить регистрацию. Проверьте данные и сеть.",
        );
      }
      return;
    }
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
      setAuth(res.token, res.profile, res.serverTime);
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
        {configured !== false && (
          <div className="login-mode-switch" role="group" aria-label="Вход или первая регистрация">
            <button type="button" aria-pressed={entryMode === "login"} onClick={() => switchMode("login")}>
              Вход
            </button>
            <button type="button" aria-pressed={entryMode === "register"} onClick={() => switchMode("register")}>
              Первый вход
            </button>
          </div>
        )}
        <div className="mb-6">
          <h1 className="text-2xl font-bold tracking-tight">
            {configured === false ? "Первичная настройка" : registration ? "Создайте свой доступ" : "Кто работает за постом?"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {configured === false
              ? "Создайте учётную запись создателя. PIN — от 6 до 12 цифр."
              : registration
                ? "Введите свой ID, фамилию и имя, затем придумайте PIN. Администратор не нужен."
                : "Отсканируйте бейдж или введите ID сотрудника и PIN."}
          </p>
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
          {registration && (
            <div className="space-y-1.5">
              <Label htmlFor="displayName" className="micro-label">Фамилия и имя</Label>
              <Input
                id="displayName"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name"
                placeholder="Например, Петров Иван"
                className="h-12"
                required={configured !== false}
                minLength={2}
                maxLength={100}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="pin" className="micro-label">PIN</Label>
            <Input
              id="pin"
              type="password"
              inputMode="numeric"
              autoComplete={registration ? "new-password" : "current-password"}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
              placeholder="6–12 цифр"
              className="h-12 font-mono text-lg tracking-[0.3em]"
              required
              minLength={6}
              maxLength={12}
            />
          </div>
          {registration && (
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
          )}
          {message && (
            <p className="border border-[hsl(var(--st-debt)/0.4)] bg-[hsl(var(--st-debt)/0.08)] px-3 py-2 text-sm text-[hsl(var(--st-debt))]">
              {message}
            </p>
          )}
          <Button type="submit" disabled={busy} className="h-12 w-full text-base font-semibold">
            {busy ? "Проверка…" : registration ? "Создать и войти" : "Войти"}
            <ArrowRight size={18} aria-hidden />
          </Button>
        </form>
        <p className="mt-6 text-xs text-muted-foreground">
          Сессия действует 12 часов. Пост: <span className="font-mono">{getTerminalId().slice(0, 13)}…</span>
        </p>
      </div>
    </div>
  );
}
