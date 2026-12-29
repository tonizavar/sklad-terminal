import { useState, type FormEvent } from "react";
import { AccessLayout } from "@/components/Brand";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { fromRussianKeyboardLayout } from "@/lib/terminal";
import { ArrowRight, Eye, EyeOff, KeyRound, ScanBarcode, User, UserPlus } from "lucide-react";

export default function Register() {
  const request = trpc.registration.submit.useMutation({ networkMode: "always" });
  const [employeeId, setEmployeeId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [pin, setPin] = useState("");
  const [repeat, setRepeat] = useState("");
  const [showPin, setShowPin] = useState(false);
  const [showRepeat, setShowRepeat] = useState(false);
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState("");
  const digits = (value: string) => value.replace(/\D/g, "").slice(0, 12);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!navigator.onLine) { setMessage("Для отправки заявки нужен интернет."); return; }
    if (pin !== repeat) { setMessage("PIN не совпадает. Проверьте оба поля."); return; }
    setMessage("");
    setShowPin(false);
    setShowRepeat(false);
    try {
      await request.mutateAsync({ employeeId, displayName, pin });
      setPin("");
      setRepeat("");
      setSent(true);
    } catch (error) {
      setMessage(error instanceof Error && error.message === "Слишком много заявок. Попробуйте позже."
        ? error.message : "Не удалось отправить заявку. Проверьте ID и подключение.");
    } finally { request.reset(); }
  }
  return (
    <AccessLayout>
      <div className="access-kicker"><UserPlus size={18} aria-hidden /> Новый сотрудник</div>
      <h1>Регистрация</h1>
      {sent ? (
        <p role="status" className="access-lead">
          Если ID ещё не зарегистрирован, заявка ждёт подтверждения администратора.
          После подтверждения войдите с PIN, который придумали. Если аккаунт уже есть, войдите как обычно.
        </p>
      ) : (
        <>
          <p className="access-lead">Укажите рабочий ID. Заявку подтвердит администратор.</p>
          <form onSubmit={submit} className="access-form register-form">
            <div>
              <Label htmlFor="registerId">ID сотрудника</Label>
              <div className="access-input">
                <ScanBarcode size={21} aria-hidden />
                <Input
                  id="registerId"
                  autoComplete="username"
                  required
                  minLength={2}
                  maxLength={45}
                  pattern="[A-Z0-9_.\x2D]{2,45}"
                  placeholder="Например, IVANOV"
                  spellCheck={false}
                  value={employeeId}
                  onChange={(e) => setEmployeeId(fromRussianKeyboardLayout(e.target.value).toUpperCase())}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="registerName">Имя и фамилия</Label>
              <div className="access-input">
                <User size={19} aria-hidden />
                <Input
                  id="registerName"
                  autoComplete="name"
                  required
                  minLength={2}
                  maxLength={100}
                  placeholder="Иван Петров"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
            </div>
            <div>
              <Label htmlFor="registerPin">Придумайте PIN (6–12 цифр)</Label>
              <div className="access-input">
                <KeyRound size={19} aria-hidden />
                <Input
                  id="registerPin"
                  type={showPin ? "text" : "password"}
                  autoComplete="new-password"
                  inputMode="numeric"
                  placeholder="6–12 цифр"
                  required
                  minLength={6}
                  maxLength={12}
                  value={pin}
                  onChange={(e) => setPin(digits(e.target.value))}
                />
                <button
                  type="button"
                  className="pin-eye"
                  aria-label={showPin ? "Скрыть PIN" : "Показать PIN"}
                  onClick={() => setShowPin((v) => !v)}
                >
                  {showPin ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
            </div>
            <div>
              <Label htmlFor="registerRepeat">Повторите PIN</Label>
              <div className="access-input">
                <KeyRound size={19} aria-hidden />
                <Input
                  id="registerRepeat"
                  type={showRepeat ? "text" : "password"}
                  autoComplete="new-password"
                  inputMode="numeric"
                  placeholder="6–12 цифр"
                  required
                  minLength={6}
                  maxLength={12}
                  value={repeat}
                  onChange={(e) => setRepeat(digits(e.target.value))}
                />
                <button
                  type="button"
                  className="pin-eye"
                  aria-label={showRepeat ? "Скрыть повтор PIN" : "Показать повтор PIN"}
                  onClick={() => setShowRepeat((v) => !v)}
                >
                  {showRepeat ? <EyeOff size={19} /> : <Eye size={19} />}
                </button>
              </div>
            </div>
            {message && <p role="alert" className="access-error">{message}</p>}
            <Button type="submit" className="w-full" disabled={request.isPending}>
              {request.isPending ? "Отправка…" : "Отправить заявку"} <ArrowRight size={20} aria-hidden />
            </Button>
          </form>
        </>
      )}
      <p className="access-link"><Link to="/login">Назад ко входу</Link></p>
    </AccessLayout>
  );
}
