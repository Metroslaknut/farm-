/**
 * Camera and microphone for going live from the browser, shared by the "Go live" popup (preview) and the host
 * page (broadcast). Every stream opened here must end with `stopStream` (the camera light goes off).
 */

export type Facing = 'user' | 'environment';

/** Asks for the camera and microphone (the browser shows its permission prompt the first time). */
export function openCamera(facing: Facing): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) return Promise.reject(new CameraUnsupported());
  return navigator.mediaDevices.getUserMedia({
    audio: true,
    video: { facingMode: { ideal: facing } },
  });
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((track) => track.stop());
}

class CameraUnsupported extends Error {
  override name = 'NotSupportedError';
}

/** Which message to show for a camera failure (keys of the `live` catalog). */
export type CameraProblem =
  'host.cameraDenied' | 'host.noCamera' | 'host.cameraBusy' | 'host.cameraFailed';
export function cameraProblem(error: unknown): CameraProblem {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'host.cameraDenied';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotSupportedError')
    return 'host.noCamera';
  if (name === 'NotReadableError' || name === 'AbortError') return 'host.cameraBusy';
  return 'host.cameraFailed';
}

/**
 * The stream the popup already opened, handed to the host page so the camera does not ask again. Router state cannot
 * carry a MediaStream (history state must be cloneable), so it waits here; anything not taken soon is stopped.
 */
let pending: { stream: MediaStream; facing: Facing; timer: ReturnType<typeof setTimeout> } | null =
  null;
const UNCLAIMED_MS = 15_000;

export function handOffStream(stream: MediaStream, facing: Facing): void {
  dropPending();
  pending = { stream, facing, timer: setTimeout(dropPending, UNCLAIMED_MS) };
}

export function takeHandedOffStream(): { stream: MediaStream; facing: Facing } | null {
  if (!pending) return null;
  clearTimeout(pending.timer);
  const { stream, facing } = pending;
  pending = null;
  return { stream, facing };
}

function dropPending(): void {
  if (!pending) return;
  clearTimeout(pending.timer);
  stopStream(pending.stream);
  pending = null;
}
