# Tidyr

**Tidyr** is a calm, Windows 11-native PC space cleaner and AI file organizer featuring **Pip**, a built-in assistant powered by your own optional Groq API key.

## Highlights
- **One-Click Safe Cleaning:** Scans `System`, `Browsers`, `Apps`, and `Developer` caches. Safe, low-risk caches are pre-selected inside the **Safe card**; unfamiliar items stay unchecked under *Worth a look first* until you review them.
- **Ask Pip (`Ctrl+K`) & Inline Explanations:** Press `Ctrl+K` anywhere to ask Pip about what's taking up space, or click **Ask Pip why** on any review item for a plain-English explanation with **Yes, clean this** / **Keep it** actions.
- **Unified Folders Workspace:** Drag and drop or browse to watch any folder. Toggle **Clean junk** to detect build artifacts and scratch caches (`node_modules`, `target`, `.venv`, `.vite`, etc.), or toggle **Organize** to group suggested file moves by destination with clickable destination overrides.
- **Deterministic Safety & Undo:** `SafetyGate` blocks Windows system directories, `.git`, `.ssh`, `.env*`, keystores, certificates, and OneDrive cloud placeholders. Quarantined cleans and folder moves are recorded in **History** with one-click **Undo**.
- **Privacy & Local Encryption:** File contents are never uploaded—only filenames and redacted parent paths (`~`) are sent when using AI features. Groq API keys (`gsk_...`) are encrypted locally with Windows DPAPI (`safeStorage`).

## Architecture
- `apps/desktop` — Electron 33 + React 19 + Vite 6 + Zustand desktop application with custom Windows 11 title bar overlay.
- `packages/core` — Scanners, deterministic `SafetyGate`, `Planner`, `Executor`, `Organizer`, `ElevatedHelper`, `UndoJournal`, and WASM SQLite (`sql.js`) store.
- `packages/llm` — `GroqClient` (multi-key rotation, 429 cooldowns, Zod validation, fallback handling) and path/secret privacy filters.
- `packages/rules` — Data-driven JSON rule packs for Windows system, browser, app, developer tool, and project caches.

## Development (Windows)
Requires Node.js `>=24` and `pnpm`.

```powershell
pnpm.cmd install
pnpm.cmd build
pnpm.cmd test
.\node_modules\.bin\eslint.cmd packages\core\src packages\llm\src apps\desktop\src
```

Run the built Electron desktop app locally:
```powershell
cd apps\desktop
.\node_modules\.bin\electron.cmd .
```

## Packaging (Windows Installer & Portable EXE)
```powershell
cd apps\desktop
.\node_modules\.bin\electron-builder.cmd --win
```
Outputs to `apps/desktop/release/`:
- `Tidyr Setup 0.1.0.exe` (NSIS installer)
- `Tidyr-0.1.0-Portable.exe` (Standalone portable executable)
