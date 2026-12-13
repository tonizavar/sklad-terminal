// Только смонтированные запросы в видимой вкладке. Не опрашиваем сервер
// для выгрузок, мутаций или страниц, с которых оператор уже ушёл.
export const liveList = {
  refetchInterval: 15_000,
  refetchOnWindowFocus: "always",
  refetchOnReconnect: "always",
  refetchOnMount: "always",
} as const;

export const liveSummary = { ...liveList, refetchInterval: 30_000 } as const;
