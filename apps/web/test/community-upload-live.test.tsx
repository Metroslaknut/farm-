import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as UploadFileModule from '../src/pages/videos/uploadFile';

const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: { request } }));
const upload = vi.hoisted(() => ({ abort: vi.fn(), reject: (_e: unknown): void => undefined }));
vi.mock('../src/pages/videos/uploadFile', async (importOriginal) => {
  const real = await importOriginal<typeof UploadFileModule>();
  return {
    ...real,
    // An upload that only ends when it is aborted (as the real XHR rejects with "cancelled").
    uploadToProvider: () => {
      const promise = new Promise<void>((_resolve, reject) => {
        upload.reject = reject;
      });
      upload.abort.mockImplementation(() =>
        upload.reject(new real.UploadError('Upload cancelled.', 'cancelled')),
      );
      return { promise, abort: upload.abort };
    },
  };
});

import { CommunityComposer } from '../src/pages/community/CommunityComposer';
import { LiveSetupDialog } from '../src/pages/community/LiveSetupDialog';
import { formatElapsed } from '../src/pages/live/LiveHostPage';
import { cameraProblem, handOffStream, takeHandedOffStream } from '../src/pages/live/camera';
import { setLocale } from '../src/i18n';
import { renderAs } from './helpers';

const LIMITS = {
  provider: 'mock',
  mimeTypes: ['video/mp4'],
  maxUploadBytes: 10 * 1024 * 1024,
  maxDurationSeconds: 60,
};

function fakeStream() {
  const audio = { kind: 'audio', enabled: true, stop: vi.fn() };
  const video = { kind: 'video', enabled: true, stop: vi.fn() };
  return {
    tracks: { audio, video },
    stream: {
      getTracks: () => [audio, video],
      getAudioTracks: () => [audio],
      getVideoTracks: () => [video],
    } as unknown as MediaStream,
  };
}

let getUserMedia: ReturnType<typeof vi.fn>;
beforeEach(() => {
  request.mockReset();
  upload.abort.mockReset();
  getUserMedia = vi.fn();
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
  // jsdom has no object URLs: add them to the real URL (the router still needs \`new URL()\`).
  URL.createObjectURL = () => 'blob:preview';
  URL.revokeObjectURL = () => undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setLocale('en');
});

const answer = (map: Record<string, unknown>) =>
  request.mockImplementation(async (method: string, path: string) => {
    const value = map[`${method} ${path}`];
    if (value instanceof Error) throw value;
    return value ?? { items: [] };
  });

async function pickVideo(file: File, locale?: 'th') {
  const user = userEvent.setup();
  renderAs(<CommunityComposer onSubmit={async () => undefined} />);
  await user.click(screen.getByRole('button', { name: 'Open post composer' }));
  if (locale) act(() => setLocale(locale));
  const input = document.querySelector('input[type=file][accept="video/*"]') as HTMLInputElement;
  await user.upload(input, file);
  return user;
}

