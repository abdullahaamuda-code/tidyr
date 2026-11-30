import { useEffect, useState } from 'react';
import { usePipStore } from '../store.js';
import { fmtGB, formatRelativeScanTime } from '../utils/format.js';

export function StatusStrip() {
  const { drives, lastScanAt, scanning, isAdmin } = usePipStore();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => {
      clearInterval(id);
    };
  }, []);

  const primary = drives[0];
  const driveLabel = primary ? primary.mount.replace(/\\+$/, '') : 'C:';
  const freeText = primary ? `${driveLabel} ${fmtGB(primary.freeBytes)} free` : 'Reading drive…';
  const scanText = scanning ? 'Scanning…' : formatRelativeScanTime(lastScanAt, nowMs);
  const roleText = isAdmin ? 'Running as administrator' : 'Running as standard';

  return (
    <footer className="status-strip tabular" aria-label="System status">
      <span>{freeText}</span>
      <span className="status-sep" aria-hidden="true">
        |
      </span>
      <span>{scanText}</span>
      <span className="status-sep" aria-hidden="true">
        |
      </span>
      <span>{roleText}</span>
    </footer>
  );
}
