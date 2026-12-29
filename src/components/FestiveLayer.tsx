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

/** Текст обратного отсчёта и поздравления по московскому времени. */
export function newYearCountdownLabel(now: Date = new Date()): { full: string; short: string } {
  const moscowMs = now.getTime() + 3 * 3600_000;
  const moscow = new Date(moscowMs);
  const year = moscow.getUTCFullYear();
  const month = moscow.getUTCMonth();
  const day = moscow.getUTCDate();

  if (month === 11 && day >= 20 && day <= 30) {
    const nextYear = year + 1;
    const nextYearMs = Date.UTC(nextYear, 0, 1);
    const daysLeft = Math.max(1, Math.ceil((nextYearMs - moscowMs) / 86_400_000));
    return { full: `До ${nextYear}: ${daysLeft} дн.`, short: `${nextYear}` };
  }
  if (month === 11 && day === 31) {
    const nextYear = year + 1;
    return { full: `С наступающим ${nextYear}!`, short: `${nextYear}!` };
  }
  if (month === 0 && day <= 15) {
    return { full: `С Новым ${year} годом!`, short: `${year}` };
  }
  return { full: "Новогодний режим", short: `${year}` };
}

const SNOW_DOTS = Array.from({ length: 24 }, (_, i) => {
  const left = ((i * 29 + 7) % 97) + 1.5;
  const size = 3 + (i % 4);
  const duration = 10 + (i % 6) * 2.1;
  const delay = -((i * 1.45) % duration);
  const drift = (i % 2 === 0 ? 1 : -1) * (12 + (i % 3) * 10);
  const opacity = 0.38 + (i % 4) * 0.1;
  return { left, size, duration, delay, drift, opacity };
});

const SNOW_GLYPHS = Array.from({ length: 14 }, (_, i) => {
  const left = ((i * 43 + 5) % 95) + 2.5;
  const fontSize = 10 + (i % 4) * 2.6;
  const duration = 13 + (i % 5) * 2.6;
  const delay = -((i * 2.1) % duration);
  const drift = (i % 2 === 0 ? -1 : 1) * (16 + (i % 3) * 11);
  const opacity = 0.28 + (i % 4) * 0.09;
  const glyph = i % 2 === 0 ? "❄" : "✻";
  return { left, fontSize, duration, delay, drift, opacity, glyph };
});

const GARLAND_BULBS = [
  { x: 25, y: 11, color: "#ffd166", tone: "gold", dur: 3.4, delay: 0 },
  { x: 85, y: 16, color: "#ff5c72", tone: "crimson", dur: 4.1, delay: 0.7 },
  { x: 145, y: 14, color: "#a3e635", tone: "lime", dur: 3.8, delay: 1.4 },
  { x: 205, y: 9, color: "#67d5ff", tone: "frost", dur: 4.5, delay: 0.3 },
  { x: 265, y: 15, color: "#ffd166", tone: "gold", dur: 3.6, delay: 1.9 },
  { x: 325, y: 16, color: "#ff5c72", tone: "crimson", dur: 4.8, delay: 1.1 },
  { x: 385, y: 10, color: "#a3e635", tone: "lime", dur: 3.9, delay: 2.2 },
  { x: 445, y: 15, color: "#67d5ff", tone: "frost", dur: 4.3, delay: 0.5 },
  { x: 505, y: 16, color: "#ffd166", tone: "gold", dur: 3.5, delay: 1.6 },
  { x: 565, y: 10, color: "#ff5c72", tone: "crimson", dur: 4.6, delay: 0.9 },
  { x: 625, y: 15, color: "#a3e635", tone: "lime", dur: 3.7, delay: 2.5 },
  { x: 685, y: 16, color: "#67d5ff", tone: "frost", dur: 4.2, delay: 0.2 },
  { x: 745, y: 10, color: "#ffd166", tone: "gold", dur: 3.3, delay: 1.3 },
  { x: 805, y: 15, color: "#ff5c72", tone: "crimson", dur: 5.0, delay: 2.0 },
  { x: 865, y: 16, color: "#a3e635", tone: "lime", dur: 3.8, delay: 0.6 },
  { x: 925, y: 10, color: "#67d5ff", tone: "frost", dur: 4.4, delay: 1.7 },
  { x: 985, y: 15, color: "#ffd166", tone: "gold", dur: 3.6, delay: 2.3 },
  { x: 1045, y: 13, color: "#ff5c72", tone: "crimson", dur: 4.7, delay: 0.8 },
] as const;

