import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ActionResult, Finding, Plan } from '@spotless/core';
import type {
  OrganizeProgressEvent,
  PipBridge,
  ScanProgressEvent,
} from './shared/ipc.js';

const bridge: PipBridge = {
  getDrives: () => ipcRenderer.invoke('pip:get-drives') as ReturnType<PipBridge['getDrives']>,
  isAdmin: () => ipcRenderer.invoke('pip:is-admin') as ReturnType<PipBridge['isAdmin']>,
  relaunchAsAdmin: () =>
    ipcRenderer.invoke('pip:relaunch-as-admin') as ReturnType<PipBridge['relaunchAsAdmin']>,
  getDeviceSpecs: () =>
    ipcRenderer.invoke('pip:get-device-specs') as ReturnType<PipBridge['getDeviceSpecs']>,
  getOnboardingDone: () =>
    ipcRenderer.invoke('pip:get-onboarding-done') as ReturnType<PipBridge['getOnboardingDone']>,
  setOnboardingDone: (done: boolean) =>
    ipcRenderer.invoke('pip:set-onboarding-done', done) as ReturnType<
      PipBridge['setOnboardingDone']
    >,
  startScan: () => ipcRenderer.invoke('pip:start-scan') as ReturnType<PipBridge['startScan']>,
  pauseScan: () => ipcRenderer.invoke('pip:pause-scan') as ReturnType<PipBridge['pauseScan']>,
  resumeScan: () => ipcRenderer.invoke('pip:resume-scan') as ReturnType<PipBridge['resumeScan']>,
  cancelScan: () => ipcRenderer.invoke('pip:cancel-scan') as ReturnType<PipBridge['cancelScan']>,
  buildPlan: (selectedIds: string[], approvedIds: string[]) =>
    ipcRenderer.invoke('pip:build-plan', selectedIds, approvedIds) as ReturnType<
      PipBridge['buildPlan']
    >,
  executePlan: (plan: Plan, dryRun: boolean, categoryLabel?: string) =>
    ipcRenderer.invoke('pip:execute-plan', plan, dryRun, categoryLabel) as ReturnType<
      PipBridge['executePlan']
    >,
  undoRun: (runId: string) =>
    ipcRenderer.invoke('pip:undo-run', runId) as ReturnType<PipBridge['undoRun']>,
  getRunHistory: () =>
    ipcRenderer.invoke('pip:get-run-history') as ReturnType<PipBridge['getRunHistory']>,
  clearRunHistory: () =>
    ipcRenderer.invoke('pip:clear-run-history') as ReturnType<PipBridge['clearRunHistory']>,
  askCompanion: (
    question: string,
    category?: string,
    recentMessages?: Array<{ role: 'user' | 'pip'; text: string }>,
    lastCleanSummary?: string
  ) =>
    ipcRenderer.invoke(
      'pip:ask-companion',
      question,
      category,
      recentMessages,
      lastCleanSummary
    ) as ReturnType<PipBridge['askCompanion']>,
  getGroqKeyStatus: () =>
    ipcRenderer.invoke('pip:get-groq-key-status') as ReturnType<PipBridge['getGroqKeyStatus']>,
  saveGroqKeys: (keys: string[]) =>
    ipcRenderer.invoke('pip:save-groq-keys', keys) as ReturnType<PipBridge['saveGroqKeys']>,
  removeGroqKey: (index: number) =>
    ipcRenderer.invoke('pip:remove-groq-key', index) as ReturnType<PipBridge['removeGroqKey']>,
  clearGroqKeys: () =>
    ipcRenderer.invoke('pip:clear-groq-keys') as ReturnType<PipBridge['clearGroqKeys']>,
  pickFolder: () => ipcRenderer.invoke('pip:pick-folder') as ReturnType<PipBridge['pickFolder']>,
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  measureFolderSize: (folderPath: string) =>
    ipcRenderer.invoke('pip:measure-folder-size', folderPath) as ReturnType<
      PipBridge['measureFolderSize']
    >,
  getTrackedFolders: () =>
    ipcRenderer.invoke('pip:get-tracked-folders') as ReturnType<PipBridge['getTrackedFolders']>,
  addCustomFolder: (label?: string) =>
    ipcRenderer.invoke('pip:add-custom-folder', label) as ReturnType<PipBridge['addCustomFolder']>,
  addCustomFolderPath: (folderPath: string, label?: string) =>
    ipcRenderer.invoke('pip:add-custom-folder-path', folderPath, label) as ReturnType<
      PipBridge['addCustomFolderPath']
    >,
  removeCustomFolder: (folderPath: string) =>
    ipcRenderer.invoke('pip:remove-custom-folder', folderPath) as ReturnType<
      PipBridge['removeCustomFolder']
    >,
  scanCustomFolder: (folderPath: string) =>
    ipcRenderer.invoke('pip:scan-custom-folder', folderPath) as ReturnType<
      PipBridge['scanCustomFolder']
    >,
  addOrganizeFolder: () =>
    ipcRenderer.invoke('pip:add-organize-folder') as ReturnType<PipBridge['addOrganizeFolder']>,
  addOrganizeFolderPath: (folderPath: string) =>
    ipcRenderer.invoke('pip:add-organize-folder-path', folderPath) as ReturnType<
      PipBridge['addOrganizeFolderPath']
    >,
  removeOrganizeFolder: (folderPath: string) =>
    ipcRenderer.invoke('pip:remove-organize-folder', folderPath) as ReturnType<
      PipBridge['removeOrganizeFolder']
    >,
  startOrganizeScan: (folders: string[]) =>
    ipcRenderer.invoke('pip:start-organize-scan', folders) as ReturnType<
      PipBridge['startOrganizeScan']
    >,
  pauseOrganizeScan: () =>
    ipcRenderer.invoke('pip:pause-organize-scan') as ReturnType<PipBridge['pauseOrganizeScan']>,
  resumeOrganizeScan: () =>
    ipcRenderer.invoke('pip:resume-organize-scan') as ReturnType<PipBridge['resumeOrganizeScan']>,
  cancelOrganizeScan: () =>
    ipcRenderer.invoke('pip:cancel-organize-scan') as ReturnType<PipBridge['cancelOrganizeScan']>,
  applyOrganizeMoves: (moves) =>
    ipcRenderer.invoke('pip:apply-organize-moves', moves) as ReturnType<
      PipBridge['applyOrganizeMoves']
    >,
  resetApp: () => ipcRenderer.invoke('pip:reset-app') as ReturnType<PipBridge['resetApp']>,
  onScanProgress: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ScanProgressEvent): void => {
      cb(payload);
    };
    ipcRenderer.on('pip:scan-progress', listener);
    return () => {
      ipcRenderer.removeListener('pip:scan-progress', listener);
    };
  },
  onScanFinding: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: Finding): void => {
      cb(payload);
    };
    ipcRenderer.on('pip:scan-finding', listener);
    return () => {
      ipcRenderer.removeListener('pip:scan-finding', listener);
    };
  },
  onCustomScanProgress: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { active: boolean; folderPath: string; currentPath: string; filesSeen: number }
    ): void => {
      cb(payload);
    };
    ipcRenderer.on('pip:custom-scan-progress', listener);
    return () => {
      ipcRenderer.removeListener('pip:custom-scan-progress', listener);
    };
  },
  onOrganizeProgress: (cb) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: OrganizeProgressEvent
    ): void => {
      cb(payload);
    };
    ipcRenderer.on('pip:organize-progress', listener);
    return () => {
      ipcRenderer.removeListener('pip:organize-progress', listener);
    };
  },
  onActionProgress: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: ActionResult): void => {
      cb(payload);
    };
    ipcRenderer.on('pip:action-progress', listener);
    return () => {
      ipcRenderer.removeListener('pip:action-progress', listener);
    };
  },
};

contextBridge.exposeInMainWorld('pip', bridge);
