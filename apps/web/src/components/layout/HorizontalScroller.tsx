import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import './horizontal-scroller.css';

interface Props {
  label: string;
  role?: 'region' | 'tablist';
  activeKey?: string;
  className?: string;
  children: ReactNode;
}

/** A keyboard- and touch-scrollable single-row menu with edge hints and active-item centering. */
export function HorizontalScroller({
  label,
  role = 'region',
  activeKey,
  className = '',
  children,
}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ before: false, after: false });
  const measure = useCallback(() => {
    const node = viewport.current;
    if (!node) return;
    setEdges({
      before: node.scrollLeft > 1,
      after: node.scrollLeft + node.clientWidth < node.scrollWidth - 1,
    });
  }, []);

  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    measure();
    node.addEventListener('scroll', measure, { passive: true });
    const observer =
      typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(node);
    return () => {
      node.removeEventListener('scroll', measure);
      observer?.disconnect();
    };
  }, [measure]);

  // Center the active item by scrolling the row only. `scrollIntoView` would also scroll the page to a row that is
  // below the fold (e.g. the home page's category tabs), so the visitor would land at the bottom of the page.
  useEffect(() => {
    const node = viewport.current;
    const active = node?.querySelector<HTMLElement>(
      '[aria-current="page"], [aria-selected="true"], [aria-pressed="true"]',
    );
    if (!node || !active) return;
    const row = node.getBoundingClientRect();
    const item = active.getBoundingClientRect();
    const delta = item.left + item.width / 2 - (row.left + row.width / 2);
    if (Math.abs(delta) > 1) node.scrollBy?.({ left: delta, behavior: 'smooth' });
  }, [activeKey]);

  return (
    <div
      className={`horizontal-scroller ${className}`.trim()}
      data-scroll-before={edges.before}
      data-scroll-after={edges.after}
    >
      <div
        ref={viewport}
        className="horizontal-scroller__viewport"
        role={role}
        aria-label={label}
        tabIndex={0}
      >
        {children}
      </div>
    </div>
  );
}
