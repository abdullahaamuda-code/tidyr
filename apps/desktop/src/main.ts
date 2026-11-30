import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { app, BrowserWindow, dialog, ipcMain, Menu, safeStorage } from 'electron';
import {
  approvePlan,
  AuditLog,
  buildPurgePlan,
  computePlanHash,
  createAppCacheScanner,
  createBrowserScanner,
  createDevToolScanner,
  createSystemScanner,
  ElevatedHelper,
  Executor,
  LeftoverScanner,
  loadProtectedConfig,
  makeFindingId,
  measurePath,
  ProjectScanner,
  resolveCollisionSafeDest,
  SafetyGate,
  SpotlessDb,
  UndoJournal,
  type Action,
  type Finding,
  type Plan,
} from '@spotless/core';
import { GroqClient } from '@spotless/llm';
import type {
  CustomFolderEntry,
  DeviceSpecs,
  DriveInfo,
  GroqKeyStatus,
  OrganizeSuggestion,
  RunHistoryItem,
  TrackedFolders,
} from './shared/ipc.js';

let mainWindow: BrowserWindow | null = null;
let lastFindings: Finding[] = [];

class PauseGate {
  private paused = false;
  private resumeResolvers: Array<() => void> = [];

  public isPaused(): boolean {
    return this.paused;
  }

  public pause(): void {
    this.paused = true;
  }

  public resume(): void {
    this.paused = false;
    for (const r of this.resumeResolvers.splice(0)) r();
  }

  public async waitIfPaused(signal?: AbortSignal): Promise<void> {
    while (this.paused && !signal?.aborted) {
      await new Promise<void>((resolve) => {
        this.resumeResolvers.push(resolve);
        if (signal) {
          signal.addEventListener(
            'abort',
            () => {
              resolve();
            },
            { once: true }
          );
        }
      });
    }
  }
}

let currentScanAbort: AbortController | null = null;
let currentScanPause = new PauseGate();
let currentOrgAbort: AbortController | null = null;
let currentOrgPause = new PauseGate();

function getAppDataDir(): string {
  return path.join(
    process.env['LOCALAPPDATA'] ?? path.join(os.homedir(), 'AppData', 'Local'),
    'Pip'
  );
}

function getRulesDir(): string {
  const packagedRules = path.join(import.meta.dirname, 'rules');
  if (fsSync.existsSync(packagedRules)) return packagedRules;
  return path.resolve(import.meta.dirname, '../../../packages/rules/rules');
}

function broadcast(channel: string, payload: unknown): void {
  mainWindow?.webContents.send(channel, payload);
}

async function getWindowsDrives(): Promise<DriveInfo[]> {
  const drives: DriveInfo[] = [];
  for (const letter of ['C', 'D', 'E', 'F']) {
    const mount = `${letter}:\\`;
    try {
      const stats = await fs.statfs(mount);
      const totalBytes = stats.blocks * stats.bsize;
      const freeBytes = stats.bfree * stats.bsize;
      drives.push({
        mount,
        totalBytes,
        freeBytes,
        usedBytes: totalBytes - freeBytes,
      });
    } catch {
      // Drive not present
    }
  }
  return drives;
}

function maskKey(key: string): string {
  if (key.length <= 10) return 'gsk_••••';
  return `${key.slice(0, 7)}••••${key.slice(-4)}`;
}

const GENERAL_CACHE_DIR_NAMES = new Set(['cache', 'temp', 'tmp', 'logs', '.cache']);

async function scanGeneralCacheSubfolders(
  rootDir: string,
  label: string,
  signal: AbortSignal
): Promise<Finding[]> {
  const out: Finding[] = [];
  const entries = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (signal.aborted) break;
    if (!e.isDirectory() || e.isSymbolicLink() || e.name === '.git') continue;
    if (!GENERAL_CACHE_DIR_NAMES.has(e.name.toLowerCase())) continue;

    const full = path.join(rootDir, e.name);
    const stats = await measurePath(full, { signal });
    if (!stats || stats.sizeBytes === 0) continue;

    out.push({
      id: makeFindingId(`custom-${label}`, full),
      path: full,
      sizeBytes: stats.sizeBytes,
      kind: 'directory',
      category: 'project',
      ruleId: 'custom-folder-cache',
      tier: 'SAFE',
      reason: `Cache/temp folder inside "${label}".`,
      regenCost: 'low',
      requiresAdmin: false,
      preChecks: [],
      lastModified: new Date(stats.latestMtimeMs).toISOString(),
      meta: { ruleName: `${label}: ${e.name}`, folderLabel: label },
    });
  }
  return out;
}

