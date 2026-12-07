import { Component, Suspense, type ErrorInfo, type ReactNode } from 'react';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { useT } from '../i18n';

/**
 * A lazily loaded file that is no longer on the server: after a deploy the old file names are gone, so a tab opened
 * before it fails when it moves to another area. Browsers word this differently; Vite's own preload error says
 * "Unable to preload CSS".
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'ChunkLoadError' ||
    /dynamically imported module|Importing a module script failed|Unable to preload CSS|error loading dynamically imported module/i.test(
      error.message,
    )
  );
}

function AppErrorFallback({ chunk }: { chunk: boolean }) {
  const t = useT('layout');
  return (
    <main className="ds-container" role="alert">
      <Card title={t(chunk ? 'appError.updateTitle' : 'appError.title')} headingLevel={1}>
        <p>{t(chunk ? 'appError.updateBody' : 'appError.body')}</p>
        <p>
          <Button onClick={() => window.location.reload()}>{t('appError.reload')}</Button>{' '}
          <a href="/">{t('pageError.home')}</a>
        </p>
      </Card>
    </main>
  );
}

interface State {
  error: unknown;
  failed: boolean;
}

/**
 * The last line of defence around the whole app (main.tsx). Pages already have their own boundary inside the layout;
 * this one catches what those cannot: a lazy area whose file failed to load (after a deploy) and errors in the
 * providers, which would otherwise leave a white screen. The only way out is to reload the page.
 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: undefined, failed: false };

  static getDerivedStateFromError(error: unknown): State {
    return { error, failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('App crashed', error, info.componentStack);
  }

  override render() {
    return this.state.failed ? (
      <AppErrorFallback chunk={isChunkLoadError(this.state.error)} />
    ) : (
      this.props.children
    );
  }
}

/** What shows while an area's files load: one translated text instead of a hard-coded "Loading…". */
export function AreaLoading() {
  const t = useT('common');
  return <p role="status">{t('loading')}</p>;
}

/** A lazily loaded area with the shared loading text. */
export function LazyArea({ children }: { children: ReactNode }) {
  return <Suspense fallback={<AreaLoading />}>{children}</Suspense>;
}
