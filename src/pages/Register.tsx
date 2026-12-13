import { useState, type FormEvent } from "react";
import { AccessLayout } from "@/components/Brand";
import { Link } from "react-router";
import { trpc } from "@/providers/trpc";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { fromRussianKeyboardLayout } from "@/lib/terminal";

export default function Register() {
  const request = trpc.registration.submit.useMutation({ networkMode: "always" });
  const [employeeId, setEmployeeId] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [pin, setPin] = useState("");
  const [repeat, setRepeat] = useState("");
  const [sent, setSent] = useState(false);
  const [message, setMessage] = useState("");
  const digits = (value: string) => value.replace(/\D/g, "").slice(0, 12);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!navigator.onLine) { setMessage("Для отправки заявки нужен интернет."); return; }
    if (pin !== repeat) { setMessage("PIN не совпадает. Проверьте оба поля."); return; }
    setMessage("");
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
  return <AccessLayout>
      <h1>Регистрация</h1>
      {sent ? <p role="status" className="mb-4 text-sm">
        Если ID ещё не зарегистрирован, заявка ждёт подтверждения администратора.
        После подтверждения войдите с PIN, который придумали. Если аккаунт уже есть, войдите как обычно.
      </p> : <>
        <p className="access-lead">Укажите рабочий ID. Заявку подтвердит администратор.</p>
        <form onSubmit={submit} className="access-form register-form">
          <div>
            <Label htmlFor="registerId">ID сотрудника</Label>
            <Input id="registerId" autoComplete="username" required minLength={2} maxLength={45}
              pattern="[A-Z0-9_.\x2D]{2,45}" value={employeeId} onChange={(e) => setEmployeeId(fromRussianKeyboardLayout(e.target.value).toUpperCase())} />
          </div>
          <div>
            <Label htmlFor="registerName">Имя и фамилия</Label>
            <Input id="registerName" autoComplete="name" required minLength={2} maxLength={100}
              value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="registerPin">Придумайте PIN (6–12 цифр)</Label>
            <Input id="registerPin" type="password" autoComplete="new-password" inputMode="numeric"
              required minLength={6} maxLength={12} value={pin} onChange={(e) => setPin(digits(e.target.value))} />
          </div>
          <div>
            <Label htmlFor="registerRepeat">Повторите PIN</Label>
            <Input id="registerRepeat" type="password" autoComplete="new-password" inputMode="numeric"
              required minLength={6} maxLength={12} value={repeat} onChange={(e) => setRepeat(digits(e.target.value))} />
          </div>
          {message && <p role="alert" className="access-error">{message}</p>}
          <Button type="submit" className="w-full" disabled={request.isPending}>Отправить заявку</Button>
        </form>
      </>}
      <p className="access-link"><Link to="/login">Назад ко входу</Link></p>
  </AccessLayout>;
}
