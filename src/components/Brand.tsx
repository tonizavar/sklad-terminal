import type { ReactNode } from "react";
import { Clock3, Monitor } from "lucide-react";
import { getTerminalId } from "@/lib/session";
import { useAppearance } from "@/lib/season";
import { AppearanceControls, Ornaments, SantaHat, WinterGreeting, WinterLights, WinterScene } from "@/components/FestiveLayer";

export function Brand() {
  const { festive } = useAppearance();
  return (
    <span className="brand">
      <span className="brand-mark">
        <svg viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <path d="M13 4H7a3 3 0 0 0-3 3v6m23-9h6a3 3 0 0 1 3 3v6M4 27v6a3 3 0 0 0 3 3h6m14 0h6a3 3 0 0 0 3-3v-6"
            stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
          <path d="M10 12h4v16h-4zm7 0h2v16h-2zm5 0h5v16h-5zm8 0h1v16h-1z" fill="currentColor" />
        </svg>
        {festive && <SantaHat />}
      </span>
      Склад
    </span>
  );
}

export function AccessLayout({ children }: { children: ReactNode }) {
  const { festive } = useAppearance();
  return (
    <main className="access-layout">
      <div className="access-photo">
        {festive && <><WinterScene /><WinterLights /><Ornaments /></>}
        <Brand />
        {festive ? <WinterGreeting /> : <div className="access-title">Складской<br /><em>терминал</em></div>}
        <div className="access-caption">Учёт и выдача сканеров</div>
      </div>
      <section className="access-side">
        <div className="access-appearance"><AppearanceControls /></div>
        <div className="access-content">{children}</div>
        <div className="access-meta">
          <span><Monitor size={15} aria-hidden />Пост · {getTerminalId().slice(0, 13)}</span>
          <span><Clock3 size={15} aria-hidden />До 12 часов</span>
        </div>
      </section>
    </main>
  );
}
