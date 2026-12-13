import { useEffect, useMemo, useReducer, useRef } from "react";
import { trpc } from "@/providers/trpc";
import { useOperationQueue, type QueuedOperation } from "@/lib/operationQueue";
import type { DeviceState } from "@contracts/types";

export type FleetDevice = DeviceState & { revision: number };

interface FleetState {
  cursor: number;
  map: Map<string, FleetDevice>;
  loaded: boolean;
}

type FleetSnapshot = { cursor: number; full: boolean; devices: FleetDevice[] };

function mergeSnapshot(prev: FleetState, data: FleetSnapshot): FleetState {
  if (!data.full && data.cursor < prev.cursor) return prev;
  // Пустая дельта не меняет состояние и не перерисовывает реестр.
  if (!data.full && data.devices.length === 0 && data.cursor === prev.cursor) {
    return prev.loaded ? prev : { ...prev, loaded: true };
  }
  const map = data.full ? new Map<string, FleetDevice>() : new Map(prev.map);
  for (const device of data.devices) map.set(device.serial, device);
  return { cursor: data.cursor, map, loaded: true };
}

/** Накладывает локальную очередь только если предыдущая версия совпадает. */
export function applyOperationOverlays(
  serverMap: Map<string, FleetDevice>,
  operations: QueuedOperation[],
): Map<string, FleetDevice> {
  const map = new Map(serverMap);
  for (const operation of operations) {
    // Сервер принимает замену целиком. Если другой пост опередил нас хотя бы
    // по одному устройству, нельзя показывать вторую половину как состоявшуюся.
    const compatible = operation.changes.every(({ serial, before }) => {
      const current = map.get(serial);
      return current?.version === `${operation.id}:${serial}` ||
        (before ? current?.version === before.version : !current);
    });
    if (!compatible) continue;
    for (const change of operation.changes) {
      const current = map.get(change.serial);
      const predictedVersion = `${operation.id}:${change.serial}`;
      if (current?.version === predictedVersion) continue;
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
 * дальше только изменения после курсора ревизии. Опрос раз в 4 секунды при активной вкладке.
 */
export function useFleet(enabled: boolean) {
  const { overlays, pendingCount, offline, acknowledge } = useOperationQueue();
  const utils = trpc.useUtils();
  const lastRevision = useRef<number | null>(null);
  const [state, receiveSnapshot] = useReducer(mergeSnapshot, { cursor: 0, map: new Map(), loaded: false });
  const pull = trpc.devices.pull.useQuery(
    { after: state.cursor },
    { enabled, refetchInterval: 4000, refetchOnWindowFocus: true, refetchOnReconnect: "always", staleTime: 0, gcTime: 0 },
  );

  useEffect(() => {
    const data = pull.data;
    if (!data) return;
    receiveSnapshot(data);
    acknowledge(data.devices);
    // Подтягиваем зависимые списки при изменении ревизии, а не при каждом опросе.
    const previous = lastRevision.current;
    lastRevision.current = data.cursor;
    if (previous !== null && previous !== data.cursor) {
      void utils.reports.movements.invalidate({ limit: 30 });
      void utils.devices.history.invalidate();
      void utils.reports.debts.invalidate();
      void utils.reports.violationSummary.invalidate();
    }
  }, [pull.data, acknowledge, utils]);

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
