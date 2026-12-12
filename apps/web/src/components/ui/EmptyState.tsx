import type { ReactNode } from 'react';
import { cx } from './cx';

/** A short "nothing here yet" block: icon, one sentence and at most one action (~140px tall). */
export function EmptyState({
  icon,
  title,
  action,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        'flex min-h-[140px] flex-col items-center justify-center gap-2 px-4 py-6 text-center',
        className,
      )}
    >
      {icon && (
        <span
          aria-hidden="true"
          className="grid h-11 w-11 place-items-center rounded-full bg-primary-50 text-primary-600 dark:bg-primary-900/40 dark:text-primary-400"
        >
          {icon}
        </span>
      )}
      <p className="m-0 text-muted">{title}</p>
      {action}
    </div>
  );
}
