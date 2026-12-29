import type { CSSProperties } from "react";

export const FESTIVE_KEY = "sklad.festive";

/** Новогоднее оформление включается автоматически с 20 декабря по 15 января. */
export function isFestiveSeason(date: Date = new Date()): boolean {
  const month = date.getMonth(); // 0 = Jan, 11 = Dec
  const day = date.getDate();
  return (month === 11 && day >= 20) || (month === 0 && day <= 15);
}

export function readInitialFestive(): boolean {
  const saved = localStorage.getItem(FESTIVE_KEY);
  if (saved === "on") return true;
  if (saved === "off") return false;
  return isFestiveSeason();
}

const FLAKES = Array.from({ length: 20 }, (_, i) => {
  const left = ((i * 37 + 11) % 97) + 1.5;
  const size = 2 + (i % 4);
  const duration = 11 + (i % 6) * 2;
  const delay = -((i * 1.7) % duration);
  const drift = (i % 2 === 0 ? 1 : -1) * (10 + (i % 3) * 8);
  const opacity = 0.22 + (i % 4) * 0.08;
  return { left, size, duration, delay, drift, opacity };
});

const BULBS = Array.from({ length: 16 }, (_, i) => {
  const tones = ["gold", "frost", "lime", "crimson"] as const;
  return { tone: tones[i % tones.length], delay: (i % 4) * 1.1, duration: 4.2 + (i % 3) * 0.9 };
});

/** Лёгкий фоновый снег на чистом CSS — не мешает кликам и чтению. */
export function FestiveSnow() {
  return (
    <div className="festive-snow" aria-hidden="true">
      {FLAKES.map((flake, index) => (
        <span
          key={index}
          style={{
            left: `${flake.left}%`,
            width: `${flake.size}px`,
            height: `${flake.size}px`,
            opacity: flake.opacity,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
            "--drift": `${flake.drift}px`,
          } as CSSProperties}
        />
      ))}
    </div>
  );
}

/** Тонкая декоративная гирлянда вдоль нижней кромки шапки. */
export function FestiveGarland() {
  return (
    <div className="festive-garland" aria-hidden="true">
      {BULBS.map((bulb, index) => (
        <span
          key={index}
          className={`festive-bulb festive-bulb-${bulb.tone}`}
          style={{
            animationDuration: `${bulb.duration}s`,
            animationDelay: `${bulb.delay}s`,
          }}
        />
      ))}
    </div>
  );
}
