import { useEffect, useRef, useState } from 'react';

const TRIGGER = 70;
const MAX = 120;

/**
 * Touch screens: pulling down at the very top of the page refreshes (`onRefresh`). `pull` is how far (for the
 * indicator); nothing happens on devices without touch, or when the page is scrolled.
 */
export function usePullToRefresh(onRefresh: () => Promise<unknown> | void) {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useRef(onRefresh);
  useEffect(() => {
    refresh.current = onRefresh;
  });
  useEffect(() => {
    if (typeof window === 'undefined' || !('ontouchstart' in window)) return;
    let startY: number | null = null;
    let distance = 0;
    const start = (e: TouchEvent) => {
      startY = window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0]!.clientY : null;
      distance = 0;
    };
    const move = (e: TouchEvent) => {
      if (startY === null) return;
      distance = Math.max(0, e.touches[0]!.clientY - startY);
      setPull(Math.min(distance, MAX));
    };
    const end = () => {
      if (startY !== null && distance >= TRIGGER) {
        setRefreshing(true);
        void Promise.resolve(refresh.current()).finally(() => setRefreshing(false));
      }
      startY = null;
      distance = 0;
      setPull(0);
    };
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: true });
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
    return () => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, []);
  return { pull, ready: pull >= TRIGGER, refreshing };
}
