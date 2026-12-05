import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink, httpLink, splitLink } from "@trpc/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import superjson from "superjson";
import type { AppRouter } from "../../server/router";
import type { ReactNode } from "react";

export const LAN_MODE = import.meta.env.VITE_TERMINAL_LAN === "1";
export const trpc = createTRPCReact<AppRouter>();

const queryClient = new QueryClient({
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

const trpcClient = trpc.createClient({
  links: [
    splitLink({
      condition: (operation) => operation.type === "mutation",
      true: httpLink(connection),
      false: httpBatchLink(connection),
    }),
  ],
});

export function TRPCProvider({ children }: { children: ReactNode }) {
  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    </trpc.Provider>
  );
}
