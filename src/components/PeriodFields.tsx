import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { shiftPeriod } from "@/lib/terminal";
import { useSession } from "@/lib/session";

type Range = { from: string; to: string };

export function PeriodFields({ range, onChange }: { range: Range; onChange: (range: Range, live?: boolean) => void }) {
  const { serverNow } = useSession();
  return (
    <>
      <div className="period-presets" role="group" aria-label="Быстрый выбор смены">
        <button type="button" onClick={() => onChange(shiftPeriod(serverNow(), false), true)}>Текущая смена</button>
        <button type="button" onClick={() => onChange(shiftPeriod(serverNow(), true))}>Прошлая смена</button>
      </div>
      {(["from", "to"] as const).map((field) => (
        <div key={field} className="space-y-1.5">
          <Label htmlFor={field} className="micro-label">{field === "from" ? "С" : "До"} · МСК</Label>
          <Input id={field} type="datetime-local" value={range[field]} className="h-11 font-mono"
            onChange={(e) => onChange({ ...range, [field]: e.target.value })} />
        </div>
      ))}
    </>
  );
}
