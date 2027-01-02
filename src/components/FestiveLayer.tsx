import { useEffect, useId, useState } from "react";
import { Moon, Snowflake, Sun } from "lucide-react";
import { seasonAt, useAppearance } from "@/lib/season";
import { useSession } from "@/lib/session";

export function AppearanceControls() {
  const { theme, festive, toggleTheme, toggleFestive } = useAppearance();
  return <>
    <button type="button" onClick={toggleFestive} aria-pressed={festive}
      className="tool-button festive-toggle" aria-label="Новогоднее оформление"
      title={festive ? "Выключить новогоднее оформление" : "Включить новогоднее оформление"}>
      <Snowflake size={18} aria-hidden />
    </button>
    <button type="button" onClick={toggleTheme} className="tool-button theme-toggle"
      aria-label="Переключить тему" title={theme === "light" ? "Тёмная тема" : "Светлая тема"}>
      {theme === "light" ? <Moon size={17} aria-hidden /> : <Sun size={17} aria-hidden />}
    </button>
  </>;
}

const units = ["дн", "ч", "мин", "сек"];

// В январе статичное поздравление не требует ежесекундного обновления.
export function WinterGreeting() {
  const { serverNow } = useSession();
  const [moment, setMoment] = useState(() => seasonAt(serverNow()));
  useEffect(() => {
    let timer: number;
    function update() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      const now = serverNow();
      const date = seasonAt(now);
      setMoment(date);
      timer = window.setTimeout(update, date.arrived
        ? date.untilMidnight + 40 : 1010 - now.getMilliseconds());
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [serverNow]);

  if (moment.arrived) return (
    <div className="winter-greeting" aria-label={`С Новым ${moment.year} годом!`} role="img">
      <div className="winter-numerals" aria-hidden="true"><span>{moment.year}</span></div>
      <span className="winter-wish" aria-hidden="true">С Новым годом!</span>
    </div>
  );

  return (
    <div className="winter-greeting counting">
      <span className="winter-wish">До {moment.year} года</span>
      <div className="winter-timer" role="timer" aria-live="off" aria-label="До Нового года по Москве">
        {[moment.days, moment.hours, moment.minutes, moment.seconds].map((n, i) =>
          <span key={units[i]}>{String(n).padStart(2, "0")}<small>{units[i]}</small></span>)}
      </div>
    </div>
  );
}

// Три слоя мелкого снега ограничены иллюстрацией. Все элементы вне области ввода.
export function WinterScene() {
  return (
    <div className="winter-scene" aria-hidden="true">
      <div className="winter-picture" />
      <div className="winter-flurries"><i /><i /><i /></div>
    </div>
  );
}

const lamps = ["#ffe2a1", "#f4b86c", "#8deed6", "#ff877f", "#fff1ce"];

// Рисунок повторяется по ширине, размер ламп не зависит от монитора.
export function WinterLights() {
  const patternId = useId();
  return <div className="winter-lights" aria-hidden="true">
    <svg fill="none">
      <defs><pattern id={patternId} patternUnits="userSpaceOnUse" width="900" height="24">
        {Array.from({length: 5}, (_, arc) =>
          <g transform={`translate(${180 * arc},0)`} key={arc}>
            <path d="M0 0Q90 21 180 0" stroke="#ac9263" strokeWidth="1" />
            {[.12, .38, .62, .88].map((t,i) => {
              const color = lamps[(arc * 4 + i) % lamps.length];
              return <g key={t} className="winter-bulb"
                style={{ animationDelay: `-${(i * 2.76 + arc * 3.44) % 5}s` }}
                transform={`translate(${180 * t},${42 * t * (1 - t)})`}>
                <circle cy="5" r="7" fill={color} opacity=".16" />
                <rect x="-1.6" width="3.2" height="3" rx=".6" fill="#b88b47"/>
                <ellipse cy="5" rx="2.6" ry="3.4" fill={color}/>
                <ellipse cy="4" cx="-.7" rx=".7" ry="1.3" fill="#fff"/>
              </g>;
            })}
          </g>)}
      </pattern></defs>
      <rect width="100%" height="24" fill={`url(#${patternId})`} />
    </svg>
  </div>;
}

/** Стеклянные ёлочные украшения для свободного края праздничной открытки. */
export function Ornaments() {
  const uid = useId();
  return <svg className="winter-baubles" viewBox="0 0 144 138" fill="none" aria-hidden="true">
    <defs>
      {[["#ffe995","#dc8635","#874122"],["#ff9a8b","#d82a42","#72102a"],["#aefbe8","#16a7a1","#03465a"]].map(([a,b,c],i) =>
        <radialGradient key={a} id={uid+i} cx=".33" cy=".24" r=".81">
          <stop stopColor={a}/><stop offset=".55" stopColor={b}/><stop offset="1" stopColor={c}/>
        </radialGradient>)}
    </defs>
    {[[24,39,12],[71,80,24],[116,36,15]].map(([x,y,r],i)=>
      <g key={x}>
        <path d={`M${x} 0V${y-r}`} stroke="#f6d89b" opacity=".83" />
        <rect x={x-4} y={y-r-4} width="8" height="6" rx="1.5" fill="#e5b969" />
        <circle cx={x} cy={y} r={r} fill={`url(#${uid}${i})`} stroke="#fff1b3" strokeOpacity=".48"/>
        <ellipse cx={x-r*.43} cy={y-r*.55} rx={r*.23} ry={r*.10} transform={`rotate(-36 ${x-r*.43} ${y-r*.55})`} fill="#fff" opacity=".63" />
        {i===1 && <g transform={`translate(${x+2},${y+1})`} stroke="#ffefc7" strokeLinecap="round" strokeWidth="1.4">
          {[0,60,120,180,240,300].map(angle=><path key={angle} d="M0 0V-13m-3.5 3L0-7l3.5-3" transform={`rotate(${angle})`}/>)}
        </g>}
      </g>)}
    <path d="M22 79l2 7 7 2-7 2-2 7-2-7-7-2 7-2zm97-17 1.5 5 5 1.5-5 1.5-1.5 5-1.5-5-5-1.5 5-1.5zM99 113l1 4 4 1-4 1-1 4-1-4-4-1 4-1z" fill="#ffdfa0"/>
  </svg>;
}

export function SantaHat() {
  return (
    <svg className="santa-hat" viewBox="0 0 28 22" fill="none" aria-hidden="true">
      <path d="M4 15.5C5.2 8.2 10.5 3.6 17.8 3.2C21.2 3 23.6 5 24.4 7.6C21.8 6.8 19.6 7.5 18.8 9.2C18.2 10.5 19.2 13 19.8 15.5H4Z" fill="#e33450" />
      <path d="M7.5 14C8.4 9.5 11.4 6.2 16 5.2" stroke="#ffa299" strokeWidth="1.4" strokeLinecap="round" />
      <rect x="2.5" y="14.2" width="19" height="4.6" rx="2" fill="#fff6eb" stroke="#b5b5b5" strokeWidth=".55"/>
      <circle cx="24.2" cy="8.2" r="2.7" fill="#fff6eb" stroke="#b5b5b5" strokeWidth=".55"/>
    </svg>
  );
}
