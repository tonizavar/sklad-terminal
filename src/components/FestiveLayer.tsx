import { useEffect, useState, type CSSProperties } from "react";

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

function getMoscowCountdown(now: Date) {
  const mskMs = now.getTime() + 3 * 3600_000;
  const msk = new Date(mskMs);
  const year = msk.getUTCFullYear();
  const month = msk.getUTCMonth();
  const day = msk.getUTCDate();
  if (month === 0 && day <= 15) {
    return { arrived: true as const, year };
  }
  const targetYear = year + 1;
  const diff = Math.max(0, Date.UTC(targetYear, 0, 1) - mskMs);
  return {
    arrived: false as const,
    year: targetYear,
    days: String(Math.floor(diff / 86_400_000)).padStart(2, "0"),
    hours: String(Math.floor((diff % 86_400_000) / 3_600_000)).padStart(2, "0"),
    mins: String(Math.floor((diff % 3_600_000) / 60_000)).padStart(2, "0"),
    secs: String(Math.floor((diff % 60_000) / 1000)).padStart(2, "0"),
  };
}

/** Табло-флип с живым московским отсчётом до Нового года. */
export function SplitFlapCountdown({
  serverNow,
  compact = false,
}: {
  serverNow?: () => Date;
  compact?: boolean;
}) {
  const [now, setNow] = useState<Date>(() => serverNow?.() ?? new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(serverNow?.() ?? new Date()), 1000);
    return () => window.clearInterval(timer);
  }, [serverNow]);

  const data = getMoscowCountdown(now);
  if (data.arrived) {
    const yearStr = String(data.year);
    return (
      <div className={compact ? "split-flap split-flap-compact" : "split-flap"} aria-label={`С Новым ${yearStr} годом`}>
        {yearStr.split("").map((digit, i) => (
          <div key={i} className="flap-tile">
            <span className="flap-num">{digit}</span>
          </div>
        ))}
        <span className="flap-arrived">С Новым годом!</span>
      </div>
    );
  }

  return (
    <div className={compact ? "split-flap split-flap-compact" : "split-flap"} aria-label={`До ${data.year} года`}>
      <div className="flap-tile">
        <span className="flap-num">{data.days}</span>
        <span className="flap-unit">ДН</span>
      </div>
      <div className="flap-tile">
        <span className="flap-num">{data.hours}</span>
        <span className="flap-unit">Ч</span>
      </div>
      <div className="flap-tile">
        <span className="flap-num">{data.mins}</span>
        <span className="flap-unit">М</span>
      </div>
      <div className="flap-tile flap-tile-sec">
        <span className="flap-num">{data.secs}</span>
        <span className="flap-unit">С</span>
      </div>
    </div>
  );
}

const SNOW_DOTS = Array.from({ length: 24 }, (_, i) => {
  const left = ((i * 29 + 7) % 97) + 1.5;
  const size = 3 + (i % 4);
  const duration = 10 + (i % 6) * 2.1;
  const delay = -((i * 1.45) % duration);
  const drift = (i % 2 === 0 ? 1 : -1) * (12 + (i % 3) * 10);
  const opacity = 0.34 + (i % 4) * 0.09;
  return { left, size, duration, delay, drift, opacity };
});

const SNOW_GLYPHS = Array.from({ length: 14 }, (_, i) => {
  const left = ((i * 43 + 5) % 95) + 2.5;
  const fontSize = 10 + (i % 4) * 2.6;
  const duration = 13 + (i % 5) * 2.6;
  const delay = -((i * 2.1) % duration);
  const drift = (i % 2 === 0 ? -1 : 1) * (16 + (i % 3) * 11);
  const opacity = 0.25 + (i % 4) * 0.08;
  const glyph = i % 2 === 0 ? "❄" : "✻";
  return { left, fontSize, duration, delay, drift, opacity, glyph };
});

