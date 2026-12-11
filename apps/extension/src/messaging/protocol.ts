import type { PageDetectionResult } from "../detector/trial-detector";
import type {
  BridgeStatusSnapshot,
  QueuedTrialEntry,
  TrackTrialRequest,
} from "../types/bridge";
import type { VendorCacheSource } from "../types/vendor";
import type { QueueFlushSummary, SubmitTrialResult } from "../bridge/offline-queue";

export interface ExtensionStatusSnapshot {
  bridge: BridgeStatusSnapshot;
  queue: QueuedTrialEntry[];
  vendorCache: {
    count: number;
    source: VendorCacheSource;
    updatedAt: string;
  };
}

export type ExtensionMessage =
  | { type: "DETECTION_REPORT"; payload: PageDetectionResult }
  | { type: "REQUEST_PAGE_DETECTION" }
  | { type: "GET_ACTIVE_DETECTION"; tabId?: number }
  | { type: "GET_STATUS_SNAPSHOT" }
  | {
      type: "SAVE_PAIRING_CONFIG";
      payload: { rawInput: string; host?: string; port?: number };
    }
  | { type: "CLEAR_PAIRING_CONFIG" }
  | { type: "TRACK_TRIAL"; payload: TrackTrialRequest }
  | { type: "FLUSH_QUEUE" }
  | { type: "REMOVE_QUEUED_TRIAL"; queueId: string }
  | { type: "SYNC_VENDORS" };

export type MessageResultMap = {
  DETECTION_REPORT: { ok: true };
  REQUEST_PAGE_DETECTION: PageDetectionResult | null;
  GET_ACTIVE_DETECTION: PageDetectionResult | null;
  GET_STATUS_SNAPSHOT: ExtensionStatusSnapshot;
  SAVE_PAIRING_CONFIG: ExtensionStatusSnapshot;
  CLEAR_PAIRING_CONFIG: ExtensionStatusSnapshot;
  TRACK_TRIAL: SubmitTrialResult;
  FLUSH_QUEUE: { summary: QueueFlushSummary; status: ExtensionStatusSnapshot };
  REMOVE_QUEUED_TRIAL: { removed: boolean; status: ExtensionStatusSnapshot };
  SYNC_VENDORS: ExtensionStatusSnapshot;
};
