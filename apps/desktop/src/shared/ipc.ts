import type {
  ActionResult,
  ExecutionSummary,
  Finding,
  Plan,
} from '@spotless/core';
import type { CompanionReply } from '@spotless/llm';

export interface DriveInfo {
  mount: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
}

export interface DeviceSpecs {
  hostname: string;
  osCaption: string;
  cpuModel: string;
  cpuCores: number;
  totalRamBytes: number;
  freeRamBytes: number;
  totalDiskBytes: number;
  freeDiskBytes: number;
  usedDiskBytes: number;
  estimatedReclaimableBytes: number;
}

export interface ScanProgressEvent {
  scannerId: string;
  currentPath: string;
  filesSeen: number;
  paused: boolean;
}

export interface OrganizeProgressEvent {
  currentFolder: string;
  filesAnalyzed: number;
  totalFiles: number;
  paused: boolean;
}

export interface OrganizeSuggestion {
  id: string;
  fileName: string;
  sourcePath: string;
  currentFolder: string;
  suggestedFolder: string;
  confidence: number;
  friendlyReason: string;
  needsConfirmation: boolean;
  sizeBytes: number;
}

export interface GroqKeyStatus {
  keyCount: number;
  autoImportedFromNotes: boolean;
  maskedPreviews: string[];
}

export interface CustomFolderEntry {
  label: string;
  path: string;
}

export interface TrackedFolders {
  customFolders: CustomFolderEntry[];
  organizeFolders: string[];
}

export interface RunHistoryItem {
  id: string;
  createdAt: string;
  phase: 'purge' | 'organize';
  categoryLabel: string;
  totalBytesFreed: number;
  itemCount: number;
  canUndo: boolean;
}

export interface ExecutePlanResponse {
  summary: ExecutionSummary;
  remainingFindings: Finding[];
}

export interface PipBridge {
  getDrives(): Promise<DriveInfo[]>;
  isAdmin(): Promise<boolean>;
  relaunchAsAdmin(): Promise<void>;
  getDeviceSpecs(): Promise<DeviceSpecs>;
  getOnboardingDone(): Promise<boolean>;
  setOnboardingDone(done: boolean): Promise<void>;
  startScan(): Promise<Finding[]>;
  pauseScan(): Promise<void>;
  resumeScan(): Promise<void>;
  cancelScan(): Promise<void>;
  buildPlan(selectedIds: string[], approvedIds: string[]): Promise<Plan>;
  executePlan(plan: Plan, dryRun: boolean, categoryLabel?: string): Promise<ExecutePlanResponse>;
  undoRun(runId: string): Promise<{ restored: number; skipped: number }>;
  getRunHistory(): Promise<RunHistoryItem[]>;
  clearRunHistory(): Promise<void>;
  askCompanion(
    question: string,
    category?: string,
    recentMessages?: Array<{ role: 'user' | 'pip'; text: string }>,
    lastCleanSummary?: string
  ): Promise<CompanionReply>;
  getGroqKeyStatus(): Promise<GroqKeyStatus>;
  saveGroqKeys(keys: string[]): Promise<GroqKeyStatus>;
  removeGroqKey(index: number): Promise<GroqKeyStatus>;
  clearGroqKeys(): Promise<GroqKeyStatus>;
  pickFolder(): Promise<string | null>;
  getPathForFile(file: File): string;
  measureFolderSize(folderPath: string): Promise<{ isDirectory: boolean; sizeBytes: number }>;
  getTrackedFolders(): Promise<TrackedFolders>;
  addCustomFolder(label?: string): Promise<TrackedFolders>;
  addCustomFolderPath(folderPath: string, label?: string): Promise<TrackedFolders>;
  removeCustomFolder(folderPath: string): Promise<TrackedFolders>;
  scanCustomFolder(folderPath: string): Promise<Finding[]>;
  addOrganizeFolder(): Promise<TrackedFolders>;
  addOrganizeFolderPath(folderPath: string): Promise<TrackedFolders>;
  removeOrganizeFolder(folderPath: string): Promise<TrackedFolders>;
  startOrganizeScan(folders: string[]): Promise<OrganizeSuggestion[]>;
  pauseOrganizeScan(): Promise<void>;
  resumeOrganizeScan(): Promise<void>;
  cancelOrganizeScan(): Promise<void>;
  applyOrganizeMoves(
    moves: Array<{ sourcePath: string; destinationDir: string; reason: string; sizeBytes: number }>
  ): Promise<ExecutionSummary>;
  resetApp(): Promise<void>;
  onScanProgress(cb: (ev: ScanProgressEvent) => void): () => void;
  onScanFinding(cb: (finding: Finding) => void): () => void;
  onCustomScanProgress(
    cb: (ev: { active: boolean; folderPath: string; currentPath: string; filesSeen: number }) => void
  ): () => void;
  onOrganizeProgress(cb: (ev: OrganizeProgressEvent) => void): () => void;
  onActionProgress(cb: (ev: ActionResult) => void): () => void;
}
