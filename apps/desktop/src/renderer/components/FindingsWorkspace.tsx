import { useMemo, useState } from 'react';
import { ChevronRight, Lock } from 'lucide-react';
import type { Finding } from '@spotless/core';
import { usePipStore } from '../store.js';
import { fmtSize, getFindingDisplayNames, useCountUp } from '../utils/format.js';
import { PipAvatar } from './PipAvatar.js';

interface FindingsWorkspaceProps {
  scope: 'clean' | 'folders';
  findings: Finding[];
  cleanLabel: string;
}

interface FindingGroup {
  id: 'review' | 'safe' | 'admin';
  title: string;
  amberDot?: boolean;
  items: Finding[];
}

export function FindingsWorkspace({ scope, findings, cleanLabel }: FindingsWorkspaceProps) {
  const {
    selectedIds,
    toggleSelection,
    setIdsSelected,
    cleanCategoryItems,
    cleanFeedback,
    dismissCleanFeedback,
    askItemReview,
    keepFinding,
    itemReactions,
    scanning,
    isAdmin,
    undoRun,
    undoingActive,
    setActiveTab,
  } = usePipStore();

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    review: false,
    safe: false,
    admin: false,
  });

  const displayNames = useMemo(() => getFindingDisplayNames(findings), [findings]);

  const sorted = useMemo(
    () => [...findings].sort((a, b) => b.sizeBytes - a.sizeBytes),
    [findings]
  );

  const groups: FindingGroup[] = useMemo(() => {
    const review: Finding[] = [];
    const safe: Finding[] = [];
    const admin: Finding[] = [];

    for (const f of sorted) {
      if (f.requiresAdmin && !isAdmin) {
        admin.push(f);
      } else if (f.tier === 'REVIEW' || f.tier === 'DANGER') {
        review.push(f);
      } else {
        safe.push(f);
      }
    }

    const list: FindingGroup[] = [];
    if (review.length > 0) {
      list.push({ id: 'review', title: 'Worth a look first', amberDot: true, items: review });
    }
    if (safe.length > 0) {
      list.push({ id: 'safe', title: 'Everything else', items: safe });
    }
    if (admin.length > 0) {
      list.push({ id: 'admin', title: 'Needs administrator', items: admin });
    }
    return list;
  }, [sorted, isAdmin]);

  const selectedInScope = useMemo(
    () => sorted.filter((f) => selectedIds.has(f.id)),
    [sorted, selectedIds]
  );
  const selectedBytes = useMemo(
    () => selectedInScope.reduce((sum, f) => sum + f.sizeBytes, 0),
    [selectedInScope]
  );
  const hasReviewSelected = selectedInScope.some(
    (f) => f.tier === 'REVIEW' || f.tier === 'DANGER' || (f.requiresAdmin && !isAdmin)
  );

  const animatedSelectedBytes = useCountUp(selectedBytes, 500);

  const activeFeedback =
    cleanFeedback?.active && cleanFeedback.scope === scope ? cleanFeedback : null;

  const toggleGroup = (id: string) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Safe / Progress / Done card */}
      {activeFeedback ? (
        <section className="safe-card" aria-live="polite">
          {activeFeedback.done ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <PipAvatar mood="happy" size={32} />
                <div>
                  <div className="safe-card-size tabular" style={{ fontSize: 20 }}>
                    {activeFeedback.emptyOrLocked
                      ? 'Nothing could be removed'
                      : `Freed ${fmtSize(activeFeedback.bytesFreed)}`}
                  </div>
                  <div className="safe-card-sub">
                    {activeFeedback.emptyOrLocked
                      ? `${activeFeedback.label} is already empty or in use by an open app.`
                      : activeFeedback.skippedCount
                        ? `${String(activeFeedback.skippedCount)} locked item(s) stayed untouched.`
                        : `Cleaned ${activeFeedback.label}.`}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {activeFeedback.runId ? (
                  <button
                    type="button"
                    className="btn-text"
                    disabled={undoingActive}
                    onClick={() => {
                      if (activeFeedback.runId) void undoRun(activeFeedback.runId);
                    }}
                  >
                    {undoingActive ? 'Restoring…' : 'Undo'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() => {
                      dismissCleanFeedback();
                      setActiveTab('history');
                    }}
                  >
                    History
                  </button>
                )}
                <button
                  type="button"
                  className="btn-text btn-text-muted"
                  onClick={dismissCleanFeedback}
                >
                  Dismiss
                </button>
              </div>
            </>
          ) : (
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                  <PipAvatar mood="thinking" size={28} />
                  <span style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {activeFeedback.currentItem
                      ? `Cleaning ${activeFeedback.currentItem}, ${String(activeFeedback.currentIndex ?? 1)} of ${String(activeFeedback.totalActions ?? 1)}`
                      : `Cleaning ${activeFeedback.label}…`}
                  </span>
                </div>
                <span className="tabular" style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  {String(activeFeedback.progressPct)}%
                </span>
              </div>
              <div className="progress-track-thin">
                <div
                  className="progress-fill-mint"
                  style={{ width: `${String(activeFeedback.progressPct)}%` }}
                />
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="safe-card">
          <div>
            <div className="safe-card-size tabular">{fmtSize(animatedSelectedBytes)}</div>
            <div className="safe-card-sub tabular">
              {selectedInScope.length === 0
                ? 'Select items below to clean'
                : `${hasReviewSelected ? 'selected to clean' : 'safe to clean right now'} · ${String(
                    selectedInScope.length
                  )} ${selectedInScope.length === 1 ? 'item' : 'items'} selected`}
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary tabular"
            disabled={scanning || selectedInScope.length === 0}
            onClick={() => {
              void cleanCategoryItems(
                selectedInScope.map((i) => i.id),
                cleanLabel,
                undefined,
                scope
              );
            }}
          >
            Clean {fmtSize(selectedBytes)}
          </button>
        </section>
      )}

      {/* Collapsible Groups */}
      {groups.length > 0 && (
        <section className="list-container" aria-label="Detected items">
          {groups.map((group) => {
            const isOpen = Boolean(openGroups[group.id]);
            const groupIds = group.items.map((i) => i.id);
            const selectedCount = group.items.filter((i) => selectedIds.has(i.id)).length;
            const allChecked = group.items.length > 0 && selectedCount === group.items.length;
            const someChecked = selectedCount > 0 && !allChecked;
            const groupTotalBytes = group.items.reduce((s, i) => s + i.sizeBytes, 0);

            return (
              <div key={group.id} className="group-block">
                <div className="group-header">
                  <div className="group-header-left">
                    <input
                      type="checkbox"
                      checked={allChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = someChecked;
                      }}
                      aria-label={`Select all in ${group.title}`}
                      onChange={(e) => {
                        setIdsSelected(groupIds, e.target.checked);
                      }}
                      style={{ cursor: 'pointer', width: 15, height: 15 }}
                    />

                    <button
                      type="button"
                      className="group-toggle-btn"
                      aria-expanded={isOpen}
                      onClick={() => {
                        toggleGroup(group.id);
                      }}
                    >
                      <ChevronRight
                        size={14}
                        className={`group-chevron ${isOpen ? 'open' : ''}`}
                      />
                      {group.amberDot && <span className="group-dot-amber" aria-hidden="true" />}
                      <span>{group.title}</span>
                      <span className="group-count tabular">
                        {String(group.items.length)}{' '}
                        {group.items.length === 1 ? 'item' : 'items'}
                      </span>
                    </button>
                  </div>

                  <span className="group-total tabular">{fmtSize(groupTotalBytes)}</span>
                </div>

                <div className={`accordion-body ${isOpen ? 'open' : ''}`}>
                  <div className="accordion-inner">
                    {isOpen &&
                      group.items.map((item, idx) => {
                        const checked = selectedIds.has(item.id);
                        const name = displayNames.get(item.id) ?? item.path;
                        const reaction = itemReactions[item.id];
                        const isReview = item.tier === 'REVIEW' || item.tier === 'DANGER';
                        const reasonText =
                          item.tier === 'REGEN'
                            ? `Rebuilds automatically. ${item.reason}`
                            : item.reason;

                        return (
                          <div
                            key={item.id}
                            className={`finding-row ${checked ? 'selected' : ''} ${
                              idx < 12 ? 'row-stagger' : ''
                            }`}
                            style={
                              idx < 12
                                ? ({ '--row-i': idx } as React.CSSProperties)
                                : undefined
                            }
                          >
                            <div className="finding-row-grid">
                              <input
                                type="checkbox"
                                checked={checked}
                                aria-label={`Select ${name}`}
                                onChange={() => {
                                  toggleSelection(item.id);
                                }}
                                style={{ cursor: 'pointer', width: 15, height: 15 }}
                              />

                              <div style={{ minWidth: 0 }}>
                                <div className="finding-name" title={item.path}>
                                  {name}
                                </div>
                                <div className="finding-reason">{reasonText}</div>
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                {isReview && (
                                  <button
                                    type="button"
                                    className="btn-text"
                                    onClick={() => {
                                      void askItemReview(item);
                                    }}
                                  >
                                    {reaction?.loading ? 'Thinking…' : 'Ask Pip why'}
                                  </button>
                                )}
                                {item.requiresAdmin && !isAdmin && (
                                  <span
                                    title="Requires administrator permission"
                                    aria-label="Requires administrator permission"
                                    style={{
                                      display: 'inline-flex',
                                      color: 'var(--text-tertiary)',
                                    }}
                                  >
                                    <Lock size={14} />
                                  </span>
                                )}
                              </div>

                              <div className="finding-size tabular">
                                {fmtSize(item.sizeBytes)}
                              </div>
                            </div>

                            {reaction?.reply && (
                              <div className="review-callout">
                                <div
                                  style={{
                                    fontSize: 13,
                                    color: 'var(--text-primary)',
                                    whiteSpace: 'pre-line',
                                    lineHeight: 1.45,
                                  }}
                                >
                                  {reaction.reply.reply.replace(/[*#`]/g, '')}
                                </div>
                                <div
                                  style={{
                                    display: 'flex',
                                    gap: 8,
                                    marginTop: 10,
                                    flexWrap: 'wrap',
                                  }}
                                >
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={() => {
                                      void cleanCategoryItems([item.id], name, undefined, scope);
                                    }}
                                  >
                                    Yes, clean this
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-quiet btn-sm"
                                    onClick={() => {
                                      keepFinding(item.id);
                                    }}
                                  >
                                    Keep it
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                  </div>
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
