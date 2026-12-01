import { useEffect, useRef } from 'react';
import { playChampagnePop } from '../../lib/tradeSounds';
import { initAudio } from '../../lib/audioEngine';

interface SignalLike {
  symbol?: string;
  timeframe?: string;
  signal?: string;
}

export function useMobileSignalAlert(signals: SignalLike[] | null | undefined, onFresh: (count: number) => void, enabled = true) {
  const prevRef = useRef<Set<string>>(new Set());
  const firstRef = useRef(true);
  const primedRef = useRef(false);

  useEffect(() => {
    // When alerts are disabled, reset baseline so re-enabling does not fire a
    // burst for signals that appeared while disabled.
    if (!enabled) {
      firstRef.current = true;
      primedRef.current = false;
      prevRef.current = new Set();
      return;
    }

    const arr = Array.isArray(signals) ? signals : [];
    const keys = new Set<string>(arr.map((s) => `${s.symbol}_${s.timeframe || '1d'}_${s.signal}`));

    if (firstRef.current) {
      prevRef.current = keys;
      firstRef.current = false;
      if (keys.size > 0) primedRef.current = true;
      return;
    }

    // Async initial load (empty -> populated) should establish baseline, not alert.
    if (!primedRef.current) {
      prevRef.current = keys;
      if (keys.size > 0) primedRef.current = true;
      return;
    }

    let fresh = 0;
    keys.forEach((k) => { if (!prevRef.current.has(k)) fresh++; });
    prevRef.current = keys;
    if (fresh > 0) {
      try { initAudio(); } catch {}
      try {
        const rawA = localStorage.getItem('auto_settings');
        const vol = rawA ? (JSON.parse(rawA)?.volume ?? 0.7) : 0.7;
        playChampagnePop(Math.max(0.05, Math.min(1, vol)));
      } catch { playChampagnePop(0.7); }
      onFresh(fresh);
    }
  }, [signals, onFresh, enabled]);
}