import { useEffect, useMemo, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { RunHistoryItem } from '../../shared/ipc.js';
import { usePipStore } from '../store.js';
import { fmtSize } from '../utils/format.js';

function getDateGroupLabel(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const itemStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const dayDiff = Math.round((todayStart - itemStart) / 86_400_000);

  if (dayDiff === 0) return 'Today';
  if (dayDiff === 1) return 'Yesterday';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function HistoryView() {
  const { runHistory, undoRun, clearHistory, undoingActive } = usePipStore();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, [menuOpen]);

  const grouped = useMemo(() => {
    const map = new Map<string, RunHistoryItem[]>();
    for (const item of runHistory) {
      const label = getDateGroupLabel(item.createdAt);
      const list = map.get(label);
      if (list) list.push(item);
      else map.set(label, [item]);
    }
    return Array.from(map.entries());
  }, [runHistory]);

  return (
    <div className="tab-fade" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <header
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: 16,
        }}
      >
        <div>
          <h1 className="clean-headline">History</h1>
          <div className="clean-subline">
            Cleans and folder moves appear here, and most can be undone.
          </div>
        </div>

        {runHistory.length > 0 && (
          <div className="menu-wrap" ref={menuRef}>
            <button
              type="button"
              className="icon-btn"
              aria-label="History options"
              aria-expanded={menuOpen}
              onClick={() => {
                setMenuOpen((o) => !o);
              }}
            >
              <MoreHorizontal size={16} />
            </button>

            {menuOpen && (
              <div className="menu-dropdown" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    setMenuOpen(false);
                    void clearHistory();
                  }}
                >
                  Clear history
                </button>
              </div>
            )}
          </div>
        )}
      </header>

      <section className="list-container">
        {runHistory.length === 0 ? (
          <div
            style={{
              padding: '44px 20px',
              textAlign: 'center',
              color: 'var(--text-secondary)',
              fontSize: 13,
            }}
          >
            Nothing yet. Your cleans and moves show up here, and most can be undone.
          </div>
        ) : (
          grouped.map(([dateLabel, items]) => (
            <div key={dateLabel} className="group-block">
              <div className="group-header">
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>
                  {dateLabel}
                </span>
              </div>

              {items.map((item) => (
                <div
                  key={item.id}
                  className="finding-row"
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div className="finding-name">{item.categoryLabel}</div>
                    <div className="finding-reason tabular">
                      {String(item.itemCount)} {item.itemCount === 1 ? 'item' : 'items'} ·{' '}
                      {fmtSize(item.totalBytesFreed)} · {formatTime(item.createdAt)}
                    </div>
                  </div>

                  {item.canUndo && (
                    <button
                      type="button"
                      className="btn-text"
                      disabled={undoingActive}
                      onClick={() => {
                        void undoRun(item.id);
                      }}
                    >
                      {undoingActive ? 'Restoring…' : 'Undo'}
                    </button>
                  )}
                </div>
              ))}
            </div>
          ))
        )}
      </section>
    </div>
  );
}
