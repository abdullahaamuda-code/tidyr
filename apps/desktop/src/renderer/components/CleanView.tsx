import { useEffect, useMemo, useState } from 'react';
import { Lock, Pause, Play, Square } from 'lucide-react';
import { usePipStore, type CleanCategoryFilter } from '../store.js';
import { fmtSize, useCountUp } from '../utils/format.js';
import { FindingsWorkspace } from './FindingsWorkspace.js';
import { PipAvatar } from './PipAvatar.js';

const CATEGORY_CHIPS: Array<{ id: CleanCategoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'system', label: 'System' },
  { id: 'browser', label: 'Browsers' },
  { id: 'app-cache', label: 'Apps' },
  { id: 'dev-tool', label: 'Developer' },
];

export function CleanView() {
  const {
    findings,
    cleanCategoryFilter,
    setCleanCategoryFilter,
    scanning,
    scanPaused,
    scanProgress,
    cleaningActive,
    startScan,
    pauseScan,
    resumeScan,
    cancelScan,
    isAdmin,
    relaunchAsAdmin,
    cleanFeedback,
  } = usePipStore();

  const [showAdminConfirm, setShowAdminConfirm] = useState(false);

  useEffect(() => {
    if (!showAdminConfirm) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowAdminConfirm(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [showAdminConfirm]);

  const pcFindings = useMemo(
    () => findings.filter((f) => f.category !== 'project'),
    [findings]
  );

  const scopedFindings = useMemo(() => {
    if (cleanCategoryFilter === 'all') return pcFindings;
    return pcFindings.filter((f) => f.category === cleanCategoryFilter);
  }, [pcFindings, cleanCategoryFilter]);

  const totalBytes = useMemo(
    () => scopedFindings.reduce((s, f) => s + f.sizeBytes, 0),
    [scopedFindings]
  );

  const safeRightNowBytes = useMemo(
    () =>
      scopedFindings
        .filter((f) => (f.tier === 'SAFE' || f.tier === 'REGEN') && (!f.requiresAdmin || isAdmin))
        .reduce((s, f) => s + f.sizeBytes, 0),
    [scopedFindings, isAdmin]
  );

  const animatedTotal = useCountUp(totalBytes, 500);
  const animatedSafe = useCountUp(safeRightNowBytes, 500);

  const hasAdminItems = !isAdmin && scopedFindings.some((f) => f.requiresAdmin);
  const activeChipLabel =
    CATEGORY_CHIPS.find((c) => c.id === cleanCategoryFilter)?.label ?? 'All Junk';
  const cleanLabel = cleanCategoryFilter === 'all' ? 'All Junk' : activeChipLabel;

  const isEmpty = !scanning && scopedFindings.length === 0 && !cleanFeedback?.active;
  const pipMood = cleaningActive
    ? 'thinking'
    : scanning
      ? 'scanning'
      : isEmpty
        ? 'happy'
        : 'idle';

  return (
    <div className="tab-fade" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      {/* Header (left-aligned, no card around it) */}
      <header className="clean-header">
        <div className="clean-header-left">
          <PipAvatar mood={pipMood} size={40} />
          <div style={{ minWidth: 0 }}>
            {scanning ? (
              <>
                <h1 className="clean-headline">
                  {scanPaused ? 'Scan paused.' : 'Looking through your PC…'}
                </h1>
                <div className="clean-subline clean-subline-muted">
                  {scanPaused
                    ? 'Resume when you are ready.'
                    : scanProgress?.currentPath ?? 'Checking system caches…'}
                </div>
              </>
            ) : isEmpty ? (
              <>
                <h1 className="clean-headline">Nothing left to tidy.</h1>
                <div className="clean-subline">
                  {cleanCategoryFilter === 'all'
                    ? 'All scanned categories look clean right now.'
                    : `No items found in ${activeChipLabel}.`}
                </div>
              </>
            ) : (
              <>
                <h1 className="clean-headline tabular">
                  I found {fmtSize(animatedTotal)} I can clear.
                </h1>
                <div className="clean-subline tabular">
                  <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                    {fmtSize(animatedSafe)}
                  </strong>{' '}
                  is safe right now.
                </div>
              </>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {scanning ? (
            <>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  if (scanPaused) void resumeScan();
                  else void pauseScan();
                }}
              >
                {scanPaused ? <Play size={13} /> : <Pause size={13} />}
                {scanPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  void cancelScan();
                }}
              >
                <Square size={12} />
                Stop
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-quiet"
              disabled={cleaningActive}
              onClick={() => {
                void startScan();
              }}
            >
              Scan again
            </button>
          )}
        </div>
      </header>

      {/* Category Filter Chips (size on hover tooltip only) */}
      <div className="filter-chips" role="tablist" aria-label="Junk categories">
        {CATEGORY_CHIPS.map((chip) => {
          const catBytes =
            chip.id === 'all'
              ? pcFindings.reduce((s, f) => s + f.sizeBytes, 0)
              : pcFindings
                  .filter((f) => f.category === chip.id)
                  .reduce((s, f) => s + f.sizeBytes, 0);

          return (
            <button
              key={chip.id}
              type="button"
              role="tab"
              aria-selected={cleanCategoryFilter === chip.id}
              className={`filter-chip ${cleanCategoryFilter === chip.id ? 'active' : ''}`}
              title={catBytes > 0 ? `${chip.label} · ${fmtSize(catBytes)}` : chip.label}
              onClick={() => {
                setCleanCategoryFilter(chip.id);
              }}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* Admin Notice (only when needed) */}
      {hasAdminItems && (
        <div className="admin-notice">
          <Lock size={12} color="var(--text-tertiary)" />
          <span>Some Windows system items need elevated permission.</span>
          <button
            type="button"
            className="btn-text"
            onClick={() => {
              setShowAdminConfirm(true);
            }}
          >
            Restart as administrator
          </button>
        </div>
      )}

      {/* Main Content */}
      {isEmpty ? (
        <div
          className="surface-card"
          style={{
            padding: '44px 24px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 10,
            textAlign: 'center',
          }}
        >
          <PipAvatar mood="happy" size={44} />
          <div style={{ fontSize: 14, fontWeight: 600 }}>Nothing left to tidy.</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
            Run Scan again anytime to check for new caches.
          </div>
        </div>
      ) : (
        <FindingsWorkspace
          scope="clean"
          findings={scopedFindings}
          cleanLabel={cleanLabel}
        />
      )}

      {/* Existing Restart as Administrator Confirm Modal */}
      {showAdminConfirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Restart Tidyr as Administrator"
          className="modal-scrim"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowAdminConfirm(false);
          }}
        >
          <div className="modal">
            <h2 style={{ fontSize: 17, fontWeight: 600 }}>Restart Tidyr as Administrator?</h2>
            <p style={{ margin: '10px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
              Windows locks certain system folders (like Windows Update downloads and setup logs)
              unless an app runs with administrator permission.
            </p>
            <p style={{ margin: '10px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
              If you continue, Windows will show a confirmation prompt and reopen Tidyr.{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                Nothing is deleted automatically
              </strong>
              —you still choose every item to clean.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
              <button
                type="button"
                className="btn btn-quiet"
                onClick={() => {
                  setShowAdminConfirm(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setShowAdminConfirm(false);
                  void relaunchAsAdmin();
                }}
              >
                Continue as administrator
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
