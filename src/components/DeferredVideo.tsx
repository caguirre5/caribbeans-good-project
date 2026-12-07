import { useEffect, useRef } from 'react';
import { useInViewport, useMediaPlaybackAllowed } from '../hooks/useMediaVisibility';

export default function DeferredVideo({ src, poster }: { src: string; poster: string }) {
  const { ref, visible } = useInViewport<HTMLDivElement>();
  const video = useRef<HTMLVideoElement | null>(null);
  const playbackAllowed = useMediaPlaybackAllowed();
  const near = useInViewport<HTMLVideoElement>('300px', true);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (visible && playbackAllowed && near.visible) {
      void element.play().catch(() => { /* Autoplay may be blocked by the browser. */ });
    } else element.pause();
    return () => element.pause();
  }, [visible, playbackAllowed, near.visible]);

  return <div ref={ref} className="w-full h-full">
    <video ref={element => { video.current = element; near.ref.current = element; }}
      className="w-full h-full object-cover" src={near.visible ? src : undefined}
      poster={poster} preload="none" muted loop playsInline controls={!playbackAllowed}
      aria-label="Coffee production in Guatemala" />
  </div>;
}
