import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import { errorMessage } from './format';

export interface AsyncState<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
  reload: () => void;
}

export interface AsyncOptions {
  /**
   * Values that reload the same thing rather than pick another one: a version bumped after a save, or a list's page,
   * filters and search. Changing them refetches but keeps showing the current data until the new data arrives,
   * exactly like `reload()`.
   */
  keepDataOn?: DependencyList;
}

/**
 * Runs `fn` on mount and whenever `deps` or `options.keepDataOn` change (or `reload()` is called). Stale requests are
 * aborted so an old response can never overwrite a newer one. `loading` is derived from which request has settled, so
 * no state is set synchronously inside the effect.
 *
 * When `deps` change (another animal, another farm…) the previous data is dropped at once: `data` is undefined and
 * `loading` true until the new data arrives, so a page never shows the old record under the new URL (code review
 * 2026-11-30 M-07). Only `reload()` and `keepDataOn` keep the current data on screen while loading.
 */
export function useAsync<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  deps: DependencyList,
  options: AsyncOptions = {},
): AsyncState<T> {
  const [tick, setTick] = useState(0);
  const [settled, setSettled] = useState<{
    key: string;
    /** The `deps` the data belongs to (the data itself may come from an earlier request than `key`). */
    dataDeps?: string;
    data?: T;
    error?: string;
  }>({ key: '' });
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  const depsKey = JSON.stringify(deps);
  const key = `${depsKey}#${JSON.stringify(options.keepDataOn ?? [])}#${tick}`;
  useEffect(() => {
    const controller = new AbortController();
    fnRef
      .current(controller.signal)
      .then((data) => !controller.signal.aborted && setSettled({ key, dataDeps: depsKey, data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          // A failed reload keeps the data it had; `data` below still hides it if it belongs to other deps.
          setSettled((prev) => ({ ...prev, key, error: errorMessage(error) }));
      });
    return () => controller.abort();
  }, [key, depsKey]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return {
    data: settled.dataDeps === depsKey ? settled.data : undefined,
    error: settled.key === key ? settled.error : undefined,
    loading: settled.key !== key,
    reload,
  };
}
