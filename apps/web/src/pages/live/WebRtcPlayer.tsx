import { useEffect, useRef, useState } from 'react';
import type { PlaybackInfo } from '@farmplus/shared-types';
import { useT } from '../../i18n';

/** WHIP/WHEP playback using browser WebRTC APIs and short-lived server-issued URLs. */
export function WebRtcPlayer({
  fetchPlayback,
  active,
  muted,
  label,
}: {
  fetchPlayback: () => Promise<PlaybackInfo>;
  active: boolean;
  muted: boolean;
  label: string;
}) {
  const t = useT('live');
  const video = useRef<HTMLVideoElement>(null);
  const playbackRef = useRef(fetchPlayback);
  const [error, setError] = useState(false);
  useEffect(() => {
    playbackRef.current = fetchPlayback;
  });
  useEffect(() => {
    const videoElement = video.current;
    if (!active || !videoElement) return;
    let stopped = false;
    let pc: RTCPeerConnection | undefined;
    let stream: MediaStream | undefined;
    const connect = async () => {
      try {
        const playback = await playbackRef.current();
        if (stopped) return;
        pc = new RTCPeerConnection();
        stream = new MediaStream();
        pc.addTransceiver('video', { direction: 'recvonly' });
        pc.addTransceiver('audio', { direction: 'recvonly' });
        pc.ontrack = (event) => {
          if (
            event.track &&
            stream &&
            !stream.getTracks().some((track) => track.id === event.track.id)
          )
            stream.addTrack(event.track);
          if (stream) videoElement.srcObject = stream;
        };
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (pc.iceGatheringState !== 'complete')
          await new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 5000);
            pc!.addEventListener('icegatheringstatechange', () => {
              if (pc!.iceGatheringState === 'complete') {
                clearTimeout(timer);
                resolve();
              }
            });
          });
        const response = await fetch(playback.url, {
          method: 'POST',
          headers: { 'content-type': 'application/sdp' },
          body: pc.localDescription?.sdp,
        });
        if (!response.ok) throw new Error(`WHEP ${response.status}`);
        await pc.setRemoteDescription({ type: 'answer', sdp: await response.text() });
      } catch {
        if (!stopped) setError(true);
      }
    };
    void connect();
    return () => {
      stopped = true;
      pc?.close();
      stream?.getTracks().forEach((track) => track.stop());
      videoElement.srcObject = null;
    };
  }, [active]);
  return (
    <div className="vf-player" data-status={error ? 'error' : 'loading'}>
      <video
        ref={video}
        className="vf-video"
        aria-label={label}
        autoPlay
        playsInline
        muted={muted}
      />
      {error && (
        <div className="vf-overlay vf-error" role="alert">
          {t('viewer.whepFailed')}
        </div>
      )}
    </div>
  );
}
