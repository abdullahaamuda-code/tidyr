import { useMemo, useState } from 'react';
import { ChevronRight, FolderOpen, Pause, Play, Plus, Square, X } from 'lucide-react';
import type { OrganizeSuggestion } from '../../shared/ipc.js';
import { usePipStore } from '../store.js';
import { fmtSize, formatFriendlyDestination } from '../utils/format.js';
import { FindingsWorkspace } from './FindingsWorkspace.js';
import { PipAvatar } from './PipAvatar.js';

interface FolderEntryModel {
  key: string;
  path: string;
  name: string;
  cleanEnabled: boolean;
  organizeEnabled: boolean;
  sizeBytes?: number;
}

interface DestinationGroup {
  destKey: string;
  destPath: string;
  items: OrganizeSuggestion[];
  isLowConfidence: boolean;
}

export function FoldersView() {
  const {
    trackedFolders,
    folderSizes,
    findings,
    customScanProgress,
    pickAndAddFolder,
    addFolderByPath,
    toggleFolderClean,
    toggleFolderOrganize,
    removeTrackedFolder,
    organizeScanning,
    organizePaused,
    organizeProgress,
    organizeSuggestions,
    selectedOrganizeIds,
    organizingNow,
    organizeToast,
    dismissOrganizeToast,
    groqStatus,
    setActiveTab,
    startOrganizeScan,
    pauseOrganizeScan,
    resumeOrganizeScan,
    cancelOrganizeScan,
    toggleOrganizeSelection,
    toggleOrganizeGroupSelection,
    updateOrganizeGroupDestination,
    clearOrganizeSuggestions,
    applyOrganizeMoves,
    undoRun,
    undoingActive,
  } = usePipStore();

  const [dragOver, setDragOver] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});

  const folders: FolderEntryModel[] = useMemo(() => {
    const map = new Map<string, FolderEntryModel>();
    for (const c of trackedFolders.customFolders) {
      const key = c.path.toLowerCase();
      map.set(key, {
        key,
        path: c.path,
        name: c.label,
        cleanEnabled: true,
        organizeEnabled: false,
        ...(folderSizes[key] !== undefined ? { sizeBytes: folderSizes[key] } : {}),
      });
    }
    for (const orgPath of trackedFolders.organizeFolders) {
      const key = orgPath.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.organizeEnabled = true;
      } else {
        const name = orgPath.split(/[\\/]+/).filter(Boolean).pop() ?? orgPath;
        map.set(key, {
          key,
          path: orgPath,
          name,
          cleanEnabled: false,
          organizeEnabled: true,
          ...(folderSizes[key] !== undefined ? { sizeBytes: folderSizes[key] } : {}),
        });
      }
    }
    return Array.from(map.values());
  }, [trackedFolders, folderSizes]);

  const projectFindings = useMemo(
    () => findings.filter((f) => f.category === 'project'),
    [findings]
  );

  const hasCleanEnabled = folders.some((f) => f.cleanEnabled);
  const hasOrganizeEnabled = folders.some((f) => f.organizeEnabled);

  const destinationGroups: DestinationGroup[] = useMemo(() => {
    const byDest = new Map<string, DestinationGroup>();
    for (const s of organizeSuggestions) {
      const destKey = s.suggestedFolder.toLowerCase();
      const group = byDest.get(destKey);
      const lowConf = s.needsConfirmation || s.confidence < 0.65;
      if (group) {
        group.items.push(s);
        if (lowConf) group.isLowConfidence = true;
      } else {
        byDest.set(destKey, {
          destKey,
          destPath: s.suggestedFolder,
          items: [s],
          isLowConfidence: lowConf,
        });
      }
    }
    return Array.from(byDest.values()).sort((a, b) => b.items.length - a.items.length);
  }, [organizeSuggestions]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    for (const file of files) {
      const resolvedPath = window.pip?.getPathForFile(file);
      if (resolvedPath) {
        void addFolderByPath(resolvedPath);
      }
    }
  };

  const handlePickGroupDestination = async (ids: string[]) => {
    const picked = await window.pip?.pickFolder();
    if (picked) {
      updateOrganizeGroupDestination(ids, picked);
    }
  };

  const toggleGroupExpand = (destKey: string) => {
    setExpandedGroups((prev) => ({ ...prev, [destKey]: !prev[destKey] }));
  };

  return (
    <div className="tab-fade" style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <header>
        <h1 className="clean-headline">Folders</h1>
        <div className="clean-subline">
          Watch folders for build caches or let Pip sort scattered files into the right place.
        </div>
      </header>

      {/* Empty state: large dashed drop zone */}
      {folders.length === 0 ? (
        <div
          className={`drop-zone-empty ${dragOver ? 'drag-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => {
            setDragOver(false);
          }}
          onDrop={handleDrop}
        >
          <PipAvatar mood="idle" size={52} />
          <div style={{ fontSize: 15, fontWeight: 600 }}>
            Drop a folder for Pip to look at
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            Pip checks folder names and caches without reading your personal files.
          </div>
          <button
            type="button"
            className="btn-text"
            style={{ fontSize: 13 }}
            onClick={() => {
              void pickAndAddFolder();
            }}
          >
            Browse…
          </button>
        </div>
      ) : (
        <>
          {/* Folder Cards Grid */}
          <section className="folder-cards-grid" aria-label="Watched folders">
            {folders.map((folder) => (
              <div key={folder.key} className="folder-card">
                <div className="folder-card-top">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>{folder.name}</div>
                    <div
                      className="mono"
                      title={folder.path}
                      style={{
                        color: 'var(--text-tertiary)',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        marginTop: 2,
                      }}
                    >
                      {folder.path}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 24, height: 24, flexShrink: 0 }}
                    aria-label={`Remove ${folder.name}`}
                    title="Remove folder"
                    onClick={() => {
                      void removeTrackedFolder(folder.path);
                    }}
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {folder.sizeBytes !== undefined ? fmtSize(folder.sizeBytes) : 'Measuring…'}
                </div>

                <div className="folder-switches">
                  <button
                    type="button"
                    className={`chip-toggle ${folder.cleanEnabled ? 'on' : ''}`}
                    aria-pressed={folder.cleanEnabled}
                    onClick={() => {
                      void toggleFolderClean(folder.path, !folder.cleanEnabled);
                    }}
                  >
                    Clean junk
                  </button>

                  <button
                    type="button"
                    className={`chip-toggle ${folder.organizeEnabled ? 'on' : ''}`}
                    aria-pressed={folder.organizeEnabled}
                    onClick={() => {
                      void toggleFolderOrganize(folder.path, !folder.organizeEnabled);
                    }}
                  >
                    Organize
                  </button>
                </div>
              </div>
            ))}

            <button
              type="button"
              className={`folder-add-card ${dragOver ? 'drag-over' : ''}`}
              onClick={() => {
                void pickAndAddFolder();
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => {
                setDragOver(false);
              }}
              onDrop={handleDrop}
            >
              <Plus size={16} />
              <span>Add folder or drop one here</span>
            </button>
          </section>

          {/* Junk found section */}
          {(hasCleanEnabled || projectFindings.length > 0 || customScanProgress?.active) && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <h2 style={{ fontSize: 16, fontWeight: 600 }}>Junk found</h2>
                {customScanProgress?.active && (
                  <span className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    Scanning… ({String(customScanProgress.filesSeen)} files)
                  </span>
                )}
              </div>

              {projectFindings.length === 0 ? (
                <div
                  className="surface-card"
                  style={{ padding: '16px 18px', fontSize: 13, color: 'var(--text-secondary)' }}
                >
                  {customScanProgress?.active
                    ? `Checking ${customScanProgress.currentPath}…`
                    : 'No cache or build junk found in your enabled folders.'}
                </div>
              ) : (
                <FindingsWorkspace
                  scope="folders"
                  findings={projectFindings}
                  cleanLabel="Custom Folders"
                />
              )}
            </section>
          )}

          {/* Suggested moves section */}
          {hasOrganizeEnabled && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap',
                }}
              >
                <h2 style={{ fontSize: 16, fontWeight: 600 }}>Suggested moves</h2>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  {organizeScanning ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={() => {
                          if (organizePaused) void resumeOrganizeScan();
                          else void pauseOrganizeScan();
                        }}
                      >
                        {organizePaused ? <Play size={12} /> : <Pause size={12} />}
                        {organizePaused ? 'Resume' : 'Pause'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={() => {
                          void cancelOrganizeScan();
                        }}
                      >
                        <Square size={11} />
                        Stop
                      </button>
                    </>
                  ) : (
                    groqStatus.keyCount > 0 && (
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        disabled={organizingNow}
                        onClick={() => {
                          void startOrganizeScan();
                        }}
                      >
                        {organizeSuggestions.length > 0 ? 'Scan again' : 'Check for moves'}
                      </button>
                    )
                  )}

                  {organizeSuggestions.length > 0 && !organizeScanning && (
                    <>
                      <button
                        type="button"
                        className="btn-text btn-text-muted"
                        disabled={organizingNow}
                        onClick={clearOrganizeSuggestions}
                      >
                        Clear
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm tabular"
                        disabled={organizingNow || selectedOrganizeIds.size === 0}
                        onClick={() => {
                          void applyOrganizeMoves();
                        }}
                      >
                        Move {String(selectedOrganizeIds.size)}{' '}
                        {selectedOrganizeIds.size === 1 ? 'file' : 'files'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {organizeToast && (
                <div className="toast-inline" role="status">
                  <span className="tabular">
                    {organizeToast.undone
                      ? 'Restored moved files.'
                      : `Moved ${String(organizeToast.movedCount)} ${
                          organizeToast.movedCount === 1 ? 'file' : 'files'
                        }`}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    {organizeToast.runId && !organizeToast.undone && (
                      <button
                        type="button"
                        className="btn-text"
                        disabled={undoingActive}
                        onClick={() => {
                          if (organizeToast.runId) void undoRun(organizeToast.runId);
                        }}
                      >
                        {undoingActive ? 'Restoring…' : 'Undo'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 22, height: 22 }}
                      aria-label="Dismiss notification"
                      onClick={dismissOrganizeToast}
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              )}

              {groqStatus.keyCount === 0 && (
                <div
                  className="surface-card"
                  style={{
                    padding: '12px 16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    fontSize: 13,
                    color: 'var(--text-secondary)',
                  }}
                >
                  <span>Add a Groq API key in Settings so Pip can suggest destinations.</span>
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() => {
                      setActiveTab('settings');
                    }}
                  >
                    Open Settings
                  </button>
                </div>
              )}

              {organizeScanning && (
                <div
                  className="surface-card"
                  style={{
                    padding: '14px 16px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <PipAvatar mood={organizePaused ? 'idle' : 'scanning'} size={30} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>
                      {organizePaused
                        ? 'Organize scan paused'
                        : organizeProgress?.currentFolder ?? 'Reading file names…'}
                    </div>
                    <div className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                      {String(organizeProgress?.filesAnalyzed ?? 0)} item(s) checked
                    </div>
                  </div>
                </div>
              )}

              {destinationGroups.length > 0 && (
                <div className="list-container">
                  {destinationGroups.map((group) => {
                    const groupIds = group.items.map((i) => i.id);
                    const checkedCount = group.items.filter((i) =>
                      selectedOrganizeIds.has(i.id)
                    ).length;
                    const allChecked = checkedCount === group.items.length;
                    const someChecked = checkedCount > 0 && !allChecked;
                    const isOpen = Boolean(expandedGroups[group.destKey]);

                    return (
                      <div key={group.destKey} className="group-block">
                        <div
                          className="finding-row"
                          style={{ borderTop: 'none', minHeight: 52 }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 12,
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 10,
                                minWidth: 0,
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={allChecked}
                                ref={(el) => {
                                  if (el) el.indeterminate = someChecked;
                                }}
                                aria-label={`Select all files moving to ${formatFriendlyDestination(
                                  group.destPath
                                )}`}
                                onChange={() => {
                                  toggleOrganizeGroupSelection(groupIds);
                                }}
                                style={{ cursor: 'pointer', width: 15, height: 15 }}
                              />

                              <button
                                type="button"
                                className="icon-btn"
                                style={{ width: 24, height: 24 }}
                                aria-expanded={isOpen}
                                aria-label={`Expand ${formatFriendlyDestination(group.destPath)}`}
                                onClick={() => {
                                  toggleGroupExpand(group.destKey);
                                }}
                              >
                                <ChevronRight
                                  size={14}
                                  className={`group-chevron ${isOpen ? 'open' : ''}`}
                                />
                              </button>

                              <button
                                type="button"
                                className="dest-path-btn"
                                title="Click to choose a different destination folder"
                                onClick={() => {
                                  void handlePickGroupDestination(groupIds);
                                }}
                              >
                                <FolderOpen size={13} color="var(--accent-mint)" />
                                <span>{formatFriendlyDestination(group.destPath)}</span>
                              </button>

                              <span
                                className="tabular"
                                style={{ fontSize: 12, color: 'var(--text-tertiary)' }}
                              >
                                · {String(group.items.length)}{' '}
                                {group.items.length === 1 ? 'file' : 'files'}
                              </span>

                              {group.isLowConfidence && (
                                <span
                                  style={{
                                    fontSize: 12,
                                    color: 'var(--accent-amber)',
                                    fontWeight: 500,
                                  }}
                                >
                                  unsure
                                </span>
                              )}
                            </div>

                            <span
                              className="tabular"
                              style={{ fontSize: 12, color: 'var(--text-secondary)' }}
                            >
                              {fmtSize(group.items.reduce((s, i) => s + i.sizeBytes, 0))}
                            </span>
                          </div>
                        </div>

                        <div className={`accordion-body ${isOpen ? 'open' : ''}`}>
                          <div className="accordion-inner">
                            {isOpen &&
                              group.items.map((item) => (
                                <div
                                  key={item.id}
                                  className="finding-row"
                                  style={{ paddingLeft: 48 }}
                                >
                                  <div className="finding-row-grid">
                                    <input
                                      type="checkbox"
                                      checked={selectedOrganizeIds.has(item.id)}
                                      aria-label={`Select ${item.fileName}`}
                                      onChange={() => {
                                        toggleOrganizeSelection(item.id);
                                      }}
                                      style={{ cursor: 'pointer', width: 15, height: 15 }}
                                    />
                                    <div style={{ minWidth: 0 }}>
                                      <div className="finding-name">{item.fileName}</div>
                                      <div className="finding-reason">{item.friendlyReason}</div>
                                    </div>
                                    <span
                                      className="tabular"
                                      style={{
                                        fontSize: 12,
                                        color:
                                          item.needsConfirmation || item.confidence < 0.65
                                            ? 'var(--accent-amber)'
                                            : 'var(--text-secondary)',
                                      }}
                                    >
                                      {String(Math.round(item.confidence * 100))}%
                                    </span>
                                    <div className="finding-size tabular">
                                      {fmtSize(item.sizeBytes)}
                                    </div>
                                  </div>
                                </div>
                              ))}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
