import { create } from 'zustand';
import type { ExecutionSummary, Finding } from '@spotless/core';
import type { CompanionReply } from '@spotless/llm';
import type {
  DeviceSpecs,
  DriveInfo,
  GroqKeyStatus,
  OrganizeProgressEvent,
  OrganizeSuggestion,
  PipBridge,
  RunHistoryItem,
  ScanProgressEvent,
  TrackedFolders,
} from '../shared/ipc.js';

declare global {
  interface Window {
    pip?: PipBridge;
  }
}

export type AppTab = 'clean' | 'folders' | 'history' | 'settings';
export type CleanCategoryFilter = 'all' | 'system' | 'browser' | 'app-cache' | 'dev-tool';

export const SECTION_LABELS: Record<AppTab, string> = {
  clean: 'Clean',
  folders: 'Folders',
  history: 'History',
  settings: 'Settings',
};

export interface ChatMessage {
  id: string;
  role: 'user' | 'pip';
  text: string;
  replyData?: CompanionReply;
  actionDone?: boolean;
}

export interface CleanFeedback {
  active: boolean;
  scope: 'clean' | 'folders';
  label: string;
  progressPct: number;
  bytesFreed: number;
  currentItem?: string;
  currentIndex?: number;
  totalActions?: number;
  skippedCount?: number;
  emptyOrLocked?: boolean;
  done: boolean;
  runId?: string | null;
}

interface PipState {
  initialized: boolean;
  onboardingDone: boolean;
  guidanceMode: 'ask' | 'guided';
  isAdmin: boolean;
  specs: DeviceSpecs | null;
  drives: DriveInfo[];
  activeTab: AppTab;
  cleanCategoryFilter: CleanCategoryFilter;
  findings: Finding[];
  selectedIds: Set<string>;
  dismissedIds: Set<string>;

  scanning: boolean;
  scanPaused: boolean;
  scanProgress: ScanProgressEvent | null;
  lastScanAt: number | null;
  customScanProgress: {
    active: boolean;
    folderPath: string;
    currentPath: string;
    filesSeen: number;
  } | null;

  cleaningActive: boolean;
  cleaningLabel: string;
  undoingActive: boolean;
  cleanFeedback: CleanFeedback | null;
  lastSummary: ExecutionSummary | null;
  lastCleanSummaryText: string;

  itemReactions: Record<string, { loading: boolean; reply?: CompanionReply }>;

  chatOpen: boolean;
  chatLoading: boolean;
  chatSection: AppTab;
  chatMessages: ChatMessage[];

  organizeScanning: boolean;
  organizePaused: boolean;
  organizeProgress: OrganizeProgressEvent | null;
  organizeSuggestions: OrganizeSuggestion[];
  selectedOrganizeIds: Set<string>;
  organizingNow: boolean;
  organizeToast: { movedCount: number; runId: string | null; undone?: boolean } | null;

  trackedFolders: TrackedFolders;
  folderSizes: Record<string, number>;
  runHistory: RunHistoryItem[];
  groqStatus: GroqKeyStatus;
  errorMessage: string | null;

  init: () => Promise<void>;
  relaunchAsAdmin: () => Promise<void>;
  completeOnboarding: (mode?: 'ask' | 'guided') => Promise<void>;
  replayOnboarding: () => void;
  setActiveTab: (tab: AppTab) => void;
  setCleanCategoryFilter: (filter: CleanCategoryFilter) => void;
  toggleSelection: (id: string) => void;
  setIdsSelected: (ids: string[], selected: boolean) => void;

  startScan: () => Promise<void>;
  pauseScan: () => Promise<void>;
  resumeScan: () => Promise<void>;
  cancelScan: () => Promise<void>;

  cleanCategoryItems: (
    ids: string[],
    label: string,
    fromBubbleId?: string,
    scope?: 'clean' | 'folders'
  ) => Promise<void>;
  dismissCleanFeedback: () => void;
  askItemReview: (finding: Finding) => Promise<void>;
  keepFinding: (id: string) => void;

