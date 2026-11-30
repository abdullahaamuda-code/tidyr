import { useEffect, useRef, useState } from 'react';
import type { Finding } from '@spotless/core';

export function fmtSize(bytes: number): string {
  if (bytes >= 1024 ** 3) {
    const gb = bytes / 1024 ** 3;
    return `${gb >= 10 ? gb.toFixed(1) : gb.toFixed(2)} GB`;
  }
  if (bytes >= 1024 ** 2) {
    const mb = bytes / 1024 ** 2;
    return `${mb >= 10 ? mb.toFixed(0) : mb.toFixed(1)} MB`;
  }
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${String(bytes)} B`;
}

export function fmtGB(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

export function formatRelativeScanTime(ts: number | null, nowMs: number = Date.now()): string {
  if (!ts) return 'Not scanned yet';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 45) return 'Last scan just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Last scan ${String(mins)} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `Last scan ${String(hrs)} hr ago`;
  return 'Last scan earlier';
}

export function formatFriendlyDestination(fullPath: string): string {
  const userMatch = /^[A-Za-z]:\\Users\\[^\\]+\\(.+)$/i.exec(fullPath);
  if (userMatch?.[1]) {
    return userMatch[1];
  }
  return fullPath;
}

function getPathTail(fullPath: string, segments: number): string {
  const parts = fullPath.split(/[\\/]+/).filter(Boolean);
  return parts.slice(-segments).join('\\');
}

/**
 * Produces unambiguous display names for findings. When multiple findings share
 * the same ruleName (e.g. multi-path rules like ZCode CLI & Workspace Cache),
 * appends the distinguishing path tail so each row is clearly identifiable.
 */
export function getFindingDisplayNames(findings: Finding[]): Map<string, string> {
  const baseNames = new Map<string, string>();
  const counts = new Map<string, number>();

  for (const f of findings) {
    const base =
      typeof f.meta['ruleName'] === 'string' && f.meta['ruleName'].trim().length > 0
        ? f.meta['ruleName'].trim()
        : getPathTail(f.path, 2);
    baseNames.set(f.id, base);
    const key = base.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const resolved = new Map<string, string>();
  const suffixCounts = new Map<string, number>();

  for (const f of findings) {
    const base = baseNames.get(f.id) ?? f.path;
    if ((counts.get(base.toLowerCase()) ?? 0) <= 1) {
      resolved.set(f.id, base);
      continue;
    }
    const candidate = `${base} (${getPathTail(f.path, 1)})`;
    suffixCounts.set(candidate.toLowerCase(), (suffixCounts.get(candidate.toLowerCase()) ?? 0) + 1);
  }

  for (const f of findings) {
    if (resolved.has(f.id)) continue;
    const base = baseNames.get(f.id) ?? f.path;
    const oneSeg = `${base} (${getPathTail(f.path, 1)})`;
    if ((suffixCounts.get(oneSeg.toLowerCase()) ?? 0) <= 1) {
      resolved.set(f.id, oneSeg);
    } else {
      resolved.set(f.id, `${base} (${getPathTail(f.path, 2)})`);
    }
  }

  return resolved;
}

/**
 * Animates a numeric value with a 500ms cubic ease-out transition,
 * respecting prefers-reduced-motion.
 */
export function useCountUp(targetValue: number, durationMs = 500): number {
  const [display, setDisplay] = useState(targetValue);
  const currentRef = useRef(targetValue);

  useEffect(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion || durationMs <= 0) {
      currentRef.current = targetValue;
      setDisplay(targetValue);
      return;
    }

    const startValue = currentRef.current;
    if (Math.abs(targetValue - startValue) < 0.01) {
      currentRef.current = targetValue;
      setDisplay(targetValue);
      return;
    }

    let rafId = 0;
    const startTime = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = startValue + (targetValue - startValue) * eased;
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        currentRef.current = targetValue;
        setDisplay(targetValue);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [targetValue, durationMs]);

  return display;
}
