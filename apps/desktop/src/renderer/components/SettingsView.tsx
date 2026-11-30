import { useState } from 'react';
import { ChevronRight, X } from 'lucide-react';
import { usePipStore } from '../store.js';

const HELP_ITEMS = [
  {
    id: 'clean-admin',
    title: 'Cleaning by category & running as administrator',
    body: 'Use the filter chips in Clean to inspect System, Browsers, Apps, or Developer caches. Safe items are pre-selected. Locked Windows folders appear under Needs administrator until you click Restart as administrator, which asks Windows for permission and reopens Tidyr without deleting anything automatically.',
  },
  {
    id: 'ask-pip-why',
    title: 'Worth a look first & Ask Pip why',
    body: 'Items under Worth a look first stay unchecked until you decide. Click Ask Pip why on any row to see what the folder does, then pick Yes, clean this or Keep it to hide it until the next scan.',
  },
  {
    id: 'folders-clean',
    title: 'Watching folders for junk caches',
    body: 'Folders starts empty so you stay in control. Drop any folder or click Browse… to add it, then toggle Clean junk to scan it for build artifacts, scratch directories, and caches.',
  },
  {
    id: 'folders-organize',
    title: 'Organizing scattered files & changing destinations',
    body: 'Enable Organize on any watched folder to let Pip infer destinations from file and folder names (never file contents). Click a destination path like Documents\\Notes to pick a different folder before moving.',
  },
  {
    id: 'history-undo',
    title: 'History & one-click Undo',
    body: 'Every clean and folder move appears in History. Reversible runs include an Undo button, and you can clear history from the … menu anytime.',
  },
  {
    id: 'ask-pip-ctrlk',
    title: 'Ask Pip (Ctrl+K) & Groq API keys',
    body: 'Click Ask Pip in the title bar or press Ctrl+K to ask questions about whichever tab you are viewing. Add or remove Groq API keys at the top of Settings; keys are encrypted locally using Windows DPAPI.',
  },
];