  setChatOpen: (open: boolean) => void;
  resetChat: () => void;
  sendChatMessage: (text: string) => Promise<void>;

  pickAndAddFolder: () => Promise<void>;
  addFolderByPath: (folderPath: string) => Promise<void>;
  toggleFolderClean: (folderPath: string, enabled: boolean) => Promise<void>;
  toggleFolderOrganize: (folderPath: string, enabled: boolean) => Promise<void>;
  removeTrackedFolder: (folderPath: string) => Promise<void>;
  refreshFolderSizes: () => Promise<void>;

  startOrganizeScan: () => Promise<void>;
  pauseOrganizeScan: () => Promise<void>;
  resumeOrganizeScan: () => Promise<void>;
  cancelOrganizeScan: () => Promise<void>;
  toggleOrganizeSelection: (id: string) => void;
  toggleOrganizeGroupSelection: (ids: string[]) => void;
  updateOrganizeGroupDestination: (ids: string[], destinationPath: string) => void;
  clearOrganizeSuggestions: () => void;
  applyOrganizeMoves: () => Promise<void>;
  dismissOrganizeToast: () => void;

  undoRun: (runId: string) => Promise<void>;
  clearHistory: () => Promise<void>;
  saveGroqKeys: (keys: string[]) => Promise<void>;
  removeGroqKey: (index: number) => Promise<void>;
  clearGroqKeys: () => Promise<void>;
  resetApp: () => Promise<void>;
  dismissError: () => void;
}

function makeGreeting(tab: AppTab): ChatMessage {
  const name = SECTION_LABELS[tab];
  return {
    id: `greet-${tab}-${String(Date.now())}`,
    role: 'pip',
    text: `Hello! Ask me anything about ${name}, or pick a quick question below.`,
  };
}

function isAutoSafeFinding(f: Finding, isAdmin: boolean): boolean {
  return (f.tier === 'SAFE' || f.tier === 'REGEN') && (!f.requiresAdmin || isAdmin);
}

function defaultSafeSelection(findings: Finding[], isAdmin: boolean): Set<string> {
  const next = new Set<string>();
  for (const f of findings) {
    if (isAutoSafeFinding(f, isAdmin)) next.add(f.id);
  }
  return next;
}

let cleanFeedbackTimer: ReturnType<typeof setTimeout> | null = null;