function createMainWindow(): void {
  Menu.setApplicationMenu(null);
  const iconCandidate = path.join(import.meta.dirname, '../build/icon.ico');
  mainWindow = new BrowserWindow({
    width: 1260,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#101216',
    title: 'Tidyr',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#101216',
      symbolColor: '#a1a9b5',
      height: 40,
    },
    ...(fsSync.existsSync(iconCandidate) ? { icon: iconCandidate } : {}),
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (!app.isPackaged) {
    mainWindow.webContents.on('before-input-event', (_event, input) => {
      if (
        input.type === 'keyDown' &&
        (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))
      ) {
        mainWindow?.webContents.toggleDevTools();
      }
    });
  }

  const devUrl = process.env['VITE_DEV_SERVER_URL'];
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(import.meta.dirname, 'renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function registerIpc(): void {
  const appDataDir = getAppDataDir();
  const store = new SpotlessDb(path.join(appDataDir, 'pip.db'));
  const auditLog = new AuditLog(path.join(appDataDir, 'logs', 'audit.jsonl'));
  const undoJournal = new UndoJournal(store);
  const keysFile = path.join(appDataDir, 'groq-keys.enc');
  let autoImportedFromNotes = false;

  store.db.exec(`
    CREATE TABLE IF NOT EXISTS run_history (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      phase TEXT NOT NULL,
      category_label TEXT NOT NULL,
      total_bytes_freed INTEGER NOT NULL,
      item_count INTEGER NOT NULL,
      can_undo INTEGER NOT NULL DEFAULT 0
    );
  `);

  function getSetting<T>(key: string, fallback: T): T {
    const row = store.db
      .prepare('SELECT value_json FROM settings_meta WHERE key = ?')
      .get(key) as { value_json: string } | undefined;
    if (!row) return fallback;
    try {
      return JSON.parse(row.value_json) as T;
    } catch {
      return fallback;
    }
  }

  function setSetting(key: string, value: unknown): void {
    store.db
      .prepare(
        `INSERT INTO settings_meta (key, value_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(value), new Date().toISOString());
  }

  async function writeEncryptedKeys(keys: string[]): Promise<string[]> {
    const deduped = Array.from(
      new Set(keys.map((k) => k.trim()).filter((k) => k.length > 0))
    );
    await fs.mkdir(appDataDir, { recursive: true });
    const payload = JSON.stringify(deduped);
    const out = safeStorage.isEncryptionAvailable()
      ? safeStorage.encryptString(payload)
      : Buffer.from(payload, 'utf8');
    await fs.writeFile(keysFile, out);
    return deduped;
  }

  async function loadGroqKeys(): Promise<string[]> {
    try {
      const buf = await fs.readFile(keysFile);
      const raw = safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(buf)
        : buf.toString('utf8');
      const parsed = JSON.parse(raw) as string[];
      if (parsed.length > 0) return parsed;
    } catch {
      // No encrypted keys file yet
    }
    return [];
  }

  function buildGroqStatus(keys: string[]): GroqKeyStatus {
    return {
      keyCount: keys.length,
      autoImportedFromNotes,
      maskedPreviews: keys.map(maskKey),
    };
  }

  function getTrackedFoldersState(): TrackedFolders {
    return {
      customFolders: getSetting<CustomFolderEntry[]>('custom_clean_folders', []),
      organizeFolders: getSetting<string[]>('tracked_organize_folders', []),
    };
  }

  async function pickFolderNative(): Promise<string | null> {
    const opts: Electron.OpenDialogOptions = {
      properties: ['openDirectory'],
      title: 'Choose folder',
    };
    const res = mainWindow
      ? await dialog.showOpenDialog(mainWindow, opts)
      : await dialog.showOpenDialog(opts);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0] ?? null;
  }

  const execFileAsync = promisify(execFile);

  ipcMain.handle('pip:get-drives', () => getWindowsDrives());

  ipcMain.handle('pip:is-admin', async () => {
    try {
      await execFileAsync('net.exe', ['session'], { windowsHide: true, timeout: 3000 });
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('pip:relaunch-as-admin', async () => {
    const exe = process.execPath;
    const devArgs = app.isPackaged
      ? []
      : process.argv.slice(1).filter((a) => !a.startsWith('--'));
    const argListPart =
      devArgs.length > 0
        ? ` -ArgumentList ${devArgs.map((a) => `'${a.replace(/'/g, "''")}'`).join(', ')}`
        : '';
    const cmd = `Start-Process -FilePath '${exe.replace(/'/g, "''")}'${argListPart} -Verb RunAs`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', cmd], {
      timeout: 60_000,
    });
    app.quit();
  });

  ipcMain.handle('pip:get-device-specs', async (): Promise<DeviceSpecs> => {
    const drives = await getWindowsDrives();
    const primary = drives[0] ?? { totalBytes: 0, freeBytes: 0, usedBytes: 0 };
    const cpus = os.cpus();
    const reclaimable = lastFindings.reduce((s, f) => s + f.sizeBytes, 0);
    return {
      hostname: os.hostname(),
      osCaption: `Windows 11 (${os.release()})`,
      cpuModel: cpus[0]?.model.trim() ?? 'Multi-core Processor',
      cpuCores: cpus.length,
      totalRamBytes: os.totalmem(),
      freeRamBytes: os.freemem(),
      totalDiskBytes: primary.totalBytes,
      freeDiskBytes: primary.freeBytes,
      usedDiskBytes: primary.usedBytes,
      estimatedReclaimableBytes: reclaimable > 0 ? reclaimable : 35 * 1024 ** 3,
    };
  });

  ipcMain.handle('pip:get-onboarding-done', () =>
    getSetting<boolean>('onboarding_done', false)
  );

  ipcMain.handle('pip:set-onboarding-done', (_event, done: boolean) => {
    setSetting('onboarding_done', done);
  });

  ipcMain.handle('pip:start-scan', async () => {
    currentScanAbort?.abort();
    currentScanAbort = new AbortController();
    currentScanPause = new PauseGate();

    const rulesDir = getRulesDir();
    const tracked = getTrackedFoldersState();
    const downloadsDir = path.join(os.homedir(), 'Downloads');
    const signal = currentScanAbort.signal;
    const isScanAborted = (): boolean => signal.aborted;

    const baseScanners = [
      createSystemScanner(),
      createBrowserScanner(),
      createAppCacheScanner(),
      createDevToolScanner(),
      new LeftoverScanner(),
    ];

    lastFindings = [];
    const seenIds = new Set<string>();
    const scanCtx = {
      rulesDir,
      leftoverRoots: [downloadsDir],
      signal,
      onProgress: (ev: { scannerId: string; currentPath: string; filesSeen: number }) => {
        void currentScanPause.waitIfPaused(signal);
        broadcast('pip:scan-progress', {
          ...ev,
          paused: currentScanPause.isPaused(),
        });
      },
    };

    const emitFinding = (f: Finding): void => {
      if (f.sizeBytes <= 0 || seenIds.has(f.id)) return;
      seenIds.add(f.id);
      lastFindings.push(f);
      broadcast('pip:scan-finding', f);
    };

    for (const scanner of baseScanners) {
      if (isScanAborted()) break;
      await currentScanPause.waitIfPaused(signal);
      for await (const f of scanner.scan(scanCtx)) {
        if (isScanAborted()) break;
        await currentScanPause.waitIfPaused(signal);
        emitFinding(f);
      }
    }

    // Scan each user-configured Custom Folder (ProjectScanner + general cache subfolders; skip deep LeftoverScanner walk)
    const projScanner = new ProjectScanner();
    for (const custom of tracked.customFolders) {
      if (isScanAborted()) break;
      await currentScanPause.waitIfPaused(signal);

      for await (const f of projScanner.scan({
        rulesDir,
        projectsRoot: custom.path,
        signal,
        onProgress: (ev) => {
          broadcast('pip:scan-progress', {
            ...ev,
            scannerId: custom.label,
            paused: currentScanPause.isPaused(),
          });
        },
      })) {
        if (isScanAborted()) break;
        await currentScanPause.waitIfPaused(signal);
        emitFinding({
          ...f,
          meta: { ...f.meta, folderLabel: custom.label },
        });
      }

      const generalCaches = await scanGeneralCacheSubfolders(custom.path, custom.label, signal);
      for (const f of generalCaches) {
        emitFinding(f);
      }
    }

    return lastFindings;
  });

  ipcMain.handle('pip:pause-scan', () => {
    currentScanPause.pause();
    broadcast('pip:scan-progress', {
      scannerId: 'paused',
      currentPath: 'Scan paused',
      filesSeen: 0,
      paused: true,
    });
  });

  ipcMain.handle('pip:resume-scan', () => {
    currentScanPause.resume();
  });

  ipcMain.handle('pip:cancel-scan', () => {
    currentScanAbort?.abort();
    currentScanPause.resume();
    currentScanAbort = null;
  });

  ipcMain.handle(
    'pip:build-plan',
    (_event, selectedIds: string[], approvedIds: string[]) => {
      return buildPurgePlan(lastFindings, {
        selectedIds: new Set(selectedIds),
        explicitlyApprovedIds: new Set(approvedIds),
      });
    }
  );

  ipcMain.handle(
    'pip:execute-plan',
    async (_event, plan: Plan, dryRun: boolean, categoryLabel: string = 'Selected items') => {
      const protectedConfig = await loadProtectedConfig(getRulesDir());
      const safetyGate = new SafetyGate({ protectedConfig });
      const helper = new ElevatedHelper({ safetyGate, secret: 'local-session' });
      const executor = new Executor({
        safetyGate,
        auditLog,
        undoJournal,
        commandRunner: async (action) => {
          await helper.runCommandAction(action);
        },
        onProgress: (ev) => {
          broadcast('pip:action-progress', ev);
        },
      });

      const finalPlan = dryRun ? plan : approvePlan(plan);
      const summary = await executor.execute(finalPlan, { dryRun });

      if (!dryRun) {
        const resultByPath = new Map(summary.results.map((r) => [r.targetPath, r]));
        const nextFindings: Finding[] = [];

        for (const f of lastFindings) {
          const res = resultByPath.get(f.path);
          if (!res) {
            nextFindings.push(f);
            continue;
          }
          if (f.kind === 'command') {
            if (res.status !== 'success') nextFindings.push(f);
            continue;
          }
          const updatedStats = await measurePath(f.path);
          if (!updatedStats || updatedStats.sizeBytes <= 0) {
            continue;
          }
          nextFindings.push({ ...f, sizeBytes: updatedStats.sizeBytes });
        }
        lastFindings = nextFindings;

        if (summary.succeeded > 0 && summary.totalBytesFreed > 0) {
          const hasUndoable = undoJournal.listByRun(finalPlan.id).length > 0;
          store.db
            .prepare(
              `INSERT OR REPLACE INTO run_history
               (id, created_at, phase, category_label, total_bytes_freed, item_count, can_undo)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              finalPlan.id,
              new Date().toISOString(),
              finalPlan.phase,
              categoryLabel,
              summary.totalBytesFreed,
              summary.succeeded,
              hasUndoable ? 1 : 0
            );
        }
      }

      return { summary, remainingFindings: lastFindings };
    }
  );

  ipcMain.handle('pip:undo-run', async (_event, runId: string) => {
    const protectedConfig = await loadProtectedConfig(getRulesDir());
    const safetyGate = new SafetyGate({ protectedConfig });
    const executor = new Executor({ safetyGate, auditLog, undoJournal });
    const res = await executor.undoRun(runId);
    if (res.restored > 0) {
      store.db.prepare('UPDATE run_history SET can_undo = 0 WHERE id = ?').run(runId);
    }
    return res;
  });

  ipcMain.handle('pip:get-run-history', (): RunHistoryItem[] => {
    const rows = store.db
      .prepare('SELECT * FROM run_history ORDER BY created_at DESC LIMIT 50')
      .all() as Array<{
      id: string;
      created_at: string;
      phase: string;
      category_label: string;
      total_bytes_freed: number;
      item_count: number;
      can_undo: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      phase: r.phase === 'organize' ? 'organize' : 'purge',
      categoryLabel: r.category_label,
      totalBytesFreed: r.total_bytes_freed,
      itemCount: r.item_count,
      canUndo: r.can_undo === 1,
    }));
  });

  ipcMain.handle('pip:clear-run-history', () => {
    store.db.exec('DELETE FROM run_history;');
  });

  const SCANNABLE_CATEGORIES = new Set([
    'system',
    'browser',
    'app-cache',
    'dev-tool',
    'project',
    'leftover',
  ]);

  const FRIENDLY_CATEGORY_NAMES: Record<string, string> = {
    clean: 'Clean',
    all: 'All Junk',
    system: 'System',
    browser: 'Browsers',
    'app-cache': 'App Caches',
    'dev-tool': 'Dev Tools',
    project: 'Custom Folders',
    folders: 'Folders',
    organize: 'Organize',
    history: 'History',
    settings: 'Settings',
    guide: 'Help',
  };

  ipcMain.handle(
    'pip:ask-companion',
    async (
      _event,
      question: string,
      category?: string,
      recentMessages?: Array<{ role: 'user' | 'pip'; text: string }>,
      lastCleanSummary?: string
    ) => {
      const keys = await loadGroqKeys();
      const client = new GroqClient({ keys });
      const normCat = category?.toLowerCase().trim() ?? 'all';
      const scoped = SCANNABLE_CATEGORIES.has(normCat)
        ? lastFindings.filter((f) => f.category === normCat)
        : lastFindings;

      const findingsContext = scoped.map((f) => ({
        id: f.id,
        name:
          typeof f.meta['ruleName'] === 'string'
            ? f.meta['ruleName']
            : path.basename(f.path),
        path: f.path,
        sizeBytes: f.sizeBytes,
        tier: f.tier,
        reason: f.reason,
      }));

      return client.askCompanion({
        question,
        category: FRIENDLY_CATEGORY_NAMES[normCat] ?? category ?? 'All Junk',
        ...(recentMessages ? { recentMessages } : {}),
        ...(lastCleanSummary ? { lastCleanSummary } : {}),
        findingsContext,
      });
    }
  );

  ipcMain.handle('pip:get-groq-key-status', async () => {
    const keys = await loadGroqKeys();
    return buildGroqStatus(keys);
  });

  ipcMain.handle('pip:save-groq-keys', async (_event, keys: string[]) => {
    const existing = await loadGroqKeys();
    const merged = await writeEncryptedKeys([...existing, ...keys]);
    autoImportedFromNotes = false;
    return buildGroqStatus(merged);
  });

  ipcMain.handle('pip:remove-groq-key', async (_event, index: number) => {
    const existing = await loadGroqKeys();
    const next = existing.filter((_, i) => i !== index);
    const saved = await writeEncryptedKeys(next);
    autoImportedFromNotes = false;
    return buildGroqStatus(saved);
  });

  ipcMain.handle('pip:clear-groq-keys', async () => {
    setSetting('groq_auto_import_done', true);
    autoImportedFromNotes = false;
    await writeEncryptedKeys([]);
    return buildGroqStatus([]);
  });

  ipcMain.handle('pip:pick-folder', () => pickFolderNative());

  ipcMain.handle('pip:measure-folder-size', async (_event, folderPath: string) => {
    try {
      const st = await fs.lstat(folderPath);
      if (!st.isDirectory()) {
        return { isDirectory: false, sizeBytes: 0 };
      }
      const stats = await measurePath(folderPath);
      return { isDirectory: true, sizeBytes: stats?.sizeBytes ?? 0 };
    } catch {
      return { isDirectory: false, sizeBytes: 0 };
    }
  });

  ipcMain.handle('pip:get-tracked-folders', () => getTrackedFoldersState());

  function addCustomFolderInternal(folder: string, label?: string): TrackedFolders {
    const state = getTrackedFoldersState();
    const cleanLabel = label?.trim() || path.basename(folder) || folder;
    if (!state.customFolders.some((c) => c.path.toLowerCase() === folder.toLowerCase())) {
      setSetting('custom_clean_folders', [
        ...state.customFolders,
        { label: cleanLabel, path: folder },
      ]);
    }
    return getTrackedFoldersState();
  }

  ipcMain.handle('pip:add-custom-folder', async (_event, label?: string) => {
    const folder = await pickFolderNative();
    if (!folder) return getTrackedFoldersState();
    return addCustomFolderInternal(folder, label);
  });

  ipcMain.handle(
    'pip:add-custom-folder-path',
    async (_event, folderPath: string, label?: string) => {
      try {
        const st = await fs.lstat(folderPath);
        if (!st.isDirectory()) return getTrackedFoldersState();
      } catch {
        return getTrackedFoldersState();
      }
      return addCustomFolderInternal(folderPath, label);
    }
  );

  ipcMain.handle('pip:remove-custom-folder', (_event, folderPath: string) => {
    const state = getTrackedFoldersState();
    const normPrefix = folderPath.toLowerCase().replace(/\\+$/, '');
    lastFindings = lastFindings.filter(
      (f) =>
        f.category !== 'project' ||
        (!f.path.toLowerCase().startsWith(normPrefix + '\\') &&
          f.path.toLowerCase() !== normPrefix)
    );
    setSetting(
      'custom_clean_folders',
      state.customFolders.filter((c) => c.path.toLowerCase() !== folderPath.toLowerCase())
    );
    return getTrackedFoldersState();
  });

  ipcMain.handle('pip:scan-custom-folder', async (_event, folderPath: string) => {
    const scanner = new ProjectScanner();
    const found: Finding[] = [];
    const rulesDir = getRulesDir();
    broadcast('pip:custom-scan-progress', {
      active: true,
      folderPath,
      currentPath: folderPath,
      filesSeen: 0,
    });
    for await (const f of scanner.scan({
      rulesDir,
      projectsRoot: folderPath,
      onProgress: (p) => {
        broadcast('pip:custom-scan-progress', {
          active: true,
          folderPath,
          currentPath: p.currentPath,
          filesSeen: p.filesSeen,
        });
      },
    })) {
      found.push(f);
    }
    const existingIds = new Set(lastFindings.map((item) => item.id));
    for (const f of found) {
      if (!existingIds.has(f.id)) {
        lastFindings.push(f);
        existingIds.add(f.id);
      }
    }
    broadcast('pip:custom-scan-progress', {
      active: false,
      folderPath,
      currentPath: 'Done',
      filesSeen: found.length,
    });
    return found;
  });

  function addOrganizeFolderInternal(folder: string): TrackedFolders {
    const state = getTrackedFoldersState();
    if (!state.organizeFolders.some((p) => p.toLowerCase() === folder.toLowerCase())) {
      setSetting('tracked_organize_folders', [...state.organizeFolders, folder]);
    }
    return getTrackedFoldersState();
  }

  ipcMain.handle('pip:add-organize-folder', async () => {
    const folder = await pickFolderNative();
    if (!folder) return getTrackedFoldersState();
    return addOrganizeFolderInternal(folder);
  });

  ipcMain.handle('pip:add-organize-folder-path', async (_event, folderPath: string) => {
    try {
      const st = await fs.lstat(folderPath);
      if (!st.isDirectory()) return getTrackedFoldersState();
    } catch {
      return getTrackedFoldersState();
    }
    return addOrganizeFolderInternal(folderPath);
  });

  ipcMain.handle('pip:remove-organize-folder', (_event, folderPath: string) => {
    const state = getTrackedFoldersState();
    setSetting(
      'tracked_organize_folders',
      state.organizeFolders.filter((p) => p.toLowerCase() !== folderPath.toLowerCase())
    );
    return getTrackedFoldersState();
  });

  ipcMain.handle('pip:start-organize-scan', async (_event, folders: string[]) => {
    currentOrgAbort?.abort();
    currentOrgAbort = new AbortController();
    currentOrgPause = new PauseGate();
    const signal = currentOrgAbort.signal;
    const isAborted = (): boolean => signal.aborted;

    const protectedConfig = await loadProtectedConfig(getRulesDir());
    const safetyGate = new SafetyGate({ protectedConfig });

    // Discover destination folders under user home
    const userHome = os.homedir();
    const existingFolders: Array<{
      path: string;
      name: string;
      parent: string;
      sampleFiles: string[];
    }> = [];

    for (const rootName of ['Documents', 'Pictures', 'Videos', 'Music', 'Desktop']) {
      const rootDir = path.join(userHome, rootName);
      try {
        const entries = await fs.readdir(rootDir, { withFileTypes: true });
        existingFolders.push({
          path: rootDir,
          name: rootName,
          parent: userHome,
          sampleFiles: entries
            .filter((e) => e.isFile())
            .slice(0, 5)
            .map((e) => e.name),
        });
        for (const sub of entries) {
          if (!sub.isDirectory() || sub.isSymbolicLink() || sub.name.startsWith('.')) continue;
          const subPath = path.join(rootDir, sub.name);
          const subEntries = await fs.readdir(subPath, { withFileTypes: true }).catch(() => []);
          existingFolders.push({
            path: subPath,
            name: sub.name,
            parent: rootDir,
            sampleFiles: subEntries
              .filter((e) => e.isFile())
              .slice(0, 5)
              .map((e) => e.name),
          });
        }
      } catch {
        // Root absent
      }
    }

    const scatteredItems: Array<{
      id: string;
      name: string;
      ext: string;
      sizeBytes: number;
      currentFolder: string;
      fullPath: string;
    }> = [];

    async function collectOrganizeItems(dirPath: string, depth: number): Promise<void> {
      if (isAborted()) return;
      await currentOrgPause.waitIfPaused(signal);

      broadcast('pip:organize-progress', {
        currentFolder: dirPath,
        filesAnalyzed: scatteredItems.length,
        totalFiles: scatteredItems.length,
        paused: currentOrgPause.isPaused(),
      });

      const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (isAborted()) break;
        await currentOrgPause.waitIfPaused(signal);
        if (entry.isSymbolicLink() || entry.name === '.git') continue;

        const fullPath = path.join(dirPath, entry.name);
        try {
          safetyGate.validatePath(fullPath);
        } catch {
          continue;
        }

        if (entry.isDirectory()) {
          if (depth === 0) {
            // Register the top-level folder itself as a single item to move (do not emit its inner files separately)
            const stats = await measurePath(fullPath, { signal });
            scatteredItems.push({
              id: `org-${crypto.randomUUID().slice(0, 8)}`,
              name: entry.name,
              ext: '(folder)',
              sizeBytes: stats?.sizeBytes ?? 0,
              currentFolder: dirPath,
              fullPath,
            });
          }
          continue;
        }

        if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (ext === '.lnk' || ext === '.url') continue;
          const st = await fs.lstat(fullPath).catch(() => null);
          if (!st) continue;
          scatteredItems.push({
            id: `org-${crypto.randomUUID().slice(0, 8)}`,
            name: entry.name,
            ext: ext || '(file)',
            sizeBytes: st.size,
            currentFolder: dirPath,
            fullPath,
          });
        }
      }
    }

    for (const folder of folders) {
      await collectOrganizeItems(folder, 0);
    }

    if (isAborted() || scatteredItems.length === 0) return [];

    const keys = await loadGroqKeys();
    const client = new GroqClient({ keys });
    const suggestions: OrganizeSuggestion[] = [];
    const byId = new Map(scatteredItems.map((f) => [f.id, f]));

    for (let i = 0; i < scatteredItems.length; i += 60) {
      if (isAborted()) break;
      await currentOrgPause.waitIfPaused(signal);
      const batch = scatteredItems.slice(i, i + 60);

      broadcast('pip:organize-progress', {
        currentFolder: 'Pip is reading folder & file names with AI…',
        filesAnalyzed: i,
        totalFiles: scatteredItems.length,
        paused: currentOrgPause.isPaused(),
      });

      const aiItems = await client.inferFolderOrganization({
        targetFolders: folders,
        existingFolders,
        scatteredFiles: batch.map((b) => ({
          id: b.id,
          name: b.name,
          ext: b.ext,
          sizeBytes: b.sizeBytes,
          currentFolder: b.currentFolder,
        })),
      });

      for (const item of aiItems) {
        const src = byId.get(item.id);
        if (!src) continue;
        const cleaned = item.suggestedFolder
          .trim()
          .replace(/\\\\/g, '\\')
          .replace(/^[A-Za-z]:\\+~\\+/i, '')
          .replace(/^[A-Za-z]:~[\\/]?/i, '')
          .replace(/^~[\\/]?/, '')
          .replace(/^[A-Za-z]:\\(Documents|Pictures|Videos|Music|Downloads|Desktop)(?=\\|$)/i, '$1');
        const resolvedDest = path.isAbsolute(cleaned)
          ? cleaned
          : path.join(userHome, cleaned);

        suggestions.push({
          id: src.id,
          fileName: src.name,
          sourcePath: src.fullPath,
          currentFolder: src.currentFolder,
          suggestedFolder: resolvedDest,
          confidence: item.confidence,
          friendlyReason: item.friendlyReason,
          needsConfirmation: item.needsConfirmation || item.confidence < 0.6,
          sizeBytes: src.sizeBytes,
        });
      }
    }

    broadcast('pip:organize-progress', {
      currentFolder: 'Done',
      filesAnalyzed: scatteredItems.length,
      totalFiles: scatteredItems.length,
      paused: false,
    });

    return suggestions;
  });

  ipcMain.handle('pip:pause-organize-scan', () => {
    currentOrgPause.pause();
    broadcast('pip:organize-progress', {
      currentFolder: 'Paused',
      filesAnalyzed: 0,
      totalFiles: 0,
      paused: true,
    });
  });

  ipcMain.handle('pip:resume-organize-scan', () => {
    currentOrgPause.resume();
  });

  ipcMain.handle('pip:cancel-organize-scan', () => {
    currentOrgAbort?.abort();
    currentOrgPause.resume();
    currentOrgAbort = null;
  });

  ipcMain.handle(
    'pip:apply-organize-moves',
    async (
      _event,
      moves: Array<{ sourcePath: string; destinationDir: string; reason: string; sizeBytes: number }>
    ) => {
      const protectedConfig = await loadProtectedConfig(getRulesDir());
      const safetyGate = new SafetyGate({ protectedConfig });
      const executor = new Executor({
        safetyGate,
        auditLog,
        undoJournal,
        onProgress: (ev) => {
          broadcast('pip:action-progress', ev);
        },
      });

      const actions: Action[] = [];
      for (const m of moves) {
        const destFile = await resolveCollisionSafeDest(
          m.destinationDir,
          path.basename(m.sourcePath)
        );
        actions.push({
          id: `orgmove-${crypto.randomUUID().slice(0, 8)}`,
          type: 'move',
          targetPath: m.sourcePath,
          destinationPath: destFile,
          tier: 'SAFE',
          sizeBytes: m.sizeBytes,
          reason: m.reason,
          requiresAdmin: false,
          userApproved: true,
          isUserFile: true,
        });
      }

      const plan: Plan = approvePlan({
        id: `org-${crypto.randomUUID()}`,
        createdAt: new Date().toISOString(),
        phase: 'organize',
        approved: false,
        planHash: computePlanHash(actions),
        actions,
      });

      const summary = await executor.execute(plan, { dryRun: false });
      if (summary.succeeded > 0) {
        store.db
          .prepare(
            `INSERT OR REPLACE INTO run_history
             (id, created_at, phase, category_label, total_bytes_freed, item_count, can_undo)
             VALUES (?, ?, 'organize', ?, ?, ?, 1)`
          )
          .run(
            plan.id,
            new Date().toISOString(),
            'Organized scattered files',
            moves.reduce((s, m) => s + m.sizeBytes, 0),
            summary.succeeded
          );
      }
      return summary;
    }
  );

  ipcMain.handle('pip:reset-app', async () => {
    store.db.exec(`
      DELETE FROM settings_meta;
      DELETE FROM run_history;
      DELETE FROM undo_journal;
      DELETE FROM questions;
      DELETE FROM learned_rules;
    `);
    await fs.rm(keysFile, { force: true });
    autoImportedFromNotes = false;
    lastFindings = [];
  });
}

void app.whenReady().then(() => {
  registerIpc();
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
