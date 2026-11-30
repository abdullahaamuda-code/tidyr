import { MessageSquare, Settings } from 'lucide-react';
import { usePipStore, type AppTab } from '../store.js';
import { PipAvatar } from './PipAvatar.js';

const TOP_TABS: Array<{ id: AppTab; label: string }> = [
  { id: 'clean', label: 'Clean' },
  { id: 'folders', label: 'Folders' },
  { id: 'history', label: 'History' },
];

export function TitleBar({ showNav = true }: { showNav?: boolean }) {
  const {
    activeTab,
    setActiveTab,
    chatOpen,
    setChatOpen,
    chatLoading,
    scanning,
    cleaningActive,
  } = usePipStore();

  const miniMood = chatLoading || cleaningActive ? 'thinking' : scanning ? 'scanning' : 'idle';

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <div className="titlebar-brand">
          <PipAvatar mood={miniMood} size={22} animate={false} />
          <span>Tidyr</span>
        </div>

        {showNav && (
          <nav className="titlebar-tabs" aria-label="Primary navigation">
            {TOP_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`titlebar-tab ${activeTab === tab.id ? 'active' : ''}`}
                aria-current={activeTab === tab.id ? 'page' : undefined}
                onClick={() => {
                  setActiveTab(tab.id);
                }}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        )}
      </div>

      {showNav && (
        <div className="titlebar-right">
          <button
            type="button"
            className={`titlebar-action-btn ${chatOpen ? 'active' : ''}`}
            aria-expanded={chatOpen}
            aria-label="Ask Pip (Ctrl+K)"
            onClick={() => {
              setChatOpen(!chatOpen);
            }}
          >
            <MessageSquare size={13} />
            <span>Ask Pip</span>
            <kbd className="kbd-hint">Ctrl+K</kbd>
          </button>

          <button
            type="button"
            className={`icon-btn ${activeTab === 'settings' ? 'active' : ''}`}
            aria-label="Settings"
            title="Settings"
            aria-current={activeTab === 'settings' ? 'page' : undefined}
            onClick={() => {
              setActiveTab('settings');
            }}
          >
            <Settings size={15} />
          </button>
        </div>
      )}
    </header>
  );
}
