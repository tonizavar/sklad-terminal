import type { ReactNode } from "react";
import { Clock3, Monitor } from "lucide-react";
import { getTerminalId } from "@/lib/session";

export function Brand() {
  return (
    <span className="brand">
      <svg viewBox="0 0 40 40" fill="none" aria-hidden="true">
        <path d="M13 4H7a3 3 0 0 0-3 3v6m23-9h6a3 3 0 0 1 3 3v6M4 27v6a3 3 0 0 0 3 3h6m14 0h6a3 3 0 0 0 3-3v-6"
          stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <path d="M10 12h4v16h-4zm7 0h2v16h-2zm5 0h5v16h-5zm8 0h1v16h-1z" fill="currentColor" />
      </svg>
      Склад
    </span>
  );
}

export function AccessLayout({ children }: { children: ReactNode }) {
  return (
    <main className="access-layout">
      <div className="access-photo">
        <Brand />
        <div className="access-title">Складской<br /><em>терминал</em></div>
        <div className="access-caption">
          <span aria-hidden="true" />
          Учёт и выдача сканеров
        </div>
      </div>
      <section className="access-side">
        <div className="access-content">{children}</div>
        <div className="access-meta">
          <span><Monitor size={15} aria-hidden />{getTerminalId().slice(0, 13)}</span>
          <span><Clock3 size={15} aria-hidden />Сеанс на 12 часов</span>
        </div>
      </section>
    </main>
  );
}
