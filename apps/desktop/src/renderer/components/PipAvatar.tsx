export type PipMood = 'idle' | 'scanning' | 'thinking' | 'happy' | 'curious';

interface PipAvatarProps {
  mood?: PipMood;
  size?: number;
  animate?: boolean;
}

const MINT = '#5fd6a4';

/**
 * Pip robot mark in the v2 mint palette with state-specific visor animations.
 */
export function PipAvatar({ mood = 'idle', size = 40, animate = true }: PipAvatarProps) {
  return (
    <div
      style={{
        position: 'relative',
        width: size,
        height: size,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
      aria-label={`Pip (${mood})`}
    >
      {mood === 'scanning' && animate && (
        <span
          className="pip-radar"
          aria-hidden="true"
          style={{
            position: 'absolute',
            inset: -2,
            borderRadius: '50%',
            border: '1.5px solid rgba(95, 214, 164, 0.55)',
          }}
        />
      )}

      <svg
        width={size}
        height={size}
        viewBox="0 0 64 64"
        fill="none"
        className={animate ? 'pip-float' : undefined}
        style={{
          transform: mood === 'curious' ? 'rotate(-5deg)' : undefined,
        }}
      >
        {/* Antenna */}
        <line x1="32" y1="8" x2="32" y2="14" stroke={MINT} strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="32" cy="6.5" r="2.8" fill={MINT} />

        {/* Robot Head */}
        <rect
          x="10"
          y="14"
          width="44"
          height="38"
          rx="13"
          fill="#1d2128"
          stroke="#2c323b"
          strokeWidth="2"
        />

        {/* Visor */}
        <rect x="17" y="22" width="30" height="20" rx="7" fill="#101216" />

        {/* State-specific Visor Expressions */}
        {mood === 'thinking' ? (
          <g>
            <circle cx="24" cy="32" r="2.4" fill={MINT} className="pip-dot-1" />
            <circle cx="32" cy="32" r="2.4" fill={MINT} className="pip-dot-2" />
            <circle cx="40" cy="32" r="2.4" fill={MINT} className="pip-dot-3" />
          </g>
        ) : mood === 'scanning' ? (
          <g>
            <rect x="22" y="28.5" width="5" height="6" rx="2.5" fill={MINT} opacity="0.4" />
            <rect x="37" y="28.5" width="5" height="6" rx="2.5" fill={MINT} opacity="0.4" />
            <rect
              x="30"
              y="24"
              width="3.5"
              height="16"
              rx="1.75"
              fill={MINT}
              className="pip-visor-sweep"
            />
          </g>
        ) : mood === 'happy' ? (
          <g>
            <path
              d="M21 32 Q25 27 29 32"
              stroke={MINT}
              strokeWidth="2.6"
              strokeLinecap="round"
              fill="none"
            />
            <path
              d="M35 32 Q39 27 43 32"
              stroke={MINT}
              strokeWidth="2.6"
              strokeLinecap="round"
              fill="none"
            />
          </g>
        ) : (
          <g className={animate ? 'pip-blink' : undefined}>
            <rect x="22" y="28.5" width="5" height="6.5" rx="2.5" fill={MINT} />
            <rect x="37" y="28.5" width="5" height="6.5" rx="2.5" fill={MINT} />
          </g>
        )}

        {/* Smile */}
        <path
          d="M27 37.5 Q32 40.5 37 37.5"
          stroke="rgba(95, 214, 164, 0.55)"
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
    </div>
  );
}
