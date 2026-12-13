import { useEffect, useState } from "react";
import { moscowInput } from "@/lib/terminal";
import { useSession } from "@/lib/session";

export function useReportRange() {
  const { serverNow } = useSession();
  const [range, setRange] = useState(() => {
    const now = serverNow().getTime();
    return { from: moscowInput(now - 86400000), to: moscowInput(now + 60000) };
  });
  const [live, setLive] = useState(true);
  useEffect(() => {
    if (!live) return;
    const advance = () => {
      if (document.hidden) return;
      const to = moscowInput(serverNow().getTime() + 60_000);
      setRange((prev) => prev.to === to ? prev : { ...prev, to });
    };
    advance();
    const timer = window.setInterval(advance, 15_000);
    document.addEventListener("visibilitychange", advance);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", advance);
    };
  }, [live, serverNow]);

  function select(next: typeof range, follow = false) {
    setRange(next);
    setLive(follow);
  }
  return [range, select, live] as const;
}
