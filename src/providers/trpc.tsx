import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink, httpLink, splitLink } from "@trpc/client";
import { QueryClient } from "@tanstack/react-query";
import superjson from "superjson";
import type { AppRouter } from "../../server/router";

export const LAN_MODE = import.meta.env.VITE_TERMINAL_LAN === "1";
export const trpc = createTRPCReact<AppRouter>();

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Снижаем лишние запросы: данные считаются свежими 10 секунд,
      // при возврате во вкладку повторно не опрашиваем сервер.
      staleTime: 10_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});
const connection = {
  url: `${import.meta.env.VITE_API_ORIGIN ?? ""}/api/trpc`,
  transformer: superjson,
  headers() {
    if (LAN_MODE) return {};
    const token = localStorage.getItem("sklad.session");
    return token ? { "x-operator-session": token } : {};
  },
  fetch(input, init) {
    const controller = new AbortController();
    const upstream = init?.signal;
    const cancel = () => controller.abort();
    if (upstream?.aborted) cancel();
    upstream?.addEventListener("abort", cancel, { once: true });
    const timeout = window.setTimeout(cancel, 15000);
    return globalThis.fetch(input, {
      ...(init ?? {}),
      credentials: LAN_MODE ? "same-origin" : "omit",
      signal: controller.signal,
    }).finally(() => {
      window.clearTimeout(timeout);
      upstream?.removeEventListener("abort", cancel);
    });
  },
} satisfies Parameters<typeof httpLink<AppRouter>>[0];

// Выход в конце смены идёт с прежним токеном даже при немедленном входе сменщика.
export function revokeAtShiftEnd(token: string) {
  const client = trpc.createClient({
    links: [httpLink({
      ...connection,
      headers: () => LAN_MODE ? {} : { "x-operator-session": token },
    })],
  });
  return client.auth.logout.mutate();
}

export const trpcClient = trpc.createClient({
  links: [
    splitLink({
      condition: (operation) => operation.type === "mutation",
      true: httpLink(connection),
      false: httpBatchLink(connection),
    }),
  ],
});
