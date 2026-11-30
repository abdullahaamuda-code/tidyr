import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Send, X } from 'lucide-react';
import { SECTION_LABELS, usePipStore, type AppTab, type CleanCategoryFilter } from '../store.js';
import { fmtSize } from '../utils/format.js';
import { PipAvatar } from './PipAvatar.js';

function cleanFormattedLines(raw: string): string[] {
  return raw
    .replace(/\*\*/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/`/g, '')
    .split('\n')
    .map((line) => line.replace(/^\*\s+/, '- ').trimEnd())
    .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''));
}

const CLEAN_FILTER_PROMPTS: Record<CleanCategoryFilter, string[]> = {
  all: ['What takes the most space here?', 'Recommend a safe quick win'],
  system: ['What takes the most space in System?', 'Is Windows Temp safe to clear?'],
  browser: ['Will cleaning browsers log me out?', 'Which browser is using the most space?'],
  'app-cache': ['Which app is holding the most cache?', 'Does clearing app cache reset settings?'],
  'dev-tool': ['What takes the most space in Dev Tools?', 'Which cache is safest to remove?'],
};

const TAB_PROMPTS: Record<AppTab, string[]> = {
  clean: CLEAN_FILTER_PROMPTS.all,
  folders: ['How does Pip decide where files go?', 'Can I undo a folder move?'],
  history: ['How does Undo work?', 'Explain my most recent run'],
  settings: ['How are my API keys stored?', 'What does Reset app do?'],
};

export function PipChatPopover() {
  const {
    activeTab,
    cleanCategoryFilter,
    chatOpen,
    setChatOpen,
    resetChat,
    chatLoading,
    chatMessages,
    sendChatMessage,
    findings,
    cleanCategoryItems,
    groqStatus,
    setActiveTab,
  } = usePipStore();
  const [input, setInput] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!chatOpen) return;
    inputRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setChatOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [chatOpen, setChatOpen]);

  useEffect(() => {
    if (!chatOpen) return;
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chatMessages.length, chatLoading, chatOpen]);

  if (!chatOpen) return null;

  const sectionLabel = SECTION_LABELS[activeTab];
  const prompts =
    activeTab === 'clean' ? CLEAN_FILTER_PROMPTS[cleanCategoryFilter] : TAB_PROMPTS[activeTab];

  const handleSend = (text: string) => {
    if (!text.trim() || chatLoading) return;
    setInput('');
    void sendChatMessage(text);
  };

  return (
    <>
      <div
        className="popover-backdrop"
        aria-hidden="true"
        onClick={() => {
          setChatOpen(false);
        }}
      />

      <div className="pip-popover-v2" role="dialog" aria-label="Ask Pip">
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 14px',
            borderBottom: '1px solid var(--border-hairline)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <PipAvatar mood={chatLoading ? 'thinking' : 'idle'} size={28} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 13 }}>Pip</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Helping with {sectionLabel}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button
              type="button"
              className="btn-text btn-text-muted"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onClick={resetChat}
              title="New conversation"
            >
              <RotateCcw size={12} />
              Reset
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setChatOpen(false);
              }}
              aria-label="Close Ask Pip"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* Missing Groq key notice */}
        {groqStatus.keyCount === 0 && (
          <div
            style={{
              margin: '10px 12px 0',
              padding: '8px 10px',
              borderRadius: 'var(--r-control)',
              background: 'var(--bg-pane)',
              border: '1px solid var(--border-hairline)',
              fontSize: 12,
              color: 'var(--text-secondary)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
            }}
          >
            <span>Add a Groq API key in Settings for natural answers.</span>
            <button
              type="button"
              className="btn-text"
              style={{ flexShrink: 0 }}
              onClick={() => {
                setActiveTab('settings');
                setChatOpen(false);
              }}
            >
              Settings
            </button>
          </div>
        )}

        {/* Messages */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: 12,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
            minHeight: 180,
          }}
        >
          {chatMessages.map((msg) => {
            const recIds = msg.replyData?.recommendedActionIds ?? [];
            const recFindings = findings.filter((f) => recIds.includes(f.id));
            const recBytes = recFindings.reduce((s, f) => s + f.sizeBytes, 0);
            const lines = cleanFormattedLines(msg.text);

            return (
              <div
                key={msg.id}
                style={{
                  alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                  maxWidth: '88%',
                  padding: '8px 11px',
                  borderRadius: 'var(--r-card)',
                  background: msg.role === 'user' ? 'var(--bg-selected)' : 'var(--bg-pane)',
                  border: '1px solid var(--border-hairline)',
                  fontSize: 13,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 4,
                }}
              >
                {lines.map((line, i) => (
                  <div
                    key={i}
                    style={{
                      paddingLeft: line.startsWith('- ') ? 8 : 0,
                      lineHeight: 1.45,
                    }}
                  >
                    {line}
                  </div>
                ))}

                {msg.replyData?.safeToClean && recFindings.length > 0 && !msg.actionDone && (
                  <div style={{ marginTop: 6 }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm tabular"
                      onClick={() => {
                        void cleanCategoryItems(
                          recFindings.map((r) => r.id),
                          'Pip Suggestion',
                          msg.id
                        );
                      }}
                    >
                      Clean {String(recFindings.length)} items ({fmtSize(recBytes)})
                    </button>
                  </div>
                )}

                {msg.actionDone && (
                  <div style={{ marginTop: 4, fontSize: 12, color: 'var(--accent-mint)' }}>
                    Cleaned these items.
                  </div>
                )}
              </div>
            );
          })}

          {chatLoading && (
            <div
              style={{
                alignSelf: 'flex-start',
                padding: '9px 12px',
                borderRadius: 'var(--r-card)',
                background: 'var(--bg-pane)',
                border: '1px solid var(--border-hairline)',
                display: 'inline-flex',
                alignItems: 'center',
              }}
              aria-label="Pip is thinking"
            >
              <span className="pip-thinking-dots">
                <span />
                <span />
                <span />
              </span>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Presets */}
        <div
          style={{
            padding: '8px 12px',
            borderTop: '1px solid var(--border-hairline)',
            display: 'flex',
            gap: 6,
            flexWrap: 'wrap',
          }}
        >
          {prompts.map((q) => (
            <button
              key={q}
              type="button"
              className="btn btn-quiet btn-sm"
              onClick={() => {
                handleSend(q);
              }}
            >
              {q}
            </button>
          ))}
        </div>

        {/* Input */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend(input);
          }}
          style={{
            display: 'flex',
            gap: 8,
            padding: '10px 12px',
            borderTop: '1px solid var(--border-hairline)',
            background: 'var(--bg-pane)',
          }}
        >
          <input
            ref={inputRef}
            type="text"
            className="input-field"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
            }}
            placeholder={`Ask Pip about ${sectionLabel}…`}
            style={{ flex: 1 }}
          />
          <button
            type="submit"
            className="btn btn-primary"
            style={{ width: 34, padding: 0 }}
            disabled={chatLoading || !input.trim()}
            aria-label="Send message"
          >
            <Send size={14} />
          </button>
        </form>
      </div>
    </>
  );
}
