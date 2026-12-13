import { useId, useMemo, useState, type Ref } from "react";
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
  const [highlighted, setHighlighted] = useState<string | null>(null);
  const listId = useId();

  const q = value.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!q) return [];
    return options.filter((o) => o.toLowerCase().includes(q) && o.toLowerCase() !== q).slice(0, 6);
  }, [q, options]);
  const expanded = open && filtered.length > 0;
  const hi = expanded && highlighted ? filtered.indexOf(highlighted) : -1;
  function close() {
    setOpen(false);
    setHighlighted(null);
  }
  function choose(name: string) {
    onChange(name);
    close();
  }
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
            setHighlighted(null);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={close}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Escape" && expanded) {
              e.preventDefault();
              close();
            } else if (filtered.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setOpen(true);
              const index = e.key === "ArrowDown" ? Math.min(hi + 1, filtered.length - 1)
                : hi < 0 ? filtered.length - 1 : hi - 1;
              setHighlighted(filtered[index] ?? null);
            } else if (e.key === "Enter" && hi >= 0) {
              e.preventDefault();
              choose(filtered[hi]);
            } else if (e.key === "Enter" && onEnter) {
              e.preventDefault();
              onEnter();
            }
          }}
          className="h-12 text-base"
          placeholder={placeholder ?? "Кто забирает сканер"}
          maxLength={200}
          autoComplete="off"
          role="combobox"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={hi >= 0 ? `${listId}-${hi}` : undefined}
          aria-label="Получатель"
        />
        <ul id={listId} role="listbox" aria-label="Подсказки получателей" hidden={!expanded}
            className="absolute z-20 mt-1 w-full border border-border bg-popover shadow-md">
          {expanded && filtered.map((name, i) => (
            <li key={name} id={`${listId}-${i}`} role="option" aria-selected={i === hi}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => choose(name)}
                className={cn("cursor-pointer px-3 py-2 text-sm hover:bg-accent", i === hi && "bg-accent")}>
              {name}
            </li>
          ))}
        </ul>
      </div>
      {chipList.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Недавние получатели">
          {chipList.map((o) => (
            <button
              key={o}
              type="button"
              onClick={() => choose(o)}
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