describe('video upload in the post popup', () => {
  it('a wrong type is refused in Thai before anything is uploaded', async () => {
    answer({ 'GET /videos/limits': LIMITS });
    await pickVideo(new File(['x'], 'clip.avi', { type: 'video/x-msvideo' }), 'th');
    expect(await screen.findByRole('alert')).toBeTruthy();
    // Thai text (file type names such as MP4 stay as they are).
    expect(screen.getByRole('alert').textContent).toMatch(/[\u0E00-\u0E7F]{4}/);
    expect(request).not.toHaveBeenCalledWith('POST', '/videos/uploads', expect.anything());
    expect(document.querySelector('.community-composer__item')).toBeNull();
  });

  it('too large is refused before uploading, with the limit', async () => {
    answer({ 'GET /videos/limits': { ...LIMITS, maxUploadBytes: 3 } });
    await pickVideo(new File(['0123456789'], 'clip.mp4', { type: 'video/mp4' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/0 ?MB|MB/);
    expect(request).not.toHaveBeenCalledWith('POST', '/videos/uploads', expect.anything());
  });

  it('video switched off on the server (staging): a plain message, no raw error', async () => {
    answer({ 'GET /videos/limits': { ...LIMITS, provider: 'none' } });
    await pickVideo(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Video upload and live streaming are not open yet.',
    );
  });

  it('shows the progress and can be cancelled: the upload stops and the video record is removed', async () => {
    answer({
      'GET /videos/limits': LIMITS,
      'POST /videos/uploads': {
        video: { id: 'v1' },
        upload: { method: 'POST', url: 'https://upload.example.test/u', fields: {} },
      },
    });
    const user = await pickVideo(new File(['x'], 'clip.mp4', { type: 'video/mp4' }));
    const item = await waitFor(() => {
      const el = document.querySelector('.community-composer__item');
      if (!el) throw new Error('no row yet');
      return el as HTMLElement;
    });
    expect(within(item).getByText('0%')).toBeTruthy();
    await user.click(within(item).getByRole('button', { name: 'Cancel upload' }));
    expect(upload.abort).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(document.querySelector('.community-composer__item')).toBeNull());
    expect(request).toHaveBeenCalledWith('DELETE', '/videos/v1');
    // A cancel is not reported as a failure.
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

function Where() {
  const { pathname } = useLocation();
  return <output data-testid="where">{pathname}</output>;
}

function renderSetup(onClose = vi.fn()) {
  renderAs(
    <Routes>
      <Route
        path="*"
        element={
          <>
            <LiveSetupDialog open onClose={onClose} />
            <Where />
          </>
        }
      />
    </Routes>,
  );
  return onClose;
}

describe('"Go live" popup', () => {
  it('cannot host: explains and links to apply, without asking for the camera', async () => {
    answer({ 'GET /live/eligibility': { canHost: false }, 'GET /videos/limits': LIMITS });
    renderSetup();
    expect(await screen.findByRole('link', { name: /farm-owner/i })).toBeTruthy();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('live switched off: a plain message, no camera', async () => {
    answer({
      'GET /live/eligibility': { canHost: true },
      'GET /videos/limits': { ...LIMITS, provider: 'none' },
    });
    renderSetup();
    expect(
      await screen.findByText('Video upload and live streaming are not open yet.'),
    ).toBeTruthy();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('camera refused: says how to allow it (Thai)', async () => {
    setLocale('th');
    answer({ 'GET /live/eligibility': { canHost: true }, 'GET /videos/limits': LIMITS });
    getUserMedia.mockRejectedValue(Object.assign(new Error('denied'), { name: 'NotAllowedError' }));
    renderSetup();
    expect((await screen.findByRole('alert')).textContent).toMatch(/อนุญาต/);
  });

  it('preview with mute / camera off; closing stops every track', async () => {
    answer({ 'GET /live/eligibility': { canHost: true }, 'GET /videos/limits': LIMITS });
    const { stream, tracks } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    const user = userEvent.setup();
    const onClose = renderSetup();
    const mute = await screen.findByRole('button', { name: 'Mute' });
    await user.click(mute);
    expect(tracks.audio.enabled).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Camera off' }));
    expect(tracks.video.enabled).toBe(false);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(tracks.audio.stop).toHaveBeenCalled();
    expect(tracks.video.stop).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('"Go live": creates the stream and hands the open camera to the host page (not stopped)', async () => {
    answer({
      'GET /live/eligibility': { canHost: true },
      'GET /videos/limits': LIMITS,
      'POST /live': {
        live: { id: 'l1', mode: 'whip' },
        ingest: { whipUrl: 'https://w.test/whip' },
      },
    });
    const { stream, tracks } = fakeStream();
    getUserMedia.mockResolvedValue(stream);
    const user = userEvent.setup();
    renderSetup();
    await user.type(await screen.findByLabelText('Title'), 'Morning milking');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Go live' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('POST', '/live', expect.anything()));
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/live/host'));
    expect(tracks.video.stop).not.toHaveBeenCalled();
    expect(takeHandedOffStream()?.stream).toBe(stream);
  });
});

describe('camera helpers', () => {
  it('names camera problems for the user', () => {
    const err = (name: string) => Object.assign(new Error(name), { name });
    expect(cameraProblem(err('NotAllowedError'))).toBe('host.cameraDenied');
    expect(cameraProblem(err('NotFoundError'))).toBe('host.noCamera');
    expect(cameraProblem(err('NotReadableError'))).toBe('host.cameraBusy');
    expect(cameraProblem(new Error('x'))).toBe('host.cameraFailed');
  });

  it('a handed-off camera nobody takes is stopped after a while', () => {
    vi.useFakeTimers();
    const { stream, tracks } = fakeStream();
    handOffStream(stream, 'user');
    vi.advanceTimersByTime(16_000);
    expect(tracks.video.stop).toHaveBeenCalled();
    expect(takeHandedOffStream()).toBeNull();
    vi.useRealTimers();
  });

  it('formats the time on air', () => {
    expect(formatElapsed(5_000)).toBe('0:05');
    expect(formatElapsed(12 * 60_000 + 40_000)).toBe('12:40');
    expect(formatElapsed(3_723_000)).toBe('1:02:03');
  });
});
