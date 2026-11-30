# Changelog

All notable changes to **Tidyr** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.9.0] - 2026-11-30
### Added
- **UI v2 Redesign:** Native Windows 11 dark-mode utility shell (`#101216` canvas, `#16181d` rounded pane, `#1d2128` raised surfaces) with a single mint accent (`#5fd6a4`), `Segoe UI Variable Text`, and `Cascadia Mono`.
- **Custom Window Chrome & Navigation:** Removed default Electron menus (`Menu.setApplicationMenu(null)`), added a `40px` hidden title bar with Windows controls overlay, top navigation tabs (`Clean`, `Folders`, `History`), `Settings` gear, and a `24px` bottom status strip.
- **Clean Workspace & Live Safe Card:** Mood-aware Pip header with 500ms ease-out byte count-ups, category filter chips (`All`, `System`, `Browsers`, `Apps`, `Developer`), a live **Safe card** with progress/completion states and inline **Undo**, and three collapsible accordion groups (*Worth a look first*, *Everything else*, *Needs administrator*).
- **Unified Folders Tab:** Merged custom junk scanning and AI file organization into one drag-and-drop workspace (`webUtils.getPathForFile` + folder picker) with per-folder **Clean junk** and **Organize** switches, destination-grouped move proposals, and clickable destination overrides.
- **Ask Pip (`Ctrl+K`) & Folded Settings:** Replaced the floating chat orb with a top-right `420px` popover (`Esc` to close), folded **Help** into collapsible Settings sections, added date-grouped **History** with an overflow menu, and streamlined onboarding into a frameless 2-step flow.
- **Supersampled Pip App Icon:** Rebuilt `gen-icon.mjs` with 4×4 anti-aliased rendering matching Pip's v2 visor, eyes, and smile across `256`/`64`/`48`/`32`/`16` ICO frames.

### Fixed
- Disambiguated multi-path findings sharing a rule name (e.g. multi-folder developer caches) by appending the distinguishing path suffix.

## [0.8.0] - 2026-11-29
### Added
- **Desktop Packaging & Clean Installs:** Configured `electron-builder` for Windows NSIS (`Tidyr Setup`) and Portable (`Tidyr-Portable`) targets with custom `installer.nsh` clean-state hooks and self-contained `esbuild` + WASM SQLite (`sql.js`) bundling.
- **Extra Maintenance Scanners:** Added `DuplicateScanner` (64 KB pre-hash + full SHA-256), `LargeOldFileScanner`, `OrphanAppDataScanner`, and `WeeklyScanScheduler` (notify-only `schtasks` helper).

## [0.6.0] - 2026-11-28
### Added
- **LLM Intelligence Layer (`packages/llm`):**
  - Implemented `GroqClient` with multi-key round-robin rotation, automatic `429` cooldown tracking, strict Zod schema validation with retry, and safe deterministic fallbacks on network or parse errors.
  - Added privacy-first metadata redaction (`redactUserPath`, `isSecretFileName`) so local Windows usernames are masked and credential/keystore filenames (`.env*`, `.pem`, `.jks`, `.keystore`, `.kdbx`, wallets) are never exposed.
  - Built **Ask Pip** contextual companion Q&A, per-item *Ask Pip why* explanations, and batched semantic folder inference (`inferFolderOrganization`).
- **Smart Folder Organizer (`Organizer` & `QuestionQueue`):** Added rule-first + LLM-assisted destination mapping, collision-safe destination naming, interactive confirmation queues, and persistent `learned_rules` in SQLite.
- **Encrypted Key Vault:** Stored user-provided Groq API keys locally using Electron `safeStorage` (Windows DPAPI).

## [0.4.0] - 2026-11-27
### Added
- **Safe Execution, Quarantine & Elevation (`packages/core`):**
  - Built `Planner` and `Executor` with dry-run simulation, SHA-256 quarantine backups, locked-file skipping (`EBUSY`/`EPERM`/`EACCES`), before/after drive space measurement, and byte-for-byte `UndoJournal` restoration.
  - Built `ElevatedHelper` with HMAC-signed plan tokens, allow-listed maintenance commands, and `finally`-guarded Windows service restart (`wuauserv`, `bits`).
  - Added JSONL `AuditLog` and WASM SQLite persistence (`SpotlessDb`).

## [0.2.0] - 2026-11-26
### Added
- **Scanners & Rule Packs (`packages/rules`):** Implemented data-driven JSON rule packs and streaming scanners for `System`, `Browser`, `AppCache`, `DevTool`, `Project` (with gitignore/dirty checks), and `Leftover` clutter.

## [0.1.0] - 2026-11-25
### Added
- **Monorepo & Safety Foundation:** Initialized workspace packages (`packages/core`, `packages/rules`, `packages/llm`, `apps/desktop`), strict TypeScript + ESLint + Vitest setup, and deterministic `SafetyGate` protecting system roots, `.git`, and credential/keystore patterns across 500+ hostile path normalization tests.
