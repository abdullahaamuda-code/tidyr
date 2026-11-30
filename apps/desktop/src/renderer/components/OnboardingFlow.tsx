import { useEffect, useState } from 'react';
import { Cpu, HardDrive, MemoryStick } from 'lucide-react';
import type { DeviceSpecs } from '../../shared/ipc.js';
import { fmtGB, useCountUp } from '../utils/format.js';
import { PipAvatar } from './PipAvatar.js';
import { TitleBar } from './TitleBar.js';

interface OnboardingFlowProps {
  specs: DeviceSpecs | null;
  onComplete: (mode: 'ask' | 'guided') => void;
}

export function OnboardingFlow({ specs, onComplete }: OnboardingFlowProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [guidanceMode, setGuidanceMode] = useState<'ask' | 'guided'>('ask');
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [revealedCount, setRevealedCount] = useState(0);

  const targetGb = specs ? Math.max(1, Math.round(specs.estimatedReclaimableBytes / 1024 ** 3)) : 21;
  const animatedGb = useCountUp(step === 2 && revealedCount >= 3 ? targetGb : 0, 500);

  useEffect(() => {
    if (step !== 2) return;
    setRevealedCount(0);

    const timers = [
      setTimeout(() => {
        setRevealedCount(1);
      }, 180),
      setTimeout(() => {
        setRevealedCount(2);
      }, 360),
      setTimeout(() => {
        setRevealedCount(3);
      }, 540),
    ];

    return () => {
      timers.forEach(clearTimeout);
    };
  }, [step]);

  return (
    <div className="app-frame">
      <TitleBar showNav={false} />

      <div className="onboarding-wrap">
        <div className="onboarding-inner">
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
            <PipAvatar
              mood={step === 1 ? 'idle' : revealedCount < 3 ? 'scanning' : 'happy'}
              size={96}
            />

            <div className="step-dots" aria-label={`Step ${String(step)} of 2`}>
              <span className={`step-dot ${step === 1 ? 'active' : ''}`} />
              <span className={`step-dot ${step === 2 ? 'active' : ''}`} />
            </div>
          </div>

          {step === 1 && (
            <div className="tab-fade" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ textAlign: 'center' }}>
                <h1
                  style={{
                    fontSize: 26,
                    fontWeight: 600,
                    letterSpacing: '-0.02em',
                    color: 'var(--text-primary)',
                  }}
                >
                  Welcome to Tidyr
                </h1>
                <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)', textWrap: 'balance' }}>
                  Pip inspects caches and folder names read-only. Passwords and private keys stay protected.
                </p>
              </div>

              <div
                role="radiogroup"
                aria-label="How Pip should handle unfamiliar items"
                style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
              >
                <label className={`radio-row ${guidanceMode === 'ask' ? 'selected' : ''}`}>
                  <input
                    type="radio"
                    name="guidanceMode"
                    value="ask"
                    checked={guidanceMode === 'ask'}
                    onChange={() => {
                      setGuidanceMode('ask');
                    }}
                    style={{ marginTop: 3 }}
                  />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>Ask before anything unsure</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                      Safe caches are pre-selected. Items worth a look wait for your approval.
                    </div>
                  </div>
                </label>

                <label className={`radio-row ${guidanceMode === 'guided' ? 'selected' : ''}`}>
                  <input
                    type="radio"
                    name="guidanceMode"
                    value="guided"
                    checked={guidanceMode === 'guided'}
                    onChange={() => {
                      setGuidanceMode('guided');
                    }}
                    style={{ marginTop: 3 }}
                  />
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13 }}>Let Pip recommend &amp; guide</div>
                    <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                      Pip suggests what to review and explains folders in plain English.
                    </div>
                  </div>
                </label>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label htmlFor="onboarding-groq-key" style={{ fontSize: 12, fontWeight: 600 }}>
                    Groq API key
                  </label>
                  <span style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>Optional</span>
                </div>
                <input
                  id="onboarding-groq-key"
                  type="password"
                  className="input-field"
                  value={groqKeyInput}
                  onChange={(e) => {
                    setGroqKeyInput(e.target.value);
                  }}
                  placeholder="Paste gsk_... or leave blank"
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const trimmed = groqKeyInput.trim();
                    if (trimmed.startsWith('gsk_')) {
                      void window.pip?.saveGroqKeys([trimmed]);
                    }
                    setStep(2);
                  }}
                >
                  Inspect my PC
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="tab-fade" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ textAlign: 'center' }}>
                <h1
                  style={{
                    fontSize: 26,
                    fontWeight: 600,
                    letterSpacing: '-0.02em',
                    color: 'var(--text-primary)',
                  }}
                >
                  {revealedCount < 3
                    ? 'Checking your PC…'
                    : specs?.hostname ?? 'Your PC is ready'}
                </h1>
                <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--text-secondary)' }}>
                  {revealedCount >= 3 ? (
                    <span className="tabular">
                      About <strong style={{ color: 'var(--accent-mint)' }}>{Math.round(animatedGb)} GB</strong> ready to inspect
                    </span>
                  ) : (
                    'Reading hardware and drive capacity…'
                  )}
                </p>
              </div>

              <div className="hw-tiles">
                {revealedCount >= 1 && (
                  <div className="hw-tile">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)', fontSize: 12 }}>
                      <Cpu size={14} color="var(--accent-mint)" />
                      <span>Processor</span>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600, marginTop: 6 }}>
                      {specs?.cpuModel ?? 'Multi-core CPU'}
                    </div>
                  </div>
                )}

                {revealedCount >= 2 && (
                  <div className="hw-tile">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)', fontSize: 12 }}>
                      <MemoryStick size={14} color="var(--accent-mint)" />
                      <span>Memory</span>
                    </div>
                    <div className="tabular" style={{ fontSize: 13, fontWeight: 600, marginTop: 6 }}>
                      {specs ? fmtGB(specs.totalRamBytes) : '16.0 GB'}
                    </div>
                  </div>
                )}

                {revealedCount >= 3 && (
                  <div className="hw-tile">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-secondary)', fontSize: 12 }}>
                      <HardDrive size={14} color="var(--accent-mint)" />
                      <span>Storage</span>
                    </div>
                    <div className="tabular" style={{ fontSize: 13, fontWeight: 600, marginTop: 6 }}>
                      {specs ? `${fmtGB(specs.freeDiskBytes)} free` : 'Checking…'}
                    </div>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
                <button
                  type="button"
                  className="btn-text btn-text-muted"
                  onClick={() => {
                    setStep(1);
                  }}
                >
                  Back
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    onComplete(guidanceMode);
                  }}
                >
                  Open Tidyr
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
