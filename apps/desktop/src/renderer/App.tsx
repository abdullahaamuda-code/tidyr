import { useEffect } from 'react';
import { CleanView } from './components/CleanView.js';
import { FoldersView } from './components/FoldersView.js';
import { HistoryView } from './components/HistoryView.js';
import { OnboardingFlow } from './components/OnboardingFlow.js';
import { PipChatPopover } from './components/PipChatPopover.js';
import { SettingsView } from './components/SettingsView.js';
import { StatusStrip } from './components/StatusStrip.js';
import { TitleBar } from './components/TitleBar.js';
import { usePipStore } from './store.js';

export function App() {
  const {
    initialized,
    onboardingDone,
    specs,
    activeTab,
    errorMessage,
    chatOpen,
    init,
    completeOnboarding,
    setChatOpen,
    dismissError,
  } = usePipStore();

  useEffect(() => {
    void init();
  }, [init]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setChatOpen(!chatOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [chatOpen, setChatOpen]);

  if (!initialized) {
    return null;
  }

  if (!onboardingDone) {
    return (
      <OnboardingFlow
        specs={specs}
        onComplete={(mode) => {
          void completeOnboarding(mode);
        }}
      />
    );
  }

  return (
    <div className="app-frame">
      <TitleBar showNav />

      <div className="workspace-pane">
        <main className="workspace-scroll">
          <div className="workspace-inner">
            {errorMessage && (
              <div
                role="alert"
                style={{
                  padding: '10px 14px',
                  borderRadius: 'var(--r-card)',
                  border: '1px solid rgba(255, 122, 144, 0.45)',
                  background: 'rgba(255, 122, 144, 0.08)',
                  color: 'var(--accent-rose)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  fontSize: 13,
                }}
              >
                <span>{errorMessage}</span>
                <button
                  type="button"
                  className="btn-text"
                  style={{ color: 'var(--accent-rose)' }}
                  onClick={dismissError}
                >
                  Dismiss
                </button>
              </div>
            )}

            {activeTab === 'clean' && <CleanView />}
            {activeTab === 'folders' && <FoldersView />}
            {activeTab === 'history' && <HistoryView />}
            {activeTab === 'settings' && <SettingsView />}
          </div>
        </main>
      </div>

      <StatusStrip />
      <PipChatPopover />
    </div>
  );
}
