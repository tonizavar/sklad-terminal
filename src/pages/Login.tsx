import { useRef, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { trpc } from "@/providers/trpc";
import { getTerminalId, useSession } from "@/lib/session";
import { fromRussianKeyboardLayout } from "@/lib/terminal";
import { AccessLayout } from "@/components/Brand";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowRight, IdCard, Eye, EyeOff, KeyRound, ScanBarcode } from "lucide-react";

export default function Login() {
  const navigate = useNavigate();
  const { setAuth } = useSession();
  const login = trpc.auth.login.useMutation({ networkMode: "always" });
  const [employeeId, setEmployeeId] = useState("");
  const pinRef = useRef<HTMLInputElement>(null);
  const [pin, setPin] = useState("");
  const [visible, setVisible] = useState(false);
  const [help, setHelp] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (login.isPending) return;
    if (!navigator.onLine) {
      setMessage("Для входа нужен интернет. Проверьте подключение.");
      return;
    }
    setMessage(null);
    setVisible(false);
    try {
      const res = await login.mutateAsync({ employeeId, pin, terminalId: getTerminalId() });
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
    } finally {
      login.reset();
    }
  }

  return (
    <AccessLayout>
      <div className="access-kicker"><IdCard size={18} aria-hidden /> Доступ сотрудника</div>
      <h1>Вход на пост</h1>
      <p className="access-lead">Отсканируйте бейдж или введите ID вручную. Смена оператора заканчивается в 08:00 или 20:00 МСК.</p>
      <form onSubmit={submit} className="access-form">
        <div>
          <Label htmlFor="employeeId">ID сотрудника</Label>
          <div className="access-input">
            <ScanBarcode size={21} aria-hidden />
            <Input id="employeeId" value={employeeId} autoFocus autoComplete="username"
              onChange={(e) => setEmployeeId(fromRussianKeyboardLayout(e.target.value).toUpperCase())}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.nativeEvent.isComposing || !e.currentTarget.validity.valid) return;
                e.preventDefault();
                pinRef.current?.focus();
                pinRef.current?.select();
              }}
              placeholder="Например, IVANOV" required minLength={2} maxLength={45}
              pattern={String.raw`[A-Z0-9_.\x2D]{2,45}`} title="Латинские буквы, цифры, точка, дефис или подчёркивание"
              enterKeyHint="next" spellCheck={false} />
          </div>
        </div>
        <div>
          <div className="access-label">
            <Label htmlFor="pin">PIN</Label>
            <button type="button" className="access-help" aria-expanded={help} aria-controls="pin-help"
              onClick={() => setHelp(!help)}>Забыли PIN?</button>
          </div>
          <div className="access-input">
            <KeyRound size={19} aria-hidden />
            <Input id="pin" ref={pinRef} type={visible ? "text" : "password"} inputMode="numeric"
              autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 12))}
              placeholder="6–12 цифр" required minLength={6} maxLength={12} enterKeyHint="go" />
            <button aria-label={visible ? "Скрыть PIN" : "Показать PIN"} type="button" className="pin-eye"
              onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={19} /> : <Eye size={19} />}
            </button>
          </div>
          <p id="pin-help" className="access-guidance" hidden={!help}>Обратитесь к администратору за временным кодом. После входа задайте новый PIN.</p>
        </div>
        {message && <p className="access-error" role="alert">{message}</p>}
        <Button type="submit" disabled={login.isPending}>
          {login.isPending ? "Проверка…" : "Войти"} <ArrowRight size={20} aria-hidden />
        </Button>
      </form>
      <p className="access-link">Впервые на посту? <Link to="/register">Регистрация</Link></p>
    </AccessLayout>
  );
}