/** Богатый, но аккуратный CSS-снегопад (мягкие точки + резные снежинки). */
export function FestiveSnow() {
  return (
    <div className="festive-snow" aria-hidden="true">
      {SNOW_DOTS.map((flake, index) => (
        <span
          key={`d-${index}`}
          className="festive-snow-dot"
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
      {SNOW_GLYPHS.map((flake, index) => (
        <span
          key={`g-${index}`}
          className="festive-snow-glyph"
          style={{
            left: `${flake.left}%`,
            fontSize: `${flake.fontSize}px`,
            opacity: flake.opacity,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
            "--drift": `${flake.drift}px`,
          } as CSSProperties}
        >
          {flake.glyph}
        </span>
      ))}
    </div>
  );
}

/** Волнистая гирлянда на проводе со светящимися лампочками. */
export function FestiveGarland({ className }: { className?: string }) {
  return (
    <div className={className ? `festive-garland ${className}` : "festive-garland"} aria-hidden="true">
      <svg viewBox="0 0 1080 28" preserveAspectRatio="xMidYMin slice" fill="none">
        <path
          d="M0 3 Q90 22 180 5 Q270 23 360 5 Q450 22 540 5 Q630 23 720 5 Q810 22 900 5 Q990 22 1080 4"
          stroke="currentColor"
          strokeWidth="1.2"
          className="festive-wire"
        />
        {GARLAND_BULBS.map((bulb, i) => (
          <g
            key={i}
            className={`festive-svg-bulb festive-svg-bulb-${bulb.tone}`}
            style={{
              animationDuration: `${bulb.dur}s`,
              animationDelay: `${bulb.delay}s`,
            }}
          >
            <rect x={bulb.x - 2} y={bulb.y - 3.5} width="4" height="3.2" rx="1" fill="#3a4552" />
            <ellipse cx={bulb.x} cy={bulb.y + 3.2} rx="7.5" ry="9" fill={bulb.color} opacity="0.18" />
            <path
              d={`M${bulb.x} ${bulb.y - 0.5} C${bulb.x - 4.2} ${bulb.y + 1.2}, ${bulb.x - 4} ${bulb.y + 8.2}, ${bulb.x} ${bulb.y + 9.2} C${bulb.x + 4} ${bulb.y + 8.2}, ${bulb.x + 4.2} ${bulb.y + 1.2}, ${bulb.x} ${bulb.y - 0.5} Z`}
              fill={bulb.color}
            />
            <ellipse cx={bulb.x - 1.1} cy={bulb.y + 3.2} rx="1" ry="2" fill="#ffffff" opacity="0.55" />
          </g>
        ))}
      </svg>
    </div>
  );
}

/** Минималистичный новогодний колпак поверх иконки логотипа. */
export function SantaHat() {
  return (
    <svg className="santa-hat" viewBox="0 0 28 22" fill="none" aria-hidden="true">
      <path d="M4 15.5C5.2 8.2 10.5 3.6 17.8 3.2C21.2 3 23.6 5 24.4 7.6C21.8 6.8 19.6 7.5 18.8 9.2C18.2 10.5 19.2 13 19.8 15.5H4Z" fill="#e6495c" />
      <path d="M7.5 14C8.4 9.5 11.4 6.2 16 5.2" stroke="#ff8f9d" strokeWidth="1.2" strokeLinecap="round" opacity="0.65" />
      <rect x="2.5" y="14.2" width="19" height="4.6" rx="2.3" fill="#f8fafc" />
      <circle cx="24.2" cy="8.2" r="2.7" fill="#f8fafc" />
    </svg>
  );
}
