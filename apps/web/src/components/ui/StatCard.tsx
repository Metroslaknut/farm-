import type { ReactNode } from 'react';
import { cx } from './cx';

/**
 * A KPI card (FlexAdmin-style): small grey label, large figure, a line icon in the corner, and an optional change
 * badge and footer (e.g. a sparkline). Renders a `<dt>`/`<dd>` pair, so place it inside a `<dl>`.
 */
export function StatCard({
  label,
  value,
  icon,
  change,
  footer,
  className,
}: {
  label: ReactNode;
  value: ReactNode;
  icon?: ReactNode;
  /** Change against the previous period, in percent; `label` is the sentence for screen readers and the tooltip. */
  change?: { percent: number; label: string } | null;
  footer?: ReactNode;
  className?: string;
}) {
  const up = (change?.percent ?? 0) >= 0;
  return (
    <div
      className={cx(
        'relative min-w-0 rounded-xl border border-[color:var(--ds-card-border)] bg-surface p-4 shadow-card',
        className,
      )}
    >
      <dt className={cx('text-sm leading-snug text-muted', icon ? 'pe-10' : undefined)}>{label}</dt>
      <dd className="m-0 mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-2xl font-semibold tabular-nums leading-tight text-foreground">
          {value}
        </span>
        {change && (
          <span
            title={change.label}
            className={cx(
              'inline-flex items-center rounded px-1.5 py-0.5 text-xs font-medium tabular-nums',
              up ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger',
            )}
          >
            <span aria-hidden="true">
              {up ? '▲' : '▼'} {Math.abs(change.percent)}%
            </span>
            <span className="ds-sr-only">{change.label}</span>
          </span>
        )}
        {footer}
      </dd>
      {icon && (
        <span
          aria-hidden="true"
          className="absolute end-4 top-4 text-primary-600 dark:text-primary-400"
        >
          {icon}
        </span>
      )}
    </div>
  );
}
