import { useEffect, useMemo, useState } from "react";
import { trpc } from "@/providers/trpc";
import { useOperationQueue, type QueuedOperation } from "@/lib/operationQueue";
import type { DeviceState } from "@contracts/types";

export type FleetDevice = DeviceState & { revision: number };

interface FleetState {
  cursor: number;
  map: Map<string, FleetDevice>;
  loaded: boolean;
}

/** Накладывает локальную очередь только если предыдущая версия совпадает. */
export function applyOperationOverlays(
  serverMap: Map<string, FleetDevice>,
  operations: QueuedOperation[],
): Map<string, FleetDevice> {
  const map = new Map(serverMap);
  for (const operation of operations) {
    for (const change of operation.changes) {
      const current = map.get(change.serial);
      const predictedVersion = `${operation.id}:${change.serial}`;
      // Pull уже содержит это изменение — повторно накладывать его не нужно.
      if (current?.version === predictedVersion) continue;
      if (change.before === null) {
        if (current) continue;
      } else if (!current || current.version !== change.before.version) {
        // Другой пост изменил сканер: показываем серверную правду, а не устаревший локальный снимок.
        continue;
      }
      const base: DeviceState = change.after ?? current ?? change.before!;
      map.set(change.serial, {
        ...base,
        version: predictedVersion,
        lastMove: change.ts,
        deletedAt: change.after ? null : change.ts,
        revision: current?.revision ?? 0,
      });
    }
  }
  return map;
}

/**
 * Парк устройств с дельта-синхронизацией: первая загрузка — полный снимок,
 * дальше только изменения после курсора ревизии. Опрос раз в 30 секунд.
 */
export function useFleet(enabled: boolean) {
  const { overlays, pendingCount, offline, acknowledge } = useOperationQueue();
  const [state, setState] = useState<FleetState>({ cursor: 0, map: new Map(), loaded: false });
  const pull = trpc.devices.pull.useQuery(
    { after: state.cursor },
    { enabled, refetchInterval: 30000, refetchOnWindowFocus: true, staleTime: 0 },
  );

  useEffect(() => {
    const data = pull.data;
    if (!data) return;
    setState((prev) => {
      if (!data.full && data.cursor < prev.cursor) return prev;
      // Пустая дельта не меняет состояние: не перерисовываем весь реестр каждые 5 секунд.
      if (!data.full && data.devices.length === 0 && data.cursor === prev.cursor) {
        return prev.loaded ? prev : { ...prev, loaded: true };
      }
      const map = data.full ? new Map<string, FleetDevice>() : new Map(prev.map);
      for (const d of data.devices) map.set(d.serial, d);
      return { cursor: Math.max(prev.cursor, data.cursor), map, loaded: true };
    });
    acknowledge(data.devices);
  }, [pull.data, acknowledge]);

  const visibleMap = useMemo(() => applyOperationOverlays(state.map, overlays), [state.map, overlays]);
  const devices = useMemo(() => [...visibleMap.values()].filter((d) => !d.deletedAt), [visibleMap]);

  return {
    devices,
    bySerial: visibleMap,
    loaded: state.loaded,
    syncing: pull.isFetching,
    pendingCount,
    offline,
    error: pull.error,
    refetch: pull.refetch,
  };
}
