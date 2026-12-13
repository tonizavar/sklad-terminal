import { useState } from "react";
import { moscowInput } from "@/lib/terminal";
import { useSession } from "@/lib/session";

export function useReportRange() {
  const { serverNow } = useSession();
  return useState(() => {
    const now = serverNow().getTime();
    return { from: moscowInput(now - 86400000), to: moscowInput(now + 60000) };
  });
}