export function SettingsView() {
  const {
    groqStatus,
    saveGroqKeys,
    removeGroqKey,
    clearGroqKeys,
    replayOnboarding,
    resetApp,
  } = usePipStore();

  const [newKey, setNewKey] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [howToOpen, setHowToOpen] = useState(false);
  const [openHelpId, setOpenHelpId] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <div className="tab-fade settings-page">
      <header>
        <h1 className="clean-headline">Settings</h1>
      </header>

      {/* 1. Pip's AI */}
      <section className="settings-section" aria-labelledby="settings-ai-heading">
        <div>
          <h2 id="settings-ai-heading" className="settings-title">
            Pip&apos;s AI
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
            Add a free Groq API key so Pip can answer questions naturally and infer folder moves.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newKey.trim()) return;
            void saveGroqKeys([newKey]).then(() => {
              setNewKey('');
              setSavedNotice(true);
            });
          }}
          style={{ display: 'flex', gap: 8, maxWidth: 460 }}
        >
          <input
            type="password"
            className="input-field"
            value={newKey}
            onChange={(e) => {
              setNewKey(e.target.value);
              if (savedNotice) setSavedNotice(false);
            }}
            placeholder="Paste gsk_... key"
            aria-label="Groq API key"
            style={{ flex: 1 }}
          />
          <button type="submit" className="btn btn-quiet" disabled={!newKey.trim()}>
            Add key
          </button>
        </form>

        {savedNotice && (
          <div style={{ fontSize: 12, color: 'var(--accent-mint)' }}>
            Encrypted and saved locally.
          </div>
        )}

        {groqStatus.keyCount > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {groqStatus.maskedPreviews.map((m, i) => (
                <span
                  key={`${m}-${String(i)}`}
                  className="mono"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 8px',
                    borderRadius: 'var(--r-control)',
                    background: 'var(--bg-raised)',
                    border: '1px solid var(--border-control)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {m}
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ width: 18, height: 18 }}
                    aria-label={`Remove key ${m}`}
                    onClick={() => {
                      void removeGroqKey(i);
                    }}
                  >
                    <X size={12} />
                  </button>
                </span>
              ))}

              {groqStatus.keyCount > 1 && (
                <button
                  type="button"
                  className="btn-text btn-text-muted"
                  onClick={() => {
                    void clearGroqKeys();
                  }}
                >
                  Remove all
                </button>
              )}
            </div>
          </div>
        )}

        <div>
          <button
            type="button"
            className="btn-text"
            aria-expanded={howToOpen}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, paddingLeft: 0 }}
            onClick={() => {
              setHowToOpen((v) => !v);
            }}
          >
            <ChevronRight
              size={13}
              className={`group-chevron ${howToOpen ? 'open' : ''}`}
            />
            <span>How to get a key</span>
          </button>

          <div className={`accordion-body ${howToOpen ? 'open' : ''}`}>
            <div className="accordion-inner">
              <ol
                style={{
                  margin: '8px 0 0',
                  paddingLeft: 18,
                  color: 'var(--text-secondary)',
                  fontSize: 12,
                  lineHeight: 1.65,
                }}
              >
                <li>
                  Open <strong style={{ color: 'var(--text-primary)' }}>console.groq.com/keys</strong>{' '}
                  and create a free API key starting with <span className="mono">gsk_</span>.
                </li>
                <li>Paste it above — Tidyr encrypts it on this PC with Windows DPAPI.</li>
              </ol>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Help (Guide folded in as collapsible items) */}
      <section className="settings-section" aria-labelledby="settings-help-heading">
        <h2 id="settings-help-heading" className="settings-title">
          Help
        </h2>

        <div className="list-container">
          {HELP_ITEMS.map((item) => {
            const isOpen = openHelpId === item.id;
            return (
              <div key={item.id} className="group-block">
                <div className="group-header" style={{ background: 'var(--bg-pane)' }}>
                  <button
                    type="button"
                    className="group-toggle-btn"
                    style={{ width: '100%', justifyContent: 'flex-start' }}
                    aria-expanded={isOpen}
                    onClick={() => {
                      setOpenHelpId(isOpen ? null : item.id);
                    }}
                  >
                    <ChevronRight
                      size={14}
                      className={`group-chevron ${isOpen ? 'open' : ''}`}
                    />
                    <span style={{ fontSize: 13, fontWeight: 500 }}>{item.title}</span>
                  </button>
                </div>

                <div className={`accordion-body ${isOpen ? 'open' : ''}`}>
                  <div className="accordion-inner">
                    <div
                      style={{
                        padding: '0 16px 14px 34px',
                        fontSize: 12.5,
                        color: 'var(--text-secondary)',
                        lineHeight: 1.55,
                      }}
                    >
                      {item.body}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Intro */}
      <section className="settings-section" aria-labelledby="settings-intro-heading">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 16,
          }}
        >
          <div>
            <h2 id="settings-intro-heading" className="settings-title">
              Intro
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
              Replay the first-run welcome and hardware overview.
            </p>
          </div>
          <button type="button" className="btn-text" onClick={replayOnboarding}>
            Replay intro
          </button>
        </div>
      </section>

      {/* 4. Danger zone */}
      <section className="settings-section" aria-labelledby="settings-danger-heading">
        <h2 id="settings-danger-heading" className="settings-title">
          Danger zone
        </h2>

        <div className="danger-box">
          <div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>Reset app</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
              Clears saved Groq keys, watched folders, run history, and resets onboarding.
            </div>
          </div>

          {confirmReset ? (
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => {
                  setConfirmReset(false);
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-danger-outline btn-sm"
                onClick={() => {
                  setConfirmReset(false);
                  void resetApp();
                }}
              >
                Confirm reset
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-danger-outline btn-sm"
              onClick={() => {
                setConfirmReset(true);
              }}
            >
              Reset app
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