const GARLAND_BULBS = [
  { x: 24, y: 12, color: "#ffd166", dur: 3.3, delay: 0 },
  { x: 82, y: 18, color: "#ff6b6b", dur: 4.1, delay: 0.6 },
  { x: 142, y: 15, color: "#fff1c1", dur: 3.7, delay: 1.2 },
  { x: 202, y: 9, color: "#ffb84d", dur: 4.4, delay: 1.8 },
  { x: 262, y: 16, color: "#6ee7b7", dur: 3.5, delay: 0.3 },
  { x: 322, y: 18, color: "#ffd166", dur: 4.7, delay: 0.9 },
  { x: 382, y: 10, color: "#ff6b6b", dur: 3.9, delay: 1.5 },
  { x: 442, y: 17, color: "#fff1c1", dur: 4.2, delay: 2.1 },
  { x: 502, y: 18, color: "#ffb84d", dur: 3.4, delay: 0.4 },
  { x: 562, y: 10, color: "#6ee7b7", dur: 4.5, delay: 1.0 },
  { x: 622, y: 17, color: "#ffd166", dur: 3.8, delay: 1.6 },
  { x: 682, y: 18, color: "#ff6b6b", dur: 4.3, delay: 2.2 },
  { x: 742, y: 10, color: "#fff1c1", dur: 3.6, delay: 0.7 },
  { x: 802, y: 16, color: "#ffb84d", dur: 4.9, delay: 1.3 },
  { x: 862, y: 18, color: "#6ee7b7", dur: 3.9, delay: 1.9 },
  { x: 922, y: 10, color: "#ffd166", dur: 4.2, delay: 0.2 },
  { x: 982, y: 17, color: "#ff6b6b", dur: 3.5, delay: 0.8 },
  { x: 1044, y: 14, color: "#fff1c1", dur: 4.6, delay: 1.4 },
] as const;

/** Лёгкий тёплый снегопад на чистом CSS — не мешает кликам и чтению. */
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

/** Винтажная гирлянда в стиле «Новогоднего Экспресса». */
export function FestiveGarland({ className }: { className?: string }) {
  return (
    <div className={className ? `festive-garland ${className}` : "festive-garland"} aria-hidden="true">
      <svg viewBox="0 0 1080 30" preserveAspectRatio="xMidYMin slice" fill="none">
        <path
          d="M0 3 Q90 24 180 5 Q270 25 360 5 Q450 24 540 5 Q630 25 720 5 Q810 24 900 5 Q990 24 1080 4"
          stroke="currentColor"
          strokeWidth="1.4"
          className="festive-wire"
        />
        {GARLAND_BULBS.map((bulb, i) => (
          <g
            key={i}
            className="festive-svg-bulb"
            style={{
              animationDuration: `${bulb.dur}s`,
              animationDelay: `${bulb.delay}s`,
            }}
          >
            <circle cx={bulb.x} cy={bulb.y + 4} r="10.5" fill={bulb.color} opacity="0.2" />
            <rect x={bulb.x - 2} y={bulb.y - 3.2} width="4" height="3.2" rx="1" fill="#472830" />
            <ellipse cx={bulb.x} cy={bulb.y + 4} rx="4.1" ry="5.5" fill={bulb.color} />
            <circle cx={bulb.x - 1.1} cy={bulb.y + 2.4} r="1.2" fill="#ffffff" opacity="0.72" />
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
      <path d="M4 15.5C5.2 8.2 10.5 3.6 17.8 3.2C21.2 3 23.6 5 24.4 7.6C21.8 6.8 19.6 7.5 18.8 9.2C18.2 10.5 19.2 13 19.8 15.5H4Z" fill="#d9384a" />
      <path d="M7.5 14C8.4 9.5 11.4 6.2 16 5.2" stroke="#ff9aa5" strokeWidth="1.2" strokeLinecap="round" opacity="0.65" />
      <rect x="2.5" y="14.2" width="19" height="4.6" rx="2.3" fill="#fff6f2" />
      <circle cx="24.2" cy="8.2" r="2.7" fill="#fff6f2" />
    </svg>
  );
}
