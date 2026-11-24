import { useMemo, useState, type Ref } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Поле получателя с подсказками: недавние получатели чипами в один тап,
 * выпадающий список по подстроке (стрелки + Enter), свободный ввод сохраняется.
 */
export function HolderInput({
  id,
  value,
  onChange,
  options,
  inputRef,
  placeholder,
  chips = 5,
  onEnter,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  options: string[];
  inputRef?: Ref<HTMLInputElement>;
  placeholder?: string;
  chips?: number;
  /** Enter без выбранной подсказки — пробросить наружу (сабмит формы). */
  onEnter?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);

  const q = value.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q) return [];
    return options.filter((o) => o.toLowerCase().includes(q) && o.toLowerCase() !== q).slice(0, 6);
  }, [q, options]);
  const chipList = useMemo(() => options.slice(0, chips), [options, chips]);

  return (
    <div className="space-y-2">
      <div className="relative">
        <Input
          id={id}
          ref={inputRef}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setHi(-1);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setHi((h) => Math.min(h + 1, filtered.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setHi((h) => Math.max(h - 1, -1));
            } else if (e.key === "Enter" && hi >= 0 && filtered[hi]) {
              e.preventDefault();
              onChange(filtered[hi]);
              setHi(-1);
              setOpen(false);
            } else if (e.key === "Enter" && onEnter) {
              onEnter();
            }
          }}
          className="h-12 text-base"
          placeholder={placeholder ?? "Кто забирает сканер"}
          maxLength={200}
          autoComplete="off"
          role="combobox"
          aria-expanded={open && filtered.length > 0}
          aria-label="Получатель"
        />
        {open && filtered.length > 0 && (
          <ul className="absolute z-20 mt-1 w-full border border-border bg-popover shadow-md" role="listbox">
            {filtered.map((o, i) => (
              <li key={o} role="option" aria-selected={i === hi}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onChange(o);
                    setHi(-1);
                    setOpen(false);
                  }}
                  className={cn("w-full px-3 py-2 text-left text-sm hover:bg-accent", i === hi && "bg-accent")}
                >
                  {o}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {chipList.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Недавние получатели">
          {chipList.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => onChange(o)}
              className={cn(
                "border px-2 py-1 text-xs transition-colors",
                o === value.trim()
                  ? "border-primary text-primary"
                  : "border-border text-muted-foreground hover:text-foreground",
              )}
            >
              {o}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