export const usePipStore = create<PipState>((set, get) => ({
  initialized: false,
  onboardingDone: true,
  guidanceMode: 'ask',
  isAdmin: false,
  specs: null,
  drives: [],
  activeTab: 'clean',
  cleanCategoryFilter: 'all',
  findings: [],
  selectedIds: new Set(),
  dismissedIds: new Set(),

  scanning: false,
  scanPaused: false,
  scanProgress: null,
  lastScanAt: null,
  customScanProgress: null,

  cleaningActive: false,
  cleaningLabel: '',
  undoingActive: false,
  cleanFeedback: null,
  lastSummary: null,
  lastCleanSummaryText: '',

  itemReactions: {},

  chatOpen: false,
  chatLoading: false,
  chatSection: 'clean',
  chatMessages: [makeGreeting('clean')],

  organizeScanning: false,
  organizePaused: false,
  organizeProgress: null,
  organizeSuggestions: [],
  selectedOrganizeIds: new Set(),
  organizingNow: false,
  organizeToast: null,

  trackedFolders: { customFolders: [], organizeFolders: [] },
  folderSizes: {},
  runHistory: [],
  groqStatus: { keyCount: 0, autoImportedFromNotes: false, maskedPreviews: [] },
  errorMessage: null,

  init: async () => {
    const bridge = window.pip;
    if (!bridge) {
      set({ initialized: true, onboardingDone: false });
      return;
    }

    bridge.onScanProgress((ev) => {
      set({ scanProgress: ev, scanPaused: ev.paused });
    });
    bridge.onScanFinding((finding) => {
      set((s) => {
        if (s.findings.some((existing) => existing.id === finding.id)) return s;
        const nextSelected = new Set(s.selectedIds);
        if (isAutoSafeFinding(finding, s.isAdmin)) {
          nextSelected.add(finding.id);
        }
        return {
          findings: [...s.findings, finding],
          selectedIds: nextSelected,
        };
      });
    });
    bridge.onOrganizeProgress((ev) => {
      set({ organizeProgress: ev, organizePaused: ev.paused });
    });
    bridge.onCustomScanProgress((ev) => {
      set({ customScanProgress: ev.active ? ev : null });
    });
    bridge.onActionProgress((ev) => {
      set((s) => {
        if (!s.cleanFeedback?.active) return s;
        const total = ev.totalActions ?? 1;
        const idx = ev.currentIndex ?? 1;
        const pct = Math.max(5, Math.min(98, Math.round((idx / total) * 100)));
        const itemName = ev.targetPath.split('\\').pop() ?? ev.targetPath;
        return {
          cleanFeedback: {
            ...s.cleanFeedback,
            progressPct: pct,
            bytesFreed: ev.bytesFreedSoFar ?? s.cleanFeedback.bytesFreed,
            currentItem: itemName,
            currentIndex: idx,
            totalActions: total,
          },
        };
      });
    });

    const [onboardingDone, isAdmin, specs, drives, trackedFolders, runHistory, groqStatus] =
      await Promise.all([
        bridge.getOnboardingDone(),
        bridge.isAdmin(),
        bridge.getDeviceSpecs(),
        bridge.getDrives(),
        bridge.getTrackedFolders(),
        bridge.getRunHistory(),
        bridge.getGroqKeyStatus(),
      ]);

    set({
      initialized: true,
      onboardingDone,
      isAdmin,
      specs,
      drives,
      trackedFolders,
      runHistory,
      groqStatus,
    });

    void get().refreshFolderSizes();

    if (onboardingDone) {
      void get().startScan();
    }
  },

  relaunchAsAdmin: async () => {
    await window.pip?.relaunchAsAdmin();
  },

  completeOnboarding: async (mode = 'ask') => {
    await window.pip?.setOnboardingDone(true);
    set({ onboardingDone: true, guidanceMode: mode });
    void get().startScan();
  },

  replayOnboarding: () => {
    set({ onboardingDone: false });
  },

  setActiveTab: (activeTab) => {
    const prevSection = get().chatSection;
    const onlyGreeting = get().chatMessages.length <= 1;
    set({
      activeTab,
      chatSection: activeTab,
      ...(onlyGreeting && prevSection !== activeTab
        ? { chatMessages: [makeGreeting(activeTab)] }
        : {}),
    });
  },

  setCleanCategoryFilter: (cleanCategoryFilter) => {
    set({ cleanCategoryFilter });
  },

  toggleSelection: (id) => {
    const next = new Set(get().selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set({ selectedIds: next });
  },

  setIdsSelected: (ids, selected) => {
    const next = new Set(get().selectedIds);
    for (const id of ids) {
      if (selected) next.add(id);
      else next.delete(id);
    }
    set({ selectedIds: next });
  },

  startScan: async () => {
    const bridge = window.pip;
    if (!bridge) return;
    if (cleanFeedbackTimer) {
      clearTimeout(cleanFeedbackTimer);
      cleanFeedbackTimer = null;
    }
    set({
      findings: [],
      selectedIds: new Set(),
      dismissedIds: new Set(),
      cleanFeedback: null,
      scanning: true,
      scanPaused: false,
      scanProgress: null,
      errorMessage: null,
    });
    try {
      const findings = await bridge.startScan();
      const [specs, drives] = await Promise.all([
        bridge.getDeviceSpecs(),
        bridge.getDrives(),
      ]);
      const isAdmin = get().isAdmin;
      set({
        findings,
        selectedIds: defaultSafeSelection(findings, isAdmin),
        scanning: false,
        scanPaused: false,
        scanProgress: null,
        lastScanAt: Date.now(),
        specs,
        drives,
      });
    } catch (err) {
      set({
        scanning: false,
        scanPaused: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  pauseScan: async () => {
    await window.pip?.pauseScan();
    set({ scanPaused: true });
  },

  resumeScan: async () => {
    await window.pip?.resumeScan();
    set({ scanPaused: false });
  },

  cancelScan: async () => {
    await window.pip?.cancelScan();
    set({
      scanning: false,
      scanPaused: false,
      scanProgress: null,
      lastScanAt: Date.now(),
    });
  },

  cleanCategoryItems: async (ids, label, fromBubbleId, scope = 'clean') => {
    const bridge = window.pip;
    if (!bridge || ids.length === 0) return;

    if (cleanFeedbackTimer) {
      clearTimeout(cleanFeedbackTimer);
      cleanFeedbackTimer = null;
    }

    set({
      cleaningActive: true,
      cleaningLabel: label,
      cleanFeedback: {
        active: true,
        scope,
        label,
        progressPct: 0,
        bytesFreed: 0,
        done: false,
      },
      errorMessage: null,
    });

    try {
      const plan = await bridge.buildPlan(ids, ids);
      const { summary, remainingFindings } = await bridge.executePlan(plan, false, label);
      const [drives, runHistory] = await Promise.all([
        bridge.getDrives(),
        bridge.getRunHistory(),
      ]);

      const visibleRemaining = remainingFindings.filter((f) => !get().dismissedIds.has(f.id));
      const remainingIdSet = new Set(visibleRemaining.map((f) => f.id));
      const nextSelected = new Set<string>();
      for (const id of get().selectedIds) {
        if (remainingIdSet.has(id)) nextSelected.add(id);
      }

      const freedMb = (summary.totalBytesFreed / 1024 ** 2).toFixed(1);
      const summaryText = `Just cleaned ${label}: freed ${freedMb} MB (${String(
        summary.succeeded
      )} cleaned, ${String(summary.skipped)} locked/in-use).`;

      const emptyOrLocked = summary.totalBytesFreed === 0;
      const pipFollowUp: ChatMessage | null = fromBubbleId
        ? {
            id: `p-done-${String(Date.now())}`,
            role: 'pip',
            text: emptyOrLocked
              ? `I checked ${label}, and nothing could be removed right now—it's already empty or currently in use by an open app.`
              : `Done! Freed ${freedMb} MB from ${label}${
                  summary.skipped > 0
                    ? ` (${String(summary.skipped)} item(s) stayed because an app is using them)`
                    : ''
                }.`,
          }
        : null;

      const latestRun = runHistory.find((r) => r.id === summary.planId) ?? null;

      set((s) => ({
        findings: visibleRemaining,
        selectedIds: nextSelected,
        lastSummary: summary,
        lastCleanSummaryText: summaryText,
        drives,
        runHistory,
        cleaningActive: false,
        cleaningLabel: '',
        cleanFeedback: {
          active: true,
          scope,
          label,
          progressPct: 100,
          bytesFreed: summary.totalBytesFreed,
          skippedCount: summary.skipped,
          emptyOrLocked,
          done: true,
          runId: latestRun?.canUndo ? latestRun.id : null,
        },
        chatMessages: fromBubbleId
          ? [
              ...s.chatMessages.map((m) =>
                m.id === fromBubbleId ? { ...m, actionDone: true } : m
              ),
              ...(pipFollowUp ? [pipFollowUp] : []),
            ]
          : s.chatMessages,
      }));

      cleanFeedbackTimer = setTimeout(() => {
        if (get().cleanFeedback?.done) {
          set({ cleanFeedback: null });
        }
      }, 9000);
    } catch (err) {
      set({
        cleaningActive: false,
        cleaningLabel: '',
        cleanFeedback: null,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  dismissCleanFeedback: () => {
    if (cleanFeedbackTimer) {
      clearTimeout(cleanFeedbackTimer);
      cleanFeedbackTimer = null;
    }
    set({ cleanFeedback: null });
  },

  askItemReview: async (finding) => {
    const bridge = window.pip;
    if (!bridge) return;

    set((s) => ({
      itemReactions: {
        ...s.itemReactions,
        [finding.id]: { loading: true },
      },
    }));

    try {
      const reply = await bridge.askCompanion(
        `Why does "${finding.path}" need my review, and is it safe for me to delete?`,
        finding.category
      );
      set((s) => ({
        itemReactions: {
          ...s.itemReactions,
          [finding.id]: { loading: false, reply },
        },
      }));
    } catch {
      set((s) => ({
        itemReactions: {
          ...s.itemReactions,
          [finding.id]: {
            loading: false,
            reply: {
              reply: `${finding.reason} Keep it if you still actively use this app or folder.`,
              recommendedActionIds: [],
              safeToClean: false,
            },
          },
        },
      }));
    }
  },

  keepFinding: (id) => {
    set((s) => {
      const nextSelected = new Set(s.selectedIds);
      nextSelected.delete(id);
      const nextDismissed = new Set(s.dismissedIds);
      nextDismissed.add(id);
      const nextReactions = Object.fromEntries(
        Object.entries(s.itemReactions).filter(([k]) => k !== id)
      );
      return {
        findings: s.findings.filter((f) => f.id !== id),
        selectedIds: nextSelected,
        dismissedIds: nextDismissed,
        itemReactions: nextReactions,
      };
    });
  },

  setChatOpen: (chatOpen) => {
    const tab = get().activeTab;
    const resetGreet = chatOpen && get().chatMessages.length <= 1;
    set({
      chatOpen,
      ...(resetGreet ? { chatSection: tab, chatMessages: [makeGreeting(tab)] } : {}),
    });
  },

  resetChat: () => {
    const tab = get().activeTab;
    set({
      chatSection: tab,
      chatMessages: [makeGreeting(tab)],
    });
  },

  sendChatMessage: async (text) => {
    const bridge = window.pip;
    const trimmed = text.trim();
    if (!trimmed) return;

    const userMsg: ChatMessage = {
      id: `u-${String(Date.now())}`,
      role: 'user',
      text: trimmed,
    };
    set((s) => ({
      chatOpen: true,
      chatLoading: true,
      chatMessages: [...s.chatMessages, userMsg],
    }));

    if (!bridge) {
      set((s) => ({
        chatLoading: false,
        chatMessages: [
          ...s.chatMessages,
          { id: `p-${String(Date.now())}`, role: 'pip', text: 'Desktop bridge is offline.' },
        ],
      }));
      return;
    }

    try {
      const { activeTab, cleanCategoryFilter } = get();
      const contextCat = activeTab === 'clean' ? cleanCategoryFilter : activeTab;
      const history = get().chatMessages.slice(-6).map((m) => ({
        role: m.role,
        text: m.text,
      }));
      const reply = await bridge.askCompanion(
        trimmed,
        contextCat,
        history,
        get().lastCleanSummaryText || undefined
      );

      set((s) => {
        let nextSelected = s.selectedIds;
        if (reply.recommendedActionIds.length > 0) {
          const validIds = new Set(s.findings.map((f) => f.id));
          const rec = reply.recommendedActionIds.filter((id) => validIds.has(id));
          if (rec.length > 0) {
            nextSelected = new Set(rec);
          }
        }
        return {
          chatLoading: false,
          selectedIds: nextSelected,
          chatMessages: [
            ...s.chatMessages,
            {
              id: `p-${String(Date.now())}`,
              role: 'pip',
              text: reply.reply,
              replyData: reply,
            },
          ],
        };
      });
    } catch (err) {
      set((s) => ({
        chatLoading: false,
        chatMessages: [
          ...s.chatMessages,
          {
            id: `p-${String(Date.now())}`,
            role: 'pip',
            text: err instanceof Error ? err.message : 'Something went wrong asking Pip.',
          },
        ],
      }));
    }
  },

  refreshFolderSizes: async () => {
    const bridge = window.pip;
    if (!bridge) return;
    const { trackedFolders, folderSizes } = get();
    const allPaths = Array.from(
      new Set([
        ...trackedFolders.customFolders.map((c) => c.path),
        ...trackedFolders.organizeFolders,
      ])
    );

    for (const p of allPaths) {
      const key = p.toLowerCase();
      if (folderSizes[key] !== undefined) continue;
      const res = await bridge.measureFolderSize(p);
      if (res.isDirectory) {
        set((s) => ({
          folderSizes: { ...s.folderSizes, [key]: res.sizeBytes },
        }));
      }
    }
  },

  pickAndAddFolder: async () => {
    const bridge = window.pip;
    if (!bridge) return;
    const picked = await bridge.pickFolder();
    if (!picked) return;
    await get().addFolderByPath(picked);
  },

  addFolderByPath: async (folderPath) => {
    const bridge = window.pip;
    if (!bridge) return;
    const check = await bridge.measureFolderSize(folderPath);
    if (!check.isDirectory) {
      set({ errorMessage: 'Please drop or choose a folder, not a single file.' });
      return;
    }

    const label = folderPath.split(/[\\/]+/).filter(Boolean).pop() ?? folderPath;
    await bridge.addCustomFolderPath(folderPath, label);
    const updated = await bridge.addOrganizeFolderPath(folderPath);
    set((s) => ({
      trackedFolders: updated,
      folderSizes: { ...s.folderSizes, [folderPath.toLowerCase()]: check.sizeBytes },
    }));

    try {
      const found = await bridge.scanCustomFolder(folderPath);
      set((s) => {
        const existingIds = new Set(s.findings.map((f) => f.id));
        const nextSelected = new Set(s.selectedIds);
        const merged = [...s.findings];
        for (const f of found) {
          if (s.dismissedIds.has(f.id) || existingIds.has(f.id)) continue;
          merged.push(f);
          existingIds.add(f.id);
          if (isAutoSafeFinding(f, s.isAdmin)) {
            nextSelected.add(f.id);
          }
        }
        return { findings: merged, selectedIds: nextSelected };
      });
    } catch (err) {
      set({ errorMessage: err instanceof Error ? err.message : String(err) });
    }
  },

  toggleFolderClean: async (folderPath, enabled) => {
    const bridge = window.pip;
    if (!bridge) return;
    if (enabled) {
      const label = folderPath.split(/[\\/]+/).filter(Boolean).pop() ?? folderPath;
      const updated = await bridge.addCustomFolderPath(folderPath, label);
      set({ trackedFolders: updated });
      try {
        const found = await bridge.scanCustomFolder(folderPath);
        set((s) => {
          const existingIds = new Set(s.findings.map((f) => f.id));
          const nextSelected = new Set(s.selectedIds);
          const merged = [...s.findings];
          for (const f of found) {
            if (s.dismissedIds.has(f.id) || existingIds.has(f.id)) continue;
            merged.push(f);
            existingIds.add(f.id);
            if (isAutoSafeFinding(f, s.isAdmin)) {
              nextSelected.add(f.id);
            }
          }
          return { findings: merged, selectedIds: nextSelected };
        });
      } catch (err) {
        set({ errorMessage: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    const updated = await bridge.removeCustomFolder(folderPath);
    const normPrefix = folderPath.toLowerCase().replace(/\\+$/, '');
    set((s) => {
      const remaining = s.findings.filter(
        (f) =>
          f.category !== 'project' ||
          (!f.path.toLowerCase().startsWith(normPrefix + '\\') &&
            f.path.toLowerCase() !== normPrefix)
      );
      const validIds = new Set(remaining.map((f) => f.id));
      const nextSelected = new Set<string>();
      for (const id of s.selectedIds) {
        if (validIds.has(id)) nextSelected.add(id);
      }
      return {
        trackedFolders: updated,
        findings: remaining,
        selectedIds: nextSelected,
      };
    });
  },

  toggleFolderOrganize: async (folderPath, enabled) => {
    const bridge = window.pip;
    if (!bridge) return;
    if (enabled) {
      const updated = await bridge.addOrganizeFolderPath(folderPath);
      set({ trackedFolders: updated });
    } else {
      const updated = await bridge.removeOrganizeFolder(folderPath);
      const normPrefix = folderPath.toLowerCase().replace(/\\+$/, '');
      set((s) => {
        const remainingSuggestions = s.organizeSuggestions.filter(
          (item) => item.currentFolder.toLowerCase() !== normPrefix
        );
        const validIds = new Set(remainingSuggestions.map((item) => item.id));
        const nextSel = new Set<string>();
        for (const id of s.selectedOrganizeIds) {
          if (validIds.has(id)) nextSel.add(id);
        }
        return {
          trackedFolders: updated,
          organizeSuggestions: remainingSuggestions,
          selectedOrganizeIds: nextSel,
        };
      });
    }
  },

  removeTrackedFolder: async (folderPath) => {
    const bridge = window.pip;
    if (!bridge) return;
    await bridge.removeCustomFolder(folderPath);
    const updated = await bridge.removeOrganizeFolder(folderPath);
    const normPrefix = folderPath.toLowerCase().replace(/\\+$/, '');
    set((s) => {
      const remaining = s.findings.filter(
        (f) =>
          f.category !== 'project' ||
          (!f.path.toLowerCase().startsWith(normPrefix + '\\') &&
            f.path.toLowerCase() !== normPrefix)
      );
      const validIds = new Set(remaining.map((f) => f.id));
      const nextSelected = new Set<string>();
      for (const id of s.selectedIds) {
        if (validIds.has(id)) nextSelected.add(id);
      }
      const remainingSuggestions = s.organizeSuggestions.filter(
        (item) => item.currentFolder.toLowerCase() !== normPrefix
      );
      const validOrgIds = new Set(remainingSuggestions.map((item) => item.id));
      const nextOrgSel = new Set<string>();
      for (const id of s.selectedOrganizeIds) {
        if (validOrgIds.has(id)) nextOrgSel.add(id);
      }
      return {
        trackedFolders: updated,
        findings: remaining,
        selectedIds: nextSelected,
        organizeSuggestions: remainingSuggestions,
        selectedOrganizeIds: nextOrgSel,
      };
    });
  },

  startOrganizeScan: async () => {
    const bridge = window.pip;
    if (!bridge) return;
    const folders = get().trackedFolders.organizeFolders;
    if (folders.length === 0) return;

    set({
      organizeSuggestions: [],
      selectedOrganizeIds: new Set(),
      organizeToast: null,
      organizeScanning: true,
      organizePaused: false,
      organizeProgress: null,
      errorMessage: null,
    });

    try {
      const suggestions = await bridge.startOrganizeScan(folders);
      const selected = new Set<string>();
      for (const s of suggestions) {
        if (!s.needsConfirmation && s.confidence >= 0.65) {
          selected.add(s.id);
        }
      }
      set({
        organizeSuggestions: suggestions,
        selectedOrganizeIds: selected,
        organizeScanning: false,
        organizePaused: false,
      });
    } catch (err) {
      set({
        organizeScanning: false,
        organizePaused: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  pauseOrganizeScan: async () => {
    await window.pip?.pauseOrganizeScan();
    set({ organizePaused: true });
  },

  resumeOrganizeScan: async () => {
    await window.pip?.resumeOrganizeScan();
    set({ organizePaused: false });
  },

  cancelOrganizeScan: async () => {
    await window.pip?.cancelOrganizeScan();
    set({ organizeScanning: false, organizePaused: false, organizeProgress: null });
  },

  toggleOrganizeSelection: (id) => {
    const next = new Set(get().selectedOrganizeIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    set({ selectedOrganizeIds: next });
  },

  toggleOrganizeGroupSelection: (ids) => {
    const next = new Set(get().selectedOrganizeIds);
    const allChecked = ids.length > 0 && ids.every((id) => next.has(id));
    for (const id of ids) {
      if (allChecked) next.delete(id);
      else next.add(id);
    }
    set({ selectedOrganizeIds: next });
  },

  updateOrganizeGroupDestination: (ids, destinationPath) => {
    const idSet = new Set(ids);
    set((s) => ({
      organizeSuggestions: s.organizeSuggestions.map((item) =>
        idSet.has(item.id) ? { ...item, suggestedFolder: destinationPath } : item
      ),
    }));
  },

  clearOrganizeSuggestions: () => {
    set({
      organizeSuggestions: [],
      selectedOrganizeIds: new Set(),
      organizeToast: null,
    });
  },

  applyOrganizeMoves: async () => {
    const bridge = window.pip;
    if (!bridge) return;
    const chosen = get().organizeSuggestions.filter((s) =>
      get().selectedOrganizeIds.has(s.id)
    );
    if (chosen.length === 0) return;

    set({ organizingNow: true, errorMessage: null });
    try {
      const summary = await bridge.applyOrganizeMoves(
        chosen.map((c) => ({
          sourcePath: c.sourcePath,
          destinationDir: c.suggestedFolder,
          reason: c.friendlyReason,
          sizeBytes: c.sizeBytes,
        }))
      );
      const runHistory = await bridge.getRunHistory();
      const latestRun = runHistory.find((r) => r.id === summary.planId) ?? runHistory[0] ?? null;

      set({
        lastSummary: summary,
        runHistory,
        organizingNow: false,
        organizeSuggestions: [],
        selectedOrganizeIds: new Set(),
        organizeToast: {
          movedCount: summary.succeeded,
          runId: latestRun?.canUndo ? latestRun.id : null,
        },
      });
    } catch (err) {
      set({
        organizingNow: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  dismissOrganizeToast: () => {
    set({ organizeToast: null });
  },

  undoRun: async (runId) => {
    const bridge = window.pip;
    if (!bridge) return;
    set({ undoingActive: true });
    try {
      await bridge.undoRun(runId);
      const [drives, runHistory] = await Promise.all([
        bridge.getDrives(),
        bridge.getRunHistory(),
      ]);
      set((s) => ({
        drives,
        runHistory,
        undoingActive: false,
        cleanFeedback:
          s.cleanFeedback?.runId === runId
            ? { ...s.cleanFeedback, runId: null }
            : s.cleanFeedback,
        organizeToast:
          s.organizeToast?.runId === runId
            ? { ...s.organizeToast, runId: null, undone: true }
            : s.organizeToast,
      }));
    } catch (err) {
      set({
        undoingActive: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      });
    }
  },

  clearHistory: async () => {
    await window.pip?.clearRunHistory();
    set({ runHistory: [] });
  },

  saveGroqKeys: async (keys) => {
    const bridge = window.pip;
    if (!bridge) return;
    const groqStatus = await bridge.saveGroqKeys(keys);
    set({ groqStatus });
  },

  removeGroqKey: async (index) => {
    const bridge = window.pip;
    if (!bridge) return;
    const groqStatus = await bridge.removeGroqKey(index);
    set({ groqStatus });
  },

  clearGroqKeys: async () => {
    const bridge = window.pip;
    if (!bridge) return;
    const groqStatus = await bridge.clearGroqKeys();
    set({ groqStatus });
  },

  resetApp: async () => {
    const bridge = window.pip;
    if (!bridge) return;
    await bridge.resetApp();
    const [trackedFolders, runHistory, groqStatus] = await Promise.all([
      bridge.getTrackedFolders(),
      bridge.getRunHistory(),
      bridge.getGroqKeyStatus(),
    ]);
    set({
      onboardingDone: false,
      activeTab: 'clean',
      cleanCategoryFilter: 'all',
      findings: [],
      selectedIds: new Set(),
      dismissedIds: new Set(),
      lastScanAt: null,
      organizeSuggestions: [],
      selectedOrganizeIds: new Set(),
      organizeToast: null,
      trackedFolders,
      folderSizes: {},
      runHistory,
      groqStatus,
      chatMessages: [makeGreeting('clean')],
    });
  },

  dismissError: () => {
    set({ errorMessage: null });
  },
}));
