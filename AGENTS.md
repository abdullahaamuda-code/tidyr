# AGENTS.md — Tidyr Architecture & Maintenance Guide

This file documents the current architecture, conventions, component layout, and build/test commands for **Tidyr** so any developer or AI agent can understand and extend the codebase safely.

> **Maintenance Rule:** Whenever you add, rename, or change a component, IPC channel, store field, rule pack, or build step, update this `AGENTS.md` in the same change.

---

## 1. Monorepo Structure

```text
├── apps/desktop/                 # Electron 33 + React 19 + Vite 6 desktop app
│   ├── build/
│   │   ├── icon.ico / icon.png   # Generated multi-res Pip app icons (scripts/gen-icon.mjs)
│   │   └── installer.nsh         # NSIS customInstall macro (clears old appData on fresh install)
│   ├── scripts/
│   │   ├── gen-icon.mjs          # Generates Pip robot icon.png + icon.ico
│   │   └── bundle-main.mjs       # Bundles main.ts -> dist/main.js, preload.ts -> dist/preload.cjs, copies sql-wasm.wasm & rules/
│   ├── electron-builder.json     # Windows NSIS + Portable packaging config
│   └── src/
│       ├── main.ts               # Electron main process, IPC handlers, SQLite persistence, DPAPI key vault
│       ├── preload.ts            # ContextBridge exposing window.pip
│       ├── shared/ipc.ts         # Shared TypeScript IPC interfaces (PipBridge, DeviceSpecs, etc.)
│       └── renderer/
│           ├── App.tsx           # Root shell: OnboardingFlow or TitleBar + workspace-pane + StatusStrip + PipChatPopover
│           ├── store.ts          # Zustand store (usePipStore)
│           ├── styles.css        # Design system v2: Windows 11 native surfaces, single mint accent (#5fd6a4), tokens, accordions, animations
│           ├── utils/
│           │   └── format.ts     # Size formatting, relative scan time, duplicate rule disambiguation, useCountUp hook
│           └── components/
│               ├── PipAvatar.tsx         # Animated mint Pip robot SVG (idle, thinking, scanning, happy, curious)
│               ├── TitleBar.tsx          # 40px custom title bar (hidden + titleBarOverlay): Clean/Folders/History tabs, Ask Pip (Ctrl+K), Settings gear
│               ├── StatusStrip.tsx       # 24px bottom status strip (drive free space, last scan time, admin/standard status)
│               ├── OnboardingFlow.tsx    # Frameless 2-step onboarding (radio choices, optional Groq key, hardware reveal + count-up)
│               ├── FindingsWorkspace.tsx # Shared Safe card (live selection/progress/done) + 3 collapsible accordion groups + Ask Pip why callout
│               ├── CleanView.tsx         # Clean tab: mood-aware Pip header, category filter chips, admin notice/modal, FindingsWorkspace
│               ├── FoldersView.tsx       # Folders tab: drag-and-drop/browse, Clean junk & Organize chip switches, Junk found + Suggested moves grouped by destination
│               ├── PipChatPopover.tsx    # Top-right 420px Ask Pip popover (Ctrl+K, Esc closes, presets, inline Clean action)
│               ├── HistoryView.tsx       # Date-grouped run history with Undo and overflow (…) Clear history menu
│               └── SettingsView.tsx      # Scrollable Settings: Pip's AI (Groq keys), collapsible Help (Guide), Intro replay, Danger zone reset
├── packages/core/                # Core scanning, safety, planning, execution, persistence
│   └── src/
│       ├── safety-gate.ts        # Deterministic SafetyGate (blocks Windows/, System32/, .git, .env*, keystores, etc.)
│       ├── executor.ts           # Quarantine/delete/move executor, locked-file fallback, real-time onProgress
│       ├── elevated-helper.ts    # Elevation/PowerShell helpers (Recycle Bin via Shell.Application COM)
│       ├── planner.ts            # Builds execution plans from selected findings
│       ├── persistence.ts        # WASM SQLite (sql.js) settings, run history, undo journal
│       ├── organizer.ts          # Folder organization planner & undo support
│       ├── rule-loader.ts        # Loads JSON rule packs from packages/rules/rules/
│       └── scanners/
│           ├── rule-scanner.ts   # CategoryRuleScanner (skips <= 0 B findings)
│           ├── project-scanner.ts# Custom watched folder scanner (skips <= 0 B findings)
│           └── leftover-scanner.ts
├── packages/llm/                 # Groq LLM client (openai/gpt-oss-120b)
│   └── src/groq-client.ts        # Multi-key rotation, 429 cooldowns, askCompanion, askItemReview, inferFolderOrganization
└── packages/rules/rules/         # Data-driven JSON cleanup rules
    ├── system.json
    ├── browsers.json
    ├── app-caches.json
    ├── dev-tools.json
    ├── projects.json
    └── protected.json
```

---

## 2. Key Technical Constraints (Windows)

- **Always use `pnpm.cmd`** in PowerShell (never `pnpm`, because `pnpm.ps1` can exit 0 silently).
- **PowerShell 5.1 syntax:** Use `;` with `if ($LASTEXITCODE -eq 0) { ... }`, not `&&`.
- **SQLite in Electron 33:** Uses `sql.js` (WASM) instead of `better-sqlite3` (no native C++ build tools required) or `node:sqlite` (absent in Electron 33's embedded Node 20). `bundle-main.mjs` injects ESM `__dirname`/`__filename`/`require` shims into `dist/main.js`.
- **No default user folders:** Both `Clean junk` (`custom_clean_folders`) and `Organize` (`tracked_organize_folders`) default to `[]` in `main.ts` (`getTrackedFoldersState()`). Users explicitly choose folders via `window.pip.pickFolder()` or drag-and-drop (`webUtils.getPathForFile` -> `addCustomFolderPath` / `addOrganizeFolderPath` / `measureFolderSize`).
- **Clean installs:** `apps/desktop/build/installer.nsh` removes old `%APPDATA%\tidyr`, `%APPDATA\@spotless`, and `%APPDATA%\Spotless` during NSIS install so fresh installs start at `OnboardingFlow`.

---

## 3. Verification Commands

Run all four before shipping or releasing:
```powershell
pnpm.cmd build
pnpm.cmd test
.\node_modules\.bin\eslint.cmd packages\core\src packages\llm\src apps\desktop\src
cd apps\desktop; .\node_modules\.bin\electron-builder.cmd --win
```
