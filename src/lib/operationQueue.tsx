import { createContext, useContext } from "react";
import type { DeviceChange } from "@contracts/types";

export interface QueuedOperation {
  id: string;
  employeeId: string;
  terminalId: string;
  changes: DeviceChange[];
  queuedAt: number;
}

export interface OperationQueueState {
  /** Сохраняет операцию на этом посту и сразу возвращает её идентификатор. */
  enqueue: (changes: DeviceChange[]) => string;
  /** Подтверждённые сервером изменения остаются поверх старого снимка до ближайшего pull. */
  overlays: QueuedOperation[];
  pendingCount: number;
  pendingIds: ReadonlySet<string>;
  rejectedIds: ReadonlySet<string>;
  pendingSerials: ReadonlySet<string>;
  syncing: boolean;
  offline: boolean;
  syncError: string | null;
  rejectedSerials: string[];
  clearSyncError: () => void;
  acknowledge: (rows: { serial: string; version: string }[]) => void;
}

export const OperationQueueContext = createContext<OperationQueueState | null>(null);

export function useOperationQueue(): OperationQueueState {
  const context = useContext(OperationQueueContext);
  if (!context) throw new Error("useOperationQueue outside OperationQueueProvider");
  return context;
}
